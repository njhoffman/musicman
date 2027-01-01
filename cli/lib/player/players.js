const _ = require('lodash');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const { cmd } = require('musicman-common/mpd/MpdClient.js');
const { parseMpdReply } = require('musicman-common/mpd/utils.js');
const { connectMpd } = require('../clients/mpd.js');
const { isSingle, beetsLayouts } = require('../beets/layout.js');
const { orderAlbums, orderCommands, orderRatings, orderStore } = require('./mpdOrder.js');

// the playback modes an MPD snapshot keeps, and commands per command list when it is restored
const mpdModes = ['random', 'repeat', 'single', 'consume'];
const mpdCommandListSize = 500;

// seconds seek moves and volume steps (percent), for both players
const seekStep = 30;
const volumeStep = 5;

// one MPD command on its own connection, resolving to the parsed reply (the raw text with raw)
const mpdCommand = async (mpdConfig, command, connect = connectMpd, { raw = false } = {}) => {
  const client = await connect(mpdConfig);
  try {
    return await new Promise((resolve, reject) =>
      client.sendCommand(command, (err, msg) =>
        err ? reject(err) : resolve(raw ? msg : parseMpdReply(msg))
      )
    );
  } finally {
    client.socket.destroy();
  }
};

const mpdStates = { play: 'playing', pause: 'paused', stop: 'stopped' };

// the songs of an MPD playlistinfo reply, one record per file: line
const parseMpdSongs = text =>
  _.map(
    _.filter(String(text).split(/\n(?=file: )/), chunk => chunk.startsWith('file: ')),
    parseMpdReply
  );

// whether an MPD song is a stream (internet radio) rather than a file of the library
const isStream = file => /^[a-z][a-z0-9+.-]*:\/\//i.test(file);

// the file and names of an MPD song; of a stream its url (stream) and no file, with the station (Name) for
// what its stream does not say
const songNames = (config, song) => {
  if (isStream(song.file)) {
    return {
      file: null,
      stream: song.file,
      title: song.Title || song.Name || song.file,
      artist: song.Artist || (song.Title && song.Name) || ''
    };
  }
  return {
    file: path.join(config.mpd.baseDirectory, song.file),
    title: song.Title || path.basename(song.file, path.extname(song.file)),
    artist: song.Artist || ''
  };
};

// an MPD song as a queue entry: its id, place (1-based), file, title, artist, and length
const queueEntry = (config, song) => ({
  // MPD's own id, which stays when the queue changes around it
  ...(song.Id ? { id: Number(song.Id) } : {}),
  position: Number(song.Pos) + 1,
  ...songNames(config, song),
  duration: Number(song.duration || song.Time) || 0
});

// the ratings of files (relative to the music directory) in the library, as a Map; read only for the
// ratings shuffle, so the commands' helpers are loaded then
const libraryRatings = async (config, files) => {
  const { getFilteredFiles } = require('../commands/common.js');
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const songs = await getFilteredFiles(
    { options: {}, config },
    _.map(files, file => path.join(baseDirectory, file))
  );
  return new Map(
    _.map(songs, ([file, meta]) => [path.relative(baseDirectory, file), meta && meta.rating])
  );
};

// MPD's shuffle modes (random, and the queue reordered: mpdOrder.js) and repeat modes: consume takes each
// song out of the queue once played, back ends the side trip after this song (single oneshot; the
// notify daemon goes back, see back.js)
const mpdShuffleModes = ['off', 'on', 'albums', 'ratings'];
const mpdRepeatModes = {
  off: { repeat: 0, single: 0, consume: 0 },
  playlist: { repeat: 1, single: 0, consume: 0 },
  track: { repeat: 1, single: 1, consume: 0 },
  consume: { repeat: 0, single: 0, consume: 1 },
  back: { repeat: 0, single: 'oneshot', consume: 0 }
};

// MPD's repeat, single and consume as one of mpdRepeatModes; null when the status leaves them out
const mpdRepeat = ({ repeat, single, consume }) => {
  if (repeat === undefined) {
    return null;
  }
  if (single === 'oneshot') {
    return 'back';
  }
  if (consume === '1' && repeat !== '1') {
    return 'consume';
  }
  if (repeat !== '1') {
    return 'off';
  }
  return single === '1' ? 'track' : 'playlist';
};

