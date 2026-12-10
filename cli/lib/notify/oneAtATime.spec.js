const { expect } = require('chai');

const { backKey } = require('../player/back.js');
const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const { oneAtATime } = require('./oneAtATime.js');

describe('one player at a time', () => {
  let db;
  let states;
  let calls;
  let check;
  const player = source => ({
    source,
    state: async () => ({ state: states[source] }),
    pause: async () => calls.push(`${source} pause`),
    stop: async () => calls.push(`${source} stop`),
    restore: async (point, { play } = {}) => calls.push(`${source} restore ${point.files} ${play}`)
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
    states = { mpd: 'stopped', spotify: 'playing' };
    calls = [];
    check = oneAtATime({
      openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      players: { mpd: player('mpd'), spotify: player('spotify') },
      env: { XDG_RUNTIME_DIR: '/nonexistent' }
    });
  });
  afterEach(() => db.close());

  it('should pause the other player when one starts, once', async () => {
    await check('spotify');
    await check('mpd');
    expect(calls).to.deep.equal([]);
    states.mpd = 'playing';
    expect(await check('mpd')).to.equal('paused');
    expect(await check('mpd')).to.equal(null);
    expect(calls).to.deep.equal(['spotify pause']);
    states.spotify = 'paused';
    await check('spotify');
    states.spotify = 'playing';
    await check('spotify');
    expect(calls).to.deep.equal(['spotify pause', 'mpd pause']);
  });

  it('should end a temporary playlist when Spotify is started by hand', async () => {
    const point = { idleMpd: { files: ['old.mp3'] }, side: { source: 'mpd', ids: [] }, track: {} };
    setMeta(db, backKey, { ...point, source: 'spotify' });
    states = { mpd: 'playing', spotify: 'paused' };
    await check('spotify');
    states.spotify = 'playing';
    expect(await check('spotify')).to.equal('ended');
    expect(calls).to.deep.equal(['mpd stop', 'mpd restore old.mp3 false']);
    expect(getMeta(db, backKey)).to.equal(null);
  });

  it('should not end it for how things were when the daemon started, nor without a database', async () => {
    setMeta(db, backKey, { source: 'spotify', side: { source: 'mpd', ids: [] }, track: {} });
    expect(await check('spotify')).to.equal(null);
    expect(getMeta(db, backKey)).to.not.equal(null);
    const bare = oneAtATime({
      openDb: () => null,
      players: { mpd: player('mpd'), spotify: player('spotify') }
    });
    states.spotify = 'paused';
    await bare('spotify');
    states = { mpd: 'playing', spotify: 'playing' };
    expect(await bare('spotify')).to.equal('paused');
  });
});
