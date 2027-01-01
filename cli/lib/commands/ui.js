const _ = require('lodash');

const { getFilteredFiles, reportErrors } = require('./common.js');
const { openLibrary } = require('../db/index.js');
const { mpdPlayer, spotifyConnectPlayer, spotifyPlayer } = require('../player/players.js');
const { createClient } = require('../spotify/api.js');
const { appTokenGetter, readTokens, userAccessToken } = require('../spotify/auth.js');
const { getCredentials, missingCredentials, tokenPath } = require('../spotify/credentials.js');
const { refreshCache } = require('../sync/cache.js');
const { syncPlan } = require('../sync/plan.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { ignorePlaylistId, playlistTargets, songTargets } = require('../sync/targets.js');
const { reviewActions } = require('../ui/actions.js');
const { artistPictures } = require('../ui/artistPictures.js');
const { editService } = require('../ui/edit.js');
const { pruneThumbs } = require('../ui/images.js');
const { libraryService } = require('../ui/library.js');
const { playerService } = require('../ui/player.js');
const { smartService } = require('../smart/service.js');
const { createHandler, startServer } = require('../ui/server.js');
const logger = require('../utils/logger.js');

const defaultPort = 6660;

// resolves on the first of signals, for a server that runs until ctrl-c
const untilSignal = (signals = ['SIGINT', 'SIGTERM', 'SIGHUP']) =>
  new Promise(resolve => {
    const done = signal => {
      signals.forEach(name => process.removeListener(name, done));
      resolve(signal);
    };
    signals.forEach(name => process.once(name, done));
  });

/**
 * ui: serves the page on 127.0.0.1 (ui.port) until ctrl-c (the musicman-ui service runs it too): the
 * library to browse and edit (songs, albums, artists), the smart playlists, and Spotify: the matches waiting for
 * review, accepted, and rejected, with both versions to play and compare and accept or reject, and what
 * the last sync found to transfer between Spotify and the library. Accepting fetches Spotify fields with
 * the app credentials; without them the id alone is written.
 */
const uiCommand = async ({
  config,
  env = process.env,
  fetchImpl = fetch,
  player = spotifyPlayer(),
  until = untilSignal
}) => {
  const credentials = getCredentials(config, env);
  const missing = _.without(
    missingCredentials(credentials),
    'SPOTIFY_REDIRECT_URI (or spotify.redirectUri)'
  );
  let client = null;
  const getClient = () => {
    if (missing.length > 0) {
      return null;
    }
    client =
      client ||
      createClient({
        getToken: appTokenGetter(credentials, { fetchImpl }),
        fetchImpl,
        requestsPerSecond: _.get(config, 'spotify.requestsPerSecond')
      });
    return client;
  };
  if (missing.length > 0) {
    logger.warn(
      `Spotify credentials missing (${missing.join(', ')}): accepting writes the track id without fields`
    );
  }

  const db = openLibrary(config);
  const userClient = lazyUserClient(config, env);
  // for changing playlists: null until musicman sync --login
  const getUserClient = () =>
    missingCredentials(credentials).length === 0 && readTokens(tokenPath(env))
      ? userClient()
      : null;
  const actions = reviewActions({ db, config, getClient, getUserClient });
  const library = libraryService({ db, config });
  const handler = createHandler({
    db,
    library,
    config,
    actions,
    edits: editService({ db, config, library, recorded: actions.recorded, getUserClient }),
    artistPictures: artistPictures({ db, config, env }),
    playback: playerService({
      db,
      config,
      library,
      client: userClient,
      players: [player, mpdPlayer(config), spotifyConnectPlayer({ client: userClient })]
    }),
    getClient,
    librarySongs: async () =>
      songTargets(
        await getFilteredFiles({
          target: config.mpd.baseDirectory,
          options: { switches: { recursive: true } },
          config
        }),
        config
      ),
    smart: smartService({ config, env, client: userClient }),
    plan: songs => syncPlan(db, config, songs),
    player,
    // the cached Spotify playlists refreshed as sync does first (sync.ignorePlaylist too)
    refreshPlaylists: () =>
      refreshCache(
        db,
        userClient(),
        _.compact([..._.map(playlistTargets(config), 'id'), ignorePlaylistId(config)]),
        { config }
      ),
    // the logged in user's token (musicman sync --login) for playing full tracks in the page
    getUserToken: async () => {
      if (missing.length > 0) {
        throw new Error(`Spotify credentials missing (${missing.join(', ')})`);
      }
      const file = tokenPath(env);
      const accessToken = await userAccessToken({ credentials, file, fetchImpl });
      return { accessToken, scope: _.get(readTokens(file), 'scope', '') };
    }
  });
  const port = _.get(config, 'ui.port', defaultPort);
  let server;
  try {
    server = await startServer(handler, { port });
  } catch (err) {
    db.close();
    throw new Error(
      err.code === 'EADDRINUSE'
        ? `Port ${port} is in use (ui.port): http://127.0.0.1:${port}/ may be the musicman-ui service`
        : err.message,
      {
        cause: err
      }
    );
  }
  logger.info(`musicman ui at http://127.0.0.1:${port}/ (ctrl-c stops it)`);
  // the first page need not wait for the library to be read
  setImmediate(() => {
    pruneThumbs();
    try {
      library.version();
    } catch (err) {
      logger.warn(`Could not read the library: ${err.message}`);
    }
  });
  await until();
  // close waits for open connections, and a browser keeps its connections open
  const closed = new Promise(resolve => server.close(resolve));
  // what is being written is finished before the database closes
  await actions.idle();
  server.closeAllConnections();
  await closed;
  db.close();
  return { port };
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'ui',
  switches: [],
  completes: [],
  func: reportErrors(uiCommand),
  run: uiCommand,
  defaultTarget,
  targetArgs: false
};