/**
 * MPD through its protocol. state() resolves to { state, track, volume } with the track's file (absolute,
 * under mpd.baseDirectory), or to { state: null } when MPD cannot be reached.
 */
const mpdPlayer = (
  config,
  {
    connect = connectMpd,
    order = orderStore(),
    ratings = libraryRatings,
    random = Math.random
  } = {}
) => {
  const send = command => mpdCommand(config.mpd, command, connect);
  // albums or ratings while the queue is in that order, else null
  const queueOrder = status => {
    if (status.random !== '0' || status.songid === undefined) {
      return null;
    }
    const { mode, ids } = order.read() || {};
    return _.includes(ids, status.songid) ? mode : null;
  };
  // puts the queue in the order of mode, the song playing carrying on
  const reorder = async mode => {
    const status = await send('status');
    const songs = parseMpdSongs(
      await mpdCommand(config.mpd, 'playlistinfo', connect, { raw: true })
    );
    if (songs.length === 0) {
      throw new Error("MPD's queue is empty, there is nothing to shuffle");
    }
    const currentId = status.songid || null;
    let ids;
    if (mode === 'albums') {
      const layouts = beetsLayouts(config);
      ids = orderAlbums(songs, {
        currentId,
        random,
        isSingle: song => isSingle(layouts, song.file)
      });
    } else {
      const rated = await ratings(config, _.map(songs, 'file'));
      ids = orderRatings(songs, { currentId, random, ratingOf: song => rated.get(song.file) });
    }
    const commands = ['random 0', ...orderCommands(ids)];
    for (const chunk of _.chunk(commands, mpdCommandListSize)) {
      await send(['command_list_begin', ...chunk, 'command_list_end'].join('\n'));
    }
    order.write({ mode, ids });
  };
  const player = {
    source: 'mpd',
    name: 'MPD',
    shuffleModes: mpdShuffleModes,
    repeatModes: _.keys(mpdRepeatModes),
    state: async () => {
      let status;
      let song;
      try {
        // both in one command list on one connection, so the time and the song are of the same moment
        // (asked apart, a song change between them gave one song's time with the next one's file); the
        // replies share only duration, the song's own in both
        status = await send(
          ['command_list_begin', 'status', 'currentsong', 'command_list_end'].join('\n')
        );
        song = status.state === 'stop' ? {} : status;
      } catch (err) {
        return { state: null, error: err.message };
      }
      const volume = Number(status.volume);
      const position = Number(status.song);
      const ordered = queueOrder(status);
      return {
        state: mpdStates[status.state] || null,
        volume: volume >= 0 ? volume : null,
        // MPD's random and repeat (single makes repeat play one track), reported like Spotify's
        shuffle: status.random === undefined ? null : status.random === '1' || Boolean(ordered),
        ...(ordered ? { shuffleMode: ordered } : {}),
        // the stored playlist the queue was loaded from
        ...(status.lastloadedplaylist ? { playlist: status.lastloadedplaylist } : {}),
        repeat: mpdRepeat(status),
        // the place of the song in the queue, 1-based
        queue:
          status.playlistlength === undefined
            ? null
            : {
                position: Number.isNaN(position) ? null : position + 1,
                length: Number(status.playlistlength)
              },
        track: song.file
          ? {
              ...songNames(config, song),
              album: song.Album || '',
              position: Number(status.elapsed) || 0,
              duration: Number(status.duration || song.duration) || 0
            }
          : null
      };
    },
    toggle: async () => {
      const { state } = await send('status');
      return send(state === 'play' ? 'pause 1' : 'play');
    },
    play: () => send('play'),
    pause: () => send('pause 1'),
    stop: () => send('stop'),
    next: () => send('next'),
    prev: () => send('previous'),
    seek: seconds => send(`seekcur ${seconds >= 0 ? '+' : ''}${seconds}`),
    // to a position in seconds from the start of the song
    seekTo: seconds => send(`seekcur ${Math.max(0, seconds)}`),
    setVolume: async percent => {
      const volume = Number((await send('status')).volume);
      if (!(volume >= 0)) {
        throw new Error('MPD has no mixer, the volume cannot be changed');
      }
      return send(`setvol ${_.clamp(Math.round(percent), 0, 100)}`);
    },
    // plays an entry of the queue, or takes it out
    jump: id => send(`playid ${id}`),
    remove: id => send(`deleteid ${id}`),
    // the next count songs of the queue after the one playing (from the start when stopped)
    queue: async count => {
      const status = await send('status');
      const current = Number.isNaN(Number(status.song)) ? -1 : Number(status.song);
      const start = current + 1;
      const text = await mpdCommand(config.mpd, `playlistinfo ${start}:${start + count}`, connect, {
        raw: true
      });
      return {
        length: Number(status.playlistlength) || 0,
        current: current >= 0 ? current + 1 : null,
        tracks: _.map(parseMpdSongs(text), song => queueEntry(config, song))
      };
    },
    volume: async delta => {
      const volume = Number((await send('status')).volume);
      if (!(volume >= 0)) {
        throw new Error('MPD has no mixer, the volume cannot be changed');
      }
      return send(`setvol ${_.clamp(volume + delta, 0, 100)}`);
    },
    // random on, off, or toggle; albums and ratings put the queue itself in order (mpdOrder.js)
    shuffle: async mode => {
      if (![...mpdShuffleModes, 'toggle'].includes(mode)) {
        throw new Error(
          `Unknown shuffle mode '${mode}', use ${[...mpdShuffleModes, 'toggle'].join(', ')}`
        );
      }
      if (['albums', 'ratings'].includes(mode)) {
        return reorder(mode);
      }
      let on = mode === 'on';
      if (mode === 'toggle') {
        const status = await send('status');
        on = status.random !== '1' && !queueOrder(status);
      }
      order.write(null);
      return send(`random ${on ? 1 : 0}`);
    },
    // repeat off, playlist (the queue), track, consume, or back (see mpdRepeatModes)
    repeat: async mode => {
      const settings = mpdRepeatModes[mode];
      if (!settings) {
        throw new Error(`Unknown repeat mode '${mode}', use ${_.keys(mpdRepeatModes).join(', ')}`);
      }
      await send(`repeat ${settings.repeat}`);
      await send(`consume ${settings.consume}`);
      return send(`single ${settings.single}`);
    },
    // stores the queue as an MPD playlist; MPD refuses a name that exists
    save: name => send(String(cmd('save', [name]))),
    /**
     * The queue and where it plays, for restore: { files (relative to the music directory), position
     * (0-based, null when stopped), elapsed (seconds), modes: { random, repeat, single, consume } } with
     * MPD's own values ('0', '1', single also 'oneshot').
     */
    snapshot: async () => {
      const status = await send('status');
      const text = await mpdCommand(config.mpd, 'playlistinfo', connect, { raw: true });
      const position = Number(status.song);
      return {
        files: _.map(parseMpdSongs(text), 'file'),
        position: status.song === undefined || Number.isNaN(position) ? null : position,
        elapsed: Number(status.elapsed) || 0,
        modes: _.pickBy(_.pick(status, mpdModes), _.isString)
      };
    },
    /**
     * Replaces the queue with a snapshot's files, sets its modes back, and plays it from its song and
     * time. Files MPD no longer knows (moved or deleted since) are left out; when the song itself is one
     * of them, the song after it plays from the start. With play: false the queue and modes return
     * stopped. Resolves to { count, skipped, position }.
     */
    restore: async ({ files, position, elapsed, modes = {} }, { play = true } = {}) => {
      const client = await connect(config.mpd);
      const list = commands =>
        new Promise((resolve, reject) =>
          client.sendCommand(
            ['command_list_begin', ...commands.map(String), 'command_list_end'].join('\n'),
            err => (err ? reject(err) : resolve())
          )
        );
      try {
        await list([cmd('clear', [])]);
        // the files added, by their place in the snapshot; a failed add in a command list ends the
        // list there (ACK [code@index]), so the rest is sent again without it
        const added = [];
        let start = 0;
        while (start < files.length) {
          const chunk = files.slice(start, start + mpdCommandListSize);
          try {
            await list(chunk.map(file => cmd('add', [file])));
            chunk.forEach((file, i) => added.push(start + i));
            start += chunk.length;
          } catch (err) {
            const failed = /\[\d+@(\d+)\]/.exec(err.message);
            if (!failed) {
              throw err;
            }
            const index = Number(failed[1]);
            _.times(index, i => added.push(start + i));
            start += index + 1;
          }
        }
        const settings = _.map(_.pick(modes, mpdModes), (value, mode) => cmd(mode, [value]));
        if (settings.length) {
          await list(settings);
        }
        const at = _.isNil(position) ? 0 : position;
        const newPosition = _.sortedIndex(added, at);
        const plays = play && newPosition < added.length;
        if (plays) {
          const resumes = added[newPosition] === at && elapsed > 0;
          await list([
            resumes ? cmd('seek', [newPosition, Math.floor(elapsed)]) : cmd('play', [newPosition])
          ]);
        }
        return {
          count: added.length,
          skipped: files.length - added.length,
          position: plays ? newPosition : null
        };
      } finally {
        client.socket.destroy();
      }
    }
  };
  return player;
};

