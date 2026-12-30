const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const logger = require('./logger.js');
const { runSummary } = require('../output/logs.js');

// archived runs default to $XDG_STATE_HOME/musicman/logs, next to the Spotify login token
const runsDirectory = (config, env = process.env) =>
  _.get(config, 'logger.archive.directory') ||
  path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'musicman', 'logs');

const pad = number => `${number}`.padStart(2, '0');

// run ids sort by start time: 20261020-193512-sync, with a counter when a second has two runs
const runId = (command, now, directory) => {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const base = `${stamp}-${command}`;
  let id = base;
  for (let n = 2; fs.existsSync(path.join(directory, `${id}.json`)); n += 1) {
    id = `${base}-${n}`;
  }
  return id;
};

const runFiles = (directory, id) => ({
  logFile: path.join(directory, `${id}.log`),
  reportFile: path.join(directory, `${id}.json`)
});

// whether a command archives this run: commands set archive to true or to a function of the switches
const archives = (command, switches = {}, config = {}) =>
  _.isFunction(command.archive)
    ? Boolean(command.archive(switches, config))
    : Boolean(command.archive);

/**
 * Starts archiving a run: everything logged until finishRun is also written to <id>.log in the runs
 * directory, at logger.archive.level.
 */
const startRun = ({
  command,
  args,
  config,
  env = process.env,
  now = new Date(),
  pid = process.pid
}) => {
  const directory = runsDirectory(config, env);
  fs.mkdirSync(directory, { recursive: true });
  const id = runId(command, now, directory);
  const run = { id, command, args, directory, startedAt: now, ...runFiles(directory, id) };
  // the report is written at the start so a run that crashes is still listed; the pid tells a run
  // that is still going from one that crashed (runningRuns)
  fs.writeFileSync(
    run.reportFile,
    `${JSON.stringify({ id, command, args, startedAt: now.toISOString(), status: 'running', pid })}\n`
  );
  logger.configureRunLog({ name: run.logFile, level: _.get(config, 'logger.archive.level') });
  return run;
};

// JSON of a command result, values that cannot be serialized are left out instead of failing the run
const serializable = result => {
  try {
    return JSON.parse(JSON.stringify(result === undefined ? null : result));
  } catch (err) {
    return { unserializable: err.message };
  }
};

// what a report keeps of a result: past this only its summary, since a sync's holds the whole plan
// (tens of megabytes)
const resultBytes = 64 * 1024;

// oldest runs of command beyond keep, newest first by id
const pruneRuns = (directory, command, keep) => {
  const ids = _.filter(
    _.map(
      fs.readdirSync(directory).filter(name => name.endsWith('.json')),
      name => name.slice(0, -5)
    ),
    id => id.replace(/^\d{8}-\d{6}-/, '').replace(/-\d+$/, '') === command
  )
    .sort()
    .reverse();
  const removed = ids.slice(keep);
  removed.forEach(id => _.each(runFiles(directory, id), file => fs.rmSync(file, { force: true })));
  return removed;
};

/**
 * Finishes an archived run: writes <id>.json with a summary and the command result, unless it is large
 * (or error, or interrupted when stopped by a signal), stops the run log,
 * and removes the command's runs beyond logger.archive.keep. A run to discard (one that did nothing,
 * as the notify daemon's host syncs mostly do) leaves no files and resolves to null.
 */
const finishRun = (
  run,
  { config, result, error, exitCode = 0, interrupted = false, discard = false, now = new Date() }
) => {
  if (discard && !error && !exitCode && !interrupted) {
    logger.configureRunLog();
    _.each(runFiles(run.directory, run.id), file => fs.rmSync(file, { force: true }));
    return null;
  }
  const report = {
    id: run.id,
    command: run.command,
    args: run.args,
    startedAt: run.startedAt.toISOString(),
    finishedAt: now.toISOString(),
    seconds: (now - run.startedAt) / 1000,
    status: (interrupted && 'interrupted') || (error || exitCode ? 'failed' : 'ok'),
    exitCode: error && !exitCode ? 1 : exitCode,
    error: error ? error.message : undefined
  };
  const kept = serializable(result);
  report.summary = runSummary({ ...report, result: kept });
  if (JSON.stringify(kept).length <= resultBytes) {
    report.result = kept;
  }
  logger.configureRunLog();
  fs.writeFileSync(run.reportFile, `${JSON.stringify(report, null, 2)}\n`);
  pruneRuns(run.directory, run.command, _.get(config, 'logger.archive.keep', 200));
  return report;
};

// a report written at the start of a run is small; a finished one carries the result and can be large
const runningReportBytes = 64 * 1024;

// ids of archived runs, newest first
const runIds = directory =>
  fs.existsSync(directory)
    ? fs
        .readdirSync(directory)
        .filter(name => name.endsWith('.json'))
        .map(name => name.slice(0, -'.json'.length))
        .sort()
        .reverse()
    : [];

// the report of one run, null when it cannot be read
const readRun = (directory, id) => {
  try {
    return JSON.parse(fs.readFileSync(runFiles(directory, id).reportFile, 'utf8'));
  } catch {
    return null;
  }
};

// a report without its result, read from the start of the file alone: older reports hold results of up
// to 34 MB, which come last in them
const readRunHead = (directory, id) => {
  const fd = fs.openSync(runFiles(directory, id).reportFile, 'r');
  try {
    const start = Buffer.alloc(resultBytes);
    const text = start.toString('utf8', 0, fs.readSync(fd, start, 0, resultBytes, 0));
    const end = text.indexOf(',\n  "result":');
    return end === -1 ? null : JSON.parse(`${text.slice(0, end)}}`);
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
};

// reports of archived runs, newest first, large ones without their result; unreadable ones are skipped
const listRuns = directory =>
  _.compact(
    _.map(runIds(directory), id => {
      const { size } = fs.statSync(runFiles(directory, id).reportFile);
      return size > runningReportBytes
        ? readRunHead(directory, id) || readRun(directory, id)
        : readRun(directory, id);
    })
  );

// whether a process runs: signal 0 checks without sending anything; EPERM is a process of another user
const processRuns = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

// how long a running report without a pid (reports written before the pid was added) counts as running
const noPidHours = 24;

/**
 * Reports of the runs that are going on now, newest first: status running and a process that still
 * runs (a run that crashed or was killed leaves a running report behind). Only reports small enough to
 * be unfinished are read, so it is cheap enough to poll next to megabytes of sync reports.
 */
const runningRuns = (directory, { isRunning = processRuns, now = new Date() } = {}) => {
  if (!fs.existsSync(directory)) {
    return [];
  }
  return _.compact(
    fs
      .readdirSync(directory)
      .filter(name => name.endsWith('.json'))
      .sort()
      .reverse()
      .map(name => {
        const file = path.join(directory, name);
        try {
          if (fs.statSync(file).size > runningReportBytes) {
            return null;
          }
          const report = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (report.status !== 'running') {
            return null;
          }
          const alive =
            Number.isInteger(report.pid) && report.pid > 0
              ? isRunning(report.pid)
              : now - new Date(report.startedAt) < noPidHours * 3600 * 1000;
          return alive ? report : null;
        } catch {
          return null;
        }
      })
  );
};

module.exports = {
  archives,
  finishRun,
  listRuns,
  pruneRuns,
  readRun,
  runFiles,
  runIds,
  runningRuns,
  runsDirectory,
  startRun
};
