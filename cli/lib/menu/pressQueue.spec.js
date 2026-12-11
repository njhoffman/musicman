const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { createPressQueue, readPending } = require('./pressQueue.js');

describe('Menu press queue', () => {
  let directory;
  let paths;
  const lines = () =>
    fs.existsSync(paths.file) ? fs.readFileSync(paths.file, 'utf8').trim().split('\n') : [];

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-queue-'));
    paths = {
      file: path.join(directory, 'menu-queue.jsonl'),
      lock: path.join(directory, 'menu-queue.lock')
    };
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should run the presses in order, one at a time, and start the file over once all ran', async () => {
    const ran = [];
    let running = 0;
    const queue = createPressQueue({
      paths,
      run: async job => {
        running += 1;
        expect(running).to.equal(1);
        // while one runs, the presses after it are pending, in order (the first starts as it is added)
        if (job.n === 2) {
          expect(queue.pending().map(pending => pending.n)).to.deep.equal([2, 3]);
        }
        await new Promise(resolve => setTimeout(resolve, 5));
        ran.push(job.n);
        running -= 1;
        return { notice: `done ${job.n}` };
      },
      onResult: (job, result) => ran.push(result.notice)
    });
    [1, 2, 3].forEach(n => queue.add({ n }));
    await queue.idle();
    expect(ran).to.deep.equal([1, 'done 1', 2, 'done 2', 3, 'done 3']);
    expect(fs.existsSync(paths.file)).to.equal(false);
    expect(fs.existsSync(paths.lock)).to.equal(false);
  });

  it('should tell a press that fails and go on with the next', async () => {
    const failed = [];
    const ran = [];
    const queue = createPressQueue({
      paths,
      run: async job => {
        if (job.n === 1) {
          throw new Error('cannot write');
        }
        ran.push(job.n);
      },
      onError: (job, err) => failed.push([job.n, err.message])
    });
    queue.add({ n: 1 });
    queue.add({ n: 2 });
    await queue.idle();
    expect(failed).to.deep.equal([[1, 'cannot write']]);
    expect(ran).to.deep.equal([2]);
  });

  it('should leave the presses of a killed menu for the next one, and skip a line cut short', async () => {
    fs.writeFileSync(
      paths.file,
      [
        JSON.stringify({ op: 'add', job: { id: 'a', n: 1 } }),
        JSON.stringify({ op: 'add', job: { id: 'b', n: 2 } }),
        JSON.stringify({ op: 'done', id: 'a' }),
        '{"op":"add","job":{"id":"c"'
      ].join('\n')
    );
    expect(readPending(paths.file).map(job => job.id)).to.deep.equal(['b']);
    const ran = [];
    const queue = createPressQueue({ paths, run: async job => ran.push(job.id) });
    await queue.work();
    expect(ran).to.deep.equal(['b']);
    expect(lines()).to.deep.equal([]);
  });

  it('should leave the work to the process that holds the lock, waiting while its own presses wait', async () => {
    // a live process other than this one holds the lock
    fs.writeFileSync(paths.lock, `${process.ppid}\n`);
    const ran = [];
    const queue = createPressQueue({ paths, run: async job => ran.push(job.n), pollMs: 5 });
    queue.add({ n: 1 });
    let idle = false;
    const waiting = queue.idle().then(() => {
      idle = true;
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(ran).to.deep.equal([]);
    expect(idle).to.equal(false);
    expect(queue.pending().map(job => job.n)).to.deep.equal([1]);
    // the other process is gone: this one takes over its lock and writes the press
    fs.rmSync(paths.lock);
    await waiting;
    expect(ran).to.deep.equal([1]);
  });

  it('should take over a lock its holder left when it died', async () => {
    fs.writeFileSync(paths.lock, '999999999\n');
    const ran = [];
    const queue = createPressQueue({ paths, run: async job => ran.push(job.n) });
    queue.add({ n: 1 });
    await queue.idle();
    expect(ran).to.deep.equal([1]);
  });
});