// playerctl output fields, tab separated
const spotifyFields = [
  'status',
  'xesam:url',
  'xesam:title',
  'xesam:artist',
  'xesam:album',
  'mpris:artUrl',
  'mpris:length',
  'position',
  'volume',
  'shuffle',
  'loop'
];

// repeat modes by their MPRIS LoopStatus, and the order the repeat button cycles through them
const repeatModes = { None: 'off', Playlist: 'playlist', Track: 'track' };
const repeatCycle = ['off', 'playlist', 'track'];
const loopStatus = _.invert(repeatModes);

// the mode step places after mode (before, with -1) in modes, going around; the first (the last) when
// mode is none of them
const stepMode = (modes, mode, step = 1) => {
  const at = modes.indexOf(mode);
  const from = at === -1 && step < 0 ? 0 : at;
  return modes[(from + step + modes.length) % modes.length];
};

// the repeat mode after mode, off again after track
const nextRepeat = (mode, modes = repeatCycle) => stepMode(modes, mode);

// the modes of a Spotify player: smart shuffle can be seen (the Web API) but not set
const spotifyModes = { shuffleModes: ['off', 'on'], repeatModes: repeatCycle };

// MPRIS shuffle as true or false, null when the player does not report it
const parseShuffle = value => {
  const text = _.toLower(value);
  if (['true', 'on'].includes(text)) {
    return true;
  }
  return ['false', 'off'].includes(text) ? false : null;
};

