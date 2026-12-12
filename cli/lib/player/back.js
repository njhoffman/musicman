const _ = require('lodash');
const os = require('os');

const { getMeta, setMeta } = require('../db/database.js');
const { forgetSmartShuffle, smartShuffleEnded } = require('../status/smartShuffle.js');
const logger = require('../utils/logger.js');
const { publishBack } = require('./backFile.js');
const {
  backKey,
  orderKey,
  playDevice,
  playlistIdKey,
  startedKey
} = require('../commands/shuffle.js');

/**
 * The back point: what played before `musicman player play <terms>` replaced it (a side trip), so
 * `musicman player back` can return there. Stored in the database meta under backKey as
 *   { source: 'mpd' | 'spotify', savedAt, track: { title, artist }, mpd | spotify, side: { source, ids } }
 * where mpd is an mpdPlayer snapshot, spotify what restoreSpotify plays, and side the songs the side trip
 * played (absolute files on MPD, track ids on Spotify). A side trip on the other player (Spotify paused
 * for songs in MPD) adds resume (the Spotify track paused, carried on in place while it still is) and
 * idleMpd (the queue MPD held, put back stopped); stopped marks a side trip started with nothing playing,
 * whose way back is MPD's queue and modes without playing; returnWhenDone has the notify daemon go back when MPD
 * reaches the end of the side trip (notify/backWhenDone.js), returnAfter ({ file, at })
 * when MPD is past that song (repeat back). side.label names the side trip (its search terms). A play while a side trip still plays keeps the
 * point, so several side trips in a row return to where the first one started. musicman shuffle (a new
 * main list) and going back clear it.
 */

const playingStates = ['playing', 'paused'];

// stores the back point (null forgets it) and publishes it for other programs (backFile.js)
const storeBack = (db, point, env = process.env) => {
  setMeta(db, backKey, point);
  publishBack(point, env);
};

// the back point stored, or null
const readBack = db => getMeta(db, backKey);

// forgets the back point: a new main list (player play --main)
const forgetBack = (db, env = process.env) => storeBack(db, null, env);

// what identifies the song a player plays among the ids of a side trip
const songId = (source, track) => (source === 'mpd' ? track.file : track.trackId) || null;

// whether the player still plays the side trip of point
const onSideTrip = (point, player, status) => {
  const side = point && point.side;
  if (!side || side.source !== player.source || !status.track) {
    return false;
  }
  const id = songId(player.source, status.track);
  return Boolean(id) && _.includes(side.ids, id);
};

/**
 * Where Spotify plays, from GET /me/player, as restoreSpotify takes it, or null when nothing plays:
 * a context (playlist, album, artist, Liked Songs) with the track and progress; the shuffle playlist at
 * the track's place in the order for a musicman shuffle started as a list; else, for another list
 * without a context, the track playing and Spotify's queue after it (the Web API shows about 20).
 */
const captureSpotify = async (client, { order = [], playlistId = null } = {}) => {
  const playing = await client.get('/me/player');
  const item = playing && playing.item;
  if (!item || !item.uri) {
    return null;
  }
  const base = {
    trackUri: item.uri,
    progressMs: playing.progress_ms || 0,
    shuffle: _.isBoolean(playing.shuffle_state) ? playing.shuffle_state : null,
    repeat: playing.repeat_state || null
  };
  const contextUri = _.get(playing, 'context.uri');
  if (contextUri) {
    return { ...base, contextUri };
  }
  const index = item.id ? _.indexOf(order || [], item.id) : -1;
  if (index >= 0 && playlistId) {
    return {
      ...base,
      contextUri: `spotify:playlist:${playlistId}`,
      offset: index,
      shuffleList: true
    };
  }
  const { queue = [] } = (await client.get('/me/player/queue')) || {};
  return { ...base, uris: _.uniq([item.uri, ..._.compact(_.map(queue, 'uri'))]) };
};

/**
 * Plays a captured Spotify point on the active Connect device (else this computer's app): its context
 * at the track (by place for the shuffle playlist, by uri otherwise, from the start of the context when
 * Spotify refuses the uri, as for local files), or its list; then shuffle and repeat as they were.
 * Resolves to the device name.
 */
const restoreSpotify = async (client, point, { hostname = os.hostname() } = {}) => {
  const device = await playDevice(client, hostname);
  if (!device) {
    throw new Error('no Spotify Connect device is available');
  }
  const query = `device_id=${encodeURIComponent(device.id)}`;
  // shuffle off first, so the track plays where it was and the order after it is the context's
  await client.request('PUT', `/me/player/shuffle?state=false&${query}`);
  if (point.contextUri) {
    const offset = _.isNumber(point.offset) ? { position: point.offset } : { uri: point.trackUri };
    try {
      await client.request('PUT', `/me/player/play?${query}`, {
        context_uri: point.contextUri,
        offset,
        position_ms: point.progressMs || 0
      });
    } catch (err) {
      if (![400, 404].includes(err.status)) {
        throw err;
      }
      await client.request('PUT', `/me/player/play?${query}`, { context_uri: point.contextUri });
    }
  } else {
    await client.request('PUT', `/me/player/play?${query}`, {
      uris: point.uris,
      offset: { position: 0 },
      position_ms: point.progressMs || 0
    });
  }
  if (point.shuffle) {
    await client.request('PUT', `/me/player/shuffle?state=true&${query}`);
  }
  if (point.repeat) {
    await client.request('PUT', `/me/player/repeat?state=${point.repeat}&${query}`);
  }
  return device.name;
};

