const _ = require('lodash');
const os = require('os');
const path = require('path');

const { mbidOrNull } = require('../metadata/musicbrainzIds.js');
const { parseMetadata } = require('../metadata/read.js');
const { trackIdName } = require('../spotify/fields.js');

/**
 * The change log: every change of a library field (a tag write) and of a Spotify match decision, by
 * field rather than by frame, with the song named by its audio hash (and its MusicBrainz and Spotify ids
 * as hints), so another computer can apply it to its own copy (docs/10-host-sync.md). Written by the
 * undo journal's choke points (journaledWrite, journaledMatch), never pruned with the undo history;
 * compactChanges drops the old entries of fields filled in by analyze and sync.
 *
 * Kinds: set (a single value field: value and previous, null for none), add and remove (one value of a
 * multi value field), match (the song's spotify_matches decision after the change, JSON, null when
 * cleared). origin is the id of another computer's entry this one applied (pulled, not pushed again).
 */

// this computer's name in the log: hostSync.name, else the hostname
const hostName = (config, hostname = os.hostname()) => _.get(config, 'hostSync.name') || hostname;

// the library fields a file's raw node-id3 tags hold, by name (rating included), values as strings
const fieldValues = (raw, config) =>
  _.mapValues(
    _.omitBy(_.omit(parseMetadata(raw || {}, config), ['duration', 'size']), _.isNil),
    value => (_.isArray(value) ? value.join(`${_.get(config, 'delimiter', ',')} `) : `${value}`)
  );

const splitValues = (text, delimiter) =>
  _.uniq(
    _.compact(_.map(`${_.isNil(text) ? '' : text}`.split(delimiter), item => `${item}`.trim()))
  );

/**
 * The changes between a file's fields before and after a write: [{ kind, field, value, previous }].
 * Multi value fields (library.tags multi) give one add or remove per value; others one set.
 */
const fieldChanges = (beforeRaw, afterRaw, config) => {
  const before = fieldValues(beforeRaw, config);
  const after = fieldValues(afterRaw, config);
  const delimiter = _.get(config, 'delimiter', ',');
  const multi = new Set(_.map(_.filter(_.get(config, 'library.tags', []), 'multi'), 'name'));
  return _.flatMap(_.sortBy(_.union(_.keys(before), _.keys(after))), field => {
    if (multi.has(field)) {
      const was = splitValues(before[field], delimiter);
      const now = splitValues(after[field], delimiter);
      return [
        ..._.map(_.difference(now, was), value => ({ kind: 'add', field, value, previous: null })),
        ..._.map(_.difference(was, now), value => ({
          kind: 'remove',
          field,
          value,
          previous: null
        }))
      ];
    }
    const value = _.has(after, field) ? after[field] : null;
    const previous = _.has(before, field) ? before[field] : null;
    return value === previous ? [] : [{ kind: 'set', field, value, previous }];
  });
};

/**
 * What names a song in the log, from its database row (by path relative to the music directory, or by
 * id): { hash, mbid, spotify, path }; the path alone for a file the database does not hold yet.
 */
const songIdentity = (db, { relativePath = null, songId = null }) => {
  const row = db
    .prepare(
      `SELECT s.path, s.audio_hash, s.mb_track_id,
         (SELECT value FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = ?) AS spotify
       FROM songs s WHERE ${songId ? 's.id = ?' : 's.path = ?'}`
    )
    .get(`TXXX.${trackIdName}`, songId || relativePath);
  return row
    ? {
        hash: row.audio_hash,
        mbid: mbidOrNull(row.mb_track_id),
        spotify: row.spotify,
        path: row.path
      }
    : { hash: null, mbid: null, spotify: null, path: relativePath };
};

// the path of a file relative to the music directory
const libraryPath = (config, file) =>
  path.relative(path.resolve(_.get(config, 'mpd.baseDirectory', '/')), path.resolve(file));

/**
 * Appends entries for one song to the log: { kind, field, value, previous } each, with the song's
 * identity, this computer, the time, and the run. origin marks entries that apply another computer's.
 */
