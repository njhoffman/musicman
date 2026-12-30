const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { func: dbCommand } = require('./db.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { setMeta } = require('../db/database.js');
const { hostSyncText } = require('../output/db.js');
const { excludeSong, excludedPaths } = require('../db/exclusions.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { findHistoryRun, listHistory, planUndo } = require('../history/undo.js');

describe('db command: excluded songs', () => {
  let library;
  let config;
  const kept = 'Rated/G/Artists/A/album/2000 - Album/01 - Song.mp3';
  const comp = 'Rated/G/Artists/A/compilation/2010 - Hits/05 - Song.mp3';
  const other = 'Rated/G/Singles/B - Other.mp3';
  const abs = file => path.join(library, file);
  const songPaths = () => {
    const db = openLibrary(config);
    try {
      return db
        .prepare('SELECT path FROM songs ORDER BY path')
        .all()
        .map(row => row.path);
    } finally {
      db.close();
    }
  };
  const run = (switches, target, extra = {}) =>
    dbCommand({ target, options: { switches }, config, pick: null, ...extra });

  beforeEach(async () => {
    library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-db-'));
    const source = path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3');
    [kept, comp, other].forEach(file => {
      fs.mkdirSync(path.dirname(abs(file)), { recursive: true });
      fs.copyFileSync(source, abs(file));
    });
    config = {
      mpd: { baseDirectory: library },
      db: {
        path: path.join(library, 'musicman.sqlite'),
        backupDirectory: path.join(library, '.musicman')
      },
      rating: { tag: 'POPM', max: 5 },
      library: { tags: [{ id: 'TIT2', name: 'title' }] },
      tags: []
    };
    const db = openLibrary(config);
    await updateDatabase(db, { config, target: library });
    excludeSong(db, {
      path: comp,
      trackId: 't1',
      kept,
      reason: 'compilation copy of an album song'
    });
    excludeSong(db, { path: other, kept: null, reason: 'Unrated import of a Rated song' });
    db.close();
    fs.unlinkSync(abs(other));
  });

  afterEach(() => {
    endJournal();
    fs.rmSync(library, { recursive: true, force: true });
  });

  it('should list the exclusions, marking the ones whose file went to the trash', async () => {
    const { excluded } = await run({ excluded: true });
    expect(excluded.map(row => [row.path, row.inLibrary])).to.have.deep.members([
      [comp, true],
      [other, false]
    ]);
  });

  it('should print the exclusions and the counts as JSON, and readmit nothing with --dry-run', async () => {
    const printed = [];
    const out = { write: text => printed.push(JSON.parse(text)) };
    await run({ excluded: true, format: 'json' }, undefined, { out });
    expect(_.map(printed[0], 'path')).to.have.members([comp, other]);
    await run({ format: 'json' }, undefined, { out });
    expect(printed[1]).to.include.keys('songs', 'rated', 'size');
    const { readmitted } = await run({ readmit: true, dryRun: true }, abs(comp));
    expect(readmitted).to.be.empty;
    expect(songPaths()).not.to.include(comp);
  });

  it('should readmit a file: no longer excluded, back in the database, recorded for undo', async () => {
    beginJournal({
      run: { id: 'r1', command: 'db', args: ['db', '--readmit'], startedAt: new Date() },
      config
    });
    const { readmitted } = await run({ readmit: true }, abs(comp));
    endJournal();
    expect(readmitted.map(row => row.path)).to.deep.equal([comp]);
    expect(songPaths()).to.include(comp);
    const db = openLibrary(config);
    try {
      expect([...excludedPaths(db)]).to.deep.equal([other]);
      const undo = planUndo(db, findHistoryRun(listHistory(db), 'r1'), { baseDirectory: library });
      expect(undo.moves.map(({ action, status }) => [action, status])).to.deep.equal([
        ['include', 'restore']
      ]);
    } finally {
      db.close();
    }
  });

  it('should pick among the exclusions under a directory, and leave a trashed copy out', async () => {
    const offered = [];
    const pick = lines => {
      offered.push(...lines.map(line => line.split('\t')[0]));
      return [comp, other];
    };
    const { readmitted } = await run({ readmit: true }, library, { pick });
    expect(offered).to.have.members([comp, other]);
    expect(readmitted.map(row => row.path)).to.deep.equal([comp]);
    const db = openLibrary(config);
    try {
      expect([...excludedPaths(db)]).to.deep.equal([other]);
    } finally {
      db.close();
    }
  });

  it('should show host sync: not started, else what waits to go and the last push and pull', async () => {
    const out = { write: _.noop };
    const before = await run({ format: 'json' }, library, { out });
    expect(before.stats.hostSync).to.equal(null);
    expect(hostSyncText(null)).to.equal('not started (musicman sync --hosts --init)');
    const db = openLibrary(config);
    setMeta(db, 'hostSync.init', { host: 'charon', at: '2026-12-20T10:00:00.000Z' });
    setMeta(db, 'hostSync.lastPull', { at: '2026-12-21T10:00:00.000Z', applied: 3, waiting: 1 });
    db.prepare(
      "INSERT INTO changes (at, host, kind, field, value) VALUES ('2026-12-21T11:00:00.000Z', 'charon', 'set', 'rating', '4')"
    ).run();
    db.close();
    const { stats } = await run({ format: 'json' }, library, { out });
    expect(stats.hostSync).to.deep.include({ host: 'charon', unpushed: 1, lastPush: null });
    expect(hostSyncText(stats.hostSync)).to.equal(
      'charon, 1 change waiting to go; last push never; last pull 2026-12-21T10:00:00.000Z (3 applied, 1 waiting)'
    );
  });

  it('should refuse more than one action, and keep the run of a compact', async () => {
    const before = process.exitCode;
    expect(await run({ backup: true, update: true })).to.equal(false);
    expect(process.exitCode).to.equal(1);
    process.exitCode = before;
    const { archive } = require('./db.js');
    expect(archive({ compact: true })).to.equal(true);
    expect(archive({ compact: true, dryRun: true })).to.equal(false);
    expect(archive({})).to.equal(false);
  });

  it('should show the trash, and remove the folders of runs no longer in the history', async () => {
    const trash = path.join(library, '.musicman', 'trash');
    fs.mkdirSync(path.join(trash, '20261102-161304-check'), { recursive: true });
    fs.writeFileSync(path.join(trash, '20261102-161304-check', 'a.mp3'), 'audio');
    fs.mkdirSync(path.join(trash, 'Unrated'));
    const { stats } = await run({});
    expect(stats.trash.folders.map(({ name, gone }) => [name, gone])).to.deep.equal([
      ['20261102-161304-check', true],
      ['Unrated', false]
    ]);
    expect((await run({ pruneTrash: true, dryRun: true })).pruned).to.have.length(1);
    expect(fs.existsSync(path.join(trash, '20261102-161304-check'))).to.equal(true);
    await run({ pruneTrash: true });
    expect(fs.readdirSync(trash)).to.deep.equal(['Unrated']);
  });

  it('should refuse a path that is not excluded', async () => {
    const before = process.exitCode;
    const { readmitted } = await run({ readmit: true }, abs(kept));
    expect(readmitted).to.be.empty;
    expect(process.exitCode).to.equal(1);
    process.exitCode = before;
  });
});
