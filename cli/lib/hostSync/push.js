const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { getMeta, setMeta } = require('../db/database.js');
const { filledFieldSql, songIdentity } = require('../history/changes.js');
const { mbidOrNull } = require('../metadata/musicbrainzIds.js');

/**
 * Host sync, the pushing half (docs/10-host-sync.md): this computer's changes (the changes table, its
 * own rows, origin null) go to the shared bucket as batches of JSON lines under log/<host>/, and
 * hosts/<host>.json says how far it has pushed. Nothing in the bucket is rewritten but that file, so two
 * hosts never overwrite each other. --init starts a host: what it changed before is not pushed (the other
 * host starts from a copy of the same database).
 */

// meta keys: when this host was started for host sync, and its last push
const initKey = 'hostSync.init';
const lastPushKey = 'hostSync.lastPush';

// entries per batch object
const defaultBatchSize = 1000;

const padded = id => String(id).padStart(9, '0');

// the id of an entry in the log: the host and its own counter, so entries never collide
const entryId = (host, id) => `${host}-${padded(id)}`;

// a changes row as its log entry (the song by its audio hash, the MusicBrainz and Spotify ids as hints)
const entryOf = (row, host) =>
  _.omitBy(
    {
      id: entryId(host, row.id),
      host,
      at: row.at,
      song: _.omitBy(
        // changes recorded before 1.156.0 can hold a Spotify id as the MusicBrainz id
        {
          hash: row.song_hash,
          mbid: mbidOrNull(row.song_mbid),
          spotify: row.song_spotify,
          // the path, relative to the music directory, only for a song known by nothing else
          path: row.song_hash || row.song_mbid || row.song_spotify ? null : row.song_path
        },
        _.isNil
      ),
      kind: row.kind,
      field: row.field,
      // an add-song entry's value is the bucket key of its audio
      ...(row.kind === 'add-song' ? { object: row.value } : { value: row.value }),
      previous: row.previous
    },
    _.isUndefined
  );

// where a song's audio is kept in the bucket: by its audio hash, written once
const audioKey = (hash, file) =>
  `audio/${hash.slice(0, 2)}/${hash}${path.extname(file || '').toLowerCase() || '.mp3'}`;

/**
 * Sends the audio of the add-song rows among rows (songs added here) to the bucket, unless it is there
 * already, and keeps its key as the row's value. A song gone from here since it was added has nothing to
 * send: its row is left out (returned in gone). Returns { rows, uploaded, gone }.
 */
const sendAudio = async ({ db, store, baseDirectory, rows }) => {
  const kept = [];
  const gone = [];
  let uploaded = 0;
  const setKey = db.prepare('UPDATE changes SET value = ? WHERE id = ?');
  for (const row of rows) {
    if (row.kind !== 'add-song') {
      kept.push(row);
      continue;
    }
    const song = row.song_hash
      ? db.prepare('SELECT path FROM songs WHERE audio_hash = ?').get(row.song_hash)
      : null;
    const file = song ? path.join(baseDirectory, song.path) : null;
    if (!file || !fs.existsSync(file)) {
      gone.push(row);
      continue;
    }
    const key = audioKey(row.song_hash, file);
    if (!(await store.has(key))) {
      await store.putBytes(key, fs.readFileSync(file));
      uploaded += 1;
    }
    setKey.run(key, row.id);
    kept.push({ ...row, value: key });
  }
  return { rows: kept, uploaded, gone };
};

// the key of a batch: named by its first entry, so the same batch pushed again lands on the same key
const batchKey = (host, firstId) => `log/${host}/${padded(firstId)}.jsonl`;
const hostKey = host => `hosts/${host}.json`;

// the changes this host made that wait to go: not those of the fields analyze and the lookups fill in
// (isFilledField), which each host fills for itself (docs/10-host-sync.md)
const unpushed = `origin IS NULL AND pushed_at IS NULL AND NOT ${filledFieldSql}`;

const unpushedRows = (db, limit) =>
  db.prepare(`SELECT * FROM changes WHERE ${unpushed} ORDER BY id LIMIT ?`).all(limit);

const countUnpushed = db =>
  db.prepare(`SELECT count(*) AS n FROM changes WHERE ${unpushed}`).get().n;

// a row recorded before the song had an audio hash (rated before db --update hashed it) named by what
// the database knows of it now, so the other host can find it
const withIdentity = (db, row) => {
  if (row.song_hash || !row.song_path) {
    return row;
  }
  const known = songIdentity(db, { relativePath: row.song_path });
  return {
    ...row,
    song_hash: known.hash,
    song_mbid: row.song_mbid || known.mbid,
    song_spotify: row.song_spotify || known.spotify
  };
};

const lastChangeId = db => db.prepare('SELECT max(id) AS id FROM changes').get().id || 0;

// what hosts/<host>.json holds: who it is, its build, how far it pushed
const hostRecord = (db, { host, version, now }) => ({
  host,
  build: version || null,
  init: getMeta(db, initKey),
  lastPush: getMeta(db, lastPushKey),
  // how far it has read each other host's log (pull.js)
  pulled: getMeta(db, 'hostSync.pulled') || {},
  updatedAt: now.toISOString()
});

const writeHost = (store, db, options) =>
  store.put(hostKey(options.host), `${JSON.stringify(hostRecord(db, options), null, 2)}\n`);

