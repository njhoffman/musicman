const _ = require('lodash');

const { loadConfig } = require('musicman-common/config');
const logger = require('./utils/logger.js');
const { getFilteredFiles } = require('./commands/common.js');
const playerCommand = require('./commands/player.js');
const { openLibrary } = require('./db/index.js');
const { backWhenDone } = require('./notify/backWhenDone.js');
const { detour } = require('./notify/detour.js');
const { oneAtATime } = require('./notify/oneAtATime.js');
const { lyricsReader } = require('./menu/lyrics.js');
const { startBar } = require('./notify/barPublisher.js');
const { likedOnSpotify, localLikes, sharedAnswers } = require('./notify/liked.js');
const { libraryDb, watchSongs } = require('./notify/notification.js');
const { tagFields } = require('./menu/actions.js');
const { createSuggester } = require('./menu/suggestions.js');
const { mpdPlayer, spotifyConnectPlayer, spotifyPlayer } = require('./player/players.js');
const { createScrobbler } = require('./scrobble/scrobbler.js');
const { pollHandoff, shuffleHandoff } = require('./notify/shuffleHandoff.js');
const { smartShuffleAdded, spotifyContextOf } = require('./status/context.js');
const { instrumentalTags } = require('./status/instrumental.js');
const shuffleCommand = require('./commands/shuffle.js');
const { noteShuffleReading } = require('./status/smartShuffle.js');
const { getCredentials, missingCredentials } = require('./spotify/credentials.js');
const { lazyUserClient } = require('./spotify/userClient.js');
const { fetchIsrc, learnIsrc } = require('./sync/releases.js');
const { publishPaths } = require('./utils/paths.js');

// the config, loaded by main
let config = null;

// the parsed tags of one file, read from the file
const readSong = async file => {
  const [[, meta] = []] = await getFilteredFiles({ options: {}, config }, [file]);
  return meta || null;
};

// continuing a shuffle past the tracks it started needs the Spotify Web API: the credentials come from
// the environment (pnpm daemon:install writes them to the service's EnvironmentFile) or the config
const handoff = openDb => {
  const missing = missingCredentials(getCredentials(config, process.env));
  if (missing.length > 0) {
    logger.info(
      `No Spotify credentials (${missing.join(', ')}): shuffles stop after the tracks they started; run pnpm daemon:install from a shell that has them`
    );
    return null;
  }
  const client = lazyUserClient(config, process.env);
  const onTrack = shuffleHandoff({ openDb, client });
  // a shuffle played on the phone with the desktop app closed is followed through the Web API
  pollHandoff({
    handoff: onTrack,
    local: spotifyPlayer(),
    remote: spotifyConnectPlayer({ client })
  });
  return onTrack;
};

// how long the library figures behind the suggested tags are used before they are read again
const suggestKeepMs = 60 * 60 * 1000;

// the tags suggested for a song, as the menu suggests them; none with menu.tagFields misconfigured
const suggestedTags = openDb => {
  try {
    return createSuggester({ config, fields: tagFields(config), openDb, keepMs: suggestKeepMs })
      .suggested;
  } catch (err) {
    logger.warn(`Notifications show no suggested tags: ${err.message}`);
    return null;
  }
};

// the bar publisher, stopped on the way out so bars do not keep showing a song
let bar = null;

