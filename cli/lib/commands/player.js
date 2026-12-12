const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { reportErrors } = require('./common.js');
const { findSongs } = require('./search.js');
const { playDevice, playTracks } = require('./shuffle.js');
const { queueNext, queueSongs } = require('../clients/mpd.js');
const { openLibrary, setMeta } = require('../db/index.js');
const {
  captureBack,
  commitBack,
  extendSide,
  forgetBack,
  goBack,
  readBack,
  resumeKey,
  setRepeat
} = require('../player/back.js');
const { backFile, peekData, peekText, publishBack } = require('../player/backFile.js');
const {
  findPlaylist,
  playlistIdOf,
  playlistTracks,
  shuffleOrder,
  userPlaylists
} = require('../spotify/shuffle.js');
const { localSpotifyIds } = require('../sync/plan.js');
const { playlistBatch, playlistRequest } = require('../sync/push.js');
const { noteSnapshot } = require('../sync/cache.js');
const { recordChange } = require('../sync/song.js');
const { detourKey, readDetour } = require('../player/detour.js');
const { clock } = require('../menu/menu.js');
const { emitFormatted, songColumns, songOneline, songRecords } = require('../output/emit.js');
const { pickWithFzf, previewCommand } = require('../output/fzf.js');
const { recordSpotify } = require('../history/journal.js');
const { forgetSmartShuffle } = require('../status/smartShuffle.js');
const { writeJson } = require('../output/formats.js');
const { launchMpv, openVideo } = require('../player/video.js');
const { configuredPlaylists, namedPlaylist } = require('../player/playlists.js');
const {
  choosePlayer,
  mpdPlayer,
  mpdRepeatModes,
  mpdShuffleModes,
  nextRepeat,
  repeatCycle,
  settledState,
  spotifyConnectPlayer,
  spotifyPlayer
} = require('../player/players.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const logger = require('../utils/logger.js');
const helpText = require('./helpText.js');

// the usage of musicman player --help, for errors
const usage = [
  'Usage:',
  ...helpText.player.usage.map(line => `  ${line}`),
  'Run musicman player --help for details.'
].join('\n');

const sources = ['mpd', 'spotify'];

// upcoming tracks queue lists unless a count is given
const defaultQueueCount = 10;

// time for a player to report the new song after a skip or a new queue, before its state is shown
const settleMs = 400;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// a position: relative (+30, -30) or absolute seconds (90) or minutes:seconds (1:30)
const parseSeek = value => {
  const text = `${value || ''}`;
  if (/^[+-]\d+$/.test(text)) {
    return { relative: Number(text) };
  }
  if (/^\d+$/.test(text)) {
    return { absolute: Number(text) };
  }
  const clockMatch = /^(\d+):([0-5]\d)$/.exec(text);
  if (clockMatch) {
    return { absolute: Number(clockMatch[1]) * 60 + Number(clockMatch[2]) };
  }
  throw new Error(`seek takes +seconds, -seconds, seconds, or m:ss, not '${text}'`);
};

// a volume: relative (+5, -5) or absolute percent (0 to 100)
const parseVolume = value => {
  const text = `${value || ''}`;
  if (/^[+-]\d+$/.test(text)) {
    return { relative: Number(text) };
  }
  if (/^\d+$/.test(text) && Number(text) <= 100) {
    return { absolute: Number(text) };
  }
  throw new Error(`vol takes +percent, -percent, or a percent from 0 to 100, not '${text}'`);
};

/**
 * The player named first (mpd or spotify, optional), the action, and its arguments. Throws for an
 * unknown action or a value it does not take, so a typo never sends a command.
 */
const parseArgs = (terms, switches = {}) => {
  const words = [...terms];
  const source = sources.includes(_.toLower(words[0])) ? _.toLower(words.shift()) : null;
  const action = _.toLower(words.shift() || 'status');
  const args = words;
  const check = {
    status: () => null,
    toggle: () => null,
    pause: () => null,
    stop: () => null,
    next: () => null,
    prev: () => null,
    play: () => null,
    back: () => null,
    playlist: () => null,
    video: () => null,
    add: () => {
      if (args.length === 0 && !switches.files && !switches.fzf) {
        throw new Error('add needs search terms, e.g. musicman player add context:Study');
      }
    },
    seek: () => parseSeek(args[0]),
    vol: () => parseVolume(args[0]),
    shuffle: () => {
      const modes = [...mpdShuffleModes, 'toggle'];
      if (!modes.includes(_.toLower(args[0]))) {
        throw new Error(`shuffle takes ${modes.join(', ')}, not '${args[0] || ''}'`);
      }
    },
    repeat: () => {
      if (![...mpdRepeatModes, 'next'].includes(_.toLower(args[0]))) {
        throw new Error(
          `repeat takes ${mpdRepeatModes.join(', ')}, or next, not '${args[0] || ''}'`
        );
      }
    },
    queue: () => {
      if (args.length && !/^\d+$/.test(args[0])) {
        throw new Error(`queue takes a count of tracks, not '${args[0]}'`);
      }
    }
  };
  const name = { volume: 'vol', previous: 'prev' }[action] || action;
  if (!check[name]) {
    throw new Error(`Unknown action '${action}'\n${usage}`);
  }
  check[name]();
  return { source, action: name, args };
};

/**
 * The player an action controls: the one named, else the active one (playing, Spotify when both are,
 * else paused), else one that runs (a stopped MPD, so play works). Throws when it is not running.
 */
const pickPlayer = async (players, source) => {
  const { active, all } = await choosePlayer(players);
  if (source) {
    // a remote player is asked here even when choosePlayer left it out (another player was playing)
    const remote = _.filter(
      players,
      player => player.remote && player.source === source && !_.find(all, { player })
    );
    const candidates = [
      ...all,
      ...(await Promise.all(
        _.map(remote, async player => ({ player, status: await player.state() }))
      ))
    ];
    const sameSource = _.filter(candidates, ({ player }) => player.source === source);
    const named = _.find(sameSource, ({ status }) => status.state) || sameSource[0];
    if (!named || !named.status.state) {
      const name = source === 'mpd' ? 'MPD' : 'Spotify';
      throw new Error(
        `${name} is not running${named && named.status.error ? ` (${named.status.error})` : ''}`
      );
    }
    return named;
  }
  const picked = active || _.find(all, ({ status }) => status.state);
  if (!picked) {
    throw new Error('Neither MPD nor Spotify is running');
  }
  return picked;
};

// one line about a player: its state, the track and how far it played, volume, shuffle and repeat
const describeState = (player, status) => {
  const { track } = status;
  const parts = [
    `${player.name} ${status.state || 'not running'}`,
    track ? `${_.compact([track.artist, track.title]).join(' - ')}` : null,
    track && track.duration ? `${clock(track.position)} / ${clock(track.duration)}` : null,
    _.isNil(status.volume) ? null : `vol ${status.volume}%`,
    _.isBoolean(status.shuffle)
      ? `shuffle ${status.shuffleMode || (status.shuffle ? 'on' : 'off')}`
      : null,
    status.repeat ? `repeat ${status.repeat}` : null
  ];
  return _.compact(parts).join('  ·  ');
};

// the songs of search terms, or an error naming the terms when none match
const songsFor = async (terms, config, find) => {
  const songs = await find({ terms, config });
  if (songs.length === 0) {
    throw new Error(`No songs match ${terms.join(' ')}`);
  }
  return songs;
};

// the songs picked with fzf, in the order found; none when it is cancelled
const pickSongs = ({ songs, title, config, pick }) => {
  const columns = songColumns(config);
  const { selected } = emitFormatted({
    switches: { fzf: true },
    config,
    title,
    records: songRecords(songs, columns),
    columns: ['path', ...columns],
    oneline: songOneline(config),
    preview: previewCommand('view'),
    // the picks are played, not printed
    write: () => {},
    ...(pick ? { pick } : {})
  });
  const picked = new Set(selected);
  return _.filter(songs, ([file]) => picked.has(file));
};

// the Spotify ids of songs, with how many have none (never matched to Spotify)
const spotifyIds = songs => {
  const ids = _.uniq(_.compact(_.map(songs, ([, meta]) => meta && meta.sp_track_id)));
  return {
    ids,
    missing: songs.length - _.filter(songs, ([, meta]) => meta && meta.sp_track_id).length
  };
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// all of a stream (stdin) as text
const readAll = input =>
  new Promise((resolve, reject) => {
    let text = '';
    input.setEncoding('utf8');
    input.on('data', chunk => {
      text += chunk;
    });
    input.on('end', () => resolve(text));
    input.on('error', reject);
  });

/**
 * The songs of --files: paths under the MPD music directory (or absolute paths inside it), one per line,
 * in the order given, as [absolute file, {}] like search results. Paths that are not there are left out
 * with a warning; throws when none is left.
 */
const songsOfFiles = (text, config, exists = fs.existsSync) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const lines = _.compact(_.map(`${text || ''}`.split('\n'), line => line.trim()));
  if (lines.length === 0) {
    throw new Error('--files reads paths on stdin, one per line, and got none');
  }
  const resolved = _.map(lines, line => {
    const file = path.resolve(baseDirectory, line);
    const inside = file.startsWith(`${baseDirectory}${path.sep}`);
    return { line, file, known: inside && exists(file) };
  });
  const unknown = _.reject(resolved, 'known');
  if (unknown.length === resolved.length) {
    throw new Error(`None of the ${plural(lines.length, 'path')} on stdin is in ${baseDirectory}`);
  }
  if (unknown.length > 0) {
    logger.warn(
      `${plural(unknown.length, 'path')} not in ${baseDirectory} left out: ${_.map(
        _.take(unknown, 3),
        'line'
      ).join(', ')}${unknown.length > 3 ? ', ...' : ''}`
    );
  }
  return _.map(_.filter(resolved, 'known'), ({ file }) => [file, {}]);
};

// how search results play: the player.search settings, with the switches of one play over them
const searchSettings = (config, switches) => {
  const settings = _.get(config, 'player.search') || {};
  let order = settings.order || 'straight';
  if (switches.shuffle || switches.straight) {
    order = switches.shuffle ? 'shuffle' : 'straight';
  }
  return {
    order,
    // yaml reads a bare off as false
    repeat: switches.repeat || settings.repeat || 'off',
    backWhenDone: switches.stay
      ? false
      : Boolean(switches.return) || settings.backWhenDone !== false
  };
};

// MPD's modes for a temporary playlist: in the order queued, repeating as asked
const tripModes = repeat => ({
  random: 0,
  repeat: repeat === 'off' ? 0 : 1,
  single: repeat === 'track' ? 1 : 0,
  consume: 0
});

// songs with the Spotify ids the library has for their files (those of --files come without tags)
const withSpotifyIds = (songs, openDb, config) => {
  const db = openDb();
  if (!db) {
    return songs;
  }
  try {
    const ids = localSpotifyIds(db, config);
    return _.map(songs, ([file, meta]) => [
      file,
      { ...meta, sp_track_id: (meta && meta.sp_track_id) || ids.get(file) }
    ]);
  } finally {
    db.close();
  }
};

/**
 * Plays songs ([file, meta] pairs) instead of what plays: on MPD by their files (in modes, when given),
 * on Spotify by their Spotify ids through the Web API (Premium and a Connect device; songs without an
 * id are left out). onLoaded gets the files or ids playing.
 */
const playSongs = async ({ player, songs, config, client, queue, play, modes, onLoaded }) => {
  if (player.source === 'mpd') {
    const baseDirectory = path.resolve(config.mpd.baseDirectory);
    const count = await queue(
      config.mpd,
      _.map(songs, ([file]) => path.relative(baseDirectory, file)),
      { replace: true, ...(modes ? { modes } : {}) }
    );
    onLoaded(_.map(songs, 0));
    logger.info(`Playing ${plural(count, 'song')} in MPD`);
    return { source: 'mpd', count };
  }
  const { ids, missing } = spotifyIds(songs);
  if (ids.length === 0) {
    throw new Error(`None of the ${plural(songs.length, 'matching song')} has a Spotify id`);
  }
  const { device, count } = await play(client(), ids);
  onLoaded(ids.slice(0, count));
  const skipped = missing ? ` (${plural(missing, 'song')} without a Spotify id left out)` : '';
  logger.info(`Playing ${plural(count, 'song')} on ${device}${skipped}`);
  return { source: 'spotify', count, device };
};

/**
 * Adds songs to the list that plays, right after the current song: in MPD's queue (at its end when MPD
 * is stopped; part of the side trip when it plays one), or in Spotify's queue. Songs Spotify does not
 * have are left to the notify daemon as a detour: it plays them in MPD when the current Spotify track
 * ends, then goes back (lib/player/detour.js).
 */
const addSongs = async ({ player, status, songs, config, client, queue, next, openDb, env }) => {
  const withDb = use => {
    const db = openDb();
    try {
      return db ? use(db) : null;
    } finally {
      if (db) {
        db.close();
      }
    }
  };
  if (player.source === 'mpd') {
    const baseDirectory = path.resolve(config.mpd.baseDirectory);
    const paths = _.map(songs, ([file]) => path.relative(baseDirectory, file));
    const current = ['playing', 'paused'].includes(status.state);
    const count = current
      ? await next(config.mpd, paths)
      : await queue(config.mpd, paths, { replace: false });
    withDb(db => extendSide(db, _.map(songs, 0), env));
    logger.info(
      `Added ${plural(count, 'song')} ${current ? 'after the current song in' : 'to'} MPD's queue`
    );
    return { source: 'mpd', count };
  }
  const known = withSpotifyIds(songs, openDb, config);
  const { ids } = spotifyIds(known);
  const local = _.map(
    _.reject(known, ([, meta]) => meta && meta.sp_track_id),
    0
  );
  const spotify = ids.length ? client() : null;
  for (const id of ids) {
    await spotify.request(
      'POST',
      `/me/player/queue?uri=${encodeURIComponent(`spotify:track:${id}`)}`
    );
  }
  if (ids.length) {
    logger.info(`Added ${plural(ids.length, 'song')} to the Spotify queue`);
  }
  let detour = 0;
  if (local.length && status.track && !player.remote) {
    withDb(db => {
      const waiting = readDetour(db);
      setMeta(db, detourKey, {
        files: [...(waiting ? waiting.files : []), ...local],
        after: resumeKey(status.track),
        at: new Date().toISOString()
      });
      detour = local.length;
    });
  }
  if (detour) {
    logger.info(
      `${plural(detour, 'song')} not on Spotify will play in MPD after the current track, then Spotify goes on`
    );
  } else if (local.length) {
    logger.warn(`${plural(local.length, 'song')} without a Spotify id left out`);
  }
  if (ids.length + detour === 0) {
    throw new Error(`None of the ${plural(songs.length, 'matching song')} has a Spotify id`);
  }
  return { source: 'spotify', count: ids.length, ...(detour ? { detour } : {}) };
};

/**
 * add --to: the songs with a Spotify id into one of the user's playlists, leaving out those it holds. The
 * playlist cache gets the tracks and the snapshot of each answer, as a refresh would read them (not as
 * synced), since Spotify shows the playlist as before for a while after a write.
 */
const addToPlaylist = async ({ name, songs, client, openDb = null }) => {
  const spotify = client();
  const id = playlistIdOf(name) || findPlaylist(await userPlaylists(spotify), name).id;
  const playlist = await playlistTracks(spotify, id);
  const { ids, missing } = spotifyIds(songs);
  const added = _.difference(ids, playlist.trackIds);
  for (const batch of _.chunk(added, playlistBatch)) {
    const response = await playlistRequest(
      spotify,
      'POST',
      id,
      _.map(batch, trackId => ({ uri: `spotify:track:${trackId}` }))
    );
    recordSpotify({ target: { id, name }, action: 'add', trackIds: batch });
    const db = openDb ? openDb() : null;
    if (db) {
      try {
        noteSnapshot(db, id, _.get(response, 'snapshot_id'));
        const cached = db.prepare('SELECT 1 FROM spotify_playlists WHERE id = ?').get(id);
        // a playlist the cache does not hold is fetched whole by its first refresh
        if (cached) {
          batch.forEach(trackId =>
            recordChange(db, { targetId: id, trackId, action: 'add', synced: false })
          );
        }
      } finally {
        db.close();
      }
    }
  }
  const notes = _.compact([
    ids.length > added.length && `${ids.length - added.length} already there`,
    missing && `${missing} not on Spotify left out`
  ]);
  logger.info(
    `Added ${plural(added.length, 'song')} to '${playlist.name}'${notes.length ? ` (${notes.join(', ')})` : ''}`
  );
  return { playlistId: id, added: added.length, missing };
};

// the upcoming tracks: MPD's queue after the song playing, Spotify's (the Web API shows about 20)
const listQueue = async ({ player, count, client, json = false, out = process.stdout }) => {
  if (player.source === 'mpd') {
    const { length, current, tracks } = await player.queue(count);
    if (json) {
      writeJson({ source: 'mpd', length, current, tracks }, out);
      return { source: 'mpd', length, tracks };
    }
    logger.info(
      `MPD queue: ${plural(length, 'song')}${current ? `, at ${current}` : ''}${
        tracks.length ? '' : ', nothing after it'
      }`
    );
    _.each(tracks, track =>
      logger.info(
        `  ${`${track.position}`.padStart(4)}  ${_.compact([track.artist, track.title]).join(' - ')}  ${clock(
          track.duration
        )}`
      )
    );
    return { source: 'mpd', length, tracks };
  }
  const { queue = [] } = (await client().get('/me/player/queue')) || {};
  const tracks = _.map(_.take(queue, count), item => ({
    title: item.name,
    artist: _.map(item.artists, 'name').join(', '),
    duration: (item.duration_ms || 0) / 1000
  }));
  if (json) {
    writeJson({ source: 'spotify', tracks }, out);
    return { source: 'spotify', tracks };
  }
  logger.info(`Spotify queue: next ${plural(tracks.length, 'track')}`);
  _.each(tracks, (track, i) =>
    logger.info(
      `  ${`${i + 1}`.padStart(4)}  ${_.compact([track.artist, track.title]).join(' - ')}  ${clock(
        track.duration
      )}`
    )
  );
  return { source: 'spotify', tracks };
};

// the library database for the back point, or null without one (tests, a first run)
// shuffle set through musicman ends Smart Shuffle: it is no longer kept as on (status/smartShuffle.js)
const forgetSmart = openDb => {
  const db = openDb();
  if (db) {
    try {
      forgetSmartShuffle(db);
    } finally {
      db.close();
    }
  }
};

const openBackDb = config => () =>
  config.db && config.db.path && fs.existsSync(config.db.path) ? openLibrary(config) : null;

/**
 * Plays search results as a side trip: what the player played before is remembered first (see
 * lib/player/back.js), and stored once the songs play, so player back returns there. The other player
 * ({ player, status }, when it plays or is the one paused) is paused, and is what player back returns to.
 */
const playSideTrip = async ({
  player,
  status,
  other = null,
  openDb,
  client,
  load,
  main = false,
  returnWhenDone = false,
  label = null,
  env
}) => {
  const db = openDb();
  try {
    let captured = null;
    if (db && !main) {
      try {
        captured = await captureBack({ db, player, status, client, other });
      } catch (err) {
        logger.warn(
          `Could not remember what was playing (${err.message}), player back will not return there`
        );
      }
    }
    let side = null;
    const pauses = other && other.status.state === 'playing';
    if (pauses) {
      await other.player.pause();
    }
    let result;
    try {
      result = await load(ids => {
        side = { source: player.source, ids, label };
      });
    } catch (err) {
      if (pauses) {
        await other.player.play();
      }
      throw err;
    }
    if (db && main) {
      forgetBack(db, env);
    } else if (db && side) {
      const point = commitBack(db, captured, side, env, { returnWhenDone });
      if (returnWhenDone && !point) {
        logger.warn('What played before is not known, so nothing plays when the songs end');
      }
    }
    return result;
  } finally {
    if (db) {
      db.close();
    }
  }
};

// player back: restores the back point, on the player it was saved from
const returnBack = async ({ players, openDb, client, hostname, env }) => {
  const db = openDb();
  if (!db) {
    throw new Error('No library database, player back has nothing to return to');
  }
  try {
    const result = await goBack({
      db,
      mpd: _.find(players, { source: 'mpd' }),
      spotify: _.find(players, player => player.source === 'spotify' && !player.remote),
      client,
      hostname,
      env
    });
    const where = result.source === 'mpd' ? 'MPD' : result.device;
    const song = _.compact([result.track.artist, result.track.title]).join(' - ');
    const skipped = result.skipped ? ` (${plural(result.skipped, 'missing song')} left out)` : '';
    logger.info(`Back to ${song || 'the last playback'} on ${where}${skipped}`);
    return result;
  } finally {
    db.close();
  }
};

/**
 * player back --peek: prints the back point (peekText, or JSON with --format json) and publishes it again
 * (the runtime file is gone after a reboot); throws when there is none. --path prints the file instead.
 */
const peekBack = ({ switches, openDb, env, out }) => {
  if (switches.path) {
    out.write(`${backFile(env)}\n`);
    return { path: backFile(env) };
  }
  const db = openDb();
  const point = db ? readBack(db) : null;
  if (db) {
    db.close();
  }
  if (!point) {
    throw new Error('No back point: musicman player play <terms> remembers what played before it');
  }
  publishBack(point, env);
  out.write(switches.format === 'json' ? `${JSON.stringify(peekData(point))}\n` : peekText(point));
  return peekData(point);
};

/**
 * player playlist: without a name the MPD and Spotify playlists (of the player named first), one per
 * line or as JSON; with --fzf the one picked (the name narrowing the list), else the one the name
 * stands for (namedPlaylist), played in its player in place of what plays there (playlistService).
 */
const playlistAction = async ({ source, args, switches, service, pick, out }) => {
  const all = _.filter(await service.list(), playlist => !source || playlist.source === source);
  const name = args.join(' ').trim();
  if (!name && !switches.fzf) {
    out.write(
      switches.format === 'json'
        ? `${JSON.stringify(all)}\n`
        : _.map(all, playlist => `${_.padEnd(playlist.source, 8)}${playlist.name}\n`).join('')
    );
    return { source, action: 'playlist', playlists: all };
  }
  let playlist;
  if (switches.fzf) {
    const shown = _.filter(all, ({ name: listed }) => _.toLower(listed).includes(_.toLower(name)));
    const [index] = pick(
      _.map(shown, (entry, i) => `${i}\t${_.padEnd(entry.source, 8)}${entry.name}`),
      { multi: false, prompt: 'playlist', previewWindow: 'hidden' }
    );
    if (_.isNil(index)) {
      logger.info('No playlist picked');
      return { source, action: 'playlist', playlist: null };
    }
    playlist = shown[Number(index)];
  } else {
    playlist = namedPlaylist(all, name);
  }
  logger.info(await service.play(playlist));
  return { source: playlist.source, action: 'playlist', playlist };
};

/**
 * The switches player takes, checked against the action: --shuffle, --files and --fzf go with play and add,
 * --main and --return with play, --peek and --path with back. Throws for any other mix, so a typo never plays.
 */
const checkSwitches = (action, args, switches) => {
  const loads = ['play', 'add'].includes(action);
  const misplaced = [
    switches.shuffle && !loads && '--shuffle goes with play or add',
    switches.files && !loads && '--files goes with play or add',
    switches.fzf && !loads && action !== 'playlist' && '--fzf goes with play, add or playlist',
    switches.fzf && switches.files && '--fzf picks from search results, not from --files',
    switches.main && action !== 'play' && '--main goes with play',
    ..._.map(
      ['straight', 'stay', 'repeat'],
      name => switches[name] && action !== 'play' && `--${name} goes with play`
    ),
    switches.repeat &&
      !repeatCycle.includes(switches.repeat) &&
      `--repeat takes ${repeatCycle.join(', ')}, not '${switches.repeat}'`,
    switches.shuffle && switches.straight && '--shuffle or --straight, not both',
    switches.return && switches.stay && '--return or --stay, not both',
    switches.to && action !== 'add' && '--to goes with add',
    switches.return && action !== 'play' && '--return goes with play',
    switches.return && switches.main && '--main forgets what --return would go back to',
    switches.peek && action !== 'back' && '--peek goes with back',
    switches.format &&
      !(
        switches.peek ||
        ['status', 'queue'].includes(action) ||
        (action === 'playlist' && args.length === 0 && !switches.fzf)
      ) &&
      '--format goes with status, queue, back --peek, or playlist without a name',
    switches.format && switches.format !== 'json' && `--format takes json, not ${switches.format}`,
    switches.path && !switches.peek && '--path goes with back --peek',
    switches.files &&
      _.without(args, '-').length > 0 &&
      '--files reads paths on stdin, not search terms'
  ];
  const [problem] = _.compact(misplaced);
  if (problem) {
    throw new Error(problem);
  }
};

/**
 * player: controls whichever of MPD and the Spotify desktop app is active (or the one named first): play,
 * pause, skip, seek, volume, shuffle, repeat, the queue, and playing or queueing search results. Spotify
 * is controlled through MPRIS, except playing and queueing songs and listing its queue (Web API), and
 * Spotify playing on another device (a phone, a speaker) through the Web API player endpoints.
 * play <terms> plays them as a temporary playlist in MPD (player.search settings, and the switches over
 * them), remembers what played before it, and back returns there (lib/player/back.js), as the notify
 * daemon does when the songs end. --main plays them as a new main list (no back point), --files the
 * paths on stdin instead of search results. add puts songs after the current one, or with --to into a
 * Spotify playlist. --fzf picks the songs to play or add from those found.
 * Dependencies (tests): players, client (lazy Spotify user client), find (findSongs), queue
 * (queueSongs), next (queueNext), play (playTracks), openDb (the library database or null), readInput (stdin as text),
 * exists (fs.existsSync), pick (pickWithFzf), random, out (stdout), hostname, settle.
 */
const playerCommand = async ({
  options = {},
  config,
  env = process.env,
  client = lazyUserClient(config, env),
  players = [spotifyPlayer(), mpdPlayer(config), spotifyConnectPlayer({ client })],
  find = findSongs,
  queue = queueSongs,
  next = queueNext,
  play = playTracks,
  openDb = openBackDb(config),
  readInput = () => readAll(process.stdin),
  exists = fs.existsSync,
  pick,
  random = Math.random,
  out = process.stdout,
  hostname,
  settle = settleMs,
  playlists = null,
  launch = launchMpv
}) => {
  const switches = options.switches || {};
  const { source, action, args } = parseArgs(options.terms || [], switches);
  checkSwitches(action, args, switches);
  if (action === 'back' && switches.peek) {
    return peekBack({ switches, openDb, env, out });
  }
  if (action === 'playlist') {
    let db = null;
    try {
      return await playlistAction({
        source,
        args,
        switches,
        service:
          playlists ||
          configuredPlaylists({
            config,
            client,
            players,
            readDb: () => (db = db || openDb()),
            playDevice
          }),
        pick: pick || pickWithFzf,
        out
      });
    } finally {
      if (db) {
        db.close();
      }
    }
  }
  if (action === 'back') {
    const result = await returnBack({ players, openDb, client, hostname, env });
    await wait(settle);
    const { player } = await pickPlayer(players, result.source);
    const after = await player.state();
    logger.info(describeState(player, after));
    return { source: player.source, action, state: after.state, track: after.track, result };
  }
  const loading =
    ['play', 'add'].includes(action) &&
    (args.length > 0 || Boolean(switches.files) || Boolean(switches.fzf));
  if (switches.files && source === 'spotify') {
    throw new Error('--files plays library files, on MPD only: musicman player mpd play --files -');
  }
  // picked before the players are read: what plays can change while fzf is open
  const picked = switches.fzf
    ? pickSongs({
        songs: await songsFor(args, config, find),
        title: `musicman ${[action, ...args].join(' ')}`,
        config,
        pick
      })
    : null;
  if (picked && picked.length === 0) {
    logger.info('No songs picked');
    return { source, action, result: null };
  }
  const found = async () => {
    if (picked) {
      return picked;
    }
    return switches.files
      ? songsOfFiles(await readInput(), config, exists)
      : songsFor(args, config, find);
  };
  if (action === 'add' && switches.to) {
    const listed = await found();
    return addToPlaylist({
      name: switches.to,
      songs: switches.files ? withSpotifyIds(listed, openDb, config) : listed,
      client,
      openDb
    });
  }
  // songs to play go to MPD (every library song is a file there); add and --main to the player in use
  const chosen = loading ? await choosePlayer(players) : null;
  const toMpd =
    loading &&
    !source &&
    (!chosen.active || (action === 'play' && (switches.files || !switches.main)));
  const { player, status } = await pickPlayer(players, source || (toMpd ? 'mpd' : null));
  if (switches.return && (!loading || player.source !== 'mpd')) {
    throw new Error('--return goes with songs played in MPD: musicman play --return <terms>');
  }
  let result = null;
  if (loading) {
    const settings = searchSettings(config, switches);
    const main = Boolean(switches.main);
    const listed = await found();
    const shuffled = action === 'play' && !main ? settings.order === 'shuffle' : switches.shuffle;
    const songs = shuffled ? shuffleOrder(listed, random) : listed;
    if (action === 'play') {
      const onMpd = player.source === 'mpd';
      // the other player on this computer: two at once would be heard over each other, and what it
      // plays, or has paused with MPD idle, is what to return to
      const other =
        _.find(
          chosen.all,
          entry =>
            entry.player.source !== player.source &&
            !entry.player.remote &&
            !entry.stalled &&
            (entry.status.state === 'playing' || (onMpd && entry === chosen.active))
        ) || null;
      result = await playSideTrip({
        player,
        status,
        openDb,
        client,
        load: onLoaded =>
          playSongs({
            player,
            songs,
            config,
            client,
            queue,
            play,
            modes: onMpd && !main ? tripModes(settings.repeat) : null,
            onLoaded
          }),
        other,
        main,
        returnWhenDone: onMpd && !main && settings.backWhenDone,
        label: options.label || args.join(' ') || null,
        env
      });
      await wait(settle);
    } else {
      result = await addSongs({
        player,
        status,
        songs,
        config,
        client,
        queue,
        next,
        openDb,
        env
      });
    }
  } else if (action === 'video') {
    const db = openDb();
    try {
      const opened = openVideo({ player, status, config, db, launch });
      logger.info(`Opening the video in mpv at ${clock(opened.position)}: ${opened.url}`);
      return { source: player.source, action, result: opened };
    } finally {
      if (db) {
        db.close();
      }
    }
  } else if (action === 'queue') {
    return listQueue({
      player,
      count: Number(args[0]) || defaultQueueCount,
      client,
      json: switches.format === 'json',
      out
    });
  } else if (action === 'seek') {
    const { relative, absolute } = parseSeek(args[0]);
    await (_.isNil(relative) ? player.seekTo(absolute) : player.seek(relative));
  } else if (action === 'vol') {
    const { relative, absolute } = parseVolume(args[0]);
    await (_.isNil(relative) ? player.setVolume(absolute) : player.volume(relative));
  } else if (action === 'shuffle') {
    const mode = _.toLower(args[0]);
    await player.shuffle(mode);
    // the app shows the change through MPRIS some moments later: read until it does
    const shuffle = { on: true, off: false, toggle: !status.shuffle }[mode];
    if (player.source === 'spotify') {
      forgetSmart(openDb);
    }
    if (_.isBoolean(shuffle)) {
      const after = await settledState(
        player,
        { shuffle },
        { wait: ms => wait(Math.min(ms, settle)) }
      );
      logger.info(describeState(player, after));
      return { source: player.source, action, state: after.state, track: after.track, result };
    }
  } else if (action === 'repeat') {
    const mode = _.toLower(args[0]);
    const db = openDb();
    try {
      await setRepeat({
        db,
        player,
        status,
        mode: mode === 'next' ? nextRepeat(status.repeat) : mode,
        env
      });
    } finally {
      if (db) {
        db.close();
      }
    }
  } else if (action !== 'status') {
    await player[action]();
    if (['next', 'prev', 'play', 'toggle'].includes(action)) {
      await wait(settle);
    }
  }
  const after = action === 'status' ? status : await player.state();
  if (action === 'status' && switches.format === 'json') {
    writeJson({ source: player.source, name: player.name, ...after }, out);
  } else {
    logger.info(describeState(player, after));
  }
  return { source: player.source, action, state: after.state, track: after.track, result };
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'player',
  // field:value with an unknown field is free text here, not a filter mistake
  ownTerms: true,
  switches: [
    'shuffle',
    'straight',
    'repeat',
    'stay',
    'return',
    'main',
    'to',
    'files',
    'fzf',
    'peek',
    'path',
    'format'
  ],
  completes: ['filters'],
  words: [
    ...sources,
    'status',
    'toggle',
    'play',
    'pause',
    'stop',
    'next',
    'prev',
    'seek',
    'vol',
    'shuffle',
    'repeat',
    'queue',
    'add',
    'back',
    'playlist',
    'video'
  ],
  func: reportErrors(playerCommand),
  run: playerCommand,
  defaultTarget,
  targetArgs: false,
  describeState,
  checkSwitches,
  parseArgs,
  parseSeek,
  readAll,
  songsOfFiles,
  parseVolume,
  pickPlayer
};