const runFile = (bin, args) =>
  new Promise((resolve, reject) =>
    execFile(bin, args, { timeout: 5000 }, (err, stdout, stderr) =>
      err
        ? reject(new Error(`${bin} ${args.join(' ')}: ${stderr.trim() || err.message}`))
        : resolve(stdout)
    )
  );

// the track id in a Spotify URL or URI, e.g. https://open.spotify.com/track/65iXgVBjiF7oOORNWo0hRV
// the URL MPRIS gives a Spotify local file
const localTrackPattern = /open\.spotify\.com\/local\//;

const spotifyTrackId = text => {
  const match = /track[/:]([A-Za-z0-9]{22})/.exec(text || '');
  return match ? match[1] : null;
};

// the MPRIS names Spotify plays under on this computer, the first that plays winning: Spotify
// Soloist (Spotify's own Connect receiver; ~/.shell's soloist-mpris publishes it only while it is the
// active device, so it is the one making the sound, while the desktop app, a remote control then,
// reports the same track as playing too), the desktop app, and spotifyd (librespot's receiver)
const spotifyMprisNames = ['soloist', 'spotify', 'spotifyd'];

// what playerctl says of a command the player does not allow at the moment
const refusedPattern = /no player could handle this command/i;

// one row per Spotify player playerctl -a reports: its MPRIS name and its fields
const parseSpotifyRows = output =>
  _.map(_.compact(output.split('\n')), line => {
    const [mpris, ...values] = line.split('\t');
    return { mpris, values: _.zipObject(spotifyFields, values) };
  });