const recordChanges = (
  db,
  { config, song, entries, runId = null, origin = null, now = new Date() }
) => {
  if (entries.length === 0) {
    return 0;
  }
  const insert = db.prepare(
    `INSERT INTO changes (at, host, song_hash, song_mbid, song_spotify, song_path, kind, field, value,
       previous, run_id, origin)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const at = now.toISOString();
  const host = hostName(config);
  entries.forEach(({ kind, field = null, value = null, previous = null }) =>
    insert.run(
      at,
      host,
      song.hash,
      song.mbid,
      song.spotify,
      song.path,
      kind,
      field,
      value,
      previous,
      runId,
      origin
    )
  );
  return entries.length;
};

/**
 * Logs a song db --update added (songId) as an add-song entry, for host sync to send its audio to the other
 * hosts (docs/10-host-sync.md): only on a computer started for host sync, and only once per audio hash, so a
 * song another host sent (logged with its origin before its import) or one put back is not sent again.
 * Returns whether it was logged.
 */
const announceSong = (db, { config, songId, now = new Date() }) => {
  const started = db.prepare("SELECT 1 FROM meta WHERE key = 'hostSync.init'").get();
  const song = songIdentity(db, { songId });
  if (!started || !song.hash) {
    return false;
  }
  const known = db
    .prepare("SELECT 1 FROM changes WHERE kind = 'add-song' AND song_hash = ?")
    .get(song.hash);
  if (known) {
    return false;
  }
  return recordChanges(db, { config, song, entries: [{ kind: 'add-song' }], now }) > 0;
};

// a spotify_matches row as the log keeps it: the decision, not when it was looked up
const matchDecision = row =>
  row
    ? JSON.stringify(_.pick(row, ['status', 'track_id', 'source', 'reviewed_at', 'rejected']))
    : null;

// fields analyze, sync and the lookups fill in, not edited by hand: their values are in the tags as well
const filledPrefixes = ['es_', 'sp_', 'mx_', 'rb_'];
const filledNames = ['key', 'bpm', 'gain', 'video_url'];
const isFilledField = field =>
  _.some(filledPrefixes, prefix => `${field || ''}`.startsWith(prefix)) ||
  filledNames.includes(field);

// isFilledField as an SQL condition on a changes row (a row without a field, a match, is none)
const filledFieldSql = `(${[
  ..._.map(
    filledPrefixes,
    prefix => `coalesce(field, '') LIKE '${prefix.replace('_', '\\_')}%' ESCAPE '\\'`
  ),
  `coalesce(field, '') IN (${_.map(filledNames, name => `'${name}'`).join(', ')})`
].join(' OR ')})`;

const defaultChangeDays = 14;

/**
 * Removes the entries of filled-in fields (isFilledField) older than days, resolving to how many. Their
 * values stay in the tags and song_tags; only their history goes. Entries of fields edited by hand and
 * match decisions are kept whole.
 */
const compactChanges = (
  db,
  { days = defaultChangeDays, now = new Date(), dryRun = false } = {}
) => {
  const before = new Date(now.getTime() - days * 86400000).toISOString();
  const like = _.map(filledPrefixes, () => "field LIKE ? ESCAPE '\\'");
  const where = `WHERE at < ? AND (${like.join(' OR ')}
         OR field IN (${_.map(filledNames, () => '?').join(', ')}))`;
  const values = [
    before,
    ..._.map(filledPrefixes, prefix => `${prefix.replace('_', '\\_')}%`),
    ...filledNames
  ];
  // dryRun counts what would go
  if (dryRun) {
    return Number(db.prepare(`SELECT count(*) AS n FROM changes ${where}`).get(...values).n);
  }
  const { changes } = db.prepare(`DELETE FROM changes ${where}`).run(...values);
  return Number(changes);
};

module.exports = {
  announceSong,
  compactChanges,
  defaultChangeDays,
  filledFieldSql,
  isFilledField,
  fieldChanges,
  fieldValues,
  hostName,
  libraryPath,
  matchDecision,
  recordChanges,
  songIdentity
};
