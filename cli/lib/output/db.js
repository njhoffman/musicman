const _ = require('lodash');
const chalk = require('chalk').default;

const logger = require('../utils/logger.js');

const { availableWidth, consoleLog } = logger;
const { progressBar } = require('./progress.js');
const { renderKeyValues } = require('./render.js');

const title = text => chalk.hex('#8888FF')(text);
const key = text => chalk.hex('#33CCAA')(text);

const section = (heading, pairs) =>
  `\n${title(heading)}\n${renderKeyValues(pairs, availableWidth() - 2, { formatKey: key })
    .split('\n')
    .map(line => `  ${line}`)
    .join('\n')}\n`;

// the copies check --fix took out, and those whose run the history dropped (undo cannot restore them)
const trashText = trash => {
  if (!trash || trash.folders.length === 0) {
    return 'empty';
  }
  const gone = _.filter(trash.folders, 'gone');
  const bytes = list => formatBytes(_.sumBy(list, 'bytes'));
  return `${bytes(trash.folders)} in ${trash.folders.length} folders${
    gone.length > 0
      ? `; ${bytes(gone)} of runs no longer in the history (db --prune-trash removes them)`
      : ''
  }`;
};

const formatBytes = bytes => {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.ceil(bytes / 1024)} KB`;
};

const formatUpdateCounts = ({ target, added, updated, moved, removed }) =>
  `${target}: ${added} added, ${updated} updated, ${moved} moved, ${removed} removed`;

const formatDuration = seconds => `${Math.round(seconds / 60)} min`;

// progress bar line for db --update
const formatProgress = ({ phase, done, total, added, updated, moved }, startedAt) =>
  progressBar({
    done,
    total,
    startedAt,
    label: phase === 'hashing' ? 'Hashing audio' : 'Updating',
    unit: 'files',
    detail: chalk.hex('#888899')(`${added + updated + moved} entries updated`)
  });

const outputUpdateSummary = summary =>
  logger.info(
    section(`Database update (${summary.target})`, [
      ['scanned', `${summary.scanned}`],
      ['unchanged', `${summary.unchanged}`],
      ['added', `${summary.added}`],
      ['updated', `${summary.updated}`],
      ['moved', `${summary.moved}`],
      ['removed', `${summary.removed}`],
      ['failed', `${summary.failed}`],
      ...(summary.hashed ? [['hashed', `${summary.hashed} (audio hash, once per song)`]] : []),
      ['time', `${summary.seconds.toFixed(1)}s`]
    ])
  );

// host sync in a line: changes waiting to go, the last push and the last pull
const hostSyncText = hostSync => {
  if (!hostSync) {
    return 'not started (musicman sync --hosts --init)';
  }
  const { host, unpushed, lastPush, lastPull } = hostSync;
  return [
    `${host}, ${unpushed} ${unpushed === 1 ? 'change' : 'changes'} waiting to go`,
    `last push ${lastPush ? lastPush.at : 'never'}`,
    `last pull ${
      lastPull
        ? `${lastPull.at} (${lastPull.applied} applied, ${lastPull.waiting} waiting)`
        : 'never'
    }`
  ].join('; ');
};

const outputDbStats = stats => {
  const { lastUpdate, lastBackup } = stats;
  const pairs = [
    ['path', stats.path],
    ['size', formatBytes(stats.size)],
    ['schema', `${stats.schemaVersion}`],
    ['songs', `${stats.songs}`],
    ['rated', `${stats.rated}`],
    ['duration', formatDuration(stats.duration)],
    ['tag values', `${stats.tagValues}`],
    ['frames', `${stats.frames}`],
    ['tag definitions', `${stats.tagDefinitions}`],
    ['last update', lastUpdate ? `${lastUpdate.at} (${formatUpdateCounts(lastUpdate)})` : 'never'],
    ['last backup', lastBackup ? `${lastBackup.at} (${lastBackup.file})` : 'never'],
    ['host sync', hostSyncText(stats.hostSync)],
    ['trash', trashText(stats.trash)]
  ];
  return consoleLog(section('Database', pairs));
};

module.exports = { formatProgress, hostSyncText, outputDbStats, outputUpdateSummary, trashText };
