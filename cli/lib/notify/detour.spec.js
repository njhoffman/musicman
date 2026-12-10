const { expect } = require('chai');

const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const { detourKey } = require('../player/detour.js');
const { detour } = require('./detour.js');

describe('detour', () => {
  let db;
  let trackId;
  let log;
  let check;
  const wait = (hoursAgo = 0) =>
    setMeta(db, detourKey, {
      files: ['/music/x.mp3'],
      after: 't1',
      at: new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString()
    });

  beforeEach(() => {
    db = openDatabase(':memory:');
    trackId = 't1';
    log = [];
    check = detour({
      openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      spotify: {
        state: async () => ({ state: 'playing', track: { trackId } }),
        seekTo: async seconds => log.push(['seek', seconds])
      },
      play: async files => log.push(['play', files])
    });
  });
  afterEach(() => db.close());

  it('should play the songs once when Spotify moves on, its next track from the start', async () => {
    wait();
    expect(await check()).to.equal(false);
    trackId = 't2';
    expect(await check()).to.equal(true);
    expect(await check()).to.equal(false);
    expect(log).to.deep.equal([
      ['seek', 0],
      ['play', ['/music/x.mp3']]
    ]);
    expect(getMeta(db, detourKey)).to.equal(null);
  });

  it('should leave songs that waited for hours, and do nothing without any or a database', async () => {
    trackId = 't2';
    expect(await check()).to.equal(false);
    wait(7);
    expect(await check()).to.equal(false);
    expect(await detour({ openDb: () => null })()).to.equal(false);
    expect(log).to.deep.equal([]);
  });
});