// what tells the Spotify track paused for a side trip on MPD from another one
const resumeKey = track =>
  track.trackId || track.localUri || `${track.artist || ''}-${track.title || ''}`;

/**
 * Before a side trip on player while other ({ player, status }) plays: what other plays is where to
 * return, unless either player is on the side trip of the saved point already.
 */
const captureOther = async ({ db, saved, player, status, other, client }) => {
  const onSaved =
    (playingStates.includes(status.state) && onSideTrip(saved, player, status)) ||
    onSideTrip(saved, other.player, other.status);
  if (onSaved) {
    return { keep: true };
  }
  // the list saved before is still paused where an ended side trip left it
  const same =
    saved &&
    saved.resume &&
    other.status.state === 'paused' &&
    saved.resume === resumeKey(other.status.track);
  if (same) {
    return { keep: true };
  }
  const { point } = await captureBack({ db, ...other, client, crossing: true });
  if (!point) {
    return { keep: true };
  }
  return {
    point: player.source === 'mpd' ? { ...point, idleMpd: await player.snapshot() } : point
  };
};

/**
 * Before a side trip replaces what player plays: resolves to { keep: true } when it plays the side
 * trip of the saved point (or plays nothing), else to { point } with what it plays now; with nothing
 * saved or playing, MPD's queue is the point. Throws when
 * that cannot be read (the caller warns and keeps the saved point). other ({ player, status }) is the
 * other player when it is playing: the side trip pauses it, so it is what to return to. crossing marks
 * that other player's own capture: Spotify can then be resumed in place, so the Web API failing to say
 * what plays only leaves out the way back for when it no longer can.
 */
const captureBack = async ({ db, player, status, client, other = null, crossing = false }) => {
  const saved = getMeta(db, backKey);
  if (other && other.status.track) {
    return captureOther({ db, saved, player, status, other, client });
  }
  const idle = !status.track || !playingStates.includes(status.state);
  if (idle && !saved && player.source === 'mpd') {
    return {
      point: {
        source: 'mpd',
        savedAt: new Date().toISOString(),
        track: { title: '', artist: '' },
        mpd: await player.snapshot(),
        stopped: true
      }
    };
  }
  if (idle || onSideTrip(saved, player, status)) {
    return { keep: true };
  }
  const base = {
    source: player.source,
    savedAt: new Date().toISOString(),
    track: { title: status.track.title || '', artist: status.track.artist || '' }
  };
  if (player.source === 'mpd') {
    return { point: { ...base, mpd: await player.snapshot() } };
  }
  const capture = async () =>
    captureSpotify(client(), {
      order: getMeta(db, orderKey),
      playlistId: getMeta(db, playlistIdKey)
    });
  if (crossing) {
    const spotify = await capture().catch(err => {
      logger.warn(`Spotify can only be resumed while it stays paused there (${err.message})`);
      return null;
    });
    return { point: { ...base, spotify, resume: resumeKey(status.track) } };
  }
  const spotify = await capture();
  return spotify ? { point: { ...base, spotify } } : { keep: true };
};

/**
 * After the side trip started: stores the captured point (or keeps the saved one) with the songs the
 * side trip plays; a kept point adds them to its side trip. returnWhenDone is the latest play's.
 * Returns the point stored, or null.
 */
const commitBack = (db, captured, side, env = process.env, { returnWhenDone = false } = {}) => {
  const point = captured && captured.point ? captured.point : getMeta(db, backKey);
  if (!point) {
    return null;
  }
  const kept = !(captured && captured.point);
  const sameSide = kept && point.side && point.side.source === side.source;
  const stored = {
    ..._.omit(point, ['returnWhenDone', 'returnAfter']),
    ...(returnWhenDone ? { returnWhenDone } : {}),
    side: {
      source: side.source,
      ids: _.uniq([...(sameSide ? point.side.ids : []), ...side.ids]),
      ...(side.label ? { label: side.label } : {})
    }
  };
  storeBack(db, stored, env);
  return stored;
};

// has the side trip end after the song playing (file; null takes that back); false without a back point
const returnAfter = (db, file, env = process.env) => {
  const point = getMeta(db, backKey);
  if (!point) {
    return false;
  }
  if (file || point.returnAfter) {
    storeBack(
      db,
      file ? { ...point, returnAfter: { file, at: Date.now() } } : _.omit(point, 'returnAfter'),
      env
    );
  }
  return true;
};

/**
 * Sets a repeat mode of player. back (MPD) goes back after the song playing, so it needs a back point,
 * and takes MPD's queue as the side trip's when nothing else is; any other mode takes it back.
 */
