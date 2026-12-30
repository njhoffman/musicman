const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;
const { spawnSync } = require('child_process');

const { reportErrors } = require('./common.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { readBeetsConfig } = require('../spotify/beets.js');
const { unsortedFolder } = require('../beets/sort.js');
const { queueNext, updateFolder } = require('../clients/mpd.js');
const {
  downloadAndImport,
  downloadLeftovers,
  libraryPaths,
  prepareVideos
} = require('../youtube/import.js');
const { videoIdOf, videoIdsIn } = require('../youtube/links.js');
const { saveSearch, songIdAt } = require('../youtube/library.js');
const { reviewVideos, searchLibrary } = require('./youtubeVideos.js');
const logger = require('../utils/logger.js');

const dim = text => chalk.hex('#777788')(text);
const label = (text, color) => chalk.hex(color)(text.padEnd(8));

/**
 * The videos to import: the urls (or ids) among the terms; without any, the videos picked in fzx's
 * youtube module (fzx -m youtube --print), searching for the terms. null when fzx is not installed.
 */
const pickVideos = (terms, { spawn = spawnSync } = {}) => {
  const ids = videoIdsIn(terms);
  if (ids.length > 0) {
    return ids;
  }
  const query = terms.join(' ');
  const result = spawn('fzx', ['-m', 'youtube', '--print', ...(query ? ['--query', query] : [])], {
    stdio: ['inherit', 'pipe', 'inherit'],
    encoding: 'utf8'
  });
  if (result.error) {
    return null;
  }
  return _.compact(_.map(`${result.stdout || ''}`.split('\n'), videoIdOf));
};

const describeTags = ({ tags, hint, copies, lookupError, video }) =>
  _.compact([
    `${tags.artist} - ${tags.title}`,
    dim(
      _.compact([
        tags.album && `${tags.album}${tags.year ? ` (${tags.year})` : ''}`,
        !tags.album && tags.year,
        `from ${tags.source}${tags.musicbrainz ? ' + MusicBrainz' : ''}`,
        hint && `hint ${hint}`,
        video ? `video ${video.url}` : 'no video found'
      ]).join(' · ')
    ),
    copies.length > 0 && chalk.hex('#DDAA44')(`also in the library: ${copies.join(', ')}`),
    lookupError && chalk.hex('#DD7744')(lookupError)
  ]).join('  ');

/**
 * musicman youtube --clean: removes what failed and skipped downloads left in the youtube and discography
 * download folders (the mp3s beets skipped, yt-dlp's partial files, unfinished albums); with dryRun, only
 * lists it. Resolves to the paths found.
 */
const cleanDownloads = (config, { dryRun = false } = {}) => {
  const left = downloadLeftovers(config);
  if (left.length === 0) {
    logger.info('Nothing left in the download folder');
    return { left };
  }
  _.each(left, file => logger.info(`  ${path.relative(config.sync.downloadDirectory, file)}`));
  if (dryRun) {
    logger.info(`Dry run: would remove ${left.length} left from failed or skipped downloads`);
    return { left };
  }
  _.each(left, file => fs.rmSync(file, { recursive: true, force: true }));
  logger.info(`Removed ${left.length} left from failed or skipped downloads`);
  return { left };
};

/**
 * musicman youtube [url | search terms...]: YouTube videos into the library as unsorted singles, then
 * queued after the current MPD song for tagging and rating in the menu. --videos finds the videos of songs
 * in the library instead (youtubeVideos.js).
 */
const youtubeCommand = async ({
  options,
  config,
  spawn,
  readVideo,
  lookup,
  find,
  run,
  runBeet,
  writeTags,
  update = updateDatabase,
  readBeets = readBeetsConfig,
  open,
  mpd = { updateFolder, queueNext },
  videos = { search: searchLibrary, review: reviewVideos }
}) => {
  const switches = options.switches || {};
  if (switches.clean) {
    return cleanDownloads(config, { dryRun: Boolean(switches.dryRun) });
  }
  if (switches.videos) {
    return switches.review
      ? videos.review({ options, config })
      : videos.search({ options, config });
  }
  const dryRun = Boolean(_.get(options, 'switches.dryRun'));
  const ids = pickVideos(options.terms || [], { spawn });
  if (ids === null) {
    logger.error('fzx is not installed: pass video urls, e.g. musicman youtube <url>');
    process.exitCode = 1;
    return false;
  }
  if (ids.length === 0) {
    logger.info('No videos picked');
    return { imported: [] };
  }
  const beets = readBeets(config.sync.beetsConfig);
  if (!beets) {
    logger.error(`No beets config at ${config.sync.beetsConfig} (sync.beetsConfig)`);
    process.exitCode = 1;
    return false;
  }
  if (!open && !fs.existsSync(config.db.path)) {
    logger.error(`No library database at ${config.db.path}, run: musicman db --update`);
    process.exitCode = 1;
    return false;
  }

  const db = (open || openLibrary)(config);
  try {
    const items = await prepareVideos({
      db,
      config,
      beets,
      ids,
      ..._.omitBy({ readVideo, lookup, find }, _.isUndefined),
      onVideo: (status, item) => {
        if (status === 'looking') {
          logger.progress(`Looking up ${item.id}`);
          return;
        }
        logger.progressDone();
        if (status === 'skipped') {
          logger.warn(`${label('SKIP', '#DD7744')}${item.id}: ${item.reason}`);
        } else {
          logger.info(`${label('FOUND', '#55CC55')}${describeTags(item)}`);
        }
      }
    });
    const ready = _.filter(items, { status: 'ready' });
    if (dryRun || ready.length === 0) {
      if (dryRun) {
        logger.info(`Dry run: would import ${ready.length} of ${items.length} videos`);
      }
      return { items, imported: [] };
    }

    const { imported, skipped } = await downloadAndImport({
      config,
      items: ready,
      ..._.omitBy({ run, runBeet, writeTags }, _.isUndefined),
      onVideo: (status, item) => {
        if (status === 'downloading') {
          logger.info(`${label('GET', '#5599BB')}${item.tags.artist} - ${item.tags.title}`);
        } else if (status === 'failed') {
          logger.warn(`${label('FAILED', '#DD5555')}${item.id}: ${item.reason}`);
        }
      }
    });
    _.each(skipped, item => logger.warn(`beets did not import ${item.file}`));
    if (imported.length === 0) {
      return { items, imported };
    }

    const folder = unsortedFolder(beets);
    await update(db, { config, target: path.join(config.mpd.baseDirectory, folder) });
    const paths = libraryPaths(db, _.map(imported, 'id'));
    _.each(imported, item => {
      item.path = paths[item.id];
      if (item.path && !item.video) {
        saveSearch(db, songIdAt(db, item.path), item.videoCandidates);
      }
      logger.info(`${label('ADDED', '#55CC55')}${item.path || item.id}`);
    });
    logger.info(`Imported ${imported.length} of ${items.length} videos into ${folder}/`);

    const songPaths = _.compact(_.map(imported, 'path'));
    try {
      await mpd.updateFolder(config.mpd, path.dirname(songPaths[0]));
      const queued = await mpd.queueNext(config.mpd, songPaths);
      logger.info(
        `Queued ${queued} after the current song: rate them and pick a genre with musicman menu`
      );
    } catch (err) {
      logger.warn(`Not queued in MPD: ${err.message}`);
    }
    return { items, imported };
  } finally {
    logger.progressDone();
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'youtube',
  // the terms are urls or a search, never filters
  ownTerms: true,
  switches: ['dry-run', 'videos', 'limit', 'refresh', 'review', 'clean'],
  completes: ['filters'],
  func: reportErrors(youtubeCommand),
  archive: true,
  defaultTarget,
  targetArgs: false,
  pickVideos
};
