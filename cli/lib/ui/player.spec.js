const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const playerCommand = require('../commands/player.js');
const { openDatabase, setMeta } = require('../db/database.js');
const { backKey } = require('../player/back.js');
const { libraryService } = require('./library.js');
const { maxSpotifyAdds, playerService } = require('./player.js');
const { createHandler, startServer } = require('./server.js');

describe('musicman ui player', () => {
  const trackId = '0Q7a3AbWpEr162RRDyz5u6';
  let directory;
  let config;
  let db;
  let library;
  let ids;
  let mpd;
  let spotify;
  let remote;
  let queued;
  let added;
  let service;

  const fakePlayer = (source, status, extra = {}) => {
    const player = {
      source,
      name: source === 'mpd' ? 'MPD' : 'Spotify',
      shuffleModes: ['off', 'on'],
      repeatModes: ['off', 'playlist'],
      calls: [],
      asked: 0,
      status: { volume: 50, shuffle: false, repeat: 'off', ...status },
      state: async () => {
        player.asked += 1;
        return player.status;
      },
      snapshot: async () => ({ files: ['before.mp3'], position: 0, elapsed: 5, modes: {} }),
      ...extra
    };
    [
      'toggle',
      'play',
      'pause',
      'stop',
      'next',
      'prev',
      'seekTo',
      'setVolume',
      'shuffle',
      'repeat',
      'jump',
      'remove'
    ].forEach(name => {
      player[name] = async (...args) => player.calls.push([name, ...args]);
    });
    return player;
  };
  const track = extra => ({
    title: 'T',
    artist: 'A',
    album: '',
    position: 3,
    duration: 90,
    ...extra
  });

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-ui-player-'));
    config = {
      mpd: { baseDirectory: directory },
      rating: { tag: 'POPM', max: 5 },
      library: {
        tags: [
          { id: 'TPE1', name: 'artist' },
          { id: 'TIT2', name: 'title' },
          { id: 'TXXX.sp_track_id', name: 'sp_track_id' }
        ]
      }
    };
    db = openDatabase(':memory:');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    ids = ['One', 'Two', 'Three'].map(title => {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO songs (path, mtime, size, duration) VALUES (?, 1, 1, 90)')
        .run(`${title}.mp3`);
      tag.run(lastInsertRowid, 'TIT2', title);
      tag.run(lastInsertRowid, 'TPE1', 'Low');
      return Number(lastInsertRowid);
    });
    tag.run(ids[0], 'TXXX.sp_track_id', trackId);
    library = libraryService({ db, config });
    mpd = fakePlayer('mpd', {
      state: 'playing',
      queue: { position: 1, length: 2 },
      track: track({ file: path.join(directory, 'Two.mp3') })
    });
    spotify = fakePlayer('spotify', { state: null, track: null });
    remote = fakePlayer('spotify', { state: null, track: null }, { remote: true });
    queued = [];
    added = [];
    const keptOpen = new Proxy(db, {
      get: (target, name) =>
        name === 'close'
          ? () => {}
          : _.isFunction(target[name])
            ? target[name].bind(target)
            : target[name]
    });
    service = playerService({
      db,
      config,
      library,
      players: [spotify, mpd, remote],
      client: () => ({
        get: async () => ({
          queue: [{ id: trackId, name: 'One', artists: [{ name: 'Low' }], duration_ms: 90000 }]
        }),
        request: async (method, url) => added.push(url)
      }),
      run: args =>
        playerCommand.run({
          ...args,
          settle: 0,
          env: { XDG_RUNTIME_DIR: directory },
          openDb: () => keptOpen,
          queue: async (mpdConfig, files, options) => {
            queued.push([files, options]);
            return files.length;
          },
          next: async (mpdConfig, files) => {
            added.push(...files);
            return files.length;
          }
        })
    });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const refused = async (promise, status, text) => {
    const err = await promise.then(
      () => null,
      error => error
    );
    expect(err, 'an error').to.be.an('error');
    expect(err.status).to.equal(status);
    expect(err.message).to.match(text);
  };

  it('should show the player in use with its library song', async () => {
    const state = await service.state();
    expect(state).to.include({ active: 'mpd', back: null });
    expect(state.players).to.have.lengthOf(1);
    expect(state.players[0]).to.include({ source: 'mpd', state: 'playing', shuffle: 'off' });
    expect(state.players[0].track).to.include({ songId: ids[1], position: 3 });
  });

  it('should find the library song of a Spotify track, and prefer the device in use', async () => {
    mpd.status.state = 'stopped';
    spotify.status = { state: 'paused', track: track({ trackId }) };
    remote.status = { state: 'playing', track: track({ trackId: 'x', artUrl: 'art' }) };
    const { active, players } = await service.state();
    expect(active).to.equal('spotify');
    expect(_.map(players, 'source')).to.deep.equal(['mpd', 'spotify']);
    expect(players[1]).to.include({ remote: true, state: 'playing' });
    expect(players[1].track).to.include({ songId: null, artUrl: 'art' });
    remote.status = { state: null };
    await service.control({ source: 'mpd', action: 'stop' });
    expect((await service.state()).players[1].track).to.include({ songId: ids[0] });
  });

  it('should ask for another device rarely, and again after a command', async () => {
    mpd.status.state = 'paused';
    await service.state();
    await service.state();
    expect(remote.asked).to.equal(1);
    expect(mpd.asked).to.equal(2);
    await service.control({ source: 'mpd', action: 'next' });
    expect(remote.asked).to.be.above(1);
  });

  it('should command the player shown, and refuse what it does not take', async () => {
    spotify.status = { state: 'paused', repeat: 'off', track: track({ trackId }) };
    const { players } = await service.control({
      source: 'spotify',
      action: 'repeat',
      value: 'playlist'
    });
    expect(spotify.calls).to.deep.equal([['repeat', 'playlist']]);
    expect(players[1].repeat).to.equal('playlist');
    await service.control({ source: 'mpd', action: 'seek', value: 30.4 });
    await service.control({ source: 'mpd', action: 'vol', value: 20 });
    expect(mpd.calls).to.deep.equal([
      ['seekTo', 30],
      ['setVolume', 20]
    ]);
    await refused(service.control({ source: 'mpd', action: 'vol', value: 200 }), 400, /0 to 100/);
    await refused(service.control({ source: 'mpd', action: 'seek', value: '1' }), 400, /number/);
    await refused(service.control({ source: 'mpd', action: 'constructor' }), 400, /No action/);
    await refused(service.control({ source: 'radio', action: 'next' }), 400, /No player/);
    await refused(
      service.control({ source: 'mpd', action: 'shuffle', value: 'sideways' }),
      409,
      /shuffle takes/
    );
    expect(mpd.calls).to.have.lengthOf(2);
  });

  it('should play songs in MPD in the order given, with a way back', async () => {
    const answer = await service.play({ ids: [ids[2], ids[0], 999], label: 'An album' });
    expect(answer.done).to.deep.equal({ source: 'mpd', count: 2 });
    expect(queued[0][0]).to.deep.equal(['Three.mp3', 'One.mp3']);
    expect(queued[0][1]).to.include({ replace: true });
    expect(answer.back).to.include({ source: 'mpd', title: 'T' });
  });

  it('should pause Spotify for songs in MPD', async () => {
    mpd.status = { state: 'stopped', track: null };
    spotify.status = { state: 'playing', track: track({ trackId }) };
    const { back } = await service.play({ ids: [ids[1]], shuffle: true });
    expect(spotify.calls).to.deep.equal([['pause']]);
    expect(back).to.include({ source: 'spotify' });
  });

  it('should add songs to the player in use, not too many to Spotify', async () => {
    await service.add({ ids: [ids[1], ids[2]] });
    expect(added).to.deep.equal(['Two.mp3', 'Three.mp3']);
    added = [];
    mpd.status = { state: 'stopped', track: null };
    spotify.status = { state: 'playing', track: track({ trackId }) };
    const { done } = await service.add({ ids: [ids[0]] });
    expect(done).to.deep.equal({ source: 'spotify', count: 1 });
    expect(added[0]).to.contain(trackId);
    library.pairs = () => _.times(maxSpotifyAdds + 1, () => ['x', {}]);
    await refused(service.add({ ids }), 409, /at most 50/);
  });

  it('should stay with the player that played last when both are paused', async () => {
    spotify.status = { state: 'paused', track: track({ trackId }) };
    expect((await service.state()).active).to.equal('mpd');
    mpd.status.state = 'paused';
    expect((await service.state()).active).to.equal('mpd');
    await service.add({ ids: [ids[2]] });
    expect(added).to.deep.equal(['Three.mp3']);
  });

  it('should refuse songs that are gone, and going back to nothing', async () => {
    await refused(service.play({ ids: [] }), 400, /song ids/);
    await refused(service.play({ ids: ['1'] }), 400, /song ids/);
    await refused(service.play({ ids: [999] }), 404, /not in the library/);
    await refused(service.back(), 409, /./);
  });

  it('should carry out commands one after another', async () => {
    const order = [];
    mpd.next = async () => {
      order.push('next');
      await new Promise(resolve => setTimeout(resolve, 20));
      order.push('done');
    };
    await Promise.all([
      service.control({ source: 'mpd', action: 'next' }),
      service.control({ source: 'mpd', action: 'next' })
    ]);
    expect(order).to.deep.equal(['next', 'done', 'next', 'done']);
  });

  it('should answer the routes of the bar', async () => {
    mpd.queue = async () => ({
      length: 2,
      current: 1,
      tracks: [{ id: 9, position: 2, title: 'One', file: path.join(directory, 'One.mp3') }]
    });
    setMeta(db, backKey, { source: 'mpd', track: { title: 'B' }, stopped: true });
    const server = await startServer(
      createHandler({ db, config, library, playback: service, actions: {} }),
      { port: 0 }
    );
    const url = `http://127.0.0.1:${server.address().port}/api/player`;
    const post = async (route, body = {}) => {
      const response = await fetch(`${url}/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return [response.status, await response.json()];
    };
    try {
      const state = await (await fetch(url)).json();
      expect(state.back).to.deep.include({ title: 'B', stopped: true });
      const queue = await (await fetch(`${url}/queue?source=mpd`)).json();
      expect(queue.tracks[0]).to.deep.equal({ id: 9, position: 2, title: 'One', songId: ids[0] });
      const other = await (await fetch(`${url}/queue?source=spotify`)).json();
      expect(other.tracks[0]).to.include({ title: 'One', artist: 'Low', songId: ids[0] });
      expect((await fetch(`${url}/queue?source=x`)).status).to.equal(400);
      expect((await post('queue/9/jump'))[0]).to.equal(200);
      expect((await post('queue/9/remove'))[0]).to.equal(200);
      expect((await post('queue/9/shuffle'))[0]).to.equal(404);
      expect(mpd.calls).to.deep.equal([
        ['jump', 9],
        ['remove', 9]
      ]);
      expect((await post('play', { ids: [ids[0]] }))[1].done.count).to.equal(1);
      expect((await post('control', { source: 'mpd', action: 'next' }))[0]).to.equal(200);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
