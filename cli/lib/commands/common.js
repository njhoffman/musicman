const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const logger = require('../utils/logger.js');
const { openLibrary, readStoredMetadata, updateDatabase } = require('../db/index.js');
const { getFiles } = require('../utils/files.js');
const { sortReady } = require('../beets/sort.js');
const {
  getMetadata,
  getMetadataFull,
  parseMetadata,
  writeFiles,
  filterFiles,
  mergeAssignments
} = require('../metadata.js');

/**
 * Writes the fields of [file, fields] pairs to their files. Returns the writes that failed, as
 * { file, error } each.
 */
const saveMetadata = (files, config) =>
  _.compact(
    _.map(writeFiles(config)(files), (result, index) =>
      result instanceof Error ? { file: files[index][0], error: result } : null
    )
  );

const assignMetadata =
  assignments =>
  ([file, meta]) => [file, mergeAssignments(meta, assignments)];

// [file, the fields assignments change] of [file, metadata], the other fields left as the file has them
const assignedFields = assignments => song => {
  const [file, meta] = assignMetadata(assignments)(song);
  return [file, _.pick(meta, _.keys(assignments))];
};

// [file, parsed metadata], with raw id3 frames appended as a third element when withRaw is set
const readFileMetadata = (files, fullMetadata) =>
  fullMetadata ? getMetadataFull(files) : getMetadata(files);

// why the library database cannot be used for files, with whether to warn about it; null when it can
const databaseUnavailable = (files, { options = {}, config = {} }) => {
  if (_.get(options, 'switches.files') || _.isEmpty(files)) {
    return { warn: false };
  }
  const dbPath = _.get(config, 'db.path');
  if (!dbPath) {
    return { warn: false };
  }
  if (!fs.existsSync(dbPath)) {
    return { warn: true, reason: `no library database at ${dbPath} (run db --update)` };
  }
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  if (_.some(files, file => path.relative(baseDirectory, path.resolve(file)).startsWith('..'))) {
    return { warn: true, reason: `target is outside mpd.baseDirectory ${baseDirectory}` };
  }
  return null;
};

const openLibraryOrExplain = config => {
  try {
    return openLibrary(config);
  } catch (err) {
    (err.details || []).forEach(detail => logger.error(`  - ${detail}`));
    throw err;
  }
};

/**
 * [file, rawTags] for files, from the library database when it can be used, otherwise from the files.
 * Files missing from the database or changed since the last db --update are read from disk.
 */
const readMetadata = async ({ files, options, config, fullMetadata, prefilter }) => {
  const unavailable = databaseUnavailable(files, { options, config });
  if (unavailable) {
    if (unavailable.warn) {
      logger.warn(`Reading files directly: ${unavailable.reason}`);
    }
    return readFileMetadata(files, fullMetadata);
  }

  const db = openLibraryOrExplain(config);
  let result;
  try {
    result = readStoredMetadata(db, { config, files, onlyPaths: prefilter ? prefilter(db) : null });
  } finally {
    db.close();
  }
  const { stored, stale } = result;
  if (stale.length > 0) {
    logger.info(`${stale.length} files changed since the last db --update, reading them directly`);
  }
  const fromFiles = stale.length > 0 ? await readFileMetadata(stale, fullMetadata) : [];
  const byFile = new Map(
    _.map(stored, ([file, rawTags]) => [
      file,
      fullMetadata ? rawTags : _.omit(rawTags, ['duration', 'size'])
    ]).concat(fromFiles)
  );
  // files skipped by the prefilter are not returned
  return _.filter(
    _.map(files, file => [file, byFile.get(file)]),
    ([, rawTags]) => rawTags
  );
};

// update the library database rows for files that were just written, when the database is in use
const updateLibraryFiles = async ({ files, options, config }) => {
  if (databaseUnavailable(files, { options, config })) {
    return null;
  }
  const db = openLibraryOrExplain(config);
  try {
    return await updateDatabase(db, { config, files, record: false });
  } finally {
    db.close();
  }
};

/**
 * Has beets move the files among files that a change just made ready to leave the unsorted folder (a
 * rating and a grouping, or the grouping hint of a download), as edit and the menu do after writing.
 * Each move is logged; resolves to sortReady's results, [] when nothing moved or there is no database.
 */
const sortEditedFiles = async ({ files, regrouped = [], options, config, sort = sortReady }) => {
  if (databaseUnavailable(files, { options, config })) {
    return [];
  }
  const db = openLibraryOrExplain(config);
  try {
    const results = await sort({ db, config, files, regrouped });
    _.each(results, ({ from, to, grouping, status, error }) =>
      status === 'sorted'
        ? logger.info(`sorted ${from} -> ${to || `its ${grouping} folder`}`)
        : logger.warn(`could not sort ${from}: ${error}`)
    );
    return results;
  } finally {
    db.close();
  }
};

const parseFileMetadata = (filesMetadata, config, withRaw = false) =>
  _.map(filesMetadata, ([file, metadata]) =>
    withRaw
      ? [file, parseMetadata(metadata, config), metadata]
      : [file, parseMetadata(metadata, config)]
  );

const getFilteredFiles = async (
  { target, options = {}, config = {}, fullMetadata = false, withRaw = false, prefilter },
  fileList
) => {
  const { switches: { recursive = config.recursive } = {}, filters } = options;

  const files = fileList || getFiles(target, { ext: 'mp3', recursive });

  // files given explicitly (e.g. re-reading after a write) are always read from disk
  const metadataFiles = fileList
    ? await readFileMetadata(files, fullMetadata)
    : await readMetadata({ files, options, config, fullMetadata, prefilter });

  // logger.debug(`Parsing metadata for ${metadataFiles.length} files`);
  const parsedFiles = parseFileMetadata(metadataFiles, config, withRaw);
  return filters ? _.filter(parsedFiles, filterFiles(filters)) : parsedFiles;
};

/**
 * Options for scanning a command's target: without a target argument (the target is the command's
 * default, the whole library) the scan is recursive unless --norecursive was given.
 */
const libraryScanOptions = options => {
  const recursive = _.get(
    options,
    'switches.recursive',
    _.get(options, 'targetGiven') === false ? true : undefined
  );
  return { ...options, switches: { ..._.get(options, 'switches'), recursive } };
};

// a command function whose errors are reported as one line with exit code 1, like the parser's, instead
// of a stack trace; callers that handle errors themselves (the menu) use the function directly
const reportErrors = func => async args => {
  try {
    return await func(args);
  } catch (err) {
    logger.error(err.message);
    process.exitCode = 1;
    return { error: err.message };
  }
};

module.exports = {
  assignMetadata,
  assignedFields,
  getFilteredFiles,
  libraryScanOptions,
  parseFileMetadata,
  reportErrors,
  saveMetadata,
  sortEditedFiles,
  updateLibraryFiles
};
