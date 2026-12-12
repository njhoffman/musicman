const { expect } = require('chai');
const { keptSmartShuffle, noteSmartShuffle } = require('../status/smartShuffle.js');

const { describeState, parseArgs, parseSeek, parseVolume, run } = require('./player.js');
const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { backKey } = require('../player/back.js');
const { detourKey } = require('../player/detour.js');
const { backFile } = require('../player/backFile.js');

describe('Player command', () => {
  const config = { mpd: { baseDirectory: '/music' } };
  const track = { title: 'Song', artist: 'Artist', position: 61, duration: 200 };

  // a player with a fixed state that records the controls used
  const fakePlayer = (source, state, extra = {}) => {
    const calls = [];
    let reads = 0;
    const record =
      name =>
      async (...args) => {
        calls.push([name, ...args]);
      };
    return {
      calls,
      source,
      name: source === 'mpd' ? 'MPD' : 'Spotify',
      // a playing fake moves on with each read, like a playing player (choosePlayer checks Spotify's)
      state: async () => {
        const result = {
          state,
          volume: 50,
          shuffle: false,
          repeat: 'off',
          track: state ? track : null,
          ...extra
        };
        reads += 0.06;
        return state === 'playing' && result.track
          ? {
              ...result,
              track: { ...result.track, position: (result.track.position || 0) + reads }
            }
          : result;
      },
      ...Object.fromEntries(
        [
          'toggle',
          'play',
          'pause',
          'stop',
          'next',
          'prev',
          'seek',
          'seekTo',
          'volume',
          'setVolume',
          'shuffle',
          'repeat'
        ].map(name => [name, record(name)])
      ),
      queue: async count => ({
        length: 5,
        current: 2,
        tracks: [{ position: 3, title: 'Next', artist: 'A', duration: 90 }].slice(0, count)
      })
    };
  };

  const songs = [
    ['/music/a.mp3', { title: 'A', sp_track_id: 'ta' }],
    ['/music/b.mp3', { title: 'B' }],
    ['/music/c.mp3', { title: 'C', sp_track_id: 'tc' }]
  ];

  // runs the command with fakes, recording queued MPD songs, played Spotify ids and Web API requests
  const runWith = async (terms, players, extra = {}) => {
    const queued = [];
    const played = [];
    const requests = [];
    const nexts = [];
    const result = await run({
      options: { terms },
      config,
      players,
      settle: 0,
      find: async ({ terms: searched }) => (searched.includes('none') ? [] : songs),
      queue: async (mpdConfig, paths, options) => {
        queued.push([paths, options]);
        return paths.length;
      },
      next: async (mpdConfig, paths) => {
        nexts.push(paths);
        return paths.length;
      },
      play: async (client, ids) => {
        played.push(ids);
        return { device: 'charon', count: ids.length };
      },
      client: () => ({
        request: async (method, url) => requests.push([method, url]),
        get: async () => ({
          queue: [{ name: 'Up', artists: [{ name: 'X' }, { name: 'Y' }], duration_ms: 125000 }]
        })
      }),
      ...extra
    });
    return { result, queued, nexts, played, requests };
  };

  describe('parseArgs', () => {
    it('should read the player, the action and its arguments, status by default', () => {
      expect(parseArgs([])).to.deep.equal({ source: null, action: 'status', args: [] });
      expect(parseArgs(['MPD', 'seek', '-30'])).to.deep.equal({
        source: 'mpd',
        action: 'seek',
        args: ['-30']
      });
      expect(parseArgs(['volume', '+5']).action).to.equal('vol');
      expect(parseArgs(['previous']).action).to.equal('prev');
      expect(parseArgs(['play', 'context:Study']).args).to.deep.equal(['context:Study']);
    });

    it('should refuse unknown actions and values they do not take', () => {
      expect(() => parseArgs(['skip'])).to.throw("Unknown action 'skip'");
      expect(() => parseArgs(['seek', 'later'])).to.throw('seek takes +seconds');
      expect(() => parseArgs(['vol', '150'])).to.throw('vol takes');
      expect(() => parseArgs(['shuffle', 'smart'])).to.throw(
        'shuffle takes off, on, albums, ratings, toggle'
      );
      expect(() => parseArgs(['repeat', 'all'])).to.throw('repeat takes off, playlist, track');
      expect(() => parseArgs(['queue', 'all'])).to.throw('queue takes a count');
      expect(() => parseArgs(['add'])).to.throw('add needs search terms');
    });

    it('should read relative and absolute seek positions and volumes', () => {
      expect(parseSeek('+30')).to.deep.equal({ relative: 30 });
      expect(parseSeek('-30')).to.deep.equal({ relative: -30 });
      expect(parseSeek('90')).to.deep.equal({ absolute: 90 });
      expect(parseSeek('1:30')).to.deep.equal({ absolute: 90 });
      expect(() => parseSeek('1:75')).to.throw();
      expect(parseVolume('-5')).to.deep.equal({ relative: -5 });
      expect(parseVolume('40')).to.deep.equal({ absolute: 40 });
    });
  });

  describe('controls', () => {
    it('should act on the active player, Spotify when both play, and show its state', async () => {
      const spotify = fakePlayer('spotify', 'playing');
      const mpd = fakePlayer('mpd', 'playing');
      const { result } = await runWith(['next'], [spotify, mpd]);
      expect(spotify.calls).to.deep.equal([['next']]);
      expect(mpd.calls).to.be.empty;
      expect(result).to.include({ source: 'spotify', action: 'next', state: 'playing' });
    });

    it('should act on the player named first, and refuse one that is not running', async () => {
      const spotify = fakePlayer('spotify', 'playing');
      const mpd = fakePlayer('mpd', 'stopped');
      await runWith(['mpd', 'play'], [spotify, mpd]);
      expect(mpd.calls).to.deep.equal([['play']]);
      await runWith(['spotify', 'vol', '+5'], [fakePlayer('spotify', null), mpd]).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('Spotify is not running')
      );
    });

    it('should act on Spotify on another device when the desktop app is not running', async () => {
      const remote = { ...fakePlayer('spotify', 'playing'), remote: true };
      const mpd = fakePlayer('mpd', 'playing');
      // MPD plays, so choosing the active player leaves the remote one out; naming Spotify asks it
      await runWith(['spotify', 'next'], [fakePlayer('spotify', null), mpd, remote]);
      expect(remote.calls).to.deep.equal([['next']]);
      expect(mpd.calls).to.deep.equal([]);
      await runWith(['pause'], [fakePlayer('spotify', null), fakePlayer('mpd', 'stopped'), remote]);
      expect(remote.calls).to.deep.equal([['next'], ['pause']]);
    });

    it('should seek and set the volume relatively or absolutely, and step repeat', async () => {
      const mpd = fakePlayer('mpd', 'paused');
      await runWith(['seek', '-30'], [mpd]);
      await runWith(['seek', '1:30'], [mpd]);
      await runWith(['vol', '+5'], [mpd]);
      await runWith(['vol', '40'], [mpd]);
      await runWith(['shuffle', 'toggle'], [mpd]);
      await runWith(['repeat', 'next'], [mpd]);
      expect(mpd.calls).to.deep.equal([
        ['seek', -30],
        ['seekTo', 90],
        ['volume', 5],
        ['setVolume', 40],
        ['shuffle', 'toggle'],
        ['repeat', 'playlist']
      ]);
    });

    it('should show shuffle as set once the app shows it, not the state before', async () => {
      const spotify = fakePlayer('spotify', 'playing');
      const states = [true, true, true, false];
      const read = spotify.state;
      spotify.state = async () => ({
        ...(await read()),
        shuffle: states.length > 1 ? states.shift() : states[0]
      });
      const { result } = await runWith(['spotify', 'shuffle', 'off'], [spotify]);
      expect(spotify.calls).to.deep.equal([['shuffle', 'off']]);
      expect(result).to.include({ source: 'spotify', action: 'shuffle' });
      expect(states).to.deep.equal([false]);
    });

    it('should forget Smart Shuffle when shuffle is set on Spotify', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-smart-'));
      const file = path.join(dir, 'library.sqlite');
      try {
        const keep = openDatabase(file);
        noteSmartShuffle(keep, true);
        keep.close();
        await runWith(['spotify', 'shuffle', 'on'], [fakePlayer('spotify', 'playing')], {
          openDb: () => openDatabase(file)
        });
        const conn = openDatabase(file);
        expect(keptSmartShuffle(conn)).to.equal(false);
        conn.close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('should show the status without sending anything, and fail when nothing runs', async () => {
      const mpd = fakePlayer('mpd', 'stopped');
      const { result } = await runWith([], [fakePlayer('spotify', null), mpd]);
      expect(result).to.include({ source: 'mpd', action: 'status', state: 'stopped' });
      expect(mpd.calls).to.be.empty;
      await runWith(['next'], [fakePlayer('spotify', null), fakePlayer('mpd', null)]).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('Neither MPD nor Spotify is running')
      );
    });

    it('should describe a player state in one line', () => {
      expect(
        describeState(
          { name: 'Spotify' },
          { state: 'playing', track, volume: 80, shuffle: true, repeat: 'track' }
        )
      ).to.equal(
        'Spotify playing  ·  Artist - Song  ·  1:01 / 3:20  ·  vol 80%  ·  shuffle on  ·  repeat track'
      );
      expect(describeState({ name: 'MPD' }, { state: 'stopped', volume: null })).to.equal(
        'MPD stopped'
      );
    });
  });

  describe('play and add search results', () => {
    it('should play songs in MPD when no player is active, replacing the queue', async () => {
      const mpd = fakePlayer('mpd', 'stopped');
      const spotify = fakePlayer('spotify', null);
      const { queued, result } = await runWith(['play', 'context:Study'], [spotify, mpd]);
      expect(queued).to.deep.equal([
        [
          ['a.mp3', 'b.mp3', 'c.mp3'],
          { replace: true, modes: { random: 0, repeat: 0, single: 0, consume: 0 } }
        ]
      ]);
      expect(result.result).to.deep.equal({ source: 'mpd', count: 3 });
    });

    it('should add songs after the current MPD song, or to the queue of a stopped MPD', async () => {
      const { nexts } = await runWith(['mpd', 'add', 'rating:5'], [fakePlayer('mpd', 'playing')]);
      expect(nexts).to.deep.equal([['a.mp3', 'b.mp3', 'c.mp3']]);
      const { queued } = await runWith(['add', 'rating:5'], [fakePlayer('mpd', 'stopped')]);
      expect(queued[0][1]).to.deep.equal({ replace: false });
    });

    it('should play in MPD as player.search and the switches say, pausing Spotify', async () => {
      const search = { order: 'shuffle', repeat: 'playlist' };
      const runPlay = async switches => {
        const spotify = fakePlayer('spotify', 'playing');
        const { queued } = await runWith(['play', 'x'], [spotify, fakePlayer('mpd', 'stopped')], {
          options: { terms: ['play', 'x'], switches },
          config: { ...config, player: { search } },
          random: () => 0
        });
        expect(spotify.calls).to.deep.equal([['pause']]);
        return queued[0];
      };
      const [shuffled, { modes }] = await runPlay({});
      expect(shuffled).to.deep.equal(['b.mp3', 'c.mp3', 'a.mp3']);
      expect(modes).to.include({ random: 0, repeat: 1, single: 0 });
      const [straight, other] = await runPlay({ straight: true, repeat: 'track' });
      expect(straight).to.deep.equal(['a.mp3', 'b.mp3', 'c.mp3']);
      expect(other.modes).to.include({ repeat: 1, single: 1 });
    });

    it('should add songs to a Spotify playlist with --to, leaving out those it holds', async () => {
      const requests = [];
      const { result } = await runWith(['add', 'x'], [fakePlayer('spotify', 'playing')], {
        options: { terms: ['add', 'x'], switches: { to: 'road trip' } },
        client: () => ({
          get: async () => ({ name: 'Road Trip' }),
          paginate: async url =>
            url.startsWith('/me/playlists')
              ? [{ id: 'p1', name: 'Road Trip', owner: { id: 'me' } }]
              : [{ item: { id: 'ta', name: 'A', type: 'track' }, track: { id: 'ta', name: 'A' } }],
          request: async (...args) => requests.push(args)
        })
      });
      expect(requests).to.deep.equal([
        ['POST', '/playlists/p1/items', { uris: ['spotify:track:tc'] }]
      ]);
      expect(result).to.deep.equal({ playlistId: 'p1', added: 1, missing: 1 });
    });

    it('should keep the playlist cache in step with --to, as a refresh would read it', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-addto-'));
      const file = path.join(dir, 'musicman.sqlite');
      try {
        const db = openDatabase(file);
        db.prepare(
          "INSERT INTO spotify_playlists (id, name, snapshot_id) VALUES ('p1', 'Road Trip', 'before')"
        ).run();
        db.close();
        await runWith(['add', 'x'], [fakePlayer('spotify', 'playing')], {
          options: { terms: ['add', 'x'], switches: { to: 'road trip' } },
          openDb: () => openDatabase(file),
          client: () => ({
            get: async () => ({ name: 'Road Trip' }),
            paginate: async url =>
              url.startsWith('/me/playlists')
                ? [{ id: 'p1', name: 'Road Trip', owner: { id: 'me' } }]
                : [],
            request: async () => ({ snapshot_id: 'after' })
          })
        });
        const check = openDatabase(file);
        expect(
          check.prepare("SELECT snapshot_id FROM spotify_playlists WHERE id = 'p1'").get()
        ).to.deep.equal({ snapshot_id: 'after' });
        expect(
          check
            .prepare(
              "SELECT track_id FROM spotify_playlist_tracks WHERE playlist_id = 'p1' ORDER BY 1"
            )
            .all()
        ).to.deep.equal([{ track_id: 'ta' }, { track_id: 'tc' }]);
        // not as synced: the next sync reads them as a refresh would
        expect(check.prepare('SELECT COUNT(*) AS n FROM spotify_synced').get().n).to.equal(0);
        check.close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('should play the Spotify ids of songs on the active Spotify with --main, leaving out songs without one', async () => {
      const spotify = fakePlayer('spotify', 'paused');
      const mpd = fakePlayer('mpd', 'stopped');
      const { played, queued, result } = await runWith(['play', 'mood:Mellow'], [spotify, mpd], {
        options: { terms: ['play', 'mood:Mellow'], switches: { main: true } }
      });
      expect(played).to.deep.equal([['ta', 'tc']]);
      expect(queued).to.be.empty;
      expect(result.result).to.deep.equal({ source: 'spotify', count: 2, device: 'charon' });
    });

    it('should add songs to the Spotify queue one track at a time', async () => {
      const { requests } = await runWith(
        ['spotify', 'add', 'mood:Mellow'],
        [fakePlayer('spotify', 'playing')]
      );
      expect(requests).to.deep.equal([
        ['POST', '/me/player/queue?uri=spotify%3Atrack%3Ata'],
        ['POST', '/me/player/queue?uri=spotify%3Atrack%3Atc']
      ]);
    });

    it('should fail when no song matches, or none has a Spotify id', async () => {
      await runWith(['play', 'none'], [fakePlayer('mpd', 'stopped')]).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('No songs match none')
      );
      await runWith(['spotify', 'play', 'x'], [fakePlayer('spotify', 'playing')], {
        find: async () => [songs[1]]
      }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('None of the 1 matching song has a Spotify id')
      );
    });
  });

  describe('video', () => {
    it('should open the video of the song playing, and say when it has none', async () => {
      const { openDatabase } = require('../db/database.js');
      const db = openDatabase(':memory:');
      const close = db.close.bind(db);
      db.close = () => {};
      try {
        const id = db
          .prepare("INSERT INTO songs (path, mtime, size) VALUES ('a.mp3', 1, 1)")
          .run().lastInsertRowid;
        db.prepare(
          "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.video_url', 'https://v')"
        ).run(id);
        const launched = [];
        const mpd = fakePlayer('mpd', 'paused', { track: { ...track, file: '/music/a.mp3' } });
        const { result } = await runWith(['video'], [mpd], {
          openDb: () => db,
          launch: (...args) => launched.push(args)
        });
        expect(result.result).to.include({ url: 'https://v', file: '/music/a.mp3' });
        expect(launched).to.have.length(1);
        const failed = await runWith(
          ['video'],
          [fakePlayer('mpd', 'paused', { track: { ...track, file: '/music/b.mp3' } })],
          {
            openDb: () => db,
            launch: () => {}
          }
        ).catch(err => err.message);
        expect(failed).to.match(/not a library song|no video_url/);
      } finally {
        close();
      }
    });
  });

  describe('queue', () => {
    it('should list the MPD queue after the song playing', async () => {
      const { result } = await runWith(['queue', '1'], [fakePlayer('mpd', 'playing')]);
      expect(result).to.deep.equal({
        source: 'mpd',
        length: 5,
        tracks: [{ position: 3, title: 'Next', artist: 'A', duration: 90 }]
      });
    });

    it('should print the queue and the status as JSON with --format json, and refuse other formats', async () => {
      const printed = [];
      const out = { write: text => printed.push(JSON.parse(text)) };
      const json = terms => ({ options: { terms, switches: { format: 'json' } }, out });
      await runWith(['queue', '1'], [fakePlayer('mpd', 'playing')], json(['queue', '1']));
      expect(printed[0]).to.deep.include({ source: 'mpd', length: 5 });
      await runWith(['status'], [fakePlayer('mpd', 'playing')], json(['status']));
      expect(printed[1]).to.include({ source: 'mpd', state: 'playing' });
      const failed = await runWith(['status'], [fakePlayer('mpd', 'playing')], {
        options: { terms: ['status'], switches: { format: 'csv' } }
      }).catch(err => err.message);
      expect(failed).to.match(/--format takes json/);
    });

    it('should list the Spotify queue from the Web API', async () => {
      const { result } = await runWith(['queue'], [fakePlayer('spotify', 'playing')]);
      expect(result).to.deep.equal({
        source: 'spotify',
        tracks: [{ title: 'Up', artist: 'X, Y', duration: 125 }]
      });
    });
  });

  describe('back', () => {
    let db;
    beforeEach(() => {
      db = openDatabase(':memory:');
    });
    afterEach(() => db.close());
    // the in-memory database, kept open when the command closes it
    const openDb = () => ({ prepare: sql => db.prepare(sql), close: () => {} });
    const snapshot = { files: ['main.mp3'], position: 0, elapsed: 61, modes: { random: '1' } };
    const mpdWith = (state, file, extra = {}) => {
      const player = fakePlayer('mpd', state, {
        track: { ...track, file: `/music/${file}` }
      });
      player.snapshot = async () => snapshot;
      player.restore = async point => {
        player.calls.push(['restore', point]);
        return { count: point.files.length, skipped: 0, position: point.position };
      };
      return Object.assign(player, extra);
    };

    it('should remember the MPD queue before play replaces it, and go back to it', async () => {
      const mpd = mpdWith('playing', 'main.mp3');
      await runWith(['play', 'artist:Radiohead'], [mpd], { openDb });
      expect(getMeta(db, backKey)).to.include({ source: 'mpd' });
      expect(getMeta(db, backKey).side).to.deep.equal({
        source: 'mpd',
        ids: ['/music/a.mp3', '/music/b.mp3', '/music/c.mp3'],
        label: 'artist:Radiohead'
      });
      const { result } = await runWith(['back'], [mpd], { openDb });
      expect(mpd.calls).to.deep.include(['restore', snapshot]);
      expect(result).to.include({ source: 'mpd', action: 'back' });
      expect(result.result).to.include({ count: 1, position: 0 });
      expect(getMeta(db, backKey)).to.equal(null);
    });

    it('should return to the main list after several side trips in a row', async () => {
      await runWith(['play', 'artist:Radiohead'], [mpdWith('playing', 'main.mp3')], { openDb });
      const onSide = mpdWith('playing', 'b.mp3', {
        snapshot: async () => ({ files: ['a.mp3', 'b.mp3', 'c.mp3'], position: 1 })
      });
      await runWith(['play', 'artist:Portishead'], [onSide], { openDb });
      expect(getMeta(db, backKey).mpd).to.deep.equal(snapshot);
    });

    it('should not remember anything for add, or when the songs fail to play', async () => {
      await runWith(['add', 'artist:Radiohead'], [mpdWith('playing', 'main.mp3')], { openDb });
      await runWith(['play', 'none'], [mpdWith('playing', 'main.mp3')], { openDb }).catch(
        () => null
      );
      expect(getMeta(db, backKey)).to.equal(null);
    });

    it('should play the side trip even when what played cannot be read', async () => {
      const mpd = mpdWith('playing', 'main.mp3', {
        snapshot: async () => {
          throw new Error('MPD went away');
        }
      });
      const { queued } = await runWith(['play', 'artist:Radiohead'], [mpd], { openDb });
      expect(queued).to.have.length(1);
      expect(getMeta(db, backKey)).to.equal(null);
    });

    it('should fail with nothing to go back to, and without a database', async () => {
      await runWith(['back'], [mpdWith('playing', 'main.mp3')], { openDb }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/^Nothing to go back to/)
      );
      await runWith(['back'], [mpdWith('playing', 'main.mp3')]).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/^No library database/)
      );
    });

    describe('from Spotify to MPD', () => {
      const idle = { files: ['old.mp3'], position: null, elapsed: 0, modes: { random: '1' } };
      // MPD stopped with a queue, and Spotify playing t9, each pausing and resuming for real
      const both = () => {
        const log = [];
        let mpdState = 'stopped';
        let spotifyState = 'playing';
        let position = 10;
        const mpd = Object.assign(fakePlayer('mpd', 'stopped'), {
          state: async () => ({
            state: mpdState,
            repeat: 'off',
            track: mpdState === 'stopped' ? null : { ...track, file: '/music/a.mp3' }
          }),
          snapshot: async () => idle,
          stop: async () => {
            mpdState = 'stopped';
            log.push('mpd stop');
          },
          restore: async (point, options) => {
            log.push(['mpd restore', point, options]);
            return { count: 1, skipped: 0, position: null };
          }
        });
        const spotify = Object.assign(fakePlayer('spotify', 'playing'), {
          trackId: 't9',
          state: async () => {
            position += 0.06;
            return {
              state: spotifyState,
              track: { ...track, trackId: spotify.trackId, title: 'Main', position }
            };
          },
          pause: async () => {
            spotifyState = 'paused';
            log.push('spotify pause');
          },
          play: async () => {
            spotifyState = 'playing';
            log.push('spotify play');
          }
        });
        const queue = async (mpdConfig, paths) => {
          mpdState = 'playing';
          log.push('mpd play');
          return paths.length;
        };
        return { log, mpd, spotify, queue };
      };
      const go = (args, { mpd, spotify, queue }, extra = {}) =>
        runWith(args, [spotify, mpd], { openDb, queue, ...extra });

      it('should pause Spotify, and resume it in place with the MPD queue put back', async () => {
        const setup = both();
        await go(['mpd', 'play', 'artist:Radiohead'], setup);
        expect(setup.log).to.deep.equal(['spotify pause', 'mpd play']);
        expect(getMeta(db, backKey)).to.include({ source: 'spotify', resume: 't9' });
        expect(getMeta(db, backKey)).to.include({ returnWhenDone: true });
        const { result } = await go(['back'], setup);
        expect(setup.log.slice(2)).to.deep.equal([
          'mpd stop',
          'spotify play',
          ['mpd restore', idle, { play: false }]
        ]);
        expect(result.source).to.equal('spotify');
        expect(getMeta(db, backKey)).to.equal(null);
      });

      it('should leave songs Spotify lacks to the daemon when adding to it', async () => {
        const setup = both();
        const { requests, result } = await go(['add', 'x'], setup);
        expect(requests).to.have.length(2);
        expect(result.result).to.deep.equal({ source: 'spotify', count: 2, detour: 1 });
        expect(getMeta(db, detourKey)).to.include({ after: 't9' });
        expect(getMeta(db, detourKey).files).to.deep.equal(['/music/b.mp3']);
      });

      it('should count songs added to the temporary playlist as part of it', async () => {
        const setup = both();
        await go(['play', 'artist:Radiohead'], setup);
        await go(['add', 'x'], setup, { find: async () => [['/music/new.mp3', {}]] });
        expect(getMeta(db, backKey).side.ids).to.include('/music/new.mp3');
      });

      it('should return to a Spotify that was only paused', async () => {
        const setup = both();
        await setup.spotify.pause();
        await go(['play', 'artist:Radiohead'], setup);
        expect(getMeta(db, backKey)).to.include({ source: 'spotify', resume: 't9' });
        expect(setup.log).to.deep.equal(['spotify pause', 'mpd play']);
      });

      it('should put the MPD queue back without playing when nothing played before', async () => {
        const { log, mpd, queue } = both();
        const setup = { log, mpd, queue, spotify: fakePlayer('spotify', null) };
        await go(['play', 'artist:Radiohead'], setup);
        expect(getMeta(db, backKey)).to.include({ source: 'mpd', stopped: true });
        await go(['back'], setup);
        expect(log).to.deep.equal(['mpd play', ['mpd restore', idle, { play: false }]]);
      });

      it('should not mark the point with --stay', async () => {
        const setup = both();
        const terms = ['play', 'x'];
        await go(terms, setup, { options: { terms, switches: { stay: true } } });
        expect(getMeta(db, backKey)).to.not.have.property('returnWhenDone');
      });

      it('should keep the point when Spotify moved on and the Web API never said what played', async () => {
        const setup = both();
        await go(['mpd', 'play', 'artist:Radiohead'], setup);
        setup.spotify.trackId = 'other';
        await go(['back'], setup).then(
          () => expect.fail('should reject'),
          err => expect(err.message).to.match(/no longer paused/)
        );
        expect(getMeta(db, backKey)).to.include({ source: 'spotify' });
      });

      it('should return to Spotify after several side trips in MPD', async () => {
        const setup = both();
        await go(['mpd', 'play', 'artist:Radiohead'], setup);
        await go(['mpd', 'play', 'artist:Portishead'], setup);
        expect(getMeta(db, backKey)).to.include({ source: 'spotify', resume: 't9' });
        expect(getMeta(db, backKey).idleMpd).to.deep.equal(idle);
      });

      it('should resume Spotify when the songs cannot be played', async () => {
        const setup = both();
        setup.queue = async () => {
          throw new Error('MPD went away');
        };
        await go(['mpd', 'play', 'artist:Radiohead'], setup).catch(() => null);
        expect(setup.log).to.deep.equal(['spotify pause', 'spotify play']);
        expect(getMeta(db, backKey)).to.equal(null);
      });

      it('should pause MPD for songs on Spotify, and stop Spotify on the way back', async () => {
        const setup = both();
        const mpd = mpdWith('playing', 'main.mp3');
        const spotify = Object.assign(fakePlayer('spotify', 'paused'), {
          pause: async () => setup.log.push('spotify pause')
        });
        await go(['spotify', 'play', 'artist:Radiohead'], { ...setup, mpd, spotify });
        const paused = mpd.calls.some(([name]) => name === 'pause');
        expect(paused).to.equal(true);
        expect(getMeta(db, backKey)).to.include({ source: 'mpd' });
        const playing = Object.assign(fakePlayer('spotify', 'playing'), {
          pause: async () => setup.log.push('spotify pause')
        });
        await go(['back'], { ...setup, mpd, spotify: playing });
        expect(setup.log).to.deep.equal(['spotify pause']);
        expect(mpd.calls).to.deep.include(['restore', snapshot]);
      });

      it('should mark the point with --return, refused outside MPD play and with --main', async () => {
        const setup = both();
        const withReturn = (terms, switches = {}) =>
          go(terms, setup, { options: { terms, switches: { return: true, ...switches } } });
        await withReturn(['mpd', 'play', 'artist:Radiohead']);
        expect(getMeta(db, backKey)).to.include({ returnWhenDone: true });
        for (const [terms, switches, message] of [
          [['spotify', 'play', 'a'], {}, /in MPD/],
          [['mpd', 'play'], {}, /in MPD/],
          [['mpd', 'next'], {}, /goes with play/],
          [['mpd', 'play', 'a'], { main: true }, /--main forgets/]
        ]) {
          await withReturn(terms, switches).then(
            () => expect.fail('should reject'),
            err => expect(err.message).to.match(message)
          );
        }
      });
    });

    it('should leave the back point alone without a database', async () => {
      setMeta(db, backKey, null);
      const { queued } = await runWith(
        ['play', 'artist:Radiohead'],
        [mpdWith('playing', 'main.mp3')]
      );
      expect(queued).to.have.length(1);
    });
  });

  describe('switches', () => {
    // runs with switches, the terms after the action as given
    const runSwitches = (terms, switches, players, extra = {}) =>
      runWith(terms, players, { options: { terms, switches }, ...extra });

    it('should refuse switches that do not go with the action', () => {
      const { checkSwitches } = require('./player.js');
      expect(() => checkSwitches('next', [], { shuffle: true })).to.throw(
        '--shuffle goes with play or add'
      );
      expect(() => checkSwitches('add', ['x'], { main: true })).to.throw('--main goes with play');
      expect(() => checkSwitches('play', [], { peek: true })).to.throw('--peek goes with back');
      expect(() => checkSwitches('back', [], { path: true })).to.throw(
        '--path goes with back --peek'
      );
      expect(() => checkSwitches('play', ['rating:5'], { files: true })).to.throw(
        /not search terms/
      );
      expect(() =>
        checkSwitches('play', ['-'], { files: true, shuffle: true, main: true })
      ).to.not.throw();
    });

    it('should play search results in random order with --shuffle', async () => {
      const { queued } = await runSwitches(
        ['play', 'rating:5'],
        { shuffle: true },
        [fakePlayer('mpd', 'stopped')],
        { random: () => 0 }
      );
      expect(queued[0][0]).to.deep.equal(['b.mp3', 'c.mp3', 'a.mp3']);
    });

    it('should play or add only the songs picked with --fzf', async () => {
      const order = [];
      const spotify = fakePlayer('spotify', 'playing');
      const { state } = spotify;
      spotify.state = async () => {
        order.push('state');
        return state();
      };
      const pick = lines => {
        order.push('pick');
        expect(lines).to.have.length(3);
        return ['/music/c.mp3', '/music/a.mp3'];
      };
      const played = await runSwitches(
        ['play', 'rating:5'],
        { fzf: true },
        [spotify, fakePlayer('mpd', 'stopped')],
        { pick }
      );
      expect(played.queued[0][0]).to.deep.equal(['a.mp3', 'c.mp3']);
      // the state to return to is read once the songs are picked
      expect(order[0]).to.equal('pick');
      const added = await runSwitches(['add'], { fzf: true }, [fakePlayer('mpd', 'playing')], {
        pick
      });
      expect(added.nexts).to.deep.equal([['a.mp3', 'c.mp3']]);
    });

    it('should change nothing when --fzf is cancelled, and refuse it where it does not go', async () => {
      const { checkSwitches } = require('./player.js');
      const mpd = fakePlayer('mpd', 'playing');
      const { queued, result } = await runSwitches(['play'], { fzf: true }, [mpd], {
        pick: () => []
      });
      expect(queued).to.be.empty;
      expect(mpd.calls).to.be.empty;
      expect(result.result).to.equal(null);
      expect(() => checkSwitches('next', [], { fzf: true })).to.throw(
        '--fzf goes with play, add or playlist'
      );
      expect(() => checkSwitches('play', [], { fzf: true, files: true })).to.throw(
        '--fzf picks from search results'
      );
    });

    it('should play the files on stdin in order on MPD, leaving out unknown ones', async () => {
      const { queued, result } = await runSwitches(
        ['play', '-'],
        { files: true },
        [fakePlayer('mpd', 'playing'), fakePlayer('spotify', null)],
        {
          readInput: async () => 'z.mp3\n\n/music/y.mp3\nmissing.mp3\n../outside.mp3\n',
          exists: file => file !== '/music/missing.mp3'
        }
      );
      expect(queued).to.deep.equal([
        [
          ['z.mp3', 'y.mp3'],
          { replace: true, modes: { random: 0, repeat: 0, single: 0, consume: 0 } }
        ]
      ]);
      expect(result.result).to.deep.equal({ source: 'mpd', count: 2 });
    });

    it('should refuse --files on Spotify, and with nothing usable on stdin', async () => {
      const reject = async (promise, message) =>
        promise.then(
          () => expect.fail('should reject'),
          err => expect(err.message).to.match(message)
        );
      await reject(
        runSwitches(['spotify', 'play', '-'], { files: true }, [fakePlayer('spotify', 'playing')]),
        /on MPD only/
      );
      await reject(
        runSwitches(['play'], { files: true }, [fakePlayer('mpd', 'stopped')], {
          readInput: async () => '\n'
        }),
        /got none/
      );
      await reject(
        runSwitches(['add'], { files: true }, [fakePlayer('mpd', 'stopped')], {
          readInput: async () => 'gone.mp3',
          exists: () => false
        }),
        /^None of the 1 path/
      );
    });
  });

  describe('back point published and peeked', () => {
    let db;
    let runtime;
    let env;
    beforeEach(() => {
      db = openDatabase(':memory:');
      runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-back-'));
      env = { XDG_RUNTIME_DIR: runtime };
    });
    afterEach(() => {
      db.close();
      fs.rmSync(runtime, { recursive: true, force: true });
    });
    const openDb = () => ({ prepare: sql => db.prepare(sql), close: () => {} });
    const mpd = file => {
      const player = fakePlayer('mpd', 'playing', { track: { ...track, file: `/music/${file}` } });
      player.snapshot = async () => ({ files: [file], position: 0, elapsed: 1, modes: {} });
      player.restore = async () => ({ count: 1, skipped: 0, position: 0 });
      return player;
    };
    const output = () => {
      const chunks = [];
      return { chunks, write: text => chunks.push(text) };
    };

    it('should publish the back point when play saves it and remove it on back', async () => {
      await runWith(['play', 'artist:Radiohead'], [mpd('main.mp3')], { openDb, env });
      const lines = fs.readFileSync(backFile(env), 'utf8').split('\n');
      expect(lines.slice(0, 3)).to.deep.equal(['mpd', 'Artist', 'Song']);
      expect(lines[3]).to.match(/^\d{4}-\d\d-\d\dT/);
      await runWith(['back'], [mpd('a.mp3')], { openDb, env });
      expect(fs.existsSync(backFile(env))).to.equal(false);
    });

    it('should forget the back point with --main, saving nothing', async () => {
      await runWith(['play', 'artist:Radiohead'], [mpd('main.mp3')], { openDb, env });
      await runWith(['play', 'context:Study'], [mpd('a.mp3')], {
        options: { terms: ['play', 'context:Study'], switches: { main: true } },
        openDb,
        env
      });
      expect(getMeta(db, backKey)).to.equal(null);
      expect(fs.existsSync(backFile(env))).to.equal(false);
    });

    it('should print the back point with --peek, as text or JSON, and publish it again', async () => {
      setMeta(db, backKey, {
        source: 'spotify',
        savedAt: '2026-11-14T10:00:00.000Z',
        track: { artist: 'Band', title: 'Main' }
      });
      const text = output();
      await runWith(['back'], [], {
        options: { terms: ['back'], switches: { peek: true } },
        openDb,
        env,
        out: text
      });
      expect(text.chunks.join('')).to.equal('spotify\nBand\nMain\n2026-11-14T10:00:00.000Z\n');
      expect(fs.readFileSync(backFile(env), 'utf8')).to.equal(text.chunks.join(''));
      const json = output();
      const { result } = await runWith(['back'], [], {
        options: { terms: ['back'], switches: { peek: true, format: 'json' } },
        openDb,
        env,
        out: json
      });
      expect(JSON.parse(json.chunks.join(''))).to.deep.equal({
        source: 'spotify',
        artist: 'Band',
        title: 'Main',
        savedAt: '2026-11-14T10:00:00.000Z'
      });
      expect(result).to.deep.equal(JSON.parse(json.chunks.join('')));
    });

    it('should fail --peek without a back point, and print the path with --path', async () => {
      await runWith(['back'], [], {
        options: { terms: ['back'], switches: { peek: true } },
        openDb,
        env,
        out: output()
      }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/^No back point/)
      );
      const out = output();
      await runWith(['back'], [], {
        options: { terms: ['back'], switches: { peek: true, path: true } },
        env,
        out
      });
      expect(out.chunks.join('')).to.equal(`${path.join(runtime, 'musicman', 'back')}\n`);
    });
  });

  describe('playlist', () => {
    const playlists = [
      { source: 'mpd', id: 'Chill', name: 'Chill' },
      { source: 'spotify', id: 'p1', name: 'Chill' },
      { source: 'spotify', id: 'p2', name: '[Rock] Indie-Rock' }
    ];
    const playlistRun = async (terms, switches = {}, pick) => {
      const played = [];
      const chunks = [];
      const result = await run({
        options: { terms, switches },
        config,
        players: [],
        openDb: () => null,
        pick,
        out: { write: text => chunks.push(text) },
        playlists: {
          list: async () => playlists,
          play: async playlist => {
            played.push(`${playlist.source}:${playlist.id}`);
            return `Playing ${playlist.name}`;
          }
        }
      });
      return { result, played, printed: chunks.join('') };
    };

    it('should list the playlists of both players, or of the one named, and as JSON', async () => {
      expect((await playlistRun(['playlist'])).printed).to.equal(
        'mpd     Chill\nspotify Chill\nspotify [Rock] Indie-Rock\n'
      );
      expect((await playlistRun(['mpd', 'playlist'])).printed).to.equal('mpd     Chill\n');
      expect(
        JSON.parse((await playlistRun(['spotify', 'playlist'], { format: 'json' })).printed)
      ).to.have.length(2);
    });

    it('should play the one a name or part of it stands for, in the player named when two share it', async () => {
      expect((await playlistRun(['playlist', 'indie-rock'])).played).to.deep.equal(['spotify:p2']);
      expect((await playlistRun(['mpd', 'playlist', 'chill'])).played).to.deep.equal(['mpd:Chill']);
      let error;
      try {
        await playlistRun(['playlist', 'Chill']);
      } catch (err) {
        error = err;
      }
      expect(error.message).to.match(/2 playlists match Chill.*player mpd playlist NAME/);
    });

    it('should play the one picked in fzf, the name narrowing the list, and nothing when cancelled', async () => {
      const shown = [];
      const picked = await playlistRun(['playlist', 'rock'], { fzf: true }, lines => {
        shown.push(...lines);
        return ['0'];
      });
      expect(shown).to.deep.equal(['0\tspotify [Rock] Indie-Rock']);
      expect(picked.played).to.deep.equal(['spotify:p2']);
      expect((await playlistRun(['playlist'], { fzf: true }, () => [])).played).to.be.empty;
    });

    it('should refuse --format with a name', async () => {
      let error;
      try {
        await playlistRun(['playlist', 'Chill'], { format: 'json' });
      } catch (err) {
        error = err;
      }
      expect(error.message).to.match(/--format goes with/);
    });
  });
});
