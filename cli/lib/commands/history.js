const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;

const {
  assignedFields,
  getFilteredFiles,
  saveMetadata,
  updateLibraryFiles
} = require('./common.js');
const { openLibrary } = require('../db/index.js');
const { libraryPath, songIdentity } = require('../history/changes.js');
const { describeChange, putBackAssignment, songChanges } = require('../history/songHistory.js');
const { libraryChanges, parseSince } = require('../history/libraryChanges.js');
const { emitFormatted } = require('../output/emit.js');
const { outputFormat } = require('../output/formats.js');
const logger = require('../utils/logger.js');

const dim = text => chalk.hex('#777788')(text);

// the time of a change in local time, to the minute
const localTime = at => {
  const date = new Date(at);
  const pad = n => `${n}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
};

const changeLine = change =>
  [
    dim(`#${change.id}`.padStart(8)),
    localTime(change.at),
    describeChange(change),
    dim(
      [change.runId && `run ${change.runId}`, change.origin && `from ${change.host}`]
        .filter(Boolean)
        .join(', ')
    )
  ]
    .filter(Boolean)
    .join('  ');

// writes the change's previous value back to the file, as edit does; the write is a change of its own
const putBack = async ({ file, change, config }) => {
  const assignments = putBackAssignment(change);
  const current = await getFilteredFiles({ options: {}, config }, [file]);
  const failed = saveMetadata(_.map(current, assignedFields(assignments)), config);
  if (failed.length > 0) {
    throw failed[0].error;
  }
  await updateLibraryFiles({ files: [file], options: {}, config });
  return assignments;
};

const libraryLine = change =>
  [
    dim(`#${change.id}`.padStart(8)),
    localTime(change.at),
    describeChange(change),
    chalk.hex('#5599BB')(change.path || '(unknown)'),
    dim(change.origin ? `from ${change.host}` : '')
  ]
    .filter(Boolean)
    .join('  ');

/**
 * history --since PERIOD [TARGET] [FILTER ...] [--field FIELDS]: the changes across the library in the
 * period, of the songs under the target and matching the filters when given (find, the search's).
 */
const sinceHistory = async ({ target, options, config, open, find, write }) => {
  const switches = options.switches || {};
  const terms = options.terms || [];
  const since = parseSince(switches.since);
  const scoped = terms.length > 0 || options.targetGiven;
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const found = scoped
    ? await find({ terms, target: options.targetGiven ? target : undefined, config })
    : null;
  const db = open(config);
  let changes;
  try {
    let songs = null;
    if (found) {
      const paths = new Set(_.map(found, ([file]) => path.relative(baseDirectory, file)));
      const hash = db.prepare('SELECT audio_hash FROM songs WHERE path = ?');
      const hashes = new Set(
        _.compact(_.map([...paths], songPath => _.get(hash.get(songPath), 'audio_hash')))
      );
      songs = { paths, hashes };
    }
    changes = libraryChanges(db, { since, fields: switches.field || [], songs });
  } finally {
    db.close();
  }
  if (outputFormat(switches) !== 'default') {
    emitFormatted({
      switches,
      config,
      title: `musicman history --since ${switches.since}`,
      records: changes,
      columns: ['id', 'at', 'path', 'kind', 'field', 'previous', 'value', 'runId', 'host'],
      oneline: change => `${change.id}\t${libraryLine(change)}`,
      write
    });
    return { changes };
  }
  const from = localTime(since.toISOString());
  if (changes.length === 0) {
    logger.info(`No changes since ${from}`);
    return { changes };
  }
  write(`${_.map(changes, libraryLine).join('\n')}\n`);
  logger.info(
    `${changes.length} changes to ${_.uniqBy(changes, change => change.hash || change.path).length} songs since ${from}`
  );
  return { changes };
};

/**
 * history FILE: the song's changes from the change log, oldest first (rating, tags, match decisions),
 * also those undo no longer keeps; --put-back ID writes one change's previous value back.
 */
const historyCommand = async ({
  target,
  options,
  config,
  open = openLibrary,
  find = (...args) => require('./search.js').findSongs(...args),
  write = text => process.stdout.write(text)
}) => {
  const switches = _.get(options, 'switches', {});
  const fail = message => {
    logger.error(message);
    process.exitCode = 1;
    return { changes: null };
  };
  if (switches.since) {
    if (switches.putBack) {
      return fail('--put-back takes a change of one song: history FILE --put-back ID');
    }
    if (open === openLibrary && !fs.existsSync(config.db.path)) {
      return fail(`No library database at ${config.db.path}, run: musicman db --update`);
    }
    return sinceHistory({ target, options, config, open, find, write });
  }
  if (switches.field || (options.terms || []).length > 0) {
    return fail('Filters and --field go with --since: musicman history --since 7d FILTER ...');
  }
  const file = target && path.resolve(target);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return fail(`musicman history needs a song file: ${target || 'none given'}`);
  }
  if (open === openLibrary && !fs.existsSync(config.db.path)) {
    return fail(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  const db = open(config);
  let changes;
  try {
    changes = songChanges(db, songIdentity(db, { relativePath: libraryPath(config, file) }));
  } finally {
    db.close();
  }

  if (switches.putBack) {
    const change = _.find(changes, { id: Number(switches.putBack) });
    if (!change) {
      return fail(
        `Change ${switches.putBack} is not one of this song's, see musicman history ${target}`
      );
    }
    if (switches.dryRun) {
      const assignments = putBackAssignment(change);
      logger.info(
        `Would put back #${change.id}: ${describeChange(change)} (would write ${JSON.stringify(assignments)})`
      );
      return { changes, putBack: { id: change.id, assignments, dryRun: true } };
    }
    try {
      const assignments = await putBack({ file, change, config });
      logger.info(
        `Put back #${change.id}: ${describeChange(change)} (wrote ${JSON.stringify(assignments)})`
      );
      return { changes, putBack: { id: change.id, assignments } };
    } catch (err) {
      return fail(err.message);
    }
  }

  if (outputFormat(switches) !== 'default') {
    emitFormatted({
      switches,
      config,
      title: `musicman history ${target}`,
      records: changes,
      columns: ['id', 'at', 'kind', 'field', 'previous', 'value', 'runId', 'host'],
      oneline: change => `${change.id}\t${changeLine(change)}`,
      write
    });
    return { changes };
  }
  if (changes.length === 0) {
    logger.info(`No changes recorded for ${target}`);
    return { changes };
  }
  write(`${_.map(changes, changeLine).join('\n')}\n`);
  return { changes };
};

module.exports = {
  name: 'history',
  switches: ['put-back', 'format', 'dry-run', 'since', 'field'],
  completes: ['paths', 'filters'],
  func: historyCommand,
  archive: switches => Boolean(switches.putBack)
};