/**
 * Spotify on this computer through MPRIS (playerctl): Soloist, the desktop app or spotifyd, whichever plays
 * (else the one paused, else the first running). state() resolves to { state, track, volume, mpris }
 * with the track's Spotify id and cover URL and the MPRIS name of the player read, or to
 * { state: null } when none runs. Commands go to the player state() last read, the desktop app
 * before any (Soloist is on the bus only while it is active).
 */
const spotifyPlayer = ({ run = runFile, names = spotifyMprisNames } = {}) => {
  let target = names.includes('spotify') ? 'spotify' : names[0];
  const playerctl = (...args) => run('playerctl', ['-p', target, ...args]);
  return {
    source: 'spotify',
    name: 'Spotify',
    ...spotifyModes,
    state: async () => {
      let output;
      try {
        output = await run('playerctl', [
          '-a',
          '-p',
          names.join(','),
          'metadata',
          '--format',
          _.map(['playerName', ...spotifyFields], field => `{{${field}}}`).join('\t')
        ]);
      } catch (err) {
        return { state: null, error: err.message };
      }
      // in the order of names, not playerctl's: the first of them that plays wins
      const rows = _.sortBy(parseSpotifyRows(output), row => _.indexOf(names, row.mpris));
      const withStatus = status => _.find(rows, row => row.values.status === status);
      const row = withStatus('Playing') || withStatus('Paused') || rows[0];
      if (!row) {
        return { state: null };
      }
      target = row.mpris;
      const { values } = row;
      const trackId = spotifyTrackId(values['xesam:url']);
      // a local file has no track id: https://open.spotify.com/local/<artist>/<album>/<title>/<seconds>
      const local = !trackId && localTrackPattern.test(values['xesam:url'] || '');
      const volume = parseFloat(values.volume);
      return {
        state: _.toLower(values.status) || null,
        mpris: row.mpris,
        volume: _.isNaN(volume) ? null : Math.round(volume * 100),
        shuffle: parseShuffle(values.shuffle),
        repeat: repeatModes[values.loop] || null,
        track:
          trackId || local
            ? {
                trackId,
                ...(local ? { local: true, localUri: values['xesam:url'] } : {}),
                title: values['xesam:title'],
                artist: values['xesam:artist'],
                album: values['xesam:album'],
                artUrl: values['mpris:artUrl'] || null,
                // MPRIS times are in microseconds
                position: Number(values.position) / 1e6 || 0,
                duration: Number(values['mpris:length']) / 1e6 || 0
              }
            : null
      };
    },
    toggle: () => playerctl('play-pause'),
    play: () => playerctl('play'),
    pause: () => playerctl('pause'),
    stop: () => playerctl('stop'),
    next: () => playerctl('next'),
    // Spotify can say there is no song to go back to (MPRIS CanGoPrevious off), which playerctl refuses: the
    // song starts again
    prev: () =>
      playerctl('previous').catch(err => {
        if (!refusedPattern.test(err.message)) {
          throw err;
        }
        return playerctl('position', '0');
      }),
    seek: seconds => playerctl('position', `${Math.abs(seconds)}${seconds >= 0 ? '+' : '-'}`),
    // to a position in seconds from the start of the track
    seekTo: seconds => playerctl('position', `${Math.max(0, seconds)}`),
    volume: delta => playerctl('volume', `${Math.abs(delta) / 100}${delta >= 0 ? '+' : '-'}`),
    setVolume: percent => playerctl('volume', `${_.clamp(Math.round(percent), 0, 100) / 100}`),
    // shuffle on, off, or toggle
    shuffle: mode => {
      const value = { on: 'On', off: 'Off', toggle: 'Toggle' }[mode];
      if (!value) {
        throw new Error(`Unknown shuffle mode '${mode}', use on, off, or toggle`);
      }
      return playerctl('shuffle', value);
    },
    // repeat off, playlist (the whole context), or track
    repeat: mode => {
      if (!loopStatus[mode]) {
        throw new Error(`Unknown repeat mode '${mode}', use ${repeatCycle.join(', ')}`);
      }
      return playerctl('loop', loopStatus[mode]);
    },
    // plays a Spotify URI (spotify:playlist:...) in the desktop app
    open: spotifyUri => playerctl('open', spotifyUri)
  };
};

