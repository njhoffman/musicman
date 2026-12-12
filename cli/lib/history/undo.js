const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { execBeet } = require('../beets/sort.js');
const { transaction } = require('../db/database.js');
const { excludeSong, exclusionOf, includeSong } = require('../db/exclusions.js');
const { updateDatabase } = require('../db/update.js');
const { rewriteTags } = require('../metadata/write.js');
const { noteSnapshot } = require('../sync/cache.js');
const { recordChange } = require('../sync/song.js');
const { likedBatch, playlistBatch, playlistRequest, uri } = require('../sync/push.js');
const { readSnapshot, saveSnapshot } = require('../sync/snapshot.js');
const { likedId, playlistTargets } = require('../sync/targets.js');
const {
  frameMap,
  hashValue,
  journaledMatch,
  matchRow,
  parseValue,
  recordFileMove,
  recordSpotify,
  recordUndo
} = require('./journal.js');

/**
 * Runs with recorded changes, newest first: { id, command, args, startedAt, files, frames, spotify,
 * undoes, undoneBy }.
 */
const listHistory = db =>
  _.map(
    db
      .prepare(
        `SELECT r.*,
           (SELECT count(DISTINCT path) FROM tag_changes WHERE run_id = r.id) AS files,
           (SELECT count(*) FROM tag_changes WHERE run_id = r.id) AS frames,
           (SELECT count(*) FROM spotify_changes WHERE run_id = r.id) AS spotify,
           (SELECT count(DISTINCT song_id) FROM match_changes WHERE run_id = r.id) AS matches,
           (SELECT count(*) FROM file_changes WHERE run_id = r.id) AS moves
         FROM history_runs r ORDER BY r.started_at DESC, r.id DESC`
      )
      .all(),
    row => ({
      id: row.id,
      command: row.command,
      args: JSON.parse(row.args || '[]'),
      startedAt: row.started_at,
      files: row.files,
      frames: row.frames,
      spotify: row.spotify,
      matches: row.matches,
      moves: row.moves,
      snapshot: row.spotify_snapshot,
      undoes: row.undoes,
      undoneBy: row.undone_by
    })
  );

// the run a term names: latest, a full id, or the newest run whose id starts with it
const findHistoryRun = (runs, term) =>
  term === 'latest'
    ? runs[0]
    : _.find(runs, { id: term }) || _.find(runs, ({ id }) => id.startsWith(term));

/**
 * What undoing a run would do. files: per file the frames to restore (each frame's value before the
 * run, its first change, and the hash of its value after the run, its last change) with status restore,
 * changed (every frame differs from what the run left, listed in changed), or missing (the file is gone,
 * e.g. moved by beets). A file with some frames changed since is restore with only the others, the
 * changed ones listed in changed and kept. force restores changed frames too. spotify: the run's Spotify changes newest
 * first, each to be reversed. matches: per song the spotify_matches row before the run (null: none)
 * with status restore, changed (the row differs from what the run left, e.g. a later sync --match), or
 * missing (the song left the library); force restores changed rows too. moves: files the run moved
 * (e.g. duplicates to the trash), each to be moved back, with status restore, changed (a file is at
 * the old path again), or missing (the moved file is gone).
 */