const setRepeat = async ({ db, player, status, mode, env = process.env }) => {
  if (player.source !== 'mpd') {
    return player.repeat(mode);
  }
  const file = mode === 'back' ? _.get(status, 'track.file') : null;
  if (mode === 'back' && !(file && db && readBack(db))) {
    throw new Error('Nothing to go back to: musicman play <terms> remembers what played before it');
  }
  await player.repeat(mode);
  if (db) {
    returnAfter(db, file, env);
  }
  return null;
};

// counts songs added to a side trip in MPD as part of it; false when there is none
const extendSide = (db, files, env = process.env) => {
  const point = getMeta(db, backKey);
  if (!point || _.get(point, 'side.source') !== 'mpd') {
    return false;
  }
  const side = { ...point.side, ids: _.uniq([...point.side.ids, ...files]) };
  storeBack(db, { ...point, side }, env);
  return true;
};

/**
 * Ends a side trip in MPD without going back, when something else was started in Spotify by hand: MPD
 * stops and gets the queue it held before. Resolves to whether there was one.
 */
const abandonSideTrip = async ({ db, mpd, env = process.env }) => {
  const point = getMeta(db, backKey);
  if (!point || _.get(point, 'side.source') !== 'mpd') {
    return false;
  }
  storeBack(db, null, env);
  await mpd.stop();
  const queue = point.idleMpd || point.mpd;
  if (queue) {
    await mpd.restore(queue, { play: false });
  }
  return true;
};

// carries Spotify on where a side trip on MPD paused it; false when it no longer is at that track
const resumeSpotify = async (spotify, point) => {
  if (!spotify || !point.resume) {
    return false;
  }
  const { state, track } = await spotify.state();
  if (!track || !playingStates.includes(state) || resumeKey(track) !== point.resume) {
    return false;
  }
  if (state === 'paused') {
    await spotify.play();
  }
  return true;
};

// silences the player of the side trip when the back point is on the other one
const endSideTrip = async (point, { mpd, spotify }) => {
  const source = point.side && point.side.source;
  const player = { mpd, spotify }[source];
  if (!player || source === point.source) {
    return;
  }
  const { state } = await player.state();
  if (playingStates.includes(state)) {
    await (source === 'mpd' ? player.stop() : player.pause());
  }
};

// plays the back point on its player, resolving to what the restore reports
const restorePoint = async (point, { db, mpd, spotify, client, hostname }) => {
  if (point.source === 'mpd') {
    if (!mpd) {
      throw new Error('MPD is not available');
    }
    await endSideTrip(point, { mpd, spotify });
    return point.stopped ? mpd.restore(point.mpd, { play: false }) : mpd.restore(point.mpd);
  }
  await endSideTrip(point, { mpd, spotify });
  if (await resumeSpotify(spotify, point)) {
    return { device: 'Spotify' };
  }
  if (!point.spotify) {
    throw new Error('Spotify is no longer paused where the side trip left it');
  }
  const device = await restoreSpotify(client(), point.spotify, { hostname });
  // the restore sets Spotify's shuffle, which ends Smart Shuffle
  if (forgetSmartShuffle(db)) {
    logger.warn(smartShuffleEnded);
  }
  if (point.spotify.shuffleList) {
    // the shuffle playlist plays the whole order now, nothing is left for the daemon to hand off
    setMeta(db, startedKey, null);
  }
  return { device };
};

/**
 * Returns to the back point and clears it: MPD gets its queue, modes, song, and time back; Spotify
 * carries on where it was paused, or gets its context or list, track, progress, shuffle, and repeat. A
 * side trip on the other player ends, and MPD gets the queue it held back, stopped. Throws when there is
 * none. Resolves to { source, track, ... } with what the restore reports. Dependencies: mpd (mpdPlayer),
 * spotify (spotifyPlayer), client().
 */
const goBack = async ({ db, mpd, spotify, client, hostname, env = process.env }) => {
  const point = getMeta(db, backKey);
  if (!point) {
    throw new Error(
      'Nothing to go back to: musicman player play <terms> remembers what played before it'
    );
  }
  // cleared first: MPD stopping wakes the notify daemon, which must not go back a second time
  storeBack(db, null, env);
  let restored;
  try {
    restored = await restorePoint(point, { db, mpd, spotify, client, hostname });
  } catch (err) {
    storeBack(db, point, env);
    throw err;
  }
  if (point.source !== 'mpd' && point.idleMpd && mpd) {
    await mpd
      .restore(point.idleMpd, { play: false })
      .catch(err => logger.warn(`Could not put the MPD queue back: ${err.message}`));
  }
  return { source: point.source, track: point.track, ...restored };
};

module.exports = {
  abandonSideTrip,
  backKey,
  extendSide,
  forgetBack,
  readBack,
  resumeKey,
  returnAfter,
  setRepeat,
  storeBack,
  captureBack,
  captureSpotify,
  commitBack,
  goBack,
  onSideTrip,
  restoreSpotify
};
