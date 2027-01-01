const _ = require('lodash');
const path = require('path');

const { noteSnapshot, refreshPlaylist } = require('./cache.js');
const { localSpotifyIds } = require('./plan.js');
const { rejectedTracks } = require('./match.js');
const { isrcKey, isrcTracks } = require('./releases.js');
const { playlistRequest, uri } = require('./push.js');
const { conflictingTargets, exclusiveGroups, likedId, songTargets } = require('./targets.js');
const { recordSpotify } = require('../history/journal.js');

// whether the cache has a track in a target (Liked Songs or a playlist)
const cachedIn = (db, targetId, trackId) =>
  Boolean(
    db
      .prepare('SELECT 1 FROM spotify_playlist_tracks WHERE playlist_id = ? AND track_id = ?')
      .get(targetId, trackId)
  );

/**
 * The tracks of a target the cache has that stand for a song's track: itself, and other releases of it
 * (the same ISRC, e.g. the single and the album track), unless they are another library song's or were
 * rejected in review (others: the tracks that do not count).
 */
const cachedReleases = (db, { targetId, trackId, releases, others }) =>
  _.map(
    _.filter(
      db
        .prepare(
          `SELECT track_id, isrc FROM spotify_playlist_tracks
           WHERE playlist_id = ? AND track_id IS NOT NULL`
        )
        .all(targetId),
      ({ track_id: id, isrc }) =>
        id === trackId || (isrc && !others.has(id) && releases.get(isrcKey(isrc)) === trackId)
    ),
    'track_id'
  );

const targetName = (db, id) =>
  id === likedId
    ? 'Liked Songs'
    : _.get(db.prepare('SELECT name FROM spotify_playlists WHERE id = ?').get(id), 'name') || id;

/**
 * Keeps the cache and the last synced state in step with a change made to one track, so the next sync
 * sees it as in sync rather than as a change made on Spotify. synced false leaves the synced state alone,
 * for tracks that are not in the library.
 */
const recordChange = (db, { targetId, trackId, action, meta = {}, synced = true }) => {
  if (action === 'add') {
    // a target never cached gets a row without a snapshot, so the next refresh fetches it whole
    db.prepare('INSERT OR IGNORE INTO spotify_playlists (id, name) VALUES (?, ?)').run(
      targetId,
      targetId === likedId ? 'Liked Songs' : targetId
    );
    if (!cachedIn(db, targetId, trackId)) {
      db.prepare(
        `INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local, name, artists, album, added_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)`
      ).run(
        targetId,
        trackId,
        meta.title || null,
        meta.artist || null,
        meta.album || null,
        new Date().toISOString()
      );
    }
    if (synced) {
      db.prepare('INSERT OR IGNORE INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)').run(
        targetId,
        trackId
      );
    }
  } else {
    db.prepare('DELETE FROM spotify_playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(
      targetId,
      trackId
    );
    db.prepare('DELETE FROM spotify_synced WHERE playlist_id = ? AND track_id = ?').run(
      targetId,
      trackId
    );
  }
};

/**
 * Adds a track to a Spotify target or removes it from one, recorded for musicman undo, and keeps the
 * cache and the synced state in step (recordChange).
 */
const changeTrack = async ({ db, client, targetId, trackId, action, meta, synced = true }) => {
  if (targetId === likedId) {
    await client.request(action === 'add' ? 'PUT' : 'DELETE', '/me/tracks', { ids: [trackId] });
  } else {
    const response = await playlistRequest(client, action === 'add' ? 'POST' : 'DELETE', targetId, [
      uri(trackId)
    ]);
    // the cached snapshot follows, so the next push to this playlist needs no full refresh
    noteSnapshot(db, targetId, _.get(response, 'snapshot_id'));
  }
  recordSpotify({
    target: { id: targetId, name: targetName(db, targetId) },
    action,
    trackIds: [trackId]
  });
  recordChange(db, { targetId, trackId, action, meta, synced });
  return { id: targetId, name: targetName(db, targetId), action };
};

// notes that a target and the tags agree on a track (or no longer do)
const markSynced = (db, { targetId, trackId, synced = true }) =>
  db
    .prepare(
      synced
        ? 'INSERT OR IGNORE INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)'
        : 'DELETE FROM spotify_synced WHERE playlist_id = ? AND track_id = ?'
    )
    .run(targetId, trackId);

/**
 * Pushes one song's tag change (before and after are its metadata) to Spotify right away, without a
 * whole sync: for each target the change moved the song into or out of (songTargets), its track is
 * added or removed, unless another copy of the song (readSongs reads them as [file, metadata]) keeps it
 * there; another release of the song in the target counts as it (cachedReleases). Playlists are refreshed first so a track is never added twice; Liked Songs is taken from the
 * cache. Songs without a Spotify id or outside sync.scope are left alone. A track is not added to a
 * rating or grouping playlist its copies disagree on (conflictingTargets), like sync --push; that
 * comes back as { action: 'skip' }. refreshed holds the playlists refreshed already, for several songs in a
 * row. Returns the changes made.
 */
const pushSong = async ({
  db,
  client,
  config,
  file,
  before,
  after,
  readSongs,
  refreshed = new Set()
}) => {
  const ids = localSpotifyIds(db, config);
  const songFile = path.resolve(file);
  const trackId = ids.get(songFile);
  if (!trackId) {
    return [];
  }
  const [was, now] = songTargets(
    [
      [songFile, before],
      [songFile, after]
    ],
    config
  );
  if (was.outOfScope || now.outOfScope) {
    return [];
  }
  const changed = _.xor(was.targets, now.targets);
  if (changed.length === 0) {
    return [];
  }
  const copies = _.filter([...ids.keys()], copy => copy !== songFile && ids.get(copy) === trackId);
  const copyTargets = copies.length
    ? _.map(_.reject(songTargets(await readSongs(copies), config), 'outOfScope'), 'targets')
    : [];
  const kept = new Set(_.flatten(copyTargets));
  const conflicts = conflictingTargets(exclusiveGroups(config), [now.targets, ...copyTargets]);
  const releases = isrcTracks(db, config);
  const others = new Set([...ids.values(), ...rejectedTracks(db, config).keys()]);
  const results = [];
  for (const targetId of changed) {
    const belongs = now.targets.includes(targetId) || kept.has(targetId);
    if (targetId !== likedId && !refreshed.has(targetId)) {
      await refreshPlaylist(db, client, targetId);
      refreshed.add(targetId);
    }
    const there = cachedReleases(db, { targetId, trackId, releases, others });
    const present = there.length > 0;
    if (belongs && !present && conflicts.has(targetId)) {
      results.push({ id: targetId, name: targetName(db, targetId), action: 'skip' });
    } else if (belongs && !present) {
      results.push(
        await changeTrack({ db, client, targetId, trackId, action: 'add', meta: after })
      );
    } else if (!belongs && present) {
      for (const id of there) {
        results.push(
          await changeTrack({ db, client, targetId, trackId: id, action: 'remove', meta: after })
        );
      }
      markSynced(db, { targetId, trackId, synced: false });
    } else if (belongs && !there.includes(trackId)) {
      markSynced(db, { targetId, trackId });
    } else if (belongs) {
      recordChange(db, { targetId, trackId, action: 'add', meta: after });
    }
  }
  return results;
};

module.exports = { cachedIn, changeTrack, pushSong, recordChange, targetName };