/**
 * Starts this host for host sync: its changes so far are marked pushed without being sent, and
 * hosts/<host>.json is written. Refuses a second time for the same name, and when the bucket already has
 * a log of this host's name (another computer of the same name). A database copied from another host
 * (minerva's first copy of charon's) carries that host's start: it is replaced. Resolves to
 * { host, skipped, copiedFrom }.
 */
const initHost = async ({ db, store, host, version, now = new Date(), dryRun = false }) => {
  const started = getMeta(db, initKey);
  if (started && started.host === host) {
    throw new Error(`This computer started host sync as ${host} on ${started.at}`);
  }
  if ((await store.list(`log/${host}/`)).length > 0) {
    throw new Error(
      `The bucket already holds changes of a host named ${host}: set hostSync.name to another name`
    );
  }
  const skipped = countUnpushed(db);
  const copiedFrom = started ? started.host : null;
  if (dryRun) {
    return { host, skipped, copiedFrom, dryRun: true };
  }
  const at = now.toISOString();
  db.prepare('UPDATE changes SET pushed_at = ? WHERE origin IS NULL AND pushed_at IS NULL').run(at);
  setMeta(db, initKey, { host, at, skipped, throughId: lastChangeId(db) });
  setMeta(db, lastPushKey, null);
  if (copiedFrom) {
    // what the other host waited to apply, and its last pull, are not this host's
    db.prepare('DELETE FROM host_sync_pending').run();
    setMeta(db, 'hostSync.lastPull', null);
  }
  await writeHost(store, db, { host, version, now });
  return { host, skipped, copiedFrom };
};

const requireInit = (db, host) => {
  const started = getMeta(db, initKey);
  if (!started) {
    throw new Error('Host sync is not started on this computer: musicman sync --hosts --init');
  }
  if (started.host !== host) {
    throw new Error(
      `This database started host sync as ${started.host}, not ${host}: set hostSync.name back, or on a copy of another host's database, musicman sync --hosts --init`
    );
  }
  return started;
};

/**
 * Pushes the changes made here since the last push, in batches of batchSize, each marked pushed once
 * its object is written (a failure leaves the rest for the next push), then hosts/<host>.json.
 * Resolves to { entries, batches, keys }; a dry run sends nothing and counts what it would send.
 */
const pushChanges = async ({
  db,
  store,
  host,
  version,
  baseDirectory = '/',
  now = new Date(),
  batchSize = defaultBatchSize,
  dryRun = false
}) => {
  requireInit(db, host);
  if (dryRun) {
    const entries = countUnpushed(db);
    const songs = db
      .prepare(`SELECT count(*) AS n FROM changes WHERE ${unpushed} AND kind = 'add-song'`)
      .get().n;
    return {
      entries,
      songs,
      batches: Math.ceil(entries / batchSize),
      keys: [],
      dryRun: true
    };
  }
  const at = now.toISOString();
  const mark = db.prepare('UPDATE changes SET pushed_at = ? WHERE id >= ? AND id <= ?');
  const keys = [];
  let entries = 0;
  let songs = 0;
  for (;;) {
    const rows = unpushedRows(db, batchSize);
    if (rows.length === 0) {
      break;
    }
    // the audio first, so an entry never names audio the bucket lacks
    const sent = await sendAudio({ db, store, baseDirectory, rows });
    songs += _.filter(sent.rows, { kind: 'add-song' }).length;
    const key = batchKey(host, rows[0].id);
    if (sent.rows.length > 0) {
      await store.put(
        key,
        `${_.map(sent.rows, row => JSON.stringify(entryOf(withIdentity(db, row), host))).join('\n')}\n`
      );
      keys.push(key);
    }
    mark.run(at, rows[0].id, _.last(rows).id);
    entries += sent.rows.length;
  }
  if (keys.length > 0) {
    setMeta(db, lastPushKey, {
      at,
      entries,
      batches: keys.length,
      throughId: entryId(host, lastChangeId(db))
    });
  }
  await writeHost(store, db, { host, version, now });
  return { entries, songs, batches: keys.length, keys };
};

/**
 * What host sync knows: this host's start and last push and what waits to go, and each host in the
 * bucket (its hosts/<host>.json and how many batches its log holds). Resolves to
 * { host, init, lastPush, unpushed, hosts: [{ host, build, lastPush, updatedAt, batches }] }.
 */
const hostStatus = async ({ db, store, host }) => {
  const hostKeys = await store.list('hosts/');
  const hosts = await Promise.all(
    _.map(hostKeys, async key => {
      const name = key.replace(/^hosts\//, '').replace(/\.json$/, '');
      const record = JSON.parse((await store.get(key)) || '{}');
      const batches = (await store.list(`log/${name}/`)).length;
      return { host: name, ..._.pick(record, ['build', 'lastPush', 'updatedAt']), batches };
    })
  );
  return {
    host,
    init: getMeta(db, initKey),
    lastPush: getMeta(db, lastPushKey),
    unpushed: countUnpushed(db),
    hosts
  };
};

module.exports = {
  audioKey,
  batchKey,
  defaultBatchSize,
  entryOf,
  hostKey,
  hostStatus,
  initHost,
  initKey,
  lastPushKey,
  pushChanges,
  requireInit
};
