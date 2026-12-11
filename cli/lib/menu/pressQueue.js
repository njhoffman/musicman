const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { lockHolder } = require('../analyze/idle.js');

/**
 * The queue of the menu's tag, rating and grouping presses on library songs: a press is drawn at once and
 * written afterwards, so the menu never waits for the tag write, the Spotify push and a beets move. Jobs
 * are kept in ~/.local/state/musicman/menu-queue.jsonl (an add line per press, a done line once it ran),
 * so a menu killed before its presses ran loses none: the next menu or the notify daemon runs them. One
 * process works the queue at a time (menu-queue.lock with its pid); the others only add to it.
 */
const queuePaths = (env = process.env) => {
  const state = env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  const directory = path.join(state, 'musicman');
  return {
    file: path.join(directory, 'menu-queue.jsonl'),
    lock: path.join(directory, 'menu-queue.lock')
  };
};

// the jobs added and not done yet, in the order they were pressed
const readPending = file => {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const added = [];
  const done = new Set();
  text.split('\n').forEach(line => {
    if (!line.trim()) {
      return;
    }
    try {
      const entry = JSON.parse(line);
      if (entry.op === 'add' && entry.job) {
        added.push(entry.job);
      } else if (entry.op === 'done') {
        done.add(entry.id);
      }
    } catch {
      // a line cut short by a crash is no job
    }
  });
  return _.reject(added, job => done.has(job.id));
};

// whether the file ends in the middle of a line: a write a crash cut short
const endsMidLine = file => {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(fd);
    if (size === 0) {
      return false;
    }
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
};

// one line per entry; a line a crash cut short is ended first, so the entry is not read as part of it
const append = (file, entry) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${endsMidLine(file) ? '\n' : ''}${JSON.stringify(entry)}\n`);
};

// the lock for this process, or null while another live process holds it (one left by a dead one is
// taken over)
const tryLock = file => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, `${process.pid}\n`, { flag: 'wx' });
      return () => {
        try {
          if (Number(fs.readFileSync(file, 'utf8').trim()) === process.pid) {
            fs.rmSync(file, { force: true });
          }
        } catch {
          // gone already
        }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') {
        throw err;
      }
      if (lockHolder(file)) {
        return null;
      }
      fs.rmSync(file, { force: true });
    }
  }
  return null;
};

/**
 * A press queue. run(job) carries a job out and resolves to its result; onResult(job, result) and
 * onError(job, err) hear of each (the menu notifies). add(job) queues a press and starts the work;
 * pending() lists the jobs not done, also those of other processes; idle() resolves once this process
 * has nothing left to do and no job of its own waits on another process; work() runs what is left.
 * pollMs is how often a process whose jobs another one holds the lock for looks again.
 */
const createPressQueue = ({
  paths = queuePaths(),
  run,
  onResult = _.noop,
  onError = _.noop,
  pollMs = 500,
  now = () => new Date()
}) => {
  let working = null;
  let counter = 0;
  const own = new Set();

  const work = () => {
    if (working) {
      return working;
    }
    working = (async () => {
      for (;;) {
        const release = tryLock(paths.lock);
        if (!release) {
          // another process works the queue: wait while any job of this one is not done
          if (!_.some(readPending(paths.file), job => own.has(job.id))) {
            return;
          }
          await new Promise(resolve => setTimeout(resolve, pollMs));
          continue;
        }
        try {
          for (let [job] = readPending(paths.file); job; [job] = readPending(paths.file)) {
            try {
              onResult(job, await run(job));
            } catch (err) {
              onError(job, err);
            }
            append(paths.file, { op: 'done', id: job.id });
            own.delete(job.id);
          }
          // every job ran: the file starts over. Renamed first, so a press another process adds meanwhile
          // lands in a new file, or is carried over to it
          const old = `${paths.file}.${process.pid}.old`;
          try {
            fs.renameSync(paths.file, old);
            readPending(old).forEach(job => append(paths.file, { op: 'add', job }));
            fs.rmSync(old, { force: true });
          } catch (err) {
            if (err.code !== 'ENOENT') {
              throw err;
            }
          }
        } finally {
          release();
        }
        // a job added between the last read and the release is worked on by the next round
        if (readPending(paths.file).length === 0) {
          return;
        }
      }
    })().finally(() => {
      working = null;
    });
    return working;
  };

  return {
    add: job => {
      counter += 1;
      const queued = {
        ...job,
        id: `${process.pid}-${now().getTime()}-${counter}`,
        at: now().toISOString()
      };
      append(paths.file, { op: 'add', job: queued });
      own.add(queued.id);
      work();
      return queued;
    },
    pending: () => readPending(paths.file),
    work,
    idle: async () => {
      while (working) {
        await working;
      }
    }
  };
};

module.exports = { createPressQueue, queuePaths, readPending };
