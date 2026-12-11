const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { reportErrors } = require('./common.js');
const { findSongs } = require('./search.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { updateTags } = require('../metadata/write.js');
const { musixmatchClient } = require('../musixmatch/client.js');
const {
  askedToday,
  lookUp,
  pathOf,
  saveLookup,
  songFields,
  songRows
} = require('../musixmatch/songs.js');
const { progressBar } = require('../output/progress.js');
const logger = require('../utils/logger.js');

// analyses asked for in a day (musixmatch.perDay); the plan has 2,000, sleeve's lyrics among them
const defaultPerDay = 1500;
// files written between database updates, and failures in a row that stop the run
const updateEvery = 10;
const maxFailures = 4;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

const countOf = (name, value) => {
  if (_.isNil(value)) {
    return Infinity;
  }
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`${name} takes a number of songs, not '${value}'`);
  }
  return Number(value);
};

// the songs matching the terms, with what the library knows of them, the highest rated first
const matchingSongs = async ({ db, terms, config, find }) => {
  const rows = songRows(db);
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const songs = _.compact(
    _.map(await find({ terms, config }), ([file, meta = {}]) => {
      const row = rows.get(path.relative(baseDirectory, file));
      return row
        ? { ...row, ..._.pick(meta, ['artist', 'title']), rating: Number(meta.rating) || 0, meta }
        : null;
    })
  );
  return _.orderBy(songs, 'rating', 'desc');
};

// prints what is known of songs: their fields, and what their lyrics mean
const aboutSongs = (songs, limit) => {
  const known = _.filter(songs, 'status');
  _.each(_.take(known, limit), ({ artist, title, meta, meaning }) => {
    logger.info(`${artist} - ${title}`);
    const fields = _.pickBy(meta, (value, name) => name.startsWith('mx_') && value);
    _.each(fields, (value, name) => logger.info(`  ${name.slice(3).padEnd(10)}  ${value}`));
    if (meaning) {
      logger.info(`  ${meaning}`);
    }
  });
  if (known.length === 0) {
    logger.info('None of these songs was looked up yet, or none matches');
  } else if (known.length > limit) {
    logger.info(`${known.length - limit} more`);
  }
  return { about: _.map(_.take(known, limit), 'path') };
};

/**
 * musixmatch [terms]: looks the library's songs (those matching the terms) up on Musixmatch, the highest
 * rated first, and writes what it says of them to their mx_ fields (musixmatch/songs.js), recorded for musicman
 * undo. Looks up those not looked up before (--refresh: all), at most musixmatch.perDay a day, and goes
 * on from there the next time. --dry-run only counts them; `musixmatch about` prints what is known of songs.
 * Dependencies (tests): client (musixmatchClient), open, find (findSongs), write (updateTags), update
 * (updateDatabase), exists.
 */
