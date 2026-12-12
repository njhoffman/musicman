const _ = require('lodash');

const { isFilledField } = require('./changes.js');

const units = {
  h: 3600000,
  d: 86400000,
  w: 7 * 86400000,
  m: 30 * 86400000,
  y: 365 * 86400000
};
const unitNames = {
  h: ['h', 'hour', 'hours'],
  d: ['d', 'day', 'days'],
  w: ['w', 'week', 'weeks'],
  m: ['m', 'mo', 'month', 'months'],
  y: ['y', 'year', 'years']
};

/**
 * The start of a period as a Date: a count and a unit back from now (12h, 7d, 2w, 3m for months, 1y; the
 * unit also written out, 7 days) or a date (2026-12-01, local midnight). Throws for anything else.
 */
const parseSince = (text, now = new Date()) => {
  const given = _.trim(text);
  const dated = /^(\d{4})-(\d{2})-(\d{2})$/.exec(given);
  if (dated) {
    const date = new Date(Number(dated[1]), Number(dated[2]) - 1, Number(dated[3]));
    if (!Number.isNaN(date.getTime()) && date.getDate() === Number(dated[3])) {
      return date;
    }
  }
  const counted = /^(\d+)\s*([a-z]+)$/i.exec(given);
  const unit = counted && _.findKey(unitNames, names => names.includes(_.toLower(counted[2])));
  if (!unit) {
    throw new Error(
      `--since takes a period like 12h, 7d, 2w, 3m (months) or a date like 2026-12-01, not '${text}'`
    );
  }
  return new Date(now.getTime() - Number(counted[1]) * units[unit]);
};

/**
 * The changes of the change log since a Date, oldest first, with the song's path as it was then: fields
 * (names) keeps those of these fields only; without them the filled-in fields (analysis, Spotify,
 * Musixmatch values) are left out. songs ({ paths, hashes }) keeps those of these songs only.
 */
const libraryChanges = (db, { since, fields = [], songs = null }) => {
  const rows = db
    .prepare(
      `SELECT id, at, host, kind, field, value, previous, run_id AS runId, origin,
         song_path AS path, song_hash AS hash
       FROM changes WHERE at >= ? ORDER BY id`
    )
    .all(since.toISOString());
  const wanted = new Set(fields);
  return _.filter(
    _.map(rows, row => ({ ...row })),
    change =>
      (wanted.size > 0 ? wanted.has(change.field) : !isFilledField(change.field)) &&
      (!songs ||
        songs.paths.has(change.path) ||
        Boolean(change.hash && songs.hashes.has(change.hash)))
  );
};

module.exports = { libraryChanges, parseSince };
