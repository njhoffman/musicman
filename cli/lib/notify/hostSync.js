const _ = require('lodash');
const path = require('path');
const { execFile } = require('child_process');

const { getMeta } = require('../db/database.js');
const logger = require('../utils/logger.js');

/**
 * Host sync from the notify daemon (docs/10-host-sync.md): musicman sync --hosts at start and every
 * hostSync.interval minutes (15; 0 turns it off), on a computer started for host sync (sync --hosts --init)
 * only. It runs as a musicman command of its own, so the changes it applies are a run like any other
 * (recorded for undo, marked with the entries they came from, in musicman logs), and a run still going is
 * not started again.
 */

const defaultIntervalMinutes = 15;
// a run that takes longer than this is stopped; the next one goes on from where it stopped
const runTimeoutMs = 20 * 60 * 1000;

// the longest interval: setInterval takes at most 2^31-1 ms (about 24.8 days) and fires every
// millisecond past it
const maxIntervalMinutes = 1440;

const intervalOf = config => {
  const minutes = _.get(config, 'hostSync.interval');
  return _.isNil(minutes) ? defaultIntervalMinutes : Math.min(Number(minutes), maxIntervalMinutes);
};

// whether this computer was started for host sync: its database has the start
const startedHere = (openDb, config) => () => {
  const db = openDb(config);
  if (!db) {
    return false;
  }
  try {
    return Boolean(getMeta(db, 'hostSync.init'));
  } finally {
    db.close();
  }
};

// runs musicman sync --hosts with the build the daemon runs, resolving when it ends
const runSyncHosts = () =>
  new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [path.join(__dirname, '..', 'cli.js'), 'sync', '--hosts'],
      { timeout: runTimeoutMs, env: { ...process.env, NO_COLOR: '1' } },
      (err, stdout, stderr) => {
        if (err) {
          const last = _.last(_.compact(`${stderr || stdout || ''}`.split('\n')));
          reject(new Error(last || err.message));
        } else {
          resolve(stdout);
        }
      }
    );
  });

// the first run waits this long after the daemon starts: every publish restarts it, and a run right
// away would follow each commit
const startDelayMs = 2 * 60 * 1000;

/**
 * Starts the timer: tick() startDelayMs after the start and every interval minutes, each a sync --hosts
 * unless one still runs or this computer is not started. isStarted, run, setTimer and later are for
 * tests. Returns { tick, stop }, or null when the interval is 0.
 */
const startHostSync = ({
  config,
  openDb,
  isStarted = startedHere(openDb, config),
  run = runSyncHosts,
  setTimer = (fn, ms) => setInterval(fn, ms).unref(),
  later = (fn, ms) => setTimeout(fn, ms).unref(),
  warn = message => logger.warn(message)
}) => {
  const minutes = intervalOf(config);
  if (!(minutes > 0)) {
    return null;
  }
  let running = null;
  const tick = () => {
    if (running) {
      return running;
    }
    let started;
    try {
      started = isStarted();
    } catch (err) {
      warn(`Host sync: ${err.message}`);
      return Promise.resolve(false);
    }
    if (!started) {
      return Promise.resolve(false);
    }
    running = run()
      .then(() => true)
      .catch(err => {
        warn(`Host sync: ${err.message}`);
        return false;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
  const timer = setTimer(tick, minutes * 60 * 1000);
  const first = later(tick, startDelayMs);
  return {
    tick,
    stop: () => {
      clearInterval(timer);
      clearTimeout(first);
    }
  };
};

module.exports = { defaultIntervalMinutes, intervalOf, startHostSync };