const planUndo = (db, run, { force = false, baseDirectory } = {}) => {
  const rows = db
    .prepare('SELECT path, frame, before, after_hash FROM tag_changes WHERE run_id = ? ORDER BY id')
    .all(run.id);
  const files = _.map(_.groupBy(rows, 'path'), (fileRows, file) => {
    const frames = _.map(_.groupBy(fileRows, 'frame'), frameRows => ({
      frame: frameRows[0].frame,
      before: _.first(frameRows).before,
      afterHash: _.last(frameRows).after_hash
    }));
    if (!fs.existsSync(file)) {
      return { file, frames, status: 'missing', changed: [] };
    }
    const current = frameMap(file);
    const changed = _.map(
      _.filter(frames, ({ frame, before, afterHash }) => {
        const now = hashValue(current[frame]);
        // one as it was before the run was undone already
        return (
          now !== afterHash && now !== (before === null ? null : hashValue(parseValue(before)))
        );
      }),
      'frame'
    );
    if (force || changed.length === 0) {
      return { file, frames, status: 'restore', changed };
    }
    // the frames that did not change since are restored, the changed ones kept (force restores them)
    const unchanged = _.reject(frames, ({ frame }) => changed.includes(frame));
    return unchanged.length > 0
      ? { file, frames: unchanged, status: 'restore', changed }
      : { file, frames, status: 'changed', changed };
  });
  const spotify = db
    .prepare(
      `SELECT target_id, target_name, action, track_id FROM spotify_changes WHERE run_id = ?
       ORDER BY id DESC`
    )
    .all(run.id)
    .map(row => ({
      targetId: row.target_id,
      targetName: row.target_name,
      action: row.action,
      trackId: row.track_id
    }));
  const matches = _.map(
    _.groupBy(
      db
        .prepare(
          'SELECT song_id, path, before, after_hash FROM match_changes WHERE run_id = ? ORDER BY id'
        )
        .all(run.id),
      'song_id'
    ),
    songRows => {
      const songId = songRows[0].song_id;
      const before = parseValue(_.first(songRows).before);
      const item = { songId, path: _.last(songRows).path, before };
      if (!db.prepare('SELECT 1 FROM songs WHERE id = ?').get(songId)) {
        return { ...item, status: 'missing' };
      }
      const now = hashValue(matchRow(db, songId));
      const changed = now !== _.last(songRows).after_hash && now !== hashValue(before);
      return { ...item, status: changed && !force ? 'changed' : 'restore', changed };
    }
  );
  const moves = _.map(
    db
      .prepare(
        'SELECT action, path, moved_to, beets FROM file_changes WHERE run_id = ? ORDER BY id DESC'
      )
      .all(run.id),
    row => {
      const item = {
        action: row.action,
        file: row.path,
        movedTo: row.moved_to,
        beets: row.beets === 1
      };
      // an exclusion keeps the file where it is: undoing it lets the song back in (include), and
      // undoing an include excludes it again
      if (row.action === 'exclude' || row.action === 'include') {
        if (!fs.existsSync(row.path)) {
          return { ...item, status: 'missing' };
        }
        const excluded = Boolean(
          baseDirectory && exclusionOf(db, path.relative(baseDirectory, row.path))
        );
        return { ...item, status: excluded === (row.action === 'exclude') ? 'restore' : 'changed' };
      }
      if (!fs.existsSync(row.moved_to)) {
        return { ...item, status: 'missing' };
      }
      return { ...item, status: fs.existsSync(row.path) ? 'changed' : 'restore' };
    }
  );
  return { run, files, spotify, matches, moves, force };
};

// the beets library entry of a file moved back: imported where it is, as is, with no plugin that
// would change its tags (lyrics, replaygain, scrub) or move it
const beetsImportArgs = file => ['-p', 'types', 'import', '-q', '-s', '-A', '-C', '-M', '-I', file];

// the Spotify track id the database holds for a song, null without one
const songTrack = (db, songPath) =>
  _.get(
    db
      .prepare(
        `SELECT t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
         WHERE s.path = ? AND t.frame_id = 'TXXX.sp_track_id'`
      )
      .get(songPath),
    'value'
  ) || null;

// what undoing each recorded action is recorded as, so the undo can be undone
const reverseAction = {
  trash: 'restore',
  restore: 'trash',
  exclude: 'include',
  include: 'exclude'
};

/**
 * Reverses the file changes of a plan with status restore: a trashed copy moves back (imported into
 * beets again when the run took it out) and its exclusion is lifted; an excluded song is let back in;
 * a restore (an undone trash) moves the file to the trash again, and an include excludes it again.
 * Each reversal is recorded for the active run so the undo can be undone. Returns { restored, failed }
 * (failed with error); restored files to read into the database are in back, those out of it in out.
 */
const undoMoves = async ({ db, config, plan, beet = execBeet }) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const relative = file => path.relative(baseDirectory, file);
  const restored = [];
  const failed = [];
  for (const item of _.filter(plan.moves, { status: 'restore' })) {
    try {
      if (item.action === 'trash' || item.action === 'restore') {
        if (item.action === 'restore') {
          const trackId = songTrack(db, relative(item.movedTo));
          if (item.beets) {
            await beet(['remove', '-f', `path:${item.movedTo}`]);
          }
          excludeSong(db, {
            path: relative(item.movedTo),
            trackId,
            reason: 'trashed again by undo'
          });
        }
        fs.mkdirSync(path.dirname(item.file), { recursive: true });
        fs.renameSync(item.movedTo, item.file);
        if (item.action === 'trash') {
          if (item.beets) {
            await beet(beetsImportArgs(item.file));
          }
          includeSong(db, relative(item.file));
        }
        recordFileMove({
          action: reverseAction[item.action],
          file: item.movedTo,
          to: item.file,
          beets: item.beets
        });
      } else if (item.action === 'exclude') {
        includeSong(db, relative(item.file));
        recordFileMove({ action: 'include', file: item.file, to: item.movedTo });
      } else {
        excludeSong(db, {
          path: relative(item.file),
          trackId: songTrack(db, relative(item.file)),
          kept: relative(item.movedTo),
          reason: 'excluded again by undo'
        });
        recordFileMove({ action: 'exclude', file: item.file, to: item.movedTo });
      }
      restored.push(item);
    } catch (err) {
      failed.push({ ...item, error: err.message });
    }
  }
  return { restored, failed };
};

