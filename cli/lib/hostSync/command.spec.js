const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { runHosts } = require('./command.js');
const { memoryStore } = require('./store.js');

describe('sync --hosts', () => {
  let dir;
  let file;
  const now = new Date('2026-12-12T12:00:00Z');
  const config = { hostSync: { name: 'charon' } };
  const run = async (switches, store) => {
    const printed = [];
    const result = await runHosts({
      config,
      switches: { hosts: true, ...switches },
      openDb: () => openDatabase(file),
      version: '1.154.0',
      store,
      now,
      print: line => printed.push(line)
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
