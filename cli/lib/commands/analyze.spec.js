const sinon = require('sinon');
const { expect } = require('chai');

const { func: analyzeCommand } = require('./analyze.js');
const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const logger = require('../utils/logger.js');

describe('Analyze Command in the background', () => {
  let db;
  let run;
  const config = { mpd: { baseDirectory: '/music' }, library: { tags: [] }, tags: [] };
  const background = check =>
    analyzeCommand({
      options: { switches: { idle: true } },
      config,
      run,
      // the command closes the database it opens; this one stays open for the test to read
      openDb: () => ({
        ...db,
        prepare: sql => db.prepare(sql),
        exec: sql => db.exec(sql),
        close: () => {}
      }),
      check,
      lock: () => () => {}
    });

  beforeEach(() => {
    db = openDatabase(':memory:');
    run = sinon.stub().rejects(new Error('no analysis expected'));
    sinon.stub(logger, 'info');
    sinon.stub(logger, 'warn');
  });

  afterEach(() => {
    sinon.restore();
    db.close();
  });

  it('should suggest moods without analysing when it runs for them alone, and note when', async () => {
    const result = await background(() => ({ ready: true, songs: 0 }));
    expect(run).to.not.have.been.called;
    expect(result.analyze).to.include({ songs: 0, written: 0, suggested: 0 });
    expect(Date.parse(getMeta(db, 'analyze.moodsSuggestedAt'))).to.be.closeTo(Date.now(), 5000);
  });

  it('should not suggest again after a run that analysed nothing', async () => {
    const result = await background(() => ({ ready: true, songs: 3 }));
    expect(result.analyze.written).to.equal(0);
    expect(result.analyze).to.not.have.property('suggested');
    expect(getMeta(db, 'analyze.moodsSuggestedAt')).to.equal(null);
  });

  it('should neither analyse nor suggest when it is not the time', async () => {
    setMeta(db, 'analyze.moodsSuggestedAt', '2026-01-01T00:00:00.000Z');
    const result = await background(() => ({ ready: false, reason: 'on battery' }));
    expect(result.analyze).to.deep.equal({ songs: 0, written: 0, idle: 'on battery' });
    expect(getMeta(db, 'analyze.moodsSuggestedAt')).to.equal('2026-01-01T00:00:00.000Z');
  });

  it('should compact the change log once a day, also when there is nothing to analyse', async () => {
    const add = at =>
      db
        .prepare(
          "INSERT INTO changes (at, host, kind, field, value) VALUES (?, 'charon', 'set', 'es_bpm', '1')"
        )
        .run(at);
    add('2026-01-01T00:00:00.000Z');
    add(new Date().toISOString());
    const count = () => db.prepare('SELECT COUNT(*) AS n FROM changes').get().n;
    await background(() => ({ ready: false, reason: 'on battery' }));
    expect(count()).to.equal(1);
    expect(Date.parse(getMeta(db, 'history.compactedAt'))).to.be.closeTo(Date.now(), 5000);
    // not again within a day
    add('2026-01-01T00:00:00.000Z');
    await background(() => ({ ready: false, reason: 'on battery' }));
    expect(count()).to.equal(2);
  });

  it('should go on when the change log cannot be compacted', async () => {
    db.exec('DROP TABLE changes');
    const result = await background(() => ({ ready: false, reason: 'on battery' }));
    expect(result.analyze.idle).to.equal('on battery');
    expect(logger.warn.firstCall.args[0]).to.match(/^Change log not compacted/);
  });
});