/**
 * Puts back the spotify_matches rows of a plan with status restore (deleted when there was none),
 * recorded for the active run so the undo can be undone. Returns the songIds restored.
 */
const undoMatches = ({ db, plan }) => {
  const restored = [];
  _.filter(plan.matches, { status: 'restore' }).forEach(({ songId, before }) => {
    journaledMatch(db, songId, () => {
      if (before === null) {
        db.prepare('DELETE FROM spotify_matches WHERE song_id = ?').run(songId);
        return;
      }
      db.prepare(
        `INSERT INTO spotify_matches
           (song_id, status, track_id, source, candidate, checked_at, reviewed_at, rejected)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (song_id) DO UPDATE SET status = excluded.status, track_id = excluded.track_id,
           source = excluded.source, candidate = excluded.candidate, checked_at = excluded.checked_at,
           reviewed_at = excluded.reviewed_at, rejected = excluded.rejected`
      ).run(
        songId,
        before.status,
        before.track_id,
        before.source,
        before.candidate,
        before.checked_at,
        before.reviewed_at,
        before.rejected
      );
    });
    restored.push(songId);
  });
  return restored;
};

// raw node-id3 frames with the recorded frames set back to their values before (absent when null)
const restoreFrames = (raw, frames) => {
  frames.forEach(({ frame, before }) => {
    const value = before === null ? undefined : parseValue(before);
    if (frame.startsWith('TXXX.')) {
      const description = frame.slice(5);
      const others = _.reject([].concat(raw.TXXX || []), { description });
      const txxx = value === undefined ? others : others.concat(value);
      if (txxx.length > 0) {
        raw.TXXX = txxx;
      } else {
        delete raw.TXXX;
      }
    } else if (value === undefined) {
      delete raw[frame];
    } else {
      raw[frame] = value;
    }
  });
  return raw;
};

/**
 * Restores the files of a plan with status restore and updates the database for those inside
 * mpd.baseDirectory. Returns { restored, failed } files.
 */
const undoTags = async ({ db, config, plan }) => {
  const restored = [];
  const failed = [];
  _.filter(plan.files, { status: 'restore' }).forEach(item => {
    let result;
    try {
      result = rewriteTags(item.file, raw => restoreFrames(raw, item.frames));
    } catch (err) {
      // e.g. the file went since the undo was planned
      result = err;
    }
    if (result instanceof Error) {
      failed.push({ ...item, error: result.message });
    } else {
      restored.push(item);
    }
  });
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const inLibrary = _.filter(_.map(restored, 'file'), file => {
    const relative = path.relative(baseDirectory, file);
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  });
  if (inLibrary.length > 0) {
    await updateDatabase(db, { config, files: inLibrary, record: false });
  }
  return { restored, failed };
};

// track ids of each target in a saved snapshot, in playlist order
const snapshotTracks = file => {
  const snapshot = readSnapshot(file);
  if (!snapshot) {
    return null;
  }
  const { targets } = snapshot;
  return _.fromPairs(_.map(targets, ({ id, tracks }) => [id, _.map(tracks, 'track_id')]));
};

/**
 * Reverses a plan's Spotify changes: tracks the run added are removed, tracks it removed are added back,
 * at their old playlist position when the snapshot saved before the run has it (Liked Songs get a new
 * added date). Spotify is saved as it is first (saveSnapshot); tracks already as they were before the
 * run are left alone. The playlist cache and spotify_synced follow each change (recordChange, and the
 * snapshot_id of each answer), so the next sync sees the undo as a local change, not one made on
 * Spotify, and does not read the playlist back as Spotify still shows it for a while after a write
 * (its old snapshot_id). Returns { removed, added, skipped, snapshot } with { targetName, trackId } items.
 */
