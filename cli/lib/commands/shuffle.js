const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { getFilteredFiles, reportErrors } = require('./common.js');
const { getMeta, openLibrary, setMeta } = require('../db/index.js');
const { matchingPaths } = require('../db/search.js');
const {
  forgetSmartShuffle,
  keptSmartShuffle,
  smartShuffleEnded
} = require('../status/smartShuffle.js');
const { spotifyPlayer } = require('../player/players.js');
const parseFilters = require('../parser/options/filters.js');
const {
  ensurePlaylist,
  replaceTracks,
  shuffleOrder,
  spotifySourceTracks
} = require('../spotify/shuffle.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { localSpotifyIds } = require('../sync/plan.js');
const { publishBack } = require('../player/backFile.js');
const { sourceTracks, sourcesLabeled } = require('../recommend/store.js');
const logger = require('../utils/logger.js');
const lastfm = require('../scrobble/lastfm.js');
const { arcOrder, libraryEnergies } = require('../smart/arc.js');
const {
  defaultMonths,
  defaultRating,
  fetchPlays,
  forgottenSongs,
  playBounds
} = require('../scrobble/plays.js');

// database meta keys: the last source shuffled (reshuffled by musicman shuffle without one, and the
// menu), and the id of the playlist written to
const lastSourceKey = 'shuffle.lastSource';
const playlistIdKey = 'shuffle.playlistId';
// the track ids of the last shuffle, so status can tell its playback (a list without a context) apart
const orderKey = 'shuffle.order';
// the tracks of the order the last shuffle started as a list, when they were fewer than the order:
// { playlistId, count, total, startedAt }, null otherwise; the notify daemon continues from there
const startedKey = 'shuffle.started';
// where musicman player back returns to (lib/player/back.js); a shuffle is a new main list, so it
// clears it
const backKey = 'player.back';

const defaultPlaylistName = 'musicman shuffle';

// terms that are all library filters on configured fields (rating:4.5, grouping:Dubstep.Singles,
// ~mood:Sad) or a rating; a playlist URL (https:) or URI (spotify:playlist:) is not
const isFilterTerms = (terms, config) => {
  const fields = new Set(['rating', ..._.map(_.get(config, 'library.tags'), 'name')]);
  return (
    terms.length > 0 &&
    _.every(terms, term => {
      const match = /^~?(\w+):/.exec(term);
      return (match && fields.has(match[1])) || /^\d+(?:\.\d+)?$/.test(term);
    })
  );
};

const sourceLabel = terms => terms.join(' ');

// recommended:LABEL, the songs recommend found for a label (recommend --label)
const recommendedPrefix = /^recommended:/i;
const isRecommendedTerms = terms => terms.length > 0 && recommendedPrefix.test(terms[0]);

/** The songs of recommend's runs labeled LABEL (recommended:LABEL) that their playlists still hold. */
const recommendedSourceTracks = (db, terms) => {
  const label = _.trim(sourceLabel(terms).replace(recommendedPrefix, ''));
  if (!label) {
    throw new Error('recommended: needs a label (musicman recommend list)');
  }
  const sources = sourcesLabeled(db, label);
  const trackIds = sourceTracks(db, sources);
  return {
    name: `recommended: ${_.uniq(_.map(sources, 'label')).join(', ')}`,
    trackIds,
    skipped: 0,
    total: trackIds.length
  };
};

/**
 * Spotify ids of the library songs matching filter terms, the way search finds them. Songs without a
 * Spotify id (no TXXX.sp_track_id) are counted as skipped.
 */
const librarySourceTracks = async ({ terms, config, db }) => {
  const filters = parseFilters(terms, config, 'shuffle');
  const files = await getFilteredFiles({
    target: config.mpd.baseDirectory,
    options: { switches: { recursive: true }, filters },
    config,
    prefilter: library => matchingPaths(library, { config, filters, words: [] })
  });
  const ids = localSpotifyIds(db, config);
  const found = _.map(files, ([file]) => ids.get(file) || null);
  return {
    name: sourceLabel(terms),
    trackIds: _.uniq(_.compact(found)),
    skipped: found.length - _.compact(found).length,
    total: found.length
  };
};

// forgotten [FILTER ...]: the songs rated 4.5 or more (or as a rating filter says) not played in
// scrobble.forgotten months, after the plays newer than those kept were fetched from Last.fm
const isForgottenTerms = terms => _.toLower(_.first(terms)) === 'forgotten';

const forgottenSourceTracks = async ({ terms, config, db, refreshPlays, readFiles }) => {
  const filters = _.tail(terms);
  if (!playBounds(db).count) {
    throw new Error(
      'No Last.fm plays kept yet to tell what was not heard: run musicman scrobble fetch first'
    );
  }
  await refreshPlays(db);
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const paths =
    filters.length > 0
      ? new Set(_.map(await readFiles(filters), ([file]) => path.relative(baseDirectory, file)))
      : null;
  const months = _.get(config, 'scrobble.forgotten') || defaultMonths;
  const songs = forgottenSongs(db, {
    baseDirectory,
    months,
    // a rating filter says which ratings count
    rating: _.some(filters, term => /^~?rating:/.test(term)) ? null : defaultRating,
    paths
  });
  const ids = localSpotifyIds(db, config);
  const found = _.map(songs, ({ file }) => ids.get(file) || null);
  return {
    name: `forgotten (not played in ${months} months)${filters.length ? ` ${filters.join(' ')}` : ''}`,
    trackIds: _.uniq(_.compact(found)),
    skipped: found.length - _.compact(found).length,
    total: found.length
  };
};

// the plays newer than those kept, quietly: without a login or Last.fm, the kept ones do
const refreshNewPlays = (config, env) => async db => {
  const creds = lastfm.credentials(env);
  if (!creds.key || !creds.user) {
    return;
  }
  try {
    await fetchPlays({ db, creds, api: lastfm, newerOnly: true });
  } catch (err) {
    logger.warn(`Last.fm plays not brought up to date: ${err.message}`);
  }
};

// the library files matching filter terms, the way search finds them
const filterFiles = config => async terms => {
  const filters = parseFilters(terms, config, 'shuffle');
  return getFilteredFiles({
    target: config.mpd.baseDirectory,
    options: { switches: { recursive: true }, filters },
    config,
    prefilter: library => matchingPaths(library, { config, filters, words: [] })
  });
};

const openDb = config => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

// the last source shuffled, as terms, or null
// what status, the menu and the notifications know of the last shuffle (status/context.js withShuffleSource)
const shuffleMeta = db => ({
  source: getMeta(db, lastSourceKey),
  playlistId: getMeta(db, playlistIdKey),
  order: getMeta(db, orderKey),
  smart: keptSmartShuffle(db)
});

const lastSource = db => _.get(getMeta(db, lastSourceKey), 'terms') || null;

// most tracks started in one play request; Spotify does not document a limit, so a request it refuses
// is retried with half as many, down to minPlayTracks
const maxPlayTracks = 1000;
const minPlayTracks = 100;

// the Spotify Connect device to play on: the active one, else this computer's desktop app
const playDevice = async (client, hostname = os.hostname()) => {
  const { devices = [] } = (await client.get('/me/player/devices')) || {};
  return (
    _.find(devices, 'is_active') ||
    _.find(devices, ({ name }) => _.toLower(name) === _.toLower(hostname)) ||
    null
  );
};

/**
 * Plays the first tracks of order as a list (not the playlist) with shuffle off, through the Web API
 * (Premium, the playback scopes). A playlist rewritten moments ago still plays its previous order, from
 * the app's copy, for a minute or more; a list of tracks is played exactly as sent. The list holds at
 * most listSize tracks (shuffle.listSize, 1000; fewer to see the daemon's handoff soon). Resolves to
 * { device, count }.
 */
const playTracks = async (client, order, { hostname, listSize = maxPlayTracks } = {}) => {
  const device = await playDevice(client, hostname);
  if (!device) {
    throw new Error('no Spotify Connect device is available');
  }
  const deviceQuery = `device_id=${encodeURIComponent(device.id)}`;
  await client.request('PUT', `/me/player/shuffle?state=false&${deviceQuery}`);
  let count = Math.min(order.length, listSize);
  for (;;) {
    try {
      await client.request('PUT', `/me/player/play?${deviceQuery}`, {
        uris: _.map(order.slice(0, count), id => `spotify:track:${id}`),
        offset: { position: 0 },
        position_ms: 0
      });
      return { device: device.name, count };
    } catch (err) {
      if (![400, 413].includes(err.status) || count <= minPlayTracks) {
        throw err;
      }
      count = Math.max(minPlayTracks, Math.floor(count / 2));
    }
  }
};

/**
 * Starts the new order: as a list of tracks through the Web API, else (no device, no Premium) by
 * opening the playlist in the desktop app, which can play its old order for a while after a rewrite.
 * Resolves to 'api', 'mpris', or false (warned) when neither starts it; onStarted(count) gets how many
 * tracks the list started.
 */
const playInOrder = async ({
  client,
  player,
  order,
  playlistId,
  name,
  hostname,
  listSize,
  onStarted = () => {}
}) => {
  try {
    const { device, count } = await playTracks(client, order, { hostname, listSize });
    onStarted(count);
    logger.info(
      count < order.length
        ? `Playing the first ${count} of ${order.length} tracks in order on ${device}, Spotify shuffle off; '${name}' holds all of them`
        : `Playing all ${count} tracks in order on ${device}, Spotify shuffle off`
    );
    return 'api';
  } catch (err) {
    logger.debug(`Spotify Web API playback failed (${err.message}), opening the playlist instead`);
  }
  try {
    await player.shuffle('off');
    await player.open(`spotify:playlist:${playlistId}`);
    // the app can restore shuffle when it switches context, so it is turned off once more
    await player.shuffle('off');
    logger.warn(
      `Opened '${name}' in the desktop app; right after a reshuffle it can play the previous order for a minute or more`
    );
    return 'mpris';
  } catch (err) {
    logger.warn(`Spotify did not start the playlist (${err.message}), play '${name}' yourself`);
    return false;
  }
};

/**
 * shuffle [source]: writes the tracks of a source in uniformly random order into one playlist of your
 * own (shuffle.playlist, created when missing) and plays it with Spotify's shuffle off. Sources are
 * liked (Liked Songs), a playlist URL, URI or name, library filters (rating:4.5 grouping:X), or
 * recommended:LABEL (the songs recommend found for a label, still in its playlists). Without
 * a source the last one is shuffled again. Playback starts as a list of the first tracks (see playTracks),
 * the playlist keeps the whole order for later.
 */
const shuffleCommand = async ({
  options = {},
  config,
  env = process.env,
  db: givenDb,
  client: getClient = lazyUserClient(config, env),
  player = spotifyPlayer(),
  readLibrary = librarySourceTracks,
  refreshPlays = refreshNewPlays(config, env),
  readFiles = filterFiles(config),
  random = Math.random,
  hostname = os.hostname()
}) => {
  const dryRun = Boolean(_.get(options, 'switches.dryRun'));
  const arc = _.get(options, 'switches.order');
  if (arc && arc !== 'arc') {
    throw new Error(
      `shuffle takes --order arc only (rising to a peak and down again), not '${arc}'`
    );
  }
  const db = givenDb || openDb(config);
  const terms = _.isEmpty(options.terms) ? lastSource(db) : options.terms;
  if (!terms) {
    throw new Error(
      'musicman shuffle needs a source the first time: liked, a playlist name or URL, or library filters like rating:4.5'
    );
  }

  let source;
  if (isForgottenTerms(terms)) {
    source = await forgottenSourceTracks({ terms, config, db, refreshPlays, readFiles });
  } else if (isRecommendedTerms(terms)) {
    source = recommendedSourceTracks(db, terms);
  } else if (isFilterTerms(terms, config)) {
    source = await readLibrary({ terms, config, db });
  } else {
    source = await spotifySourceTracks(getClient(), sourceLabel(terms));
  }
  if (source.skipped > 0) {
    logger.info(
      `${source.skipped} of ${source.total} songs in ${source.name} left out: ` +
        (isFilterTerms(terms, config) || isForgottenTerms(terms)
          ? 'no Spotify id (musicman sync --match)'
          : 'local files or unavailable on Spotify')
    );
  }
  if (source.trackIds.length === 0) {
    logger.warn(`No Spotify tracks to shuffle in ${source.name}`);
    return { source, written: false };
  }

  // the arc places the songs by energy; songs of the library without one, and tracks it lacks, come
  // after in random order
  let order = shuffleOrder(source.trackIds, random);
  if (arc) {
    const energies = libraryEnergies(db);
    order = arcOrder(order, trackId => energies.get(trackId));
    const unknown = _.filter(order, trackId => _.isNil(energies.get(trackId))).length;
    if (unknown > 0) {
      logger.info(
        `${unknown} of ${order.length} tracks have no energy (not analysed, or not in the library): they come last`
      );
    }
  }
  const playlistName = _.get(config, 'shuffle.playlist') || defaultPlaylistName;
  if (dryRun) {
    logger.info(
      `Would write ${order.length} tracks of ${source.name} in ${arc ? 'an energy arc' : 'random order'} to '${playlistName}'`
    );
    return { source, order, written: false };
  }

  const client = getClient();
  const playlist = await ensurePlaylist(client, {
    name: playlistName,
    knownId: getMeta(db, playlistIdKey),
    description: 'Written in random order by musicman shuffle; play it with shuffle off.'
  });
  if (playlist.created) {
    logger.info(`Created the private playlist '${playlistName}'`);
  }
  await replaceTracks(client, playlist.id, order);
  setMeta(db, playlistIdKey, playlist.id);
  setMeta(db, lastSourceKey, { terms, name: source.name });
  setMeta(db, orderKey, order);
  setMeta(db, backKey, null);
  publishBack(null, env);
  logger.info(
    `Wrote ${order.length} tracks of ${source.name} in ${arc ? 'an energy arc' : 'random order'} to '${playlistName}'`
  );

  // a list shorter than the order is continued by the notify daemon (shuffleHandoff); the desktop app
  // opening the playlist plays all of it
  setMeta(db, startedKey, null);
  const playing = await playInOrder({
    client,
    player,
    order,
    playlistId: playlist.id,
    name: playlistName,
    hostname,
    listSize: _.get(config, 'shuffle.listSize') || maxPlayTracks,
    onStarted: count =>
      setMeta(
        db,
        startedKey,
        count < order.length
          ? {
              playlistId: playlist.id,
              count,
              total: order.length,
              startedAt: new Date().toISOString()
            }
          : null
      )
  });
  // both ways start with Spotify's shuffle off, which ends Smart Shuffle
  if (playing && forgetSmartShuffle(db)) {
    logger.warn(smartShuffleEnded);
  }
  return { source, order, playlistId: playlist.id, written: true, playing };
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'shuffle',
  shuffleMeta,
  switches: ['dry-run', 'order'],
  completes: ['playlists', 'recommended', 'filters'],
  words: ['liked', 'forgotten'],
  func: reportErrors(shuffleCommand),
  run: shuffleCommand,
  defaultTarget,
  targetArgs: false,
  backKey,
  isFilterTerms,
  lastSource,
  lastSourceKey,
  orderKey,
  startedKey,
  playlistIdKey,
  librarySourceTracks,
  playDevice,
  playTracks
};