// notifies about each new track in MPD or the Spotify desktop app, and keeps the bar file current, until
// stopped; both ask Spotify about Liked Songs through one shared lookup, so a new track costs one request
const run = () => {
  const openDb = libraryDb(config, openLibrary);
  const players = { mpd: mpdPlayer(config), spotify: spotifyPlayer() };
  const client = lazyUserClient(config, process.env);
  const likedPlaylistId = config.sync && config.sync.likedPlaylistId;
  const liked = sharedAnswers(likedOnSpotify(client));
  const likes = likedPlaylistId ? localLikes(client, likedPlaylistId) : null;
  // the ISRC of a track the library does not know, fetched once, finds another release of a library song
  const fetchTrackIsrc = fetchIsrc(client);
  const learn = trackId => learnIsrc({ openDb, fetch: fetchTrackIsrc }, trackId);
  // how the lyrics of a song are timed, as sleeve shows them, else by the lyrics tags of its file
  const lyrics = lyricsReader({
    tags: file => {
      const db = openDb();
      try {
        return db ? instrumentalTags(db, config, file) : [];
      } finally {
        if (db) {
          db.close();
        }
      }
    }
  });
  bar = startBar(config, { players, openDb, readSong, liked, likes });
  // returns from a temporary playlist once MPD has played its songs
  const returnBack = backWhenDone({ openDb, ...players, client });
  const exclude = oneAtATime({ openDb, players });
  const takeDetour = detour({
    openDb,
    spotify: players.spotify,
    play: files =>
      playerCommand.run({
        options: {
          terms: ['mpd', 'play'],
          switches: { files: true, straight: true, repeat: 'off', return: true }
        },
        config,
        players: _.values(players),
        readInput: async () => files.join('\n')
      })
  });
  // the songs played go to Last.fm once there is a login (musicman scrobble login)
  const scrobbler = createScrobbler({ config, players });
  scrobbler.flush();
  _.each(_.keys(players), scrobbler.observe);
  // one event at a time, so two of them never act on the players at once
  let queue = Promise.resolve();
  const follow = source => {
    queue = queue
      .then(async () => {
        await exclude(source);
        await (source === 'mpd' ? returnBack() : takeDetour());
      })
      .catch(err => logger.error(`Following ${source}: ${err.message}`));
  };
  return watchSongs(config, {
    players,
    openDb,
    readSong,
    liked,
    likes,
    learn,
    lyrics,
    suggest: suggestedTags(openDb),
    // a song Smart Shuffle added says so: GET /me/player only while it is kept as on
    smart: smartShuffleAdded({
      openDb,
      contextOf: spotifyContextOf(client, {
        onSmart: (smart, plain) => {
          const db = openDb();
          try {
            return noteShuffleReading(db, { smart, plain });
          } finally {
            if (db) {
              db.close();
            }
          }
        }
      }),
      readShuffle: shuffleCommand.shuffleMeta
    }),
    onTrack: handoff(openDb),
    onEvent: source => {
      if (bar) {
        bar.refresh();
      }
      follow(source);
      scrobbler.observe(source);
    }
  });
};

const exit = code => {
  if (bar) {
    bar.stop();
  }
  process.exit(code);
};

// loads the config and runs until stopped; only when run as the daemon, so requiring it starts nothing
const main = () => {
  config = loadConfig({ create: true });
  logger.configure(config.output);
  logger.configureLogFile(config.logger.file);
  logger.configureColors(config.logger.colors);

  // paths.json for other programs (sleeve), also when only the daemon runs after a config change
  try {
    publishPaths(config);
  } catch (err) {
    logger.warn(`Could not write paths.json: ${err.message}`);
  }

  process.on('unhandledRejection', err => {
    logger.error(`Unhandled Rejection ${err.name}: ${err.message}\n`, err.stack);
    exit(1);
  });

  process.on('uncaughtException', err => {
    logger.error(`Unhandled Exception ${err.name}: ${err.message}\n`, err.stack);
    exit(1);
  });

  process.on('SIGTERM', () => exit(0));
  process.on('SIGINT', () => exit(0));

  // the menu presses a killed menu left queued, now and every minute (required here: the menu command
  // is heavy to load)
  const finish = () =>
    require('./commands/menu.js')
      .finishPresses(config)
      .catch(err => logger.warn(`Menu presses left: ${err.message}`));
  const { readPending, queuePaths } = require('./menu/pressQueue.js');
  const finishLeft = () => (readPending(queuePaths().file).length > 0 ? finish() : null);
  finishLeft();
  setInterval(finishLeft, 60000).unref();

  // the week's digest (musicman report) on Monday morning, with report.notify on; checked every hour
  if (_.get(config, 'report.notify')) {
    const { digestSafely } = require('./report/weekly.js');
    // opening the library can throw too (a newer schema): a rejection here would end the daemon
    const digestWeek = () =>
      digestSafely({
        config,
        openDb: libraryDb(config, openLibrary),
        warn: message => logger.warn(message)
      });
    digestWeek();
    setInterval(digestWeek, 60 * 60 * 1000).unref();
  }

  // the cover cache kept under its size, once a day (checked every hour)
  const pruneCache = () => {
    try {
      const pruned = require('./menu/cover.js').pruneCoversDaily();
      if (pruned && pruned.removed > 0) {
        logger.info(
          `Cover cache: removed ${pruned.removed} images, ${Math.round(pruned.freed / 1048576)} MB`
        );
      }
    } catch (err) {
      logger.warn(`Cover cache not pruned: ${err.message}`);
    }
  };
  pruneCache();
  setInterval(pruneCache, 60 * 60 * 1000).unref();

  // host sync (sync --hosts) now and every hostSync.interval minutes, on a computer started for it
  require('./notify/hostSync.js').startHostSync({
    config,
    openDb: () => libraryDb(config, openLibrary)()
  });

  return run();
};

if (require.main === module) {
  main();
}

module.exports = { main };