const undoSpotify = async ({ db, config, client, plan }) => {
  const result = { removed: [], added: [], skipped: [], snapshot: null };
  if (plan.spotify.length === 0) {
    return result;
  }
  const playlists = _.without(_.uniq(_.map(plan.spotify, 'targetId')), likedId);
  const saved = await saveSnapshot(client, config, { db, playlists });
  // only sync's own targets count as synced; a smart or saved playlist is cached, not synced
  const synced = new Set([likedId, ..._.map(playlistTargets(config), 'id')]);
  result.snapshot = saved.file;
  const current = snapshotTracks(saved.file);
  const before = snapshotTracks(plan.run.snapshot) || {};

  const byTarget = _.groupBy(plan.spotify, 'targetId');
  for (const targetId of _.keys(byTarget)) {
    const changes = byTarget[targetId];
    const target = { id: targetId, name: changes[0].targetName };
    const present = new Set(current[targetId] || []);
    // the latest change of each track decides what undoing it means
    const latest = _.uniqBy(changes, 'trackId');
    const [toRemove, toAdd] = _.partition(latest, { action: 'add' });
    const removeIds = _.map(
      _.filter(toRemove, ({ trackId }) => present.has(trackId)),
      'trackId'
    );
    const addIds = _.map(
      _.filter(toAdd, ({ trackId }) => !present.has(trackId)),
      'trackId'
    );
    result.skipped.push(
      ..._.map(_.difference(_.map(latest, 'trackId'), [...removeIds, ...addIds]), trackId => ({
        targetName: target.name,
        trackId
      }))
    );

    // the cached rows and snapshot id follow each request, so a failure part way through leaves the
    // cache as Spotify has it (as push does)
    const recorded = (trackIds, action, snapshotId) => {
      transaction(db, () => {
        trackIds.forEach(trackId =>
          recordChange(db, { targetId, trackId, action, synced: synced.has(targetId) })
        );
        if (snapshotId) {
          noteSnapshot(db, targetId, snapshotId);
        }
      });
      recordSpotify({ target, action, trackIds });
    };
    if (targetId === likedId) {
      for (const ids of _.chunk(removeIds, likedBatch)) {
        await client.request('DELETE', '/me/tracks', { ids });
        recorded(ids, 'remove');
      }
      for (const ids of _.chunk(addIds, likedBatch)) {
        await client.request('PUT', '/me/tracks', { ids });
        recorded(ids, 'add');
      }
    } else {
      for (const ids of _.chunk(removeIds, playlistBatch)) {
        const response = await playlistRequest(client, 'DELETE', targetId, ids.map(uri));
        recorded(ids, 'remove', _.get(response, 'snapshot_id'));
      }
      // in their old order, so each earlier position is already filled when a later one is added
      const order = before[targetId] || [];
      const positioned = _.sortBy(addIds, trackId => {
        const index = order.indexOf(trackId);
        return index === -1 ? Infinity : index;
      });
      for (const trackId of positioned) {
        const index = order.indexOf(trackId);
        const response = await playlistRequest(client, 'POST', targetId, [uri(trackId)], {
          position: index === -1 ? null : index
        });
        recorded([trackId], 'add', _.get(response, 'snapshot_id'));
      }
    }
    result.removed.push(..._.map(removeIds, trackId => ({ targetName: target.name, trackId })));
    result.added.push(..._.map(addIds, trackId => ({ targetName: target.name, trackId })));
  }
  return result;
};

/**
 * Undoes a run (from planUndo): moves its moved files back, restores its tag changes and Spotify match
 * rows, reverses its Spotify changes when a client is given, and marks it undone by the active run, unless
 * something failed or was held back (changed since), so it can be undone again. Returns { moves, tags,
 * matches, spotify, complete }.
 */
const applyUndo = async ({ db, config, client, plan, beet }) => {
  const moves = await undoMoves({ db, config, plan, beet });
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  // songs back in the library (moved back from the trash, or no longer excluded) are read again
  const back = _.filter(
    _.map(
      _.filter(moves.restored, ({ action }) => ['trash', 'exclude'].includes(action)),
      'file'
    ),
    file => {
      const relative = path.relative(baseDirectory, file);
      return !relative.startsWith('..') && !path.isAbsolute(relative) && fs.existsSync(file);
    }
  );
  if (back.length > 0) {
    await updateDatabase(db, { config, files: back, record: false });
  }
  // a file moved back was missing when the undo was planned, so its tags are planned now
  const files =
    moves.restored.length > 0
      ? planUndo(db, plan.run, { force: plan.force, baseDirectory }).files
      : plan.files;
  const tags = await undoTags({ db, config, plan: { ...plan, files } });
  const matches = undoMatches({ db, plan });
  const spotify = client
    ? await undoSpotify({ db, config, client, plan })
    : { removed: [], added: [], skipped: [], snapshot: null };
  const heldBack =
    !plan.force &&
    (_.some(files, ({ changed }) => changed.length > 0) ||
      _.some([...plan.matches, ...plan.moves], { status: 'changed' }));
  const complete =
    !heldBack &&
    moves.failed.length + tags.failed.length === 0 &&
    (Boolean(client) || plan.spotify.length === 0);
  recordUndo(plan.run.id, { complete });
  return { moves, tags, matches, spotify, complete };
};

module.exports = {
  applyUndo,
  findHistoryRun,
  listHistory,
  planUndo,
  restoreFrames,
  undoMoves,
  undoSpotify,
  undoTags
};