// Web API repeat states by the menu's repeat modes
const connectRepeat = { off: 'off', playlist: 'context', track: 'track' };
const connectRepeatModes = _.invert(connectRepeat);

// the Web API's message (a 403, as a missing scope or Premium is) for a command not allowed at the moment
const restrictedPattern = /restriction violated/i;

/**
 * Spotify playing on another Spotify Connect device (a phone, a speaker) through the Web API player
 * endpoints (Premium, the playback scopes), for when the desktop app on this computer is not the one
 * playing. state() is the same shape as spotifyPlayer's, from GET /me/player; it is { state: null } when
 * nothing plays, when the device is this computer (the desktop app, controlled through MPRIS), or when the
 * Web API cannot be asked. Commands go to the active device. Its name carries the device's. remote marks
 * it for choosePlayer, which asks it only when no player on this computer is playing.
 * client() is the Spotify user client (lazyUserClient).
 */
const spotifyConnectPlayer = ({ client, hostname = os.hostname() }) => {
  let deviceName = null;
  const playback = async () => (await client().get('/me/player')) || null;
  const put = (url, body) => client().request('PUT', url, body);
  const current = async () => {
    const playing = await playback();
    if (!playing) {
      throw new Error('Spotify is not playing on any device');
    }
    return playing;
  };
  const seekTo = seconds =>
    put(`/me/player/seek?position_ms=${Math.round(Math.max(0, seconds) * 1000)}`);
  const setVolume = percent =>
    put(`/me/player/volume?volume_percent=${_.clamp(Math.round(percent), 0, 100)}`);
  const setShuffle = on => put(`/me/player/shuffle?state=${on}`);
  return {
    source: 'spotify',
    remote: true,
    ...spotifyModes,
    get name() {
      return deviceName ? `Spotify · ${deviceName}` : 'Spotify';
    },
    state: async () => {
      let playing;
      try {
        playing = await playback();
      } catch (err) {
        return { state: null, error: err.message };
      }
      const device = playing && playing.device;
      if (!device || _.toLower(device.name) === _.toLower(hostname)) {
        return { state: null };
      }
      deviceName = device.name;
      const { item } = playing;
      const volume = device.supports_volume === false ? null : device.volume_percent;
      return {
        state: playing.is_playing ? 'playing' : 'paused',
        volume: _.isNumber(volume) ? volume : null,
        shuffle: _.isBoolean(playing.shuffle_state) ? playing.shuffle_state : null,
        ...(playing.smart_shuffle ? { shuffleMode: 'smart' } : {}),
        repeat: connectRepeatModes[playing.repeat_state] || null,
        // episodes have no track; local files have no track id, marked local as MPRIS ones are
        track:
          item && item.type === 'track' && (item.id || item.is_local)
            ? {
                trackId: item.id || null,
                ...(item.is_local ? { local: true, localUri: item.uri || null } : {}),
                title: item.name,
                artist: _.map(item.artists, 'name').join(', '),
                album: _.get(item, 'album.name') || '',
                artUrl: _.get(item, 'album.images[0].url') || null,
                position: (playing.progress_ms || 0) / 1000,
                duration: (item.duration_ms || 0) / 1000
              }
            : null
      };
    },
    toggle: async () => put(`/me/player/${(await current()).is_playing ? 'pause' : 'play'}`),
    play: () => put('/me/player/play'),
    pause: () => put('/me/player/pause'),
    stop: () => put('/me/player/pause'),
    next: () => client().request('POST', '/me/player/next'),
    // the song starts again when Spotify does not allow going back, as on this computer
    prev: () =>
      client()
        .request('POST', '/me/player/previous')
        .catch(err => {
          if (err.status !== 403 || !restrictedPattern.test(err.message)) {
            throw err;
          }
          return seekTo(0);
        }),
    // the Web API seeks and sets the volume to absolute values, so steps start from the current ones
    seek: async seconds => seekTo(((await current()).progress_ms || 0) / 1000 + seconds),
    seekTo,
    volume: async delta => {
      const { device } = await current();
      if (!device || !_.isNumber(device.volume_percent) || device.supports_volume === false) {
        throw new Error(`${(device && device.name) || 'The device'} does not take volume changes`);
      }
      return setVolume(device.volume_percent + delta);
    },
    setVolume,
    shuffle: async mode => {
      if (!['on', 'off', 'toggle'].includes(mode)) {
        throw new Error(`Unknown shuffle mode '${mode}', use on, off, or toggle`);
      }
      return setShuffle(mode === 'toggle' ? !(await current()).shuffle_state : mode === 'on');
    },
    repeat: mode => {
      if (!connectRepeat[mode]) {
        throw new Error(`Unknown repeat mode '${mode}', use ${repeatCycle.join(', ')}`);
      }
      return put(`/me/player/repeat?state=${connectRepeat[mode]}`);
    },
    open: spotifyUri => put('/me/player/play', { context_uri: spotifyUri })
  };
};

