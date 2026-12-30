const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { takeLock } = require('../analyze/idle.js');
const { hostsDidSomething, runHosts } = require('./command.js');
const { memoryStore } = require('./store.js');

describe('sync --hosts', () => {
  let dir;
  let file;
  const now = new Date('2026-12-12T12:00:00Z');
  const config = { hostSync: { name: 'charon' } };
  const run = async (switches, store, extra = {}) => {
    const printed = [];
    const result = await runHosts({
      config,
      switches: { hosts: true, ...switches },
      openDb: () => openDatabase(file),
      version: '1.154.0',
      store,
      now,
      print: line => printed.push(line),
      lock: () => takeLock(path.join(dir, 'host-sync.lock'), 'sync --hosts'),
      ...extra
    });
    return { result, printed };
  };
  const addChange = () => {
    const db = openDatabase(file);
    db.prepare(
      "INSERT INTO changes (at, host, song_hash, kind, field, value) VALUES ('2026-12-12T11:00:00.000Z', 'charon', 'h1', 'set', 'rating', '4')"
    ).run();
    db.close();
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-hosts-'));
    file = path.join(dir, 'library.sqlite');
    openDatabase(file).close();
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('should list the waiting changes with --status --verbose, and drop the given up ones with --forget', async () => {
    const store = memoryStore();
    await run({ init: true }, store);
    const db = openDatabase(file);
    const entry = {
      id: 'minerva-000000007',
      host: 'minerva',
      at: '2026-11-01T10:00:00.000Z',
      song: { spotify: '4uLU6hMCjMI75M1A2tKUQC' },
      kind: 'set',
      field: 'rating',
      value: '4.5'
    };
    db.prepare(
      `INSERT INTO host_sync_pending (entry_id, host, at, entry, reason, added_at, tried_at)
       VALUES (?, 'minerva', ?, ?, 'given-up', '2026-11-01T11:00:00.000Z', NULL)`
    ).run(entry.id, entry.at, JSON.stringify(entry));
    db.close();
    const { printed } = await run({ status: true, verbose: true }, store);
    expect(printed).to.include(
      '  waiting to apply: 1 given up (--status --verbose lists them, --forget drops them)'
    );
    expect(printed.slice(-2)).to.deep.equal([
      'Waiting changes:',
      '  2026-11-01 minerva: rating = 4.5 (spotify:4uLU6hMCjMI75M1A2tKUQC) given-up, waiting since 2026-11-01'
    ]);
    expect((await run({ forget: true }, store)).printed).to.deep.equal([
      'Dropped 1 waiting change given up'
    ]);
    expect((await run({ status: true, verbose: true }, store)).printed).to.include(
      'No changes waiting'
    );
  });

  it('should receive a song another host added, then apply its changes in the same pull', async () => {
    const store = memoryStore();
    await run({ init: true }, store);
    const add = {
      id: 'minerva-000000001',
      host: 'minerva',
      at: '2026-12-12T10:00:00.000Z',
      song: { hash: 'ab1234' },
      kind: 'add-song',
      object: 'audio/ab/ab1234.mp3'
    };
    const rate = {
      id: 'minerva-000000002',
      host: 'minerva',
      at: '2026-12-12T10:01:00.000Z',
      song: { hash: 'ab1234' },
      kind: 'set',
      field: 'rating',
      value: '4.5'
    };
    store.objects['log/minerva/000000001.jsonl'] =
      `${JSON.stringify(add)}\n${JSON.stringify(rate)}\n`;
    store.objects[add.object] = Buffer.from('audio');
    const written = [];
    const { printed } = await run({}, store, {
      config: { ...config, sync: { downloadDirectory: dir }, mpd: { baseDirectory: dir } },
      importSongs: async ({ db }) => {
        db.prepare(
          "INSERT INTO songs (path, mtime, size, audio_hash) VALUES ('Unrated/new.mp3', 0, 0, 'ab1234')"
        ).run();
        return {};
      },
      writeSong: (file, assignments) => {
        written.push([file, assignments]);
        return null;
      },
      afterWrite: async () => {}
    });
    expect(printed).to.include('Received 1 new song');
    expect(printed).to.include('  new: Unrated/new.mp3 from minerva');
    expect(written).to.have.length(1);
    expect(written[0][0]).to.equal(path.join(dir, 'Unrated/new.mp3'));
  });

  it('should start, push and report, each in a line', async () => {
    const store = memoryStore();
    addChange();
    expect((await run({ init: true, dryRun: true }, store)).printed).to.deep.equal([
      'Would start host sync as charon: 1 earlier change would stay here, not pushed'
    ]);
    expect((await run({ init: true }, store)).printed).to.deep.equal([
      'Started host sync as charon: 1 earlier change stays here, not pushed'
    ]);
    expect((await run({}, store)).printed).to.deep.equal([
      'Nothing new from the other hosts',
      'No changes to push'
    ]);
    addChange();
    addChange();
    expect((await run({ dryRun: true }, store)).printed).to.deep.equal([
      'Nothing new from the other hosts',
      'Would push 2 changes in 1 batch to memory'
    ]);
    expect((await run({}, store)).printed).to.deep.equal([
      'Nothing new from the other hosts',
      'Pushed 2 changes in 1 batch to memory'
    ]);
    const { printed } = await run({ status: true }, store);
    expect(printed).to.deep.equal([
      'This computer: charon, started 2026-12-12',
      '  last push: 0 min ago, 2 changes; waiting to go: 0 changes',
      'In the bucket:',
      '  charon: 1 batch, last push 0 min ago, build 1.154.0, seen 0 min ago'
    ]);
  });

  it('should refuse while another host sync runs, a status still shown', async () => {
    const store = memoryStore();
    await run({ init: true }, store);
    // the parent of the test run is alive
    fs.writeFileSync(path.join(dir, 'host-sync.lock'), `${process.ppid}\n`);
    await run({}, store).then(
      () => expect.fail('should refuse'),
      err =>
        expect(err.message).to.equal(
          `another musicman sync --hosts is running (pid ${process.ppid})`
        )
    );
    expect((await run({ status: true }, store)).printed[0]).to.match(/^This computer: charon/);
    fs.rmSync(path.join(dir, 'host-sync.lock'));
    expect((await run({}, store)).printed).to.include('No changes to push');
    expect(fs.existsSync(path.join(dir, 'host-sync.lock'))).to.equal(false);
  });

  it('should keep the report of a run only when it pulled or pushed something', () => {
    const quiet = { entries: 0, pulled: { read: 0, applied: 0, failed: [], plan: { lost: [] } } };
    expect(hostsDidSomething(quiet)).to.equal(false);
    expect(hostsDidSomething({ ...quiet, entries: 2 })).to.equal(true);
    expect(hostsDidSomething({ ...quiet, pulled: { ...quiet.pulled, read: 3 } })).to.equal(true);
    expect(hostsDidSomething({ ...quiet, pulled: { ...quiet.pulled, failed: [{}] } })).to.equal(
      true
    );
    expect(hostsDidSomething(undefined)).to.equal(false);
  });

  it('should say how to start before a push, and on a status', async () => {
    const store = memoryStore();
    await run({}, store).then(
      () => expect.fail('should refuse'),
      err => expect(err.message).to.match(/musicman sync --hosts --init/)
    );
    expect((await run({ status: true }, store)).printed).to.deep.equal([
      'This computer: charon, not started (sync --hosts --init)',
      '  last push: never; waiting to go: 0 changes',
      'The bucket has no hosts yet'
    ]);
  });
});
