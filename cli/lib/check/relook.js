const _ = require('lodash');

const { parseValue } = require('../history/journal.js');
const { isIdDescription, isMbid, lookUpIds, repairIds } = require('../metadata/musicbrainzIds.js');

/**
 * The MusicBrainz fields a past check --fix took out of files (its tag_changes hold every value before),
 * asked of MusicBrainz again: 1.156.0 counted a busy MusicBrainz as "nothing linked", so some Spotify ids
 * were removed where MusicBrainz links a real id. Only the MusicBrainz ids found are written back, and only
 * into fields the file has no value in now.
 */

const isMusicBrainzFrame = frame =>
  frame === 'UFID' || isIdDescription(frame.replace(/^TXXX\./, ''));

/**
 * The removed MusicBrainz fields of the runs, by file: [{ file, raw }], raw the fields as they were (node-id3
 * raw tags: TXXX entries, UFID frames). A file's value from its first run is taken.
 */
const removedIds = (db, runIds) => {
  const rows = db
    .prepare(
      `SELECT run_id, path, frame, before FROM tag_changes
       WHERE run_id IN (${_.map(runIds, () => '?').join(', ')}) AND before IS NOT NULL
       ORDER BY run_id, id`
    )
    .all(...runIds);
  const byFile = _.groupBy(
    _.filter(rows, ({ frame }) => isMusicBrainzFrame(frame)),
    'path'
  );
  return _.map(byFile, (changes, file) => {
    const raw = {};
    _.each(_.uniqBy(changes, 'frame'), ({ frame, before }) => {
      const value = [].concat(parseValue(before) || []);
      const key = frame === 'UFID' ? 'UFID' : 'TXXX';
      raw[key] = [...(raw[key] || []), ...value];
    });
    return { file, raw };
  });
};

const hasUfid = raw =>
  _.some([].concat(raw.UFID || []), frame => /musicbrainz/i.test(frame.ownerIdentifier || ''));
const txxxNames = raw =>
  new Set(_.map([].concat(raw.TXXX || []), ({ description }) => _.toLower(description)));

/**
 * For each removed file, what MusicBrainz links now: { file, TXXX: [entries], UFID: [frames], found } with
 * the fields the file lacks today (readRaw: its raw tags now), or null when there is nothing to write.
 * lookup is a spotifyLookup.
 */
const relookFile = async ({ file, raw }, { readRaw, lookup }) => {
  const found = await lookUpIds(raw, lookup);
  const repaired = repairIds(raw, found).raw;
  const now = readRaw(file) || {};
  const names = txxxNames(now);
  const txxx = _.filter(
    [].concat(repaired.TXXX || []),
    ({ description, value }) =>
      !names.has(_.toLower(description)) && _.every(`${value}`.split('/'), isMbid)
  );
  const ufid = hasUfid(now)
    ? []
    : _.filter([].concat(repaired.UFID || []), frame => isMbid(`${frame.identifier}`));
  return txxx.length + ufid.length > 0 ? { file, TXXX: txxx, UFID: ufid } : null;
};

// the raw tags of a file with the found fields added (rewriteTags' change)
const withFound =
  ({ TXXX, UFID }) =>
  raw => ({
    ...raw,
    ...(TXXX.length > 0 ? { TXXX: [...[].concat(raw.TXXX || []), ...TXXX] } : {}),
    ...(UFID.length > 0 ? { UFID: [...[].concat(raw.UFID || []), ...UFID] } : {})
  });

module.exports = { relookFile, removedIds, withFound };
