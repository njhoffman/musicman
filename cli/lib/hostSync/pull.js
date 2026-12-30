const _ = require('lodash');
const crypto = require('crypto');
const path = require('path');

const { getMeta, setMeta } = require('../db/database.js');
const { hostName, isFilledField } = require('../history/changes.js');
const { journaledMatch, withOrigin } = require('../history/journal.js');
const { isMbid } = require('../metadata/musicbrainzIds.js');
const { trackIdName } = require('../spotify/fields.js');

/**
 * Host sync, the pulling half (docs/10-host-sync.md): the other computers' entries (log/<host>/ batches
 * of JSON lines) are read from where this one stopped (hostSync.pulled, by host: the last batch key read
 * and the last entry counter in it), and applied in time order through the edit path (tags written,
 * the database updated, recorded for undo as part of the sync --hosts run, each change marked with the
 * entry it came from so it is not pushed back). Conflicts: an entry loses to a change made here later
 * to the same field (a single value field), the same value of a multi value field, or the same song's
 * Spotify match. An entry for a song this computer does not have, or of a kind or field it cannot
 * apply, waits in host_sync_pending and is tried again on each pull.
 */

// meta key: how far each other host's log has been read
const pulledKey = 'hostSync.pulled';
// meta key: when the last pull was and what it did
const lastPullKey = 'hostSync.lastPull';

// entries more than this far in the future are applied but flagged (a clock off)
const skewMs = 60 * 1000;

// the counter of an entry id (charon-000000123 is 123), the order within a host's log
const counterOf = id => Number(_.last(`${id}`.split('-'))) || 0;

// the host of a batch key (log/<host>/<first id>.jsonl)
const hostOfKey = key => key.split('/')[1];

