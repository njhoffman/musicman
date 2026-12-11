const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const { beetsLayouts } = require('../beets/layout.js');
const { unsortedFolder } = require('../beets/sort.js');
const { updateFolder } = require('../clients/mpd.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const {
  albumGrouping,
  importAlbum,
  matchAlbum,
  searchAlbums
} = require('../discography/download.js');
const {
  albumArtists,
  albumSongs,
  findArtist,
  singleArtists,
  songsBy
} = require('../discography/library.js');
const { createMusicBrainz, missingReleases } = require('../discography/releases.js');
const { pickWithFzf } = require('../output/fzf.js');
const { readBeetsConfig } = require('../spotify/beets.js');
const logger = require('../utils/logger.js');

const dim = text => chalk.hex('#777788')(text);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const describe = ({ year, title, type, songs }) =>
  _.compact([
    `${dim(year)}  ${title}`,
    type === 'album' ? null : dim(type === 'ep' ? 'EP' : type),
    songs ? dim(`(${plural(songs, 'song')} of it in the library)`) : null
  ]).join('  ');

const fzfLine = item => `${item.id}\t${chalk.hex('#5599BB')(item.artist)}  ${describe(item)}`;

// a suggested artist: how many singles, and the albums the library has of them
const describeSuggestion = ({ name, singles, albums }) =>
  _.compact([
    `${String(singles).padStart(3)}  ${chalk.hex('#5599BB')(name)}`,
    albums ? dim(`(${plural(albums, 'album')} in the library)`) : null
  ]).join('  ');

/**
 * --suggest: the artists with the most singles, listed; with --fzf the picked ones, whose albums are
 * looked up next (null: nothing picked).
 */
const suggestArtists = (suggestions, { fzf, pick, of = suggestions.length }) => {
  const shown = of > suggestions.length ? `${suggestions.length} of ${of}` : of;
  const total = `${shown} ${of === 1 ? 'artist' : 'artists'} with 2 singles or more`;
  if (!fzf) {
    _.each(suggestions, artist => logger.info(describeSuggestion(artist)));
    logger.info(total);
    return null;
  }
  const keys = pick(
    _.map(suggestions, (artist, i) => `${i}\t${describeSuggestion(artist)}`),
    { prompt: 'artists', header: `${total}: Tab marks, Enter lists their albums` }
  );
  const picked = _.filter(suggestions, (artist, i) => keys.includes(String(i)));
  return picked.length > 0 ? _.map(picked, artist => _.pick(artist, ['name', 'id'])) : null;
};

/** The artists asked for: that of the query, or every one with a directory of albums. */
const artistsOf = async (query, { songs, musicbrainz }) => {
  if (!query) {
    return albumArtists(songs);
  }
  const own = findArtist(songs, query);
  if (own && own.id) {
    return [own];
  }
  const found = await musicbrainz.artist(query);
  if (!found) {
    throw new Error(`MusicBrainz knows no artist '${query}'`);
  }
  return [found];
};

// finds an album on YouTube Music and, unless dryRun, downloads and imports it; its outcome is logged
const getAlbum = async (item, { db, config, beets, dryRun, musicbrainz, search, importOne }) => {
  const name = `${item.artist} - ${item.title}`;
  try {
    logger.progress(`Looking for ${name} on YouTube Music`);
    const found = matchAlbum(await musicbrainz.releases(item.id), await search(item));
    logger.progressDone();
    if (!found) {
      logger.warn(`${name}: YouTube Music has no album with the same songs`);
      return 'none';
    }
    if (dryRun) {
      logger.info(`${name}: found, ${plural(found.tracks.length, 'song')}`);
      return 'found';
    }
    const count = await importOne(item, found, {
      config,
      hint: albumGrouping(db, item.artist, beets),
      onTrack: (track, number, total) => logger.info(`${name}  ${number}/${total} ${track.title}`)
    });
    logger.info(`Imported ${name}, ${plural(count, 'song')}`);
    return 'imported';
  } catch (err) {
    logger.progressDone();
    logger.error(`${name}: ${err.message}`);
    return 'failed';
  }
};

/**
 * discography [artist]: the albums of an artist the library lacks, or of every artist with a directory of albums;
 * --ep and --live add EPs and live albums. --fzf picks some of them to download from YouTube Music and import
 * unrated (discography/download.js). Dependencies (tests): open, createClient, pick, search, importOne, readBeets,
 * layouts, update, refreshMpd.
 */
