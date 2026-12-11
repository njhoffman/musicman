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
});
