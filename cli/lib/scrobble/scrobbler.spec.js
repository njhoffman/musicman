const fs = require('fs');
const os = require('os');
const path = require('path');

const { createScrobbler, playQueue, submits } = require('./scrobbler.js');

describe('scrobbler', () => {
  const song = { file: '/a.mp3', artist: 'Radiohead', title: 'Airbag', album: 'OK', duration: 200 };
  const start = 1_800_000_000_000;
  let clock;
  let status;
  let plays;
  let timers;
  let api;
  let scrobbler;
  beforeEach(() => {
    clock = start;
    status = { state: 'playing', track: { ...song, position: 0 } };
    plays = [];
    timers = [];
    api = {
      canSubmit: creds => Boolean(creds.session),
      scrobble: sinon.spy(async batch => ({ accepted: batch.length, ignored: 0 })),
      nowPlaying: sinon.stub().resolves()
    };
    const player = { state: async () => status };
    scrobbler = createScrobbler({
      config: {},
      players: { mpd: player, spotify: player },
      queue: { read: () => plays, write: list => (plays = list) },
      credentials: () => ({ session: 's' }),
      api,
      now: () => clock,
      setTimer: (run, ms) => timers.push({ run, ms }),
      clearTimer: () => {}
    });
  });
  const after = async (seconds, change = {}, source = 'mpd') => {
    clock += seconds * 1000;
    status = { ...status, ...change };
    await scrobbler.observe(source);
    await scrobbler.flush();
  };
  const submitted = () => api.scrobble.args.flatMap(([batch]) => batch);

  it('should submit a song once half of it was heard', async () => {
    await after(0);
    expect(api.nowPlaying.firstCall.args[0]).to.include({ title: 'Airbag', artist: 'Radiohead' });
    expect(timers[0].ms).to.equal(100500);
    await after(99);
    expect(submitted()).to.deep.equal([]);
    await after(2);
    expect(submitted()).to.deep.equal([
      { artist: 'Radiohead', title: 'Airbag', album: 'OK', duration: 200, startedAt: start / 1000 }
    ]);
    expect(plays).to.deep.equal([]);
    await after(50);
    expect(submitted()).to.have.length(1);
  });

  it('should credit the song playing at the start with what played of it before', async () => {
    // started (a daemon restart) at 3:00 of a 200 second song: 20 more seconds make half
    await after(0, { track: { ...song, position: 80 } });
    expect(timers[0].ms).to.equal(20500);
    await after(21);
    expect(submitted()).to.have.length(1);
    expect(submitted()[0].startedAt).to.equal(start / 1000 - 80);
    // a later song counts from where it was first seen, a seek ahead included
    await after(0, { track: { ...song, file: '/b.mp3', title: 'B', position: 150 } });
    await after(60, { track: { ...song, file: '/c.mp3', title: 'C', position: 0 } });
    expect(submitted()).to.have.length(1);
  });

  it('should not count the time it was paused', async () => {
    await after(0);
    await after(50, { state: 'paused' });
    await after(500, { state: 'playing' });
    await after(40);
    expect(submitted()).to.deep.equal([]);
    await after(11);
    expect(submitted()).to.have.length(1);
  });

  it('should leave out skipped songs and count the one before a change', async () => {
    await after(0);
    await after(20, { track: { ...song, file: '/b.mp3', title: 'B', position: 0 } });
    expect(submitted()).to.deep.equal([]);
    await after(150, { track: { ...song, file: '/c.mp3', title: 'C', position: 0 } });
    expect(submitted().map(({ title }) => title)).to.deep.equal(['B']);
  });

  it('should need 4 minutes of a long song, and leave out short ones', async () => {
    status.track.duration = 1000;
    await after(0);
    await after(239);
    expect(submitted()).to.deep.equal([]);
    await after(1, {
      track: { ...song, title: 'Short', file: '/s.mp3', duration: 30, position: 0 }
    });
    expect(submitted()).to.have.length(1);
    await after(30);
    expect(submitted()).to.have.length(1);
  });

  it('should count a song that plays again', async () => {
    await after(0);
    await after(150, { track: { ...song, position: 150 } });
    await after(50, { track: { ...song, position: 0 } });
    await after(101, { track: { ...song, position: 101 } });
    expect(submitted()).to.have.length(2);
  });

  it('should keep plays Last.fm did not take, until it does', async () => {
    const take = api.scrobble;
    api.scrobble = sinon.stub().rejects(new Error('busy'));
    await after(0);
    await after(101);
    expect(plays).to.have.length(1);
    expect(timers[timers.length - 1].ms).to.equal(600000);
    api.scrobble = take;
    await scrobbler.flush();
    expect(plays).to.deep.equal([]);
    expect(submitted()).to.have.length(1);
  });

  it('should keep no plays without a login', async () => {
    api.canSubmit = () => false;
    await after(0);
    await after(150);
    expect(plays).to.deep.equal([]);
    expect(api.nowPlaying.called).to.equal(false);
  });

  it('should submit only what the config says', () => {
    expect(submits({}, 'mpd', {})).to.equal(true);
    expect(submits({}, 'spotify', { trackId: 'x' })).to.equal(false);
    expect(submits({}, 'spotify', { local: true })).to.equal(true);
    expect(submits({ scrobble: { spotify: 'all' } }, 'spotify', {})).to.equal(true);
    expect(submits({ scrobble: { spotify: 'off' } }, 'spotify', { local: true })).to.equal(false);
    expect(submits({ scrobble: { mpd: false } }, 'mpd', {})).to.equal(false);
    expect(submits({ scrobble: { enabled: false } }, 'mpd', {})).to.equal(false);
  });

  it('should keep the plays that wait in a file', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'scrobble-'));
    const queue = playQueue(path.join(directory, 'state', 'scrobbles.json'));
    expect(queue.read()).to.deep.equal([]);
    queue.write([{ title: 'A' }]);
    expect(queue.read()).to.deep.equal([{ title: 'A' }]);
    fs.rmSync(directory, { recursive: true });
  });
});
