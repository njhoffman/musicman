const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const { transaction } = require('../db/database.js');
const { openLibrary } = require('../db/index.js');
const { lookUpArtist, pictureDirectory, resolveArtist } = require('../artists/fetch.js');
const { imageSize, kindOfSize } = require('../artists/imageSize.js');
const { artistFolders, libraryArtists } = require('../artists/library.js');
const {
  defaultFanartLimit,
  fanartKeys,
  fanartTv,
  musicBrainzBySpotify,
  ownFiles,
  spotifyPhoto,
  theAudioDb
} = require('../artists/sources.js');
const {
  artistsToCheck,
  counts,
  nameKey,
  pruneFiles,
  picturesOf,
  saveArtist,
  savePicture,
  setBanned
} = require('../artists/store.js');
const { artistImageDirectory } = require('../spotify/images.js');
const { getCredentials, missingCredentials } = require('../spotify/credentials.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { wantsJson, writeJson } = require('../output/formats.js');
const logger = require('../utils/logger.js');

const dim = text => chalk.hex('#777788')(text);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const words = ['pictures', 'fetch', 'ban', 'unban', 'add'];
const kinds = ['portrait', 'background'];
// a lookup takes about this long at the services' rates (TheAudioDB 2.1 s, MusicBrainz 1.1 s when needed)
const secondsPerArtist = 2.5;

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

// the Spotify client, or null without credentials: Spotify is then left out rather than failing every artist
const spotifyClient = (config, env) =>
  missingCredentials(getCredentials(config, env)).length === 0 ? lazyUserClient(config, env) : null;

/**
 * The sources of a run: TheAudioDB, fanart.tv (left out without a key), MusicBrainz (an id from a Spotify
 * one), Spotify's photo.
 */
const defaultSources = (config, env, client, keys = fanartKeys(env)) => ({
  theAudioDb: theAudioDb({ key: _.get(config, 'artistPictures.theaudiodbKey') || '123' }),
  fanartTv: keys.apiKey
    ? fanartTv({
        ...keys,
        limit: _.get(config, 'artistPictures.fanartLimit') || defaultFanartLimit
      })
    : null,
  musicBrainz: musicBrainzBySpotify(),
  spotify: spotifyPhoto({ client, imageDirectory: artistImageDirectory(config, env) })
});

// a Spotify artist found by name: the one with exactly that name, else Spotify's best match
const spotifySearch = client => async name => {
  if (!client) {
    return null;
  }
  const params = new URLSearchParams({ q: name, type: 'artist', limit: '5' });
  const items = _.get(await client().get(`/search?${params}`), 'artists.items') || [];
  const found = _.find(items, item => nameKey(item.name) === nameKey(name)) || items[0];
  return found ? _.pick(found, ['id', 'name']) : null;
};

/** Puts the library's artists in the artists table; returns their folders by row id. */
const syncLibrary = (db, baseDirectory) => {
  const folders = new Map();
  const artists = libraryArtists(db);
  // one commit for them all: one each takes minutes on a hard disk, other writers waiting meanwhile
  transaction(db, () =>
    _.each(artists, artist => {
      const row = saveArtist(db, { ...artist, inLibrary: true });
      folders.set(row.id, [
        ...(folders.get(row.id) || []),
        ...artistFolders(artist, baseDirectory)
      ]);
    })
  );
  return folders;
};

const sizeText = ({ width, height }) => (width && height ? `${width}x${height}` : '?');

const printPictures = (artist, pictures) => {
  const ids = _.compact([artist.mbid, artist.spotifyId && `spotify:artist:${artist.spotifyId}`]);
  logger.info(`${artist.name}  ${dim(ids.join('  '))}`);
  if (pictures.length === 0) {
    logger.info(
      artist.checkedAt
        ? `  No pictures found${artist.error ? ` (${artist.error})` : ''}`
        : '  Not looked up yet'
    );
  }
  _.each(pictures, picture =>
    logger.info(
      `  ${String(picture.id).padStart(5)}  ${picture.kind.padEnd(10)} ${sizeText(picture).padEnd(9)} ${picture.source.padEnd(10)} ${dim(picture.file)}${picture.banned ? '  banned' : ''}`
    )
  );
};

const pictureJson = picture => ({
  ..._.pick(picture, ['id', 'kind', 'source', 'file', 'width', 'height']),
  ...(picture.banned ? { banned: true } : {})
});

const artistJson = artist =>
  _.pick(artist, ['id', 'name', 'mbid', 'spotifyId', 'checkedAt', 'status']);

const pictureIds = terms => {
  const bad = _.reject(terms, term => /^[1-9]\d*$/.test(term));
  if (terms.length === 0 || bad.length > 0) {
    throw new Error(
      `takes the numbers of pictures (musicman artists pictures ARTIST)${bad.length ? `, not '${bad.join(' ')}'` : ''}`
    );
  }
  return _.map(terms, Number);
};

/**
 * artists: pictures of artists for sleeve and backdrop (docs/09-contract.md). pictures ARTIST lists an artist's,
 * looking them up first when it never was (or with --refresh); fetch looks up the library's artists not
 * looked up yet; ban and unban take pictures by number; add keeps files of your own. Without a word, how
 * far the library is. Dependencies (tests): open, sources, client (Spotify, or null), fetchImpl, now, out.
 */
const artistCommand = async ({
  options = {},
  config,
  env = process.env,
  open = openDb(config),
  client = spotifyClient(config, env),
  sources = defaultSources(config, env, client),
  search = spotifySearch(client),
  fetchImpl = fetch,
  now = () => new Date(),
  out = process.stdout
}) => {
  const switches = options.switches || {};
  const [action = null, ...rest] = options.terms || [];
  if (action && !words.includes(action)) {
    throw new Error(`musicman artists takes ${words.join(', ')}, not '${action}'`);
  }
  if (switches.kind && !kinds.includes(switches.kind)) {
    throw new Error(`--kind takes ${kinds.join(' or ')}, not '${switches.kind}'`);
  }
  const json = wantsJson(switches, `artists ${action || ''}`.trim());
  const directory = pictureDirectory(config, env);
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const db = open();
  try {
    if (!action) {
      syncLibrary(db, baseDirectory);
      const { artists, checked, pictures } = counts(db);
      const left = artists - checked;
      logger.info(
        `${plural(artists, 'library artist')}, ${checked} looked up; ${plural(pictures, 'picture')} kept in all`
      );
      if (left > 0) {
        logger.info(
          `${left} not looked up yet, about ${Math.ceil((left * secondsPerArtist) / 60)} min: musicman artists fetch`
        );
      }
      return { artists, checked, pictures };
    }

    if (action === 'pictures') {
      const query = rest.join(' ');
      if (!query) {
        throw new Error(
          'musicman artists pictures takes an artist: a name, Spotify id or address, or MusicBrainz id'
        );
      }
      const folders = syncLibrary(db, baseDirectory);
      let artist = await resolveArtist({ db, query, spotify: sources.spotify, search });
      if (!artist) {
        throw new Error(`No artist '${query}' in the library or on Spotify`);
      }
      if (!artist.checkedAt || artist.status === 'failed' || switches.refresh) {
        ({ artist } = await lookUpArtist({
          db,
          artist,
          folders: folders.get(artist.id) || [],
          sources,
          ownFiles,
          directory,
          fetchImpl,
          now
        }));
      }
      const pictures = picturesOf(db, artist.id, { all: !json });
      if (json) {
        writeJson({ artist: artistJson(artist), pictures: _.map(pictures, pictureJson) }, out);
      } else {
        printPictures(artist, pictures);
      }
      return { artist, pictures };
    }

    if (action === 'fetch') {
      if (rest.length > 0) {
        throw new Error('musicman artists fetch takes no artist: musicman artists pictures ARTIST');
      }
      const folders = syncLibrary(db, baseDirectory);
      if (!_.isNil(switches.limit) && !/^[1-9]\d*$/.test(switches.limit)) {
        throw new Error(`--limit takes a number of artists, not '${switches.limit}'`);
      }
      const limit = _.isNil(switches.limit) ? Infinity : Number(switches.limit);
      const all = artistsToCheck(db, { refresh: switches.refresh, now: now() });
      const todo = _.take(all, limit);
      const minutes = Math.ceil((todo.length * secondsPerArtist) / 60);
      if (switches.dryRun) {
        const withMbid = _.filter(todo, 'mbid').length;
        const bySpotify = _.filter(todo, artist => !artist.mbid && artist.spotifyId).length;
        logger.info(
          `${plural(todo.length, 'artist')} to look up, about ${minutes} min: ${withMbid} with a MusicBrainz id, ${bySpotify} by their Spotify id, ${todo.length - withMbid - bySpotify} with their own files only`
        );
        return { todo: todo.length };
      }
      if (!client) {
        logger.warn(
          'No Spotify credentials: Spotify photos not saved by sync --match are left out'
        );
      }
      logger.info(`Looking up ${plural(todo.length, 'artist')}, about ${minutes} min`);
      const totals = { added: 0, found: 0, none: 0, failed: 0 };
      for (const [index, artist] of todo.entries()) {
        logger.progress(`Artist pictures: ${index + 1} of ${todo.length}, ${artist.name}`);
        const result = await lookUpArtist({
          db,
          artist,
          folders: folders.get(artist.id) || [],
          sources,
          ownFiles,
          directory,
          fetchImpl,
          now
        });
        totals.added += result.added;
        totals[result.artist.status] += 1;
        if (result.failures.length > 0) {
          logger.warn(`FAILED  ${artist.name}: ${result.failures.join('; ')}`);
        }
      }
      logger.progressDone();
      // the files of pictures no row names any more (merged artists, changed addresses)
      const pruned = pruneFiles(db, directory);
      if (pruned.length > 0) {
        logger.info(`Removed ${plural(pruned.length, 'picture file')} no artist uses any more`);
      }
      const left = all.length - todo.length;
      logger.info(
        `${plural(totals.added, 'new picture')}; ${totals.found} artists with pictures, ${totals.none} without, ${totals.failed} failed (asked again next time)${left > 0 ? `; ${left} left` : ''}`
      );
      return { ...totals, left };
    }

    if (action === 'ban' || action === 'unban') {
      const ids = pictureIds(rest);
      const done = setBanned(db, ids, action === 'ban');
      const unknown = _.difference(ids, done);
      if (done.length > 0) {
        logger.info(
          `${action === 'ban' ? 'Banned' : 'Unbanned'} ${plural(done.length, 'picture')}: ${done.join(' ')}`
        );
      }
      if (unknown.length > 0) {
        throw new Error(`No picture ${unknown.join(', ')}`);
      }
      return { done };
    }

    // add ARTIST FILE ...: the files after the artist's name; quote a name of several words
    const [query, ...files] = rest;
    if (!query || files.length === 0) {
      throw new Error('musicman artists add takes an artist and picture files');
    }
    syncLibrary(db, baseDirectory);
    const artist = await resolveArtist({ db, query, spotify: sources.spotify, search });
    if (!artist) {
      throw new Error(`No artist '${query}' in the library or on Spotify`);
    }
    const added = [];
    for (const file of files) {
      const data = fs.readFileSync(file);
      const size = imageSize(data);
      if (!size) {
        throw new Error(`${file} is not a JPEG, PNG or WebP picture`);
      }
      const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 10);
      const ext = _.toLower(path.extname(file)) || '.jpg';
      const target = path.join(directory, `${artist.id}`, `manual-${hash}${ext}`);
      if (!switches.dryRun) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(file, target);
        savePicture(db, artist.id, {
          kind: switches.kind || kindOfSize(size),
          source: 'manual',
          origin: `manual:${hash}`,
          file: target,
          ...size
        });
      }
      added.push(target);
    }
    logger.info(
      `${switches.dryRun ? 'Would add' : 'Added'} ${plural(added.length, 'picture')} to ${artist.name}`
    );
    return { artist, added };
  } finally {
    logger.progressDone();
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'artists',
  // the terms are a word, then an artist's name or pictures' numbers
  ownTerms: true,
  words,
  switches: ['limit', 'refresh', 'dry-run', 'kind', 'format'],
  func: reportErrors(artistCommand),
  run: artistCommand,
  defaultTarget,
  targetArgs: false
};