/**
 * The player the menu controls and the states of all of them: the one playing (Spotify when both
 * are), else a paused one (preferred when both are paused, e.g. the one used last), else null.
 * Players that are not running have state null. Remote players (spotifyConnectPlayer) are asked only
 * when none on this computer is playing, so a menu following local playback makes no Web API calls;
 * a remote one playing comes before a local one paused, and a remote one paused after.
 * When Spotify and another player here both say they play, Spotify is asked again after stallWait ms:
 * a position that did not move means the app is stuck (it said playing at 0:00 for minutes on
 * 2026-12-04, hiding MPD), and the other player is picked; its status is kept, marked stalled.
 */
const stallWait = 400;
const positionOf = status => Number(_.get(status, 'track.position')) || 0;
const choosePlayer = async (
  players,
  { preferred, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}
) => {
  const [remote, local] = _.partition(players, 'remote');
  const withStates = async list => {
    const states = await Promise.all(_.map(list, player => player.state()));
    return _.map(list, (player, i) => ({ player, status: states[i] }));
  };
  const isPlaying = ({ status }) => status.state === 'playing';
  const isPaused = ({ status }) => status.state === 'paused';
  const locals = await withStates(local);
  const stalled = async entry => {
    await wait(stallWait);
    const again = await entry.player.state();
    return (
      _.get(again, 'state') === 'playing' &&
      Math.abs(positionOf(again) - positionOf(entry.status)) < 0.05
    );
  };
  const spotifyPlaying = _.find(
    locals,
    entry => entry.player.source === 'spotify' && isPlaying(entry)
  );
  if (
    spotifyPlaying &&
    _.some(locals, entry => entry !== spotifyPlaying && isPlaying(entry)) &&
    (await stalled(spotifyPlaying))
  ) {
    spotifyPlaying.stalled = true;
  }
  const playing = _.filter(locals, entry => isPlaying(entry) && !entry.stalled);
  const remotes = playing.length || !remote.length ? [] : await withStates(remote);
  const ordered = _.sortBy(locals, ({ player }) => (player.source === preferred ? 0 : 1));
  const pick =
    _.find(playing, ({ player }) => player.source === 'spotify') ||
    playing[0] ||
    _.find(remotes, isPlaying) ||
    _.find(ordered, isPaused) ||
    _.find(remotes, isPaused) ||
    null;
  return { active: pick, all: [...locals, ...remotes] };
};

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The state after a change: the app shows it through MPRIS some moments later, so it is read again until it
 * does (tries times, every interval ms); then the settings asked for stand for what it still lags on.
 */
const settledState = async (
  player,
  expected,
  { tries = 10, interval = 200, wait = pause } = {}
) => {
  let state = await player.state();
  for (let i = 1; i < tries && !_.isMatch(state, expected); i += 1) {
    await wait(interval);
    state = await player.state();
  }
  return { ...state, ...expected };
};

module.exports = {
  settledState,
  choosePlayer,
  mpdCommand,
  mpdPlayer,
  parseMpdSongs,
  nextRepeat,
  repeatCycle,
  mpdRepeatModes: _.keys(mpdRepeatModes),
  mpdShuffleModes,
  seekStep,
  spotifyConnectPlayer,
  spotifyMprisNames,
  spotifyPlayer,
  spotifyTrackId,
  stepMode,
  volumeStep
};