const discographyCommand = async ({
  options = {},
  config,
  open = openLibrary,
  createClient = createMusicBrainz,
  pick = pickWithFzf,
  search = searchAlbums,
  importOne = importAlbum,
  readBeets = readBeetsConfig,
  layouts = beetsLayouts,
  update = updateDatabase,
  refreshMpd = updateFolder
}) => {
  const switches = options.switches || {};
  const query = (options.terms || []).join(' ');
  if (open === openLibrary && !fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  if (switches.suggest && query) {
    throw new Error('--suggest takes no artist');
  }
  const db = open(config);
  try {
    const musicbrainz = createClient({ db, refresh: Boolean(switches.refresh) });
    const songs = albumSongs(db, layouts(config));
    let artists;
    if (switches.suggest) {
      const limit = Number(switches.limit) > 0 ? Number(switches.limit) : Infinity;
      const every = singleArtists(db, layouts(config), songs);
      const suggestions = _.take(every, limit);
      if (suggestions.length === 0) {
        logger.info('No artist has 2 singles or more');
        return { suggestions };
      }
      artists = suggestArtists(suggestions, {
        fzf: Boolean(switches.fzf),
        pick,
        of: every.length
      });
      if (!artists) {
        if (switches.fzf) {
          logger.info('Nothing picked');
        }
        return { suggestions };
      }
    } else {
      artists = await artistsOf(query, { songs, musicbrainz });
    }
    const missing = [];
    for (const [i, { name, id }] of artists.entries()) {
      logger.progress(`Looking up ${name} (${i + 1}/${artists.length})`);
      try {
        const artist = id ? { id, name } : await musicbrainz.artist(name);
        if (!artist) {
          throw new Error('not known to MusicBrainz');
        }
        const releases = missingReleases(
          await musicbrainz.groups(artist.id),
          songsBy(songs, { name, id: artist.id }),
          { ep: Boolean(switches.ep), live: Boolean(switches.live) }
        );
        missing.push(
          ..._.map(releases, release => ({ ...release, artist: name, artistId: artist.id }))
        );
      } catch (err) {
        logger.progressDone();
        logger.warn(`${name}: ${err.message}`);
      }
    }
    logger.progressDone();
    const total = `${plural(missing.length, 'release')} not in the library, by ${plural(_.uniqBy(missing, 'artistId').length, 'artist')}`;
    if (missing.length === 0) {
      logger.info(query ? `Nothing by ${query} is missing` : 'Nothing is missing');
      return { missing };
    }
    if (!switches.fzf) {
      _.each(_.groupBy(missing, 'artistId'), items => {
        logger.info(chalk.hex('#5599BB')(items[0].artist));
        _.each(items, item => logger.info(`  ${describe(item)}`));
      });
      logger.info(total);
      return { missing };
    }

    const keys = pick(_.map(missing, fzfLine), {
      prompt: 'download',
      header: `${total}: Tab marks, Enter downloads from YouTube Music`
    });
    const picked = _.filter(missing, ({ id }) => keys.includes(id));
    if (picked.length === 0) {
      logger.info('Nothing picked');
      return { missing, results: [] };
    }
    const beets = readBeets(config.sync.beetsConfig);
    const folder = beets && unsortedFolder(beets);
    if (!folder) {
      throw new Error(`No beets config at ${config.sync.beetsConfig} (sync.beetsConfig)`);
    }
    const results = [];
    for (const item of picked) {
      const status = await getAlbum(item, {
        db,
        config,
        beets,
        dryRun: Boolean(switches.dryRun),
        musicbrainz,
        search,
        importOne
      });
      results.push({ ...item, status });
    }
    if (_.some(results, { status: 'imported' })) {
      await update(db, { config, target: path.join(config.mpd.baseDirectory, folder) });
      try {
        await refreshMpd(config.mpd, folder);
      } catch (err) {
        logger.warn(`MPD did not rescan ${folder}/: ${err.message}`);
      }
    }
    if (_.some(results, { status: 'failed' })) {
      process.exitCode = 1;
    }
    return { missing, results };
  } finally {
    logger.progressDone();
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'discography',
  // the terms are an artist's name
  ownTerms: true,
  description: 'List the albums by an artist that the library lacks, and download them',
  usage: [
    'musicman discography [artist] [--ep] [--live] [--fzf] [--dry-run] [--refresh]',
    '                                               without an artist, every one with a directory of albums',
    'musicman discography --suggest [--limit N] [--fzf] the artists with the most singles; with --fzf,',
    '                                               the albums of the picked ones'
  ].join('\n'),
  switches: ['suggest', 'limit', 'ep', 'live', 'fzf', 'dry-run', 'refresh'],
  switchHelp: {
    suggest:
      'The artists with the most singles in the library, by how many; with --fzf, pick some to list their albums',
    limit: 'With --suggest, how many artists at most',
    ep: 'EPs too',
    live: 'Live albums too',
    fzf: 'Pick some in fzf to download from YouTube Music and import unrated',
    'dry-run': 'With --fzf, look the picked ones up on YouTube Music without downloading',
    refresh: 'Ask MusicBrainz again instead of using answers up to a week old'
  },
  completes: ['artists'],
  func: reportErrors(discographyCommand),
  run: discographyCommand,
  defaultTarget,
  targetArgs: false,
  archive: (switches = {}) => Boolean(switches.fzf && !switches.dryRun)
};
