const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const { readAll, songsOfFiles } = require('./player.js');
const { findSongs } = require('./search.js');
const { openLibrary } = require('../db/index.js');
const { libraryFileForPlaying } = require('../player/library.js');
const { choosePlayer, mpdPlayer, spotifyPlayer } = require('../player/players.js');
const { checkPlaylists, ensureKind } = require('../recommend/decide.js');
const { knownSongs, librarySongs } = require('../recommend/library.js');
const {
  addPlaylist,
  dropPlaylist,
  fillPlaylist,
  genreSongs,
  queueSongs,
  songsOf,
  sourceSongs
} = require('../recommend/playlists.js');
const { combine, pickSongs, reasonOf } = require('../recommend/rank.js');
const { createSources } = require('../recommend/sources.js');
const { kinds, recommendationPlaylists } = require('../recommend/store.js');
const { findPreset, readPresets, smartFile } = require('../smart/presets.js');
const { smartSongs } = require('../smart/songs.js');
const { bestCandidate, isLiveAlbum, searchQuery } = require('../spotify/match.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const logger = require('../utils/logger.js');

const defaultLimit = 20;
const mostSongs = 100;
// songs looked up at the sources in one run, drawn at random when more are given
const mostSeeds = 25;
// genre playlists read besides the sources, those the seeds have most
const seedGenres = 2;
// what a song counts for by being in its genre's playlist alone
const genreWeight = 0.3;

const dim = text => chalk.hex('#777788')(text);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const songName = ({ artist, title }) => `${artist} - ${title}`;

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

// a title of a live recording, or of a song by somebody else
const otherVersion = title =>
  isLiveAlbum(title) || /\b(karaoke|tribute|made famous)\b/i.test(title);

const words = ['add', 'rm', 'list', 'check'];

/** What to look for songs like: { label, seeds }, a seed being { artist, title, mbid, rating, genres }. */
const seedsOf = async ({
  terms,
  switches,
  config,
  db,
  client,
  library,
  find,
  presets,
  players,
  readInput,
  exists
}) => {
  const ofFiles = files => {
    const byPath = _.keyBy(library, 'path');
    const base = path.resolve(config.mpd.baseDirectory);
    return _.compact(_.map(files, file => byPath[path.relative(base, file)]));
  };
  if (switches.playlist) {
    const { name, songs } = await sourceSongs(client(), switches.playlist);
    const byTrack = _.keyBy(_.filter(library, 'trackId'), 'trackId');
    return { label: name, seeds: _.map(songs, song => byTrack[song.trackId] || song) };
  }
  if (switches.files) {
    const songs = songsOfFiles(await readInput(), config, exists);
    return { label: plural(songs.length, 'song'), seeds: ofFiles(_.map(songs, 0)) };
  }
  if (switches.smart) {
    const preset = findPreset(presets(), switches.smart);
    const { songs } = await smartSongs(preset, { config, find });
    return { label: preset.name, seeds: ofFiles(_.map(songs, 0)) };
  }
  if (terms.length > 0) {
    const songs = await find({ terms, config });
    return { label: terms.join(' '), seeds: ofFiles(_.map(songs, 0)) };
  }
  if (switches.genre || switches.queue) {
    return { label: null, seeds: [] };
  }
  const { active } = await choosePlayer(players());
  const track = _.get(active, 'status.track');
  if (!track) {
    throw new Error(
      'Nothing is playing: give search terms, --playlist, --smart, --genre or --queue'
    );
  }
  const file = libraryFileForPlaying(db, config, active.player, track);
  const [song] = file ? ofFiles([file]) : [];
  const seed = song || {
    artist: `${track.artist || ''}`.split(', ')[0],
    title: track.title,
    trackId: track.trackId
  };
  return { label: songName(seed), seeds: [seed] };
};

// the songs of the genres the seeds have most, or of the one asked for
const genreFinds = async ({ client, genre, seeds }) => {
  const counts = _.countBy(_.flatMap(seeds, seed => seed.genres || []));
  const genres = genre
    ? [genre]
    : _.take(_.map(_.orderBy(_.toPairs(counts), 1, 'desc'), 0), seedGenres);
  const found = [];
  for (const name of genres) {
    const playlist = await genreSongs(client(), name);
    if (!playlist && genre) {
      throw new Error(`Spotify has no The Sound of playlist for the genre '${genre}'`);
    }
    if (playlist) {
      const share = genre ? 1 : (counts[name] / seeds.length) * genreWeight;
      found.push({
        source: playlist.name,
        weight: share,
        seed: { genre: name },
        songs: _.map(playlist.songs, (song, i) => ({
          ...song,
          score: 1 - i / (playlist.songs.length * 2)
        }))
      });
    }
  }
  return found;
};

// the Spotify track of a song a source named, null when Spotify does not have it
const onSpotify = async (client, song) => {
  if (song.trackId) {
    return song;
  }
  const query = new URLSearchParams({ q: searchQuery(song), type: 'track', limit: '5' });
  const { tracks } = await client().get(`/search?${query}`);
  const { status, track } = bestCandidate(song, _.get(tracks, 'items', []));
  return status === 'match' ? { ...song, ..._.omit(songsOf([track])[0], 'artist', 'title') } : null;
};

const listPlaylists = db => {
  const playlists = db.prepare('SELECT * FROM recommend_playlists ORDER BY kind DESC, name').all();
  const counts = _.mapValues(
    _.groupBy(
      db
        .prepare('SELECT playlist_id, COUNT(*) AS count FROM spotify_playlist_tracks GROUP BY 1')
        .all(),
      'playlist_id'
    ),
    '[0].count'
  );
  if (playlists.length === 0) {
    logger.info(
      'No playlists of recommendations yet: musicman recommend, or recommend add PLAYLIST'
    );
  }
  _.each(playlists, ({ id, name, kind, owned }) =>
    logger.info(
      `${name}  ${dim(_.compact([plural(counts[id] || 0, 'song'), kind === kinds.added ? null : `musicman's ${kind}`, owned ? null : 'not yours, read only']).join(', '))}`
    )
  );
  return { playlists };
};

const reportDecided = ({ accepted, ignored }) => {
  _.each(accepted, song => logger.info(`accepted  ${songName(song)}`));
  _.each(ignored, song => logger.info(`ignored   ${songName(song)}`));
};

/**
 * recommend [terms]: songs like the one playing, those matching the terms, or those of --playlist, --smart, --files (paths on stdin), added
 * to the Spotify playlist Recommended (recommend.playlist); --genre and --queue take the songs of a genre's playlist
 * or of Spotify's queue. Songs in the library, in a Spotify playlist musicman keeps a copy of, ignored, or
 * recommended before are left out. recommend add and rm say which other playlists hold recommendations, and check
 * carries out what was decided on them in the Spotify app (recommend/decide.js), which every run does first.
 * Dependencies (tests): client, open, find, sources, players, presets, readInput, exists, random.
 */
const recommendCommand = async ({
  options = {},
  config,
  env = process.env,
  client = lazyUserClient(config, env),
  open = openDb(config),
  find = findSongs,
  sources = createSources,
  players = () => [spotifyPlayer(), mpdPlayer(config)],
  presets = () => readPresets(smartFile(env)),
  readInput = () => readAll(process.stdin),
  exists = fs.existsSync,
  random = Math.random
}) => {
  const switches = options.switches || {};
  const terms = options.terms || [];
  const [action, ...rest] = terms;
  const limit = Number(
    _.isNil(switches.limit) ? _.get(config, 'recommend.limit') || defaultLimit : switches.limit
  );
  if (!Number.isInteger(limit) || limit < 1 || limit > mostSongs) {
    throw new Error(`--limit takes 1 to ${mostSongs}, not '${switches.limit}'`);
  }
  const dryRun = Boolean(switches.dryRun);
  const db = open();
  try {
    if (action === 'list') {
      return listPlaylists(db);
    }
    if (action === 'add' || action === 'rm') {
      const source = rest.join(' ');
      if (!source) {
        throw new Error(`recommend ${action} needs a playlist, by its URL or name`);
      }
      if (action === 'rm') {
        const { name } = dropPlaylist(db, source);
        logger.info(`${name} no longer holds recommendations; it stays as it is on Spotify`);
        return { removed: name };
      }
      const added = await addPlaylist({ db, client: client(), config, source });
      logger.info(
        `Added ${added.name}${added.owned ? '' : ': it is not yours, so ignored songs cannot be taken out of it'}`
      );
      return { added };
    }
    const decided = recommendationPlaylists(db).length
      ? await checkPlaylists({ db, client: client(), config, dryRun })
      : { accepted: [], ignored: [] };
    reportDecided(decided);
    if (action === 'check') {
      if (decided.accepted.length + decided.ignored.length === 0) {
        logger.info('Nothing new was decided');
      }
      return { decided };
    }

    const library = librarySongs(db);
    const { label, seeds } = await seedsOf({
      terms,
      switches,
      config,
      db,
      client,
      library,
      find,
      presets,
      players,
      readInput,
      exists
    });
    if (label && seeds.length === 0) {
      throw new Error(`No songs to look for others like: ${label}`);
    }
    const known = knownSongs(db, library);
    const wanted = song =>
      song.artist &&
      song.title &&
      !otherVersion(song.title) &&
      !known.song(song) &&
      !(switches.newArtists && known.artist(song.artist));

    const drawn = _.take(
      _.sortBy(seeds, () => random()),
      mostSeeds
    );
    const asked = sources({ db, env, warn: text => logger.warn(text) });
    const found = drawn.length
      ? await asked.similarTo(drawn, {
          onProgress: (done, total) =>
            logger.progress(`Looking for similar songs: ${done}/${total}`)
        })
      : [];
    logger.progressDone();
    found.push(...(await genreFinds({ client, genre: switches.genre, seeds: drawn })));
    if (switches.queue) {
      const songs = await queueSongs(client());
      found.push({
        source: "Spotify's queue",
        weight: 1,
        seed: { queue: true },
        songs: _.map(songs, song => ({ ...song, score: 1 }))
      });
    }

    // the best of them looked up on Spotify, which tells their popularity and who they are for certain
    const candidates = pickSongs(_.filter(combine(found), wanted), limit * 2, { most: 4 });
    const tracks = [];
    for (const [i, song] of candidates.entries()) {
      logger.progress(`Finding them on Spotify: ${i + 1}/${candidates.length}`);
      const track = await onSpotify(client, song);
      if (track && wanted(track)) {
        tracks.push(track);
      }
    }
    logger.progressDone();
    // the queue is taken as it is, whoever sings
    const most = switches.queue && !label ? limit : undefined;
    const songs = _.map(pickSongs(_.uniqBy(tracks, 'trackId'), limit, { most }), song => ({
      ..._.pick(song, ['trackId', 'artist', 'title', 'isrc']),
      reason: reasonOf(song)
    }));
    _.each(songs, song => logger.info(`${songName(song)}  ${dim(song.reason)}`));
    if (songs.length === 0) {
      logger.info(
        `Nothing new found${label ? ` like ${label}` : ''} (asked ${asked.names.join(', ')})`
      );
      return { decided, songs };
    }
    if (dryRun) {
      logger.info(`${plural(songs.length, 'song')}, none added (--dry-run)`);
      return { decided, songs };
    }
    const playlist = await ensureKind({ db, client: client(), config, kind: kinds.recommended });
    await fillPlaylist({ db, client: client(), playlist, songs });
    logger.info(
      `Added ${plural(songs.length, 'song')} to ${playlist.name}: https://open.spotify.com/playlist/${playlist.id}`
    );
    return { decided, songs, playlist: playlist.id };
  } finally {
    logger.progressDone();
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'recommend',
  // the terms are search terms (free text included) or add, rm, list, check
  ownTerms: true,
  description: 'Add songs you may like to a Spotify playlist, and keep track of which you did',
  usage: [
    'musicman recommend [field:value ...] [--limit N] [--new-artists] [--dry-run]',
    '                                               songs like the one playing, or those matching',
    '  musicman recommend --playlist PLAYLIST | --smart NAME | --files | --genre GENRE | --queue',
    '  musicman recommend add PLAYLIST              treat its songs as recommendations (rm: no longer)',
    '  musicman recommend list                      the playlists of recommendations',
    '  musicman recommend check                     carry out what was liked or ignored on Spotify'
  ].join('\n'),
  switches: ['playlist', 'smart', 'files', 'genre', 'queue', 'new-artists', 'limit', 'dry-run'],
  switchHelp: {
    playlist: 'Songs like those of this Spotify playlist (URL or name)',
    smart: 'Songs like those of this smart playlist',
    files: 'Songs like those whose paths are on stdin, one per line',
    genre: "Songs of a genre, from Spotify's The Sound of playlists",
    queue: 'The songs next in the Spotify queue, e.g. of a radio started in the app',
    'new-artists': 'Only artists the library does not have',
    limit: `How many songs, up to ${mostSongs} (${defaultLimit})`,
    'dry-run': 'List them without changing anything on Spotify'
  },
  completes: ['playlists', 'filters'],
  wordHelp: {
    add: 'Treat the songs of a playlist as recommendations',
    rm: 'No longer treat a playlist as recommendations',
    list: 'The playlists of recommendations',
    check: 'Carry out what was liked or ignored on Spotify'
  },
  words,
  func: reportErrors(recommendCommand),
  run: recommendCommand,
  defaultTarget,
  targetArgs: false,
  archive: (switches = {}) => !switches.dryRun
};
