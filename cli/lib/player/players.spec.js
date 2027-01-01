const { expect } = require('chai');

const {
  choosePlayer,
  spotifyConnectPlayer,
  mpdPlayer,
  nextRepeat,
  parseMpdSongs,
  spotifyPlayer,
  spotifyTrackId
} = require('./players.js');

describe('Menu players', () => {
  it('should read Spotify track ids from URLs and URIs', () => {
    expect(spotifyTrackId('https://open.spotify.com/track/65iXgVBjiF7oOORNWo0hRV')).to.equal(
      '65iXgVBjiF7oOORNWo0hRV'
    );
    expect(spotifyTrackId('spotify:track:65iXgVBjiF7oOORNWo0hRV')).to.equal(
      '65iXgVBjiF7oOORNWo0hRV'
    );
    expect(spotifyTrackId('')).to.equal(null);
  });

  describe('mpdPlayer', () => {
    // a connection answering each command from replies, recording what was sent
    const fakeConnect = replies => {
      const sent = [];
      const connect = async () => ({
        socket: { destroy: () => {} },
        sendCommand: (command, callback) => {
          sent.push(command);
          // a command list is answered with the replies of its commands, one after the other
          const words = command.startsWith('command_list_begin\n')
            ? command.split('\n').slice(1, -1)
            : [command];
          callback(null, words.map(word => replies[word.split(' ')[0]] || '').join(''));
        }
      });
      return { sent, connect };
    };
    const config = { mpd: { baseDirectory: '/music' } };

    it('should play, pause, stop, seek to a position, and set the volume', async () => {
      const { sent, connect } = fakeConnect({ status: 'state: play\nvolume: 40\n' });
      const player = mpdPlayer(config, { connect });
      await player.play();
      await player.pause();
      await player.stop();
      await player.seekTo(90);
      await player.seekTo(-5);
      await player.setVolume(140);
      expect(sent).to.deep.equal([
        'play',
        'pause 1',
        'stop',
        'seekcur 90',
        'seekcur 0',
        'status',
        'setvol 100'
      ]);
    });

    it('should list the queue after the song playing', async () => {
      const { sent, connect } = fakeConnect({
        status: 'state: play\nsong: 4\nplaylistlength: 9\n',
        playlistinfo:
          'file: a/b.mp3\nTitle: B\nArtist: X\nduration: 61.2\nPos: 5\nId: 12\nfile: c.mp3\nPos: 6\nTime: 30\n'
      });
      expect(await mpdPlayer(config, { connect }).queue(2)).to.deep.equal({
        length: 9,
        current: 5,
        tracks: [
          { id: 12, position: 6, file: '/music/a/b.mp3', title: 'B', artist: 'X', duration: 61.2 },
          { position: 7, file: '/music/c.mp3', title: 'c', artist: '', duration: 30 }
        ]
      });
      expect(sent).to.deep.equal(['status', 'playlistinfo 5:7']);
      expect(parseMpdSongs('OK')).to.deep.equal([]);
    });

    it('should report internet radio as a stream without a file, by the song or station', async () => {
      const radio = async song => {
        const { connect } = fakeConnect({
          status: 'state: play\n',
          currentsong: `file: http://radio.example/a.mp3\n${song}`
        });
        return (await mpdPlayer(config, { connect }).state()).track;
      };
      expect(await radio('Title: Air - Alpha\nName: FIP\n')).to.include({
        file: null,
        stream: 'http://radio.example/a.mp3',
        title: 'Air - Alpha',
        artist: 'FIP'
      });
      expect(await radio('Name: FIP\n')).to.include({ title: 'FIP', artist: '' });
      expect(await radio('')).to.include({ title: 'http://radio.example/a.mp3' });
    });

    it('should report the playing song with its file under mpd.baseDirectory', async () => {
      const { connect, sent } = fakeConnect({
        status: 'state: play\nvolume: 40\nelapsed: 12.5\nduration: 200.1\n',
        currentsong:
          'file: Rated/a.mp3\nTitle: Riders: on the Storm\nArtist: The Doors\nAlbum: L.A. Woman\n'
      });
      const status = await mpdPlayer(config, { connect }).state();
      expect(status).to.deep.equal({
        state: 'playing',
        volume: 40,
        shuffle: null,
        repeat: null,
        queue: null,
        track: {
          file: '/music/Rated/a.mp3',
          title: 'Riders: on the Storm',
          artist: 'The Doors',
          album: 'L.A. Woman',
          position: 12.5,
          duration: 200.1
        }
      });
      // one command list: the time and the song of the same moment
      expect(sent).to.deep.equal(['command_list_begin\nstatus\ncurrentsong\ncommand_list_end']);
    });

    it('should report random, repeat, single and the queue position like Spotify modes', async () => {
      const reply = extra =>
        fakeConnect({
          status: `state: pause\nvolume: n/a\nsong: 11\nplaylistlength: 340\n${extra}`,
          currentsong: 'file: a.mp3\n'
        }).connect;
      const playlist = await mpdPlayer(config, {
        connect: reply('random: 1\nrepeat: 1\nsingle: 0\n')
      }).state();
      expect(playlist).to.include({
        state: 'paused',
        volume: null,
        shuffle: true,
        repeat: 'playlist'
      });
      expect(playlist.queue).to.deep.equal({ position: 12, length: 340 });
      const track = await mpdPlayer(config, {
        connect: reply('random: 0\nrepeat: 1\nsingle: 1\n')
      }).state();
      expect(track).to.include({ shuffle: false, repeat: 'track' });
      const off = await mpdPlayer(config, {
        connect: reply('random: 0\nrepeat: 0\nsingle: 1\n')
      }).state();
      expect(off.repeat).to.equal('off');
    });

    it('should snapshot the queue, the song, its time, and the modes', async () => {
      const { connect } = fakeConnect({
        status:
          'state: play\nsong: 1\nelapsed: 42.5\nrandom: 0\nrepeat: 1\nsingle: oneshot\nconsume: 0\n',
        playlistinfo: 'file: a.mp3\nPos: 0\nfile: b b.mp3\nPos: 1\n'
      });
      expect(await mpdPlayer(config, { connect }).snapshot()).to.deep.equal({
        files: ['a.mp3', 'b b.mp3'],
        position: 1,
        elapsed: 42.5,
        modes: { random: '0', repeat: '1', single: 'oneshot', consume: '0' }
      });
      const stopped = fakeConnect({ status: 'state: stop\n', playlistinfo: '' }).connect;
      expect(await mpdPlayer(config, { connect: stopped }).snapshot()).to.deep.equal({
        files: [],
        position: null,
        elapsed: 0,
        modes: {}
      });
    });

    describe('restore', () => {
      // a connection running command lists, refusing add for missing files the way MPD does (ACK with
      // the index of the failed command, the commands before it run)
      const listConnect = (missing = []) => {
        const lists = [];
        const connect = async () => ({
          socket: { destroy: () => {} },
          sendCommand: (text, callback) => {
            const commands = text.split('\n').slice(1, -1);
            const index = commands.findIndex(line =>
              missing.some(file => line === `add "${file}"`)
            );
            lists.push(index < 0 ? commands : commands.slice(0, index));
            callback(index < 0 ? null : new Error(`[50@${index}] {add} No such directory`), '');
          }
        });
        return { lists, connect };
      };
      const snapshot = {
        files: ['a.mp3', 'b.mp3', 'c.mp3'],
        position: 1,
        elapsed: 42.5,
        modes: { random: '0', repeat: '1', single: '0' }
      };

      it('should replace the queue, set the modes, and play the song from its time', async () => {
        const { lists, connect } = listConnect();
        expect(await mpdPlayer(config, { connect }).restore(snapshot)).to.deep.equal({
          count: 3,
          skipped: 0,
          position: 1
        });
        expect(lists).to.deep.equal([
          ['clear'],
          ['add "a.mp3"', 'add "b.mp3"', 'add "c.mp3"'],
          ['random "0"', 'repeat "1"', 'single "0"'],
          ['seek "1" "42"']
        ]);
      });

      it('should leave out files MPD no longer has, moving the song to its new place', async () => {
        const { lists, connect } = listConnect(['a.mp3']);
        const result = await mpdPlayer(config, { connect }).restore(snapshot);
        expect(result).to.deep.equal({ count: 2, skipped: 1, position: 0 });
        expect(lists[1]).to.deep.equal([]);
        expect(lists[2]).to.deep.equal(['add "b.mp3"', 'add "c.mp3"']);
        expect(lists[lists.length - 1]).to.deep.equal(['seek "0" "42"']);
      });

      it('should play the next song from its start when the song itself is gone', async () => {
        const { lists, connect } = listConnect(['b.mp3']);
        const result = await mpdPlayer(config, { connect }).restore(snapshot);
        expect(result).to.deep.equal({ count: 2, skipped: 1, position: 1 });
        expect(lists[lists.length - 1]).to.deep.equal(['play "1"']);
      });

      it('should put the queue and modes back without playing with play: false', async () => {
        const { lists, connect } = listConnect();
        const result = await mpdPlayer(config, { connect }).restore(snapshot, { play: false });
        expect(result).to.deep.equal({ count: 3, skipped: 0, position: null });
        expect(lists.flat().filter(line => /^(play|seek)/.test(line))).to.be.empty;
      });

      it('should play nothing when every file is gone', async () => {
        const { lists, connect } = listConnect(['a.mp3', 'b.mp3', 'c.mp3']);
        const result = await mpdPlayer(config, { connect }).restore({ ...snapshot, modes: {} });
        expect(result).to.deep.equal({ count: 0, skipped: 3, position: null });
        expect(lists.flat().filter(line => /^(play|seek)/.test(line))).to.be.empty;
      });
    });

    it('should set consume and back, and read them back', async () => {
      const { sent, connect } = fakeConnect({});
      const player = mpdPlayer(config, { connect });
      await player.repeat('consume');
      await player.repeat('back');
      expect(sent).to.deep.equal([
        'repeat 0',
        'consume 1',
        'single 0',
        'repeat 0',
        'consume 0',
        'single oneshot'
      ]);
      const read = async status =>
        (await mpdPlayer(config, fakeConnect({ status: `state: stop\n${status}` })).state()).repeat;
      expect(await read('repeat: 0\nsingle: 0\nconsume: 1\n')).to.equal('consume');
      expect(await read('repeat: 0\nsingle: oneshot\nconsume: 0\n')).to.equal('back');
      expect(await read('repeat: 1\nsingle: 0\nconsume: 1\n')).to.equal('playlist');
    });

    it('should put the queue in order of albums or ratings, until shuffle is turned off', async () => {
      const queue = [
        'file: a/2.mp3\nAlbum: A\nTrack: 2\nId: 11',
        'file: b/1.mp3\nAlbum: B\nTrack: 1\nId: 12',
        'file: a/1.mp3\nAlbum: A\nTrack: 1\nId: 13'
      ].join('\n');
      const replies = {
        status: 'state: play\nrandom: 0\nsongid: 12\nsong: 1\n',
        playlistinfo: `${queue}\n`
      };
      const { sent, connect } = fakeConnect(replies);
      let stored = null;
      const order = { read: () => stored, write: value => (stored = value) };
      const asked = [];
      const player = mpdPlayer(config, {
        connect,
        order,
        random: () => 0.5,
        ratings: async (conf, files) => {
          asked.push(files);
          return new Map([['a/1.mp3', '5.0']]);
        }
      });
      await player.shuffle('albums');
      const moves = () => sent.filter(line => line.startsWith('command_list_begin')).pop();
      expect(moves().split('\n')).to.deep.equal([
        'command_list_begin',
        'random 0',
        'moveid 12 0',
        'moveid 13 1',
        'moveid 11 2',
        'command_list_end'
      ]);
      expect(await player.state()).to.include({ shuffle: true, shuffleMode: 'albums' });
      await player.shuffle('ratings');
      expect(asked).to.deep.equal([['a/2.mp3', 'b/1.mp3', 'a/1.mp3']]);
      expect(moves()).to.include('moveid 12 0\nmoveid 13 1\nmoveid 11 2');
      expect(await player.state()).to.include({ shuffleMode: 'ratings' });
      // a song queued since is not in that order
      replies.status = 'state: play\nrandom: 0\nsongid: 99\n';
      expect(await player.state())
        .to.include({ shuffle: false })
        .and.not.have.property('shuffleMode');
      replies.status = 'state: play\nrandom: 0\nsongid: 12\n';
      await player.shuffle('toggle');
      expect(sent[sent.length - 1]).to.equal('random 0');
      expect(stored).to.equal(null);
      expect(await player.state()).to.include({ shuffle: false });
    });

    it('should set random and repeat, repeat track through single', async () => {
      const { sent, connect } = fakeConnect({ status: 'state: play\nrandom: 1\n' });
      const player = mpdPlayer(config, { connect });
      await player.shuffle('toggle');
      await player.shuffle('on');
      await player.repeat('track');
      await player.repeat('playlist');
      await player.repeat('off');
      expect(sent).to.deep.equal([
        'status',
        'random 0',
        'random 1',
        'repeat 1',
        'consume 0',
        'single 1',
        'repeat 1',
        'consume 0',
        'single 0',
        'repeat 0',
        'consume 0',
        'single 0'
      ]);
      await player.shuffle('smart').then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.include("Unknown shuffle mode 'smart'")
      );
      await player.repeat('all').then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.include("Unknown repeat mode 'all'")
      );
    });

    it('should report a state of null when MPD cannot be reached', async () => {
      const connect = async () => {
        throw new Error('connect ECONNREFUSED');
      };
      expect(await mpdPlayer(config, { connect }).state()).to.deep.equal({
        state: null,
        error: 'connect ECONNREFUSED'
      });
    });

    it('should pause when playing, play otherwise, and step the volume within 0-100', async () => {
      const playing = fakeConnect({ status: 'state: play\nvolume: 98\n' });
      const player = mpdPlayer(config, { connect: playing.connect });
      await player.toggle();
      await player.volume(5);
      await player.seek(-10);
      expect(playing.sent).to.deep.equal([
        'status',
        'pause 1',
        'status',
        'setvol 100',
        'seekcur -10'
      ]);
      const paused = fakeConnect({ status: 'state: pause\nvolume: -1\n' });
      const other = mpdPlayer(config, { connect: paused.connect });
      await other.toggle();
      expect(paused.sent).to.deep.equal(['status', 'play']);
      await other.volume(5).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.include('no mixer')
      );
    });
  });

  describe('spotifyPlayer', () => {
    const fakeRun = output => {
      const calls = [];
      const run = async (bin, args) => {
        calls.push([bin, ...args]);
        return output;
      };
      return { calls, run };
    };

    it('should read the track, its cover, position, volume, shuffle and repeat from playerctl', async () => {
      const { run } = fakeRun(
        'spotify\tPlaying\thttps://open.spotify.com/track/65iXgVBjiF7oOORNWo0hRV\tFull Moon Rising\tNeil Halstead\tPalindrome Hunches\thttps://i.scdn.co/image/abc\t354440000\t216739029\t0.5\ttrue\tPlaylist\n'
      );
      expect(await spotifyPlayer({ run }).state()).to.deep.equal({
        state: 'playing',
        mpris: 'spotify',
        volume: 50,
        shuffle: true,
        repeat: 'playlist',
        track: {
          trackId: '65iXgVBjiF7oOORNWo0hRV',
          title: 'Full Moon Rising',
          artist: 'Neil Halstead',
          album: 'Palindrome Hunches',
          artUrl: 'https://i.scdn.co/image/abc',
          position: 216.739029,
          duration: 354.44
        }
      });
    });

    it('should report a Spotify local file as a local track without an id', async () => {
      const { run } = fakeRun(
        'spotify\tPlaying\thttps://open.spotify.com/local/Boards+of+Canada/The+Campfire+Headphase/Macquarie+Ridge/297\tMacquarie Ridge\tBoards of Canada\tThe Campfire Headphase\t\t297000000\t5000000\t1.0\tfalse\tNone\n'
      );
      expect((await spotifyPlayer({ run }).state()).track).to.deep.equal({
        trackId: null,
        local: true,
        localUri:
          'https://open.spotify.com/local/Boards+of+Canada/The+Campfire+Headphase/Macquarie+Ridge/297',
        title: 'Macquarie Ridge',
        artist: 'Boards of Canada',
        album: 'The Campfire Headphase',
        artUrl: null,
        position: 5,
        duration: 297
      });
    });

    it('should report shuffle and repeat as null when playerctl leaves them out', async () => {
      const { run } = fakeRun('spotify\tPaused\t\t\t\t\t\t\t\t\t\t\n');
      const state = await spotifyPlayer({ run }).state();
      expect(state).to.include({ shuffle: null, repeat: null });
      const off = await spotifyPlayer({
        run: fakeRun('spotify\tPaused\t\t\t\t\t\t\t\t\tfalse\tNone\n').run
      }).state();
      expect(off).to.include({ shuffle: false, repeat: 'off' });
    });

    it('should start the song again when there is none to go back to', async () => {
      const calls = [];
      const failing = message => async (bin, args) => {
        calls.push(args.slice(2));
        if (args[2] === 'previous') {
          throw new Error(`playerctl -p spotify previous: ${message}`);
        }
        return '';
      };
      await spotifyPlayer({ run: failing('No player could handle this command') }).prev();
      expect(calls).to.deep.equal([['previous'], ['position', '0']]);
      calls.length = 0;
      let error = null;
      await spotifyPlayer({ run: failing('No players found') })
        .prev()
        .catch(err => {
          error = err;
        });
      expect(error.message).to.include('No players found');
      expect(calls).to.deep.equal([['previous']]);
      const { calls: plain, run } = fakeRun('');
      await spotifyPlayer({ run }).prev();
      expect(plain).to.deep.equal([['playerctl', '-p', 'spotify', 'previous']]);
    });

    it('should set shuffle, repeat, and open URIs with playerctl', async () => {
      const { calls, run } = fakeRun('');
      const player = spotifyPlayer({ run });
      await player.shuffle('off');
      await player.shuffle('toggle');
      await player.repeat('track');
      await player.repeat('off');
      await player.open('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
      expect(calls).to.deep.equal([
        ['playerctl', '-p', 'spotify', 'shuffle', 'Off'],
        ['playerctl', '-p', 'spotify', 'shuffle', 'Toggle'],
        ['playerctl', '-p', 'spotify', 'loop', 'Track'],
        ['playerctl', '-p', 'spotify', 'loop', 'None'],
        ['playerctl', '-p', 'spotify', 'open', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M']
      ]);
    });

    it('should read the playing one of the desktop app and spotifyd, and send commands to it', async () => {
      const { calls, run } = fakeRun(
        'spotify\tPaused\thttps://open.spotify.com/track/65iXgVBjiF7oOORNWo0hRV\tA\tB\tC\t\t1000000\t0\t1.0\tfalse\tNone\n' +
          'spotifyd\tPlaying\thttps://open.spotify.com/track/7yLQM59wfhOlyzxxAU9hmd\tHigh Times\tArtist\tAlbum\t\t2000000\t0\t0.5\tfalse\tNone\n'
      );
      const player = spotifyPlayer({ run });
      const state = await player.state();
      expect(state).to.include({ state: 'playing', mpris: 'spotifyd' });
      expect(state.track).to.include({ trackId: '7yLQM59wfhOlyzxxAU9hmd', title: 'High Times' });
      await player.next();
      expect(calls[0].slice(0, 4)).to.deep.equal([
        'playerctl',
        '-a',
        '-p',
        'soloist,spotify,spotifyd'
      ]);
      expect(calls[1]).to.deep.equal(['playerctl', '-p', 'spotifyd', 'next']);
    });

    it('should read Soloist when it plays, though the desktop app reports playing too, and send commands to it', async () => {
      const { calls, run } = fakeRun(
        'spotify\tPlaying\thttps://open.spotify.com/track/65iXgVBjiF7oOORNWo0hRV\tA\tB\tC\t\t1000000\t0\t1.0\tfalse\tNone\n' +
          'soloist\tPlaying\thttps://open.spotify.com/track/5267gVdYWrLoz6ClOhlqmE\tBlue Monday\tOrgy\tCandyass\t' +
          'https://i.scdn.co/image/ab67616d0000b273e7692be3f17e50f0c5f49116\t267000000\t158354116\t1.0\tfalse\tNone\n'
      );
      const player = spotifyPlayer({ run });
      const state = await player.state();
      expect(state).to.include({ state: 'playing', mpris: 'soloist', volume: 100 });
      expect(state.track).to.include({ trackId: '5267gVdYWrLoz6ClOhlqmE', title: 'Blue Monday' });
      await player.toggle();
      expect(calls[1]).to.deep.equal(['playerctl', '-p', 'soloist', 'play-pause']);
    });

    it('should send a command before any read to the desktop app', async () => {
      const { calls, run } = fakeRun('');
      await spotifyPlayer({ run }).next();
      expect(calls[0]).to.deep.equal(['playerctl', '-p', 'spotify', 'next']);
    });

    it('should prefer a paused player to one with no track, and report null when none runs', async () => {
      const { run } = fakeRun(
        'spotify\t\t\t\t\t\t\t\t\t\t\t\nspotifyd\tPaused\t\t\t\t\t\t\t\t\t\t\n'
      );
      expect((await spotifyPlayer({ run }).state()).mpris).to.equal('spotifyd');
      expect((await spotifyPlayer({ run: fakeRun('').run }).state()).state).to.equal(null);
    });

    it('should refuse unknown shuffle and repeat modes', () => {
      const player = spotifyPlayer({ run: fakeRun('').run });
      expect(() => player.shuffle('smart')).to.throw("Unknown shuffle mode 'smart'");
      expect(() => player.repeat('all')).to.throw("Unknown repeat mode 'all'");
    });

    it('should cycle repeat from off to playlist to track and back', () => {
      expect(nextRepeat('off')).to.equal('playlist');
      expect(nextRepeat('playlist')).to.equal('track');
      expect(nextRepeat('track')).to.equal('off');
      expect(nextRepeat(null)).to.equal('off');
    });

    it('should report a state of null when Spotify is not running', async () => {
      const run = async () => {
        throw new Error('No players found');
      };
      expect((await spotifyPlayer({ run }).state()).state).to.equal(null);
    });

    it('should play, pause, stop, seek to a position, and set the volume with playerctl', async () => {
      const { calls, run } = fakeRun('');
      const player = spotifyPlayer({ run });
      await player.play();
      await player.pause();
      await player.stop();
      await player.seekTo(90);
      await player.setVolume(40);
      expect(calls.map(call => call.slice(3))).to.deep.equal([
        ['play'],
        ['pause'],
        ['stop'],
        ['position', '90'],
        ['volume', '0.4']
      ]);
    });

    it('should seek and step the volume with relative playerctl arguments', async () => {
      const { calls, run } = fakeRun('');
      const player = spotifyPlayer({ run });
      await player.seek(-10);
      await player.volume(5);
      await player.toggle();
      expect(calls).to.deep.equal([
        ['playerctl', '-p', 'spotify', 'position', '10-'],
        ['playerctl', '-p', 'spotify', 'volume', '0.05+'],
        ['playerctl', '-p', 'spotify', 'play-pause']
      ]);
    });
  });

  describe('spotifyConnectPlayer', () => {
    const playback = (extra = {}) => ({
      is_playing: true,
      progress_ms: 61000,
      shuffle_state: false,
      repeat_state: 'context',
      device: { id: 'd1', name: 'Pixel 7', volume_percent: 40, supports_volume: true },
      item: {
        type: 'track',
        id: 'tr1',
        name: 'Song',
        duration_ms: 180000,
        artists: [{ name: 'A' }, { name: 'B' }],
        album: { name: 'Album', images: [{ url: 'https://i/big' }, { url: 'https://i/small' }] }
      },
      ...extra
    });
    // a Spotify client answering GET /me/player with reply, recording every other request
    const fakeClient = reply => {
      const requests = [];
      const client = {
        get: async url => {
          requests.push(['GET', url]);
          if (reply instanceof Error) {
            throw reply;
          }
          return reply;
        },
        request: async (method, url, body) => {
          requests.push(body === undefined ? [method, url] : [method, url, body]);
          return null;
        }
      };
      return { requests, client: () => client };
    };
    const commands = requests => requests.filter(([method]) => method !== 'GET');

    it('should read the track, cover, position, volume, shuffle and repeat of another device', async () => {
      const player = spotifyConnectPlayer({ ...fakeClient(playback()), hostname: 'charon' });
      expect(player.remote).to.equal(true);
      expect(player.name).to.equal('Spotify');
      expect(await player.state()).to.deep.equal({
        state: 'playing',
        volume: 40,
        shuffle: false,
        repeat: 'playlist',
        track: {
          trackId: 'tr1',
          title: 'Song',
          artist: 'A, B',
          album: 'Album',
          artUrl: 'https://i/big',
          position: 61,
          duration: 180
        }
      });
      expect(player.name).to.equal('Spotify · Pixel 7');
    });

    it('should report paused, no volume for a device without it, and no track for an episode', async () => {
      const reply = playback({
        is_playing: false,
        device: { id: 'd1', name: 'Speaker', volume_percent: 30, supports_volume: false },
        item: { type: 'episode', id: 'ep1', name: 'Show' }
      });
      const status = await spotifyConnectPlayer({
        ...fakeClient(reply),
        hostname: 'charon'
      }).state();
      expect(status).to.include({ state: 'paused', volume: null, track: null });
    });

    it('should report a local file on another device as a local track without an id', async () => {
      const reply = playback({
        item: {
          type: 'track',
          id: null,
          is_local: true,
          uri: 'spotify:local:Boards+of+Canada:The+Campfire+Headphase:Macquarie+Ridge:297',
          name: 'Macquarie Ridge',
          duration_ms: 297000,
          artists: [{ name: 'Boards of Canada' }],
          album: { name: 'The Campfire Headphase', images: [] }
        }
      });
      const { track } = await spotifyConnectPlayer({
        ...fakeClient(reply),
        hostname: 'charon'
      }).state();
      expect(track).to.deep.include({
        trackId: null,
        local: true,
        localUri: 'spotify:local:Boards+of+Canada:The+Campfire+Headphase:Macquarie+Ridge:297',
        title: 'Macquarie Ridge',
        artUrl: null,
        duration: 297
      });
    });

    it('should leave this computer to MPRIS, and report null when nothing plays or the API fails', async () => {
      const local = playback({ device: { id: 'd0', name: 'Charon', volume_percent: 100 } });
      expect(
        await spotifyConnectPlayer({ ...fakeClient(local), hostname: 'charon' }).state()
      ).to.deep.equal({
        state: null
      });
      expect(await spotifyConnectPlayer({ ...fakeClient(null) }).state()).to.deep.equal({
        state: null
      });
      const failed = await spotifyConnectPlayer({
        ...fakeClient(new Error('failed (403): Premium required'))
      }).state();
      expect(failed).to.deep.equal({ state: null, error: 'failed (403): Premium required' });
    });

    it('should start the song again when Spotify refuses to go back, not on other errors', async () => {
      const refusing = message => {
        const sent = [];
        const request = async (method, url) => {
          sent.push([method, url]);
          if (method === 'POST') {
            throw Object.assign(new Error(message), { status: 403 });
          }
          return null;
        };
        return { sent, player: spotifyConnectPlayer({ client: () => ({ request }) }) };
      };
      const back = ['POST', '/me/player/previous'];
      const refused = refusing('failed (403): Player command failed: Restriction violated');
      await refused.player.prev();
      expect(refused.sent).to.deep.equal([back, ['PUT', '/me/player/seek?position_ms=0']]);
      const free = refusing('failed (403): Player command failed: Premium required');
      const error = await free.player.prev().catch(err => err);
      expect(error.message).to.include('Premium required');
      expect(free.sent).to.deep.equal([back]);
    });

    it('should send play, pause, next, previous, absolute seek and volume, repeat and open', async () => {
      const fake = fakeClient(playback());
      const player = spotifyConnectPlayer(fake);
      await player.play();
      await player.pause();
      await player.stop();
      await player.next();
      await player.prev();
      await player.seekTo(-5);
      await player.setVolume(120);
      await player.repeat('track');
      await player.open('spotify:playlist:p1');
      expect(commands(fake.requests)).to.deep.equal([
        ['PUT', '/me/player/play'],
        ['PUT', '/me/player/pause'],
        ['PUT', '/me/player/pause'],
        ['POST', '/me/player/next'],
        ['POST', '/me/player/previous'],
        ['PUT', '/me/player/seek?position_ms=0'],
        ['PUT', '/me/player/volume?volume_percent=100'],
        ['PUT', '/me/player/repeat?state=track'],
        ['PUT', '/me/player/play', { context_uri: 'spotify:playlist:p1' }]
      ]);
    });

    it('should toggle, seek, step the volume and toggle shuffle from the current playback', async () => {
      const fake = fakeClient(playback());
      const player = spotifyConnectPlayer(fake);
      await player.toggle();
      await player.seek(30);
      await player.seek(-90);
      await player.volume(-5);
      await player.shuffle('toggle');
      await player.shuffle('off');
      expect(commands(fake.requests)).to.deep.equal([
        ['PUT', '/me/player/pause'],
        ['PUT', '/me/player/seek?position_ms=91000'],
        ['PUT', '/me/player/seek?position_ms=0'],
        ['PUT', '/me/player/volume?volume_percent=35'],
        ['PUT', '/me/player/shuffle?state=true'],
        ['PUT', '/me/player/shuffle?state=false']
      ]);
      const paused = fakeClient(playback({ is_playing: false }));
      await spotifyConnectPlayer(paused).toggle();
      expect(commands(paused.requests)).to.deep.equal([['PUT', '/me/player/play']]);
    });

    it('should refuse volume steps on a device without volume, unknown modes, and nothing playing', async () => {
      const speaker = playback({ device: { id: 'd', name: 'Speaker', supports_volume: false } });
      await spotifyConnectPlayer(fakeClient(speaker))
        .volume(5)
        .then(
          () => expect.fail('should reject'),
          err => expect(err.message).to.equal('Speaker does not take volume changes')
        );
      const player = spotifyConnectPlayer(fakeClient(null));
      await player.seek(30).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('Spotify is not playing on any device')
      );
      await player.shuffle('maybe').then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/Unknown shuffle mode/)
      );
      expect(() => player.repeat('all')).to.throw(/Unknown repeat mode 'all'/);
    });
  });

  describe('choosePlayer', () => {
    const player = (source, state) => ({ source, state: async () => ({ state }) });

    it('should pick the player that is playing, Spotify when both are', async () => {
      const mpd = player('mpd', 'playing');
      const spotify = player('spotify', 'paused');
      expect((await choosePlayer([spotify, mpd])).active.player).to.equal(mpd);
      // a Spotify that plays moves on between two reads
      let at = 10;
      const both = {
        source: 'spotify',
        state: async () => {
          at += 0.4;
          return { state: 'playing', track: { position: at } };
        }
      };
      const wait = sinon.stub().resolves();
      expect((await choosePlayer([both, mpd], { wait })).active.player).to.equal(both);
      expect(wait.calledOnceWith(400)).to.equal(true);
    });

    it('should pick the other player when a playing Spotify is stuck, its position not moving', async () => {
      const mpd = player('mpd', 'playing');
      const stuck = {
        source: 'spotify',
        state: async () => ({ state: 'playing', track: { position: 0.00004 } })
      };
      const { active, all } = await choosePlayer([stuck, mpd], { wait: async () => {} });
      expect(active.player).to.equal(mpd);
      expect(all.find(({ player: p }) => p === stuck)).to.include({ stalled: true });
      // alone, a stuck Spotify is still the one playing (nothing else to show), and is not asked twice
      const once = sinon.spy(stuck, 'state');
      expect(
        (await choosePlayer([stuck, player('mpd', 'paused')], { wait: async () => {} })).active
          .player
      ).to.equal(stuck);
      expect(once.callCount).to.equal(1);
    });

    it('should pick a paused player, the preferred one when both are paused', async () => {
      const mpd = player('mpd', 'paused');
      const spotify = player('spotify', 'paused');
      expect((await choosePlayer([spotify, mpd], { preferred: 'mpd' })).active.player).to.equal(
        mpd
      );
      expect((await choosePlayer([spotify, player('mpd', null)])).active.player).to.equal(spotify);
      expect(
        (await choosePlayer([player('spotify', null), player('mpd', 'stopped')])).active
      ).to.equal(null);
    });
    it('should ask a remote player only when nothing on this computer plays', async () => {
      const remote = { ...player('spotify', 'playing'), remote: true, state: sinon.stub() };
      remote.state.resolves({ state: 'playing' });
      const mpd = player('mpd', 'playing');
      const { active, all } = await choosePlayer([player('spotify', null), mpd, remote]);
      expect(active.player).to.equal(mpd);
      expect(remote.state.called).to.equal(false);
      expect(all).to.have.length(2);
      const paused = player('mpd', 'paused');
      expect((await choosePlayer([paused, remote])).active.player).to.equal(remote);
      expect(remote.state.calledOnce).to.equal(true);
    });

    it('should pick a local paused player before a remote paused one, a remote one before none', async () => {
      const remote = { ...player('spotify', 'paused'), remote: true };
      const mpd = player('mpd', 'paused');
      expect((await choosePlayer([mpd, remote])).active.player).to.equal(mpd);
      const { active, all } = await choosePlayer([player('mpd', 'stopped'), remote]);
      expect(active.player).to.equal(remote);
      expect(all).to.have.length(2);
    });
  });
});