const musixmatchCommand = async ({
  options = {},
  config,
  client = musixmatchClient(),
  open = openDb(config),
  find = findSongs,
  write = updateTags,
  update = updateDatabase,
  exists = fs.existsSync
}) => {
  const switches = options.switches || {};
  const limit = countOf('--limit', switches.limit);
  const about = (options.terms || [])[0] === 'about';
  const terms = about ? options.terms.slice(1) : options.terms || [];
  if (about && terms.length === 0) {
    throw new Error(
      'musixmatch about needs search terms, e.g. musicman musixmatch about artist:Low'
    );
  }
  const perDay = _.get(config, 'musixmatch.perDay') || defaultPerDay;
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const db = open();
  const counts = { analysis: 0, track: 0, none: 0, failed: 0 };
  let changed = [];
  const flush = async () => {
    const files = _.filter(changed, file => exists(file));
    changed = [];
    if (files.length > 0) {
      await update(db, { config, files, record: false });
    }
  };
  try {
    const all = await matchingSongs({ db, terms, config, find });
    if (about) {
      return aboutSongs(all, Math.min(limit, 5));
    }
    const waiting = _.filter(
      all,
      song => (switches.refresh || !song.status) && (song.isrc || (song.artist && song.title))
    );
    const songs = _.take(waiting, limit);
    let left = perDay - askedToday(db);
    logger.info(
      `${plural(all.length, 'song')} match, ${waiting.length} to look up; ${Math.max(0, left)} of ${perDay} analyses left today`
    );
    if (switches.dryRun) {
      return { musixmatch: { ...counts, left: waiting.length } };
    }
    const startedAt = new Date();
    let done = 0;
    let failures = 0;
    let stopped = null;
    for (const song of songs) {
      if (left <= 0) {
        stopped = `${perDay} analyses asked for today (musixmatch.perDay), run it again tomorrow to go on`;
        break;
      }
      try {
        const lookup = await lookUp(client, song);
        failures = 0;
        left -= lookup.asked ? 1 : 0;
        // whether it is an instrumental stays as it was given
        const fields = _.omit(
          lookup.track ? songFields(lookup.track, lookup.analysis) : {},
          _.get(song, 'meta.instrumental') ? ['instrumental'] : []
        );
        const relative = pathOf(db, song.id);
        const file = relative && path.join(baseDirectory, relative);
        if (!file || !exists(file)) {
          throw new Error('the file is gone');
        }
        if (!_.isEmpty(fields)) {
          const written = write(
            {
              userDefinedText: _.map(fields, (value, description) => ({ description, value }))
            },
            file
          );
          if (written instanceof Error) {
            throw written;
          }
          changed.push(file);
        }
        saveLookup(db, song.id, lookup);
        counts[lookup.analysis ? 'analysis' : lookup.track ? 'track' : 'none'] += 1;
      } catch (err) {
        if (err.limit) {
          stopped = `${err.message}${err.until ? `, until ${new Date(err.until).toLocaleString()}` : ''}`;
          break;
        }
        if (err.fatal) {
          throw err;
        }
        counts.failed += 1;
        failures += 1;
        logger.warn(`FAILED  ${song.artist} - ${song.title}: ${err.message}`);
        if (failures >= maxFailures) {
          stopped = `${maxFailures} failures in a row, run it again later to go on`;
          process.exitCode = 1;
          break;
        }
      }
      done += 1;
      logger.progress(
        progressBar({ done, total: songs.length, startedAt, label: 'Asking Musixmatch' })
      );
      if (changed.length >= updateEvery) {
        await flush();
      }
    }
    logger.progressDone();
    if (stopped) {
      logger.info(`Stopped: ${stopped}`);
    }
    const remaining = waiting.length - done;
    logger.info(
      `${counts.analysis} with a lyrics analysis, ${counts.track} with the track only, ${counts.none} unknown to Musixmatch${counts.failed ? `, ${counts.failed} failed` : ''}; ${plural(remaining, 'song')} left`
    );
    return { musixmatch: { ...counts, left: remaining } };
  } finally {
    logger.progressDone();
    try {
      await flush();
    } finally {
      db.close();
    }
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'musixmatch',
  // the terms are search terms, not view filters
  ownTerms: true,
  description:
    "Look the library's songs up on Musixmatch: the moods and themes of their lyrics, genre, and popularity, to the mx_ fields",
  usage:
    'musicman musixmatch [field:value | text ...] [--limit N] [--refresh] [--dry-run]\n       musicman musixmatch about field:value | text ...   what is known of songs, and what their lyrics mean',
  switches: ['limit', 'refresh', 'dry-run'],
  switchHelp: {
    limit: 'Look up the first N songs only (the highest rated first)',
    refresh: 'Also look up songs again that were looked up before',
    'dry-run': 'Show how many songs would be looked up, without asking Musixmatch'
  },
  completes: ['filters'],
  wordHelp: {
    about: 'What is known of songs, and what their lyrics mean'
  },
  words: ['about'],
  func: reportErrors(musixmatchCommand),
  run: musixmatchCommand,
  archive: switches => !switches.dryRun,
  defaultTarget,
  targetArgs: false
};