const parseBatch = text =>
  _.compact(
    _.map(`${text || ''}`.split('\n'), line => {
      if (!line.trim()) {
        return null;
      }
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
  );

/**
 * The entries of the other hosts' logs this computer has not read: { entries, positions } with
 * positions the new hostSync.pulled. The last batch read is read again, since a push that failed before
 * marking its entries sends that batch again with more in it; entries up to the counter read are skipped.
 */
const readEntries = async ({ db, store, host }) => {
  const pulled = getMeta(db, pulledKey) || {};
  const keys = _.filter(await store.list('log/'), key => {
    const owner = hostOfKey(key);
    return owner && owner !== host && key.endsWith('.jsonl');
  });
  const positions = { ...pulled };
  const entries = [];
  for (const [owner, ownKeys] of _.toPairs(_.groupBy(keys, hostOfKey))) {
    const from = _.get(pulled, [owner, 'key']) || '';
    const through = _.get(pulled, [owner, 'through']) || 0;
    for (const key of _.sortBy(
      _.filter(ownKeys, k => k >= from),
      k => k
    )) {
      const batch = _.filter(
        parseBatch(await store.get(key)),
        entry => entry && entry.host === owner && counterOf(entry.id) > through
      );
      entries.push(...batch);
      const last = _.max(_.map(batch, entry => counterOf(entry.id)));
      positions[owner] = {
        key,
        through: Math.max(last || 0, _.get(positions, [owner, 'through']) || 0)
      };
    }
  }
  return { entries, positions };
};

// an entry that has waited this long is given up: kept to be listed, no longer tried
const defaultPendingDays = 30;
const fieldsKey = 'hostSync.fields';

// what decides which fields this computer writes: unsupported entries are tried again only when it changes
const fieldsHash = config =>
  crypto
    .createHash('sha1')
    .update(
      JSON.stringify(
        _.sortBy(_.map(_.get(config, 'library.tags', []), ({ id, name }) => `${id}:${name}`))
      )
    )
    .digest('hex');

/**
 * The entries waiting to be tried again: not those given up, and the unsupported ones (fields this computer
 * does not write) only when retryUnsupported (its fields changed since they were tried).
 */
const pendingEntries = (db, { retryUnsupported = true } = {}) =>
  _.map(
    db
      .prepare(
        `SELECT entry FROM host_sync_pending WHERE reason <> 'given-up'
         ${retryUnsupported ? '' : "AND reason <> 'unsupported'"} ORDER BY at, entry_id`
      )
      .all(),
    ({ entry }) => JSON.parse(entry)
  );

/** Gives up the entries waiting longer than days: they stay, to be listed and forgotten. Returns how many. */
const expirePending = (db, { now = new Date(), days = defaultPendingDays } = {}) =>
  db
    .prepare(
      `UPDATE host_sync_pending SET reason = 'given-up'
       WHERE reason <> 'given-up' AND added_at < ?`
    )
    .run(new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()).changes;

/** The waiting entries, oldest first: [{ entry, reason, addedAt, triedAt }]. */
const listPending = db =>
  _.map(
    db
      .prepare(
        'SELECT entry, reason, added_at, tried_at FROM host_sync_pending ORDER BY at, entry_id'
      )
      .all(),
    row => ({
      entry: JSON.parse(row.entry),
      reason: row.reason,
      addedAt: row.added_at,
      triedAt: row.tried_at
    })
  );

/** Drops the given up entries, every waiting one with all. Returns how many. */
const forgetPending = (db, { all = false } = {}) =>
  db.prepare(`DELETE FROM host_sync_pending ${all ? '' : "WHERE reason = 'given-up'"}`).run()
    .changes;

// the song an entry names: by its audio hash, else the MusicBrainz or Spotify id when one song has it
const findSong = (db, song = {}) => {
  const one = rows => (rows.length === 1 ? rows[0] : null);
  if (song.hash) {
    const byHash = one(
      db.prepare('SELECT id, path, audio_hash FROM songs WHERE audio_hash = ?').all(song.hash)
    );
    if (byHash) {
      return byHash;
    }
  }
  if (isMbid(song.mbid)) {
    const byMbid = one(
      db.prepare('SELECT id, path, audio_hash FROM songs WHERE mb_track_id = ?').all(song.mbid)
    );
    if (byMbid) {
      return byMbid;
    }
  }
  if (song.spotify) {
    const bySpotify = one(
      db
        .prepare(
          `SELECT s.id, s.path, s.audio_hash FROM songs s JOIN song_tags t ON t.song_id = s.id
           WHERE t.frame_id = ? AND t.value = ?`
        )
        .all(`TXXX.${trackIdName}`, song.spotify)
    );
    if (bySpotify) {
      return bySpotify;
    }
  }
  // a song the other host knew by its path alone (both hosts file songs the same way)
  if (song.path) {
    return one(db.prepare('SELECT id, path, audio_hash FROM songs WHERE path = ?').all(song.path));
  }
  return null;
};

// the fields an entry can change: the library fields and the rating (what musicman edit assigns)
const writableFields = config =>
  new Set(['rating', ..._.map(_.get(config, 'library.tags', []), 'name')]);

// whether a change made here touches what an entry changes (values compared as _.toLower does, so
// beyond ASCII too, as songAssignments merges them)
const sameChange = (row, entry) => {
  if (entry.kind === 'match') {
    return row.kind === 'match';
  }
  if (entry.kind === 'set') {
    return row.kind === 'set' && row.field === entry.field;
  }
  return (
    ['add', 'remove'].includes(row.kind) &&
    row.field === entry.field &&
    _.toLower(`${row.value}`) === _.toLower(`${entry.value}`)
  );
};

/**
 * newerHere(song, entry): the time of the newest change this host made (host, origin null) to what an
 * entry changes, null when there is none. The changes since the oldest entry are read once, by song
 * hash and path, rather than the changes table searched for each entry; rows of another host in a
 * database copied from it are not changes made here.
 */
const changesHere = (db, host, entries) => {
  const since = _.min(_.map(entries, 'at'));
  const rows = since
    ? db
        .prepare(
          `SELECT id, at, song_hash, song_path, kind, field, value FROM changes
           WHERE origin IS NULL AND host = ? AND at > ?`
        )
        .all(host, since)
    : [];
  const byHash = _.groupBy(_.filter(rows, 'song_hash'), 'song_hash');
  const byPath = _.groupBy(rows, 'song_path');
  return (song, entry) => {
    const rowsOf = _.uniqBy(
      [...((song.audio_hash && byHash[song.audio_hash]) || []), ...(byPath[song.path] || [])],
      'id'
    );
    const newer = _.filter(rowsOf, row => row.at > entry.at && sameChange(row, entry));
    return _.max(_.map(newer, 'at')) || null;
  };
};

/**
 * What a pull would do with entries (new ones and those pending), in time order: { apply: [{ entry,
 * song }], lost: [{ entry, song, newer }], pending: [{ entry, reason }], done: [entry], skewed }. done are
 * entries applied before (a change here has the entry as its origin), and those of fields each host fills
 * in for itself (isFilledField), which an older build pushed.
 */
const planPull = ({ db, config, entries, now = new Date() }) => {
  const fields = writableFields(config);
  // the entries applied here, read once
  const applied = new Set(
    _.map(db.prepare('SELECT origin FROM changes WHERE origin IS NOT NULL').all(), 'origin')
  );
  const plan = { apply: [], lost: [], pending: [], done: [], skewed: 0 };
  const ordered = _.sortBy(_.uniqBy(entries, 'id'), [
    'at',
    entry => entry.host,
    entry => counterOf(entry.id)
  ]);
  const newerHere = changesHere(db, hostName(config), ordered);
  _.each(ordered, entry => {
    if (new Date(entry.at) - now > skewMs) {
      plan.skewed += 1;
    }
    if (applied.has(entry.id) || (entry.kind !== 'match' && isFilledField(entry.field))) {
      plan.done.push(entry);
      return;
    }
    const supported =
      entry.kind === 'match' ||
      (['set', 'add', 'remove'].includes(entry.kind) && fields.has(entry.field));
    if (!supported) {
      plan.pending.push({ entry, reason: 'unsupported' });
      return;
    }
    const song = findSong(db, entry.song);
    if (!song) {
      plan.pending.push({ entry, reason: 'unknown-song' });
      return;
    }
    const newer = newerHere(song, entry);
    if (newer) {
      plan.lost.push({ entry, song, newer });
      return;
    }
    plan.apply.push({ entry, song });
  });
  return plan;
};

/**
 * The assignments (as musicman edit takes them) of one song's entries, in time order, and the entry
 * each change comes from: { assignments, origins } with origins keyed set:<field> or <field>:<value>.
 * Of an add and a remove of the same value, the later one counts.
 */
const songAssignments = entries => {
  const sets = {};
  const multi = {};
  const origins = {};
  _.each(entries, entry => {
    if (entry.kind === 'set') {
      sets[entry.field] = _.isNil(entry.value) ? '' : `${entry.value}`;
      origins[`set:${entry.field}`] = entry.id;
      return;
    }
    const value = `${entry.value}`;
    const key = _.toLower(value);
    multi[entry.field] = { ...(multi[entry.field] || {}), [key]: { value, kind: entry.kind } };
    origins[`${entry.field}:${key}`] = entry.id;
  });
  const assignments = {
    ...sets,
    ..._.mapValues(multi, values =>
      _.map(_.values(values), ({ value, kind }) => `${kind === 'add' ? '+' : '-'}${value}`)
    )
  };
  return { assignments, origins };
};

// the entry a recorded change of a song comes from, by songAssignments' origins
const originFor = origins => change =>
  change.kind === 'set'
    ? origins[`set:${change.field}`] || null
    : origins[`${change.field}:${_.toLower(`${change.value}`)}`] || null;

const matchColumns = ['status', 'track_id', 'source', 'reviewed_at', 'rejected'];

// puts a match decision (the JSON of a match entry, null for none) on a song's spotify_matches row
const applyMatch = (db, songId, decision) => {
  if (!decision) {
    db.prepare('DELETE FROM spotify_matches WHERE song_id = ?').run(songId);
    return;
  }
  const row = _.pick(JSON.parse(decision), matchColumns);
  db.prepare(
    `INSERT INTO spotify_matches (song_id, status, track_id, source, reviewed_at, rejected)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (song_id) DO UPDATE SET status = excluded.status, track_id = excluded.track_id,
       source = excluded.source, reviewed_at = excluded.reviewed_at, rejected = excluded.rejected,
       checked_at = datetime('now')`
  ).run(
    songId,
    row.status || 'pending',
    row.track_id || null,
    row.source || null,
    row.reviewed_at || null,
    _.isNil(row.rejected) ? null : `${row.rejected}`
  );
};

// runs fn, turning what it throws into the Error it returns
const errorOf = fn => {
  try {
    return fn();
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return new Error(
        `not found: ${err.path || 'the file'} (musicman db --update finds where it went)`
      );
    }
    return err instanceof Error ? err : new Error(`${err}`);
  }
};

/**
 * Applies a plan (planPull): each song's tag entries in one write through writeSong(file, assignments)
 * (musicman edit's write, synchronous, returning an Error or nothing), its match entries on its spotify_matches row,
 * with the changes recorded as coming from those entries; then the pending table holds plan.pending
 * (tried now) and the entries that failed (reason failed, tried again at the next pull), and loses the
 * entries applied, lost or done. A write that fails or throws (a file moved since the database last saw
 * it) fails that song's entries alone; an Error marked written (the tags written, an odd frame not kept)
 * counts as applied. Resolves to { files, failed: [{ file, error }], applied }, files the absolute paths
 * written.
 */
const applyPull = async ({ db, config, plan, writeSong, now = new Date() }) => {
  const baseDirectory = path.resolve(_.get(config, 'mpd.baseDirectory', '/'));
  const files = [];
  const failed = [];
  const failedEntries = [];
  let applied = 0;
  const bySong = _.groupBy(plan.apply, ({ song }) => song.id);
  for (const items of _.values(bySong)) {
    const { song } = items[0];
    const entries = _.map(items, 'entry');
    const [matches, tags] = _.partition(entries, { kind: 'match' });
    const file = path.join(baseDirectory, song.path);
    _.each(matches, entry => {
      const error = errorOf(() =>
        withOrigin(entry.id, () =>
          journaledMatch(db, song.id, () => applyMatch(db, song.id, entry.value))
        )
      );
      if (error instanceof Error) {
        failed.push({ file, error: `Spotify match: ${error.message}` });
        failedEntries.push(entry);
      } else {
        applied += 1;
      }
    });
    if (tags.length > 0) {
      const { assignments, origins } = songAssignments(tags);
      // writeSong is synchronous, so the origin holds for the whole write
      const error = errorOf(() =>
        withOrigin(originFor(origins), () => writeSong(file, assignments))
      );
      if (error instanceof Error && !error.written) {
        failed.push({ file, error: error.message });
        failedEntries.push(...tags);
      } else {
        files.push(file);
        applied += tags.length;
      }
    }
  }
  const at = now.toISOString();
  const keep = db.prepare(
    `INSERT INTO host_sync_pending (entry_id, host, at, entry, reason, added_at, tried_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (entry_id) DO UPDATE SET entry = excluded.entry, reason = excluded.reason,
       tried_at = excluded.tried_at`
  );
  _.each(
    [...plan.pending, ..._.map(failedEntries, entry => ({ entry, reason: 'failed' }))],
    ({ entry, reason }) =>
      keep.run(entry.id, entry.host, entry.at, JSON.stringify(entry), reason, at, at)
  );
  const kept = new Set(_.map(failedEntries, 'id'));
  const drop = db.prepare('DELETE FROM host_sync_pending WHERE entry_id = ?');
  _.each([..._.map(plan.apply, 'entry'), ..._.map(plan.lost, 'entry'), ...plan.done], ({ id }) => {
    if (!kept.has(id)) {
      drop.run(id);
    }
  });
  return { files, failed, applied, waiting: failedEntries.length };
};

/**
 * Pulls: reads the new entries (readEntries) and the pending ones, plans them (planPull) and, unless
 * dryRun, applies them (applyPull) and moves hostSync.pulled on. Resolves to { read, plan, files,
 * failed, applied, positions }.
 */
const pullChanges = async ({
  db,
  store,
  config,
  host,
  writeSong,
  now = new Date(),
  dryRun = false
}) => {
  const { entries, positions } = await readEntries({ db, store, host });
  const fields = fieldsHash(config);
  const retryUnsupported = getMeta(db, fieldsKey) !== fields;
  const givenUp = dryRun
    ? 0
    : expirePending(db, { now, days: _.get(config, 'hostSync.pendingDays', defaultPendingDays) });
  const plan = planPull({
    db,
    config,
    entries: [...pendingEntries(db, { retryUnsupported }), ...entries],
    now
  });
  if (dryRun) {
    return {
      read: entries.length,
      plan,
      files: [],
      failed: [],
      applied: 0,
      positions,
      dryRun: true
    };
  }
  const result = await applyPull({ db, config, plan, writeSong, now });
  setMeta(db, pulledKey, positions);
  setMeta(db, fieldsKey, fields);
  setMeta(db, lastPullKey, {
    at: now.toISOString(),
    read: entries.length,
    applied: result.applied,
    lost: plan.lost.length,
    waiting: plan.pending.length + result.waiting
  });
  return { read: entries.length, plan, positions, givenUp, ...result };
};

const countPending = db =>
  _.fromPairs(
    _.map(
      db.prepare('SELECT reason, count(*) AS n FROM host_sync_pending GROUP BY reason').all(),
      ({ reason, n }) => [reason, n]
    )
  );

module.exports = {
  applyPull,
  countPending,
  expirePending,
  fieldsHash,
  forgetPending,
  listPending,
  pendingEntries,
  counterOf,
  findSong,
  lastPullKey,
  planPull,
  pullChanges,
  pulledKey,
  readEntries,
  songAssignments
};
