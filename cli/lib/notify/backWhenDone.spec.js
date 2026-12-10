const { expect } = require('chai');

const { backKey } = require('../player/back.js');
const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const { backWhenDone } = require('./backWhenDone.js');

describe('back when done', () => {
  let db;
  let state;
  let file;
  let played;
  let check;
  const point = {
    source: 'spotify',
    savedAt: '2026-12-09T20:00:00.000Z',
    track: { title: 'Main', artist: 'Band' },
    resume: 't9',
    returnWhenDone: true,
    side: { source: 'mpd', ids: ['/music/x.mp3'] }
  };

  beforeEach(() => {
    db = openDatabase(':memory:');
    state = 'playing';
    file = '/music/x.mp3';
    played = 0;
    check = backWhenDone({
      openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      mpd: {
        source: 'mpd',
        state: async () => ({ state, track: state === 'stopped' ? null : { file } }),
        stop: async () => {}
      },
      spotify: {
        state: async () => ({ state: 'paused', track: { trackId: 't9' } }),
        play: async () => {
          played += 1;
        }
      }
    });
  });
  afterEach(() => db.close());

  it('should go back once MPD is past the song to go back after', async () => {
    const after = at => ({
      ...point,
      returnWhenDone: false,
      returnAfter: { file: '/music/x.mp3', at }
    });
    // set before the daemon started: only once that song was seen playing
    setMeta(db, backKey, after(0));
    state = 'paused';
    file = '/music/y.mp3';
    expect(await check()).to.equal(false);
    file = '/music/x.mp3';
    expect(await check()).to.equal(false);
    file = '/music/y.mp3';
    expect(await check()).to.equal(true);
    // set since: the next song is enough, or MPD stopping
    for (const next of ['playing', 'stopped']) {
      setMeta(db, backKey, after(Date.now() + 1000));
      state = next;
      expect(await check()).to.equal(true);
      expect(getMeta(db, backKey)).to.equal(null);
    }
    expect(played).to.equal(3);
  });

  it('should go back once when MPD stops after the side trip', async () => {
    setMeta(db, backKey, point);
    expect(await check()).to.equal(false);
    state = 'stopped';
    expect(await Promise.all([check(), check()])).to.deep.equal([true, false]);
    expect(played).to.equal(1);
    expect(getMeta(db, backKey)).to.equal(null);
  });

  it('should stay when the side trip is paused, or asked for no return', async () => {
    setMeta(db, backKey, point);
    await check();
    state = 'paused';
    expect(await check()).to.equal(false);
    setMeta(db, backKey, { ...point, returnWhenDone: undefined });
    state = 'stopped';
    expect(await check()).to.equal(false);
    expect(played).to.equal(0);
  });

  it('should stay when the side trip was never seen playing, but count songs added to it', async () => {
    setMeta(db, backKey, point);
    state = 'stopped';
    expect(await check()).to.equal(false);
    state = 'playing';
    await check();
    file = '/music/other.mp3';
    await check();
    state = 'stopped';
    expect(await check()).to.equal(true);
    expect(played).to.equal(1);
  });

  it('should keep the point and go on checking when going back fails', async () => {
    setMeta(db, backKey, { ...point, resume: 'gone' });
    await check();
    state = 'stopped';
    expect(await check()).to.equal(false);
    expect(getMeta(db, backKey)).to.include({ resume: 'gone' });
    expect(await check()).to.equal(false);
  });

  it('should do nothing without a database', async () => {
    expect(await backWhenDone({ openDb: () => null })()).to.equal(false);
  });
});
