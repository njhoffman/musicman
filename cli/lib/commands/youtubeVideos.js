const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk').default;

const { findSongs } = require('./search.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { updateTags } = require('../metadata/write.js');
const { pickWithFzf } = require('../output/fzf.js');
const { progressBar } = require('../output/progress.js');
const { mapLimit } = require('../utils/promise.js');
const { readInfo } = require('../youtube/import.js');
const { candidatesOf, clearSearch, saveSearch, songRows } = require('../youtube/library.js');
const {
  chooseVideo,
  findVideo,
  isAudioOnly,
  judgeVideo,
  videoUrl,
  videoUrlName
} = require('../youtube/videos.js');
const logger = require('../utils/logger.js');

/**
 * musicman youtube --videos: the music video or live performance of songs in the library, written to their
 * video_url field, recorded for musicman undo. Songs without a sure video are remembered, so a run
 * goes on where the last one stopped; --review picks from the unsure ones.
 */

// searches running at once, and failures in a row that stop the run (YouTube refusing more)
const concurrency = 2;
const maxFailures = 4;
// files written between database updates
const updateEvery = 10;

const noVideo = 'none';

const label = (text, color) => chalk.hex(color)(text.padEnd(8));
const dim = text => chalk.hex('#777788')(text);

const clock = seconds =>
  seconds
    ? `${Math.floor(seconds / 60)}:${`${Math.round(seconds) % 60}`.padStart(2, '0')}`
    : '-:--';

const describeVideo = ({ title, channel, reason, duration, views }) =>
  `${title}  ${dim(
    _.compact([
      channel,
      reason,
      clock(duration),
      views && `${views.toLocaleString('en-US')} views`
    ]).join(' · ')
  )}`;

// the songs matching the terms, with what the library knows about their videos, in library order
const matchingSongs = async ({ db, options, config, find = findSongs }) => {
  const rows = songRows(db);
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const songs = await find({ terms: options.terms || [], config });
  return _.compact(
    _.map(songs, ([file, meta]) => {
      const row = rows.get(path.relative(baseDirectory, file));
      return row ? { ...row, file, artist: meta.artist, title: meta.title } : null;
    })
  );
};

/**
 * The video of a song: the one it was imported from unless that is the audio alone, else what a search
 * finds (findVideo), else another video its tags link to, when it is one. Resolves as chooseVideo.
 */
const videoFor = async (song, { find = findVideo, readVideo = readInfo } = {}) => {
  const read = async ids => {
    const infos = [];
    for (const id of ids) {
      // a link to a video that is gone says nothing about the song
      infos.push(await readVideo(id).catch(() => null));
    }
    return _.compact(infos);
  };
  const own = _.find(await read(song.own), info => !isAudioOnly(info, song));
  if (own) {
    return {
      video: judgeVideo(own, song) || {
        url: videoUrl(own.id),
        title: own.title,
        channel: own.channel,
        duration: own.duration,
        views: own.view_count,
        reason: 'imported from'
      },
      candidates: []
    };
  }
  const found = await find(song);
  if (found.video || song.links.length === 0) {
    return found;
  }
  const linked = chooseVideo(await read(song.links), song);
  return linked.video
    ? linked
    : { video: null, candidates: _.uniqBy([...found.candidates, ...linked.candidates], 'id') };
};

// writes video_url to a file, throwing when it cannot be
const writeVideo = (file, url, write = updateTags) => {
  const result = write({ userDefinedText: [{ description: videoUrlName, value: url }] }, file);
  if (result instanceof Error) {
    throw result;
  }
};

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

const readLimit = limit => {
  if (_.isNil(limit)) {
    return Infinity;
  }
  if (!/^[1-9]\d*$/.test(limit)) {
    throw new Error(`--limit takes a number of songs, not '${limit}'`);
  }
  return Number(limit);
};

/**
 * youtube --videos: searches for the videos of the songs matching the terms that have no video_url and
 * were not searched for yet (--refresh: those without a sure video again), the first --limit of them.
 * --dry-run only shows what it finds. Dependencies (tests): open, find (findSongs), video (videoFor),
 * write (updateTags), update (updateDatabase).
 */
const searchLibrary = async ({
  options,
  config,
  open = openDb(config),
  find = findSongs,
  video: lookFor = videoFor,
  write = updateTags,
  update = updateDatabase
}) => {
  const switches = options.switches || {};
  const limit = readLimit(switches.limit);
  const db = open();
  const counts = { found: 0, review: 0, none: 0, failed: 0 };
  let changed = [];
  const flush = async () => {
    const files = changed;
    changed = [];
    if (files.length > 0) {
      await update(db, { config, files, record: false });
    }
  };
  try {
    const all = await matchingSongs({ db, options, config, find });
    const waiting = _.filter(
      all,
      song => !song.found && song.artist && song.title && (switches.refresh || !song.status)
    );
    const songs = _.take(waiting, limit);
    logger.info(
      `${all.length} songs match, ${_.filter(all, 'found').length} have a video; searching for ${songs.length}`
    );
    const startedAt = new Date();
    let done = 0;
    let failures = 0;
    let refused = null;
    let flushing = Promise.resolve();
    await mapLimit(
      songs,
      async song => {
        if (refused) {
          return;
        }
        const name = `${song.artist} - ${song.title}`;
        try {
          const { video, candidates } = await lookFor(song);
          failures = 0;
          if (video) {
            if (!switches.dryRun) {
              writeVideo(song.file, video.url, write);
              clearSearch(db, song.id);
              changed.push(song.file);
            }
            counts.found += 1;
            logger.info(
              `${label('FOUND', '#55CC55')}${name}  ${video.url}\n${' '.repeat(16)}${describeVideo(video)}`
            );
          } else {
            const kind = candidates.length > 0 ? 'review' : 'none';
            if (!switches.dryRun) {
              saveSearch(db, song.id, candidates);
            }
            counts[kind] += 1;
            logger.info(
              kind === 'review'
                ? `${label('REVIEW', '#DDAA44')}${name}  ${dim(`${candidates.length} to pick from`)}\n${' '.repeat(16)}${describeVideo(candidates[0])}`
                : `${label('NONE', '#777788')}${name}`
            );
          }
        } catch (err) {
          counts.failed += 1;
          failures += 1;
          logger.warn(`${label('FAILED', '#DD5555')}${name}: ${err.message}`);
          if (failures >= maxFailures) {
            refused = err;
          }
        }
        done += 1;
        logger.progress(
          progressBar({ done, total: songs.length, startedAt, label: 'Finding videos' })
        );
        if (changed.length >= updateEvery) {
          flushing = flushing.then(flush);
          await flushing;
        }
      },
      concurrency
    );
    await flushing;
    await flush();
    logger.progressDone();
    if (refused) {
      process.exitCode = 1;
      logger.error(
        `Stopped after ${maxFailures} failures in a row, run it again later to go on: ${refused.message}`
      );
    }
    logger.info(
      `${switches.dryRun ? 'Dry run: ' : ''}${counts.found} found, ${counts.review} to review, ${counts.none} without a video${counts.failed ? `, ${counts.failed} failed` : ''}; ${waiting.length - done} songs left`
    );
    if (counts.review > 0 && !switches.dryRun) {
      logger.info('Pick from those to review with: musicman youtube --videos --review');
    }
    return { videos: { ...counts, left: waiting.length - done } };
  } finally {
    logger.progressDone();
    db.close();
  }
};

/**
 * youtube --videos --review: the songs matching the terms whose videos are unsure, one at a time in fzf:
 * Enter keeps the video under the cursor or says that none is right, Ctrl-o plays it first, Esc stops.
 * --dry-run only lists them.
 */
const reviewVideos = async ({
  options,
  config,
  open = openDb(config),
  find = findSongs,
  pick = pickWithFzf,
  write = updateTags,
  update = updateDatabase
}) => {
  const db = open();
  const written = [];
  let rejected = 0;
  try {
    const songs = _.filter(
      await matchingSongs({ db, options, config, find }),
      ({ status, found }) => status === 'review' && !found
    );
    if (songs.length === 0) {
      logger.info('No videos to review');
      return { reviewed: { written: 0, rejected: 0, left: 0 } };
    }
    if (_.get(options, 'switches.dryRun')) {
      _.each(songs, song => {
        logger.info(`${song.artist} - ${song.title}`);
        _.each(candidatesOf(db, song.id), video => logger.info(`  ${describeVideo(video)}`));
      });
      logger.info(`Dry run, ${songs.length} songs to review`);
      return { reviewed: { written: 0, rejected: 0, left: songs.length } };
    }
    for (const [index, song] of songs.entries()) {
      const lines = [
        ..._.map(candidatesOf(db, song.id), video => `${video.url}\t${describeVideo(video)}`),
        `${noVideo}\tNone of these`
      ];
      const [picked] = pick(lines, {
        multi: false,
        prompt: 'video',
        header: `${index + 1}/${songs.length}  ${song.artist} - ${song.title}  (${clock(song.duration)})\nEnter picks, Ctrl-o plays, Esc stops`,
        binds: ['ctrl-o:execute-silent:setsid -f mpv {1} >/dev/null 2>&1']
      });
      if (!picked) {
        break;
      }
      if (picked === noVideo) {
        saveSearch(db, song.id, [], 'rejected');
        rejected += 1;
      } else {
        writeVideo(song.file, picked, write);
        clearSearch(db, song.id);
        written.push(song.file);
      }
    }
    const left = songs.length - written.length - rejected;
    logger.info(`${written.length} videos kept, ${rejected} songs without one, ${left} left`);
    return { reviewed: { written: written.length, rejected, left } };
  } finally {
    try {
      if (written.length > 0) {
        await update(db, { config, files: written, record: false });
      }
    } finally {
      db.close();
    }
  }
};

module.exports = { reviewVideos, searchLibrary, videoFor };
