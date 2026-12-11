const _ = require('lodash');
const { confirm } = require('../utils/confirm.js');

const {
  getFilteredFiles,
  assignMetadata,
  assignedFields,
  saveMetadata,
  sortEditedFiles,
  updateLibraryFiles
} = require('./common.js');
const { outputDifferences } = require('../output/index.js');
const { checkExists } = require('../utils/files.js');
const logger = require('../utils/logger.js');

const isTest = process.env.NODE_ENV === 'test';

const editCommand = async ({ target, options, config }) => {
  const exists = checkExists(target);
  if (!exists) {
    throw new Error(`Target does not exist: ${target}`);
  }

  const { assignments } = options;

  const filtered = await getFilteredFiles({ target, options, config });

  if (filtered.length === 0) {
    logger.info('No files matched, nothing to edit');
    return false;
  }

  // assign new metadata fields
  const newFilesMetadata = _.map(filtered, assignMetadata(assignments));

  if (_.get(options, 'switches.dryRun')) {
    // several values are read back as one string
    const after = _.map(newFilesMetadata, ([, meta]) =>
      _.mapValues(meta, value => (_.isArray(value) ? value.join(',') : value))
    );
    outputDifferences(_.map(filtered, 1), after);
    logger.info(`Dry run, ${filtered.length} files not updated`);
    return { oldFiles: filtered, newFiles: newFilesMetadata, dryRun: true };
  }

  // editing several files at once asks first
  let current = filtered;
  if (filtered.length > 1 && !isTest) {
    if (!(await confirm(`You are about to apply changes to ${filtered.length} files, proceed?`))) {
      logger.info(`Declined to modify ${filtered.length} files`);
      return false;
    }
    // what + and - are applied to, as it is after the wait
    current = await getFilteredFiles({ options: {}, config }, _.map(filtered, 0));
  }

  // only the fields assigned are written: the others may have changed since they were read
  const failed = saveMetadata(_.map(current, assignedFields(assignments)), config);
  _.each(failed, ({ file, error }) => logger.error(`Could not write ${file}: ${error.message}`));
  if (failed.length > 0) {
    process.exitCode = 1;
  }

  // load new metadata for comparison
  const savedMetadata = await getFilteredFiles({ options: {}, config }, _.unzip(filtered)[0]);
  outputDifferences(_.unzip(filtered)[1], _.unzip(savedMetadata)[1]);

  // keep the library database in step with the files that were written
  await updateLibraryFiles({ files: _.unzip(filtered)[0], options, config });

  logger.info(`${filtered.length - failed.length} files updated`);

  // songs in Unrated the change gave a rating and a grouping are filed away by beets right away
  const sorted = await sortEditedFiles({ files: _.unzip(filtered)[0], options, config });

  return {
    oldFiles: filtered,
    newFiles: newFilesMetadata,
    ...(sorted.length ? { sorted } : {}),
    ...(failed.length ? { failed: _.map(failed, 'file') } : {})
  };
};

module.exports = {
  name: 'edit',
  description: 'Write field=value assignments, or a rating number, to files',
  usage: 'musicman [edit] [target] field=value ... [--dry-run] | musicman 4.5',
  switches: ['recursive', 'norecursive', 'files', 'dry-run'],
  switchHelp: { 'dry-run': 'Show what the files would say without writing them' },
  completes: ['paths', 'filters', 'assignments'],
  func: editCommand,
  archive: switches => !switches.dryRun
};
