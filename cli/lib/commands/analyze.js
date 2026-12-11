const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const NodeId3 = require('node-id3');

const {
  analysisFields,
  analysisWrites,
  restyledSongs,
  runAnalysis,
  songsMissingParts,
  songsToAnalyze,
  styleSettings,
  stylesName
} = require('../analyze/essentia.js');
const {
  clearFailure,
  failureLimit,
  recordFailure,
  skippedSongs
} = require('../analyze/failures.js');
const {
  idleReady,
  idleSettings,
  loadAverages,
  lockFile,
  lockHolder,
  onBattery,
  takeLock,
  watchIdle
} = require('../analyze/idle.js');
const {
  changedSuggestions,
  moodSettings,
  moodSongs,
  suggestMoods,
  suggestedName
} = require('../analyze/moods.js');
const { getMeta, setMeta } = require('../db/database.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { compactChanges, defaultChangeDays } = require('../history/changes.js');
const { readTagBuffer } = require('../metadata/tagBuffer.js');
const { updateTags } = require('../metadata/write.js');
const { progressBar } = require('../output/progress.js');
const { confirm: confirmPrompt } = require('../utils/confirm.js');
const logger = require('../utils/logger.js');

// worker processes, unless analyze.workers says otherwise; seconds a worker takes per file (measured
// 2026-11-03: about 13 to 20; styles or moodthemes only, 2026-11-28: about 6), for the estimate
const defaultWorkers = 4;
const secondsPerFile = 16;
const secondsPerStylesFile = 6;
// files written between database updates
const updateEvery = 25;

// the TBPM and TKEY a file has now, which analyze leaves alone
const currentKeyAndTempo = file => {
  try {
    const tag = readTagBuffer(file);
    const raw = tag ? _.get(NodeId3.read(tag), 'raw', {}) : {};
    return { TBPM: raw.TBPM || null, TKEY: raw.TKEY || null };
  } catch {
    return {};
  }
};

/**
 * Whether analyze --idle should work now (idleReady): the load, AC power, the lock, and songs left in
 * the library database. Also decides whether the run is archived, so a timer run that does nothing
 * leaves nothing in musicman logs and undo. Dependencies (tests): load, battery, holder, openDb.
 */
// when analyze --suggest-moods last wrote, kept in meta: the background run suggests again a day after
const suggestedKey = 'analyze.moodsSuggestedAt';
const suggestEvery = 24 * 60 * 60 * 1000;

const suggestionsDue = (db, now = Date.now()) => {
  const at = getMeta(db, suggestedKey);
  return !at || now - Date.parse(at) >= suggestEvery;
};

// when the change log was last compacted, kept in meta: the background run compacts it once a day
const compactedKey = 'history.compactedAt';

/**
 * Compacts the change log (compactChanges, history.changeDays) when a day has passed since the last time:
 * resolves to the entries removed, null when it was not due.
 */
const compactLog = (db, config, now = Date.now()) => {
  const at = getMeta(db, compactedKey);
  if (at && now - Date.parse(at) < suggestEvery) {
    return null;
  }
  const days = _.get(config, 'history.changeDays', defaultChangeDays);
  const removed = compactChanges(db, { days, now: new Date(now) });
  setMeta(db, compactedKey, new Date(now).toISOString());
  if (removed > 0) {
    logger.info(
      `Change log: removed ${removed} entries of filled-in fields older than ${days} days`
    );
  }
  return removed;
};

const idleCheck = (
  config,
  {
    load = loadAverages,
    battery = onBattery,
    holder = () => lockHolder(lockFile()),
    openDb = () => (fs.existsSync(_.get(config, 'db.path') || '') ? openLibrary(config) : null)
  } = {}
) =>
  idleReady({
    settings: idleSettings(config),
    load: load(),
    battery: battery(),
    holder: holder(),
    left: () => {
      const db = openDb();
      if (!db) {
        return 0;
      }
      try {
        return songsToAnalyze(db).length + partsOnly(config, db).length;
      } finally {
        db.close();
      }
    },
    suggestDue: () => {
      const db = openDb();
      if (!db) {
        return false;
      }
      try {
        return suggestionsDue(db);
      } finally {
        db.close();
      }
    }
  });

// the analysed songs that still need their styles or moodthemes (songsMissingParts), of those in
// analyze.fields (not with refresh, which analyses every song in full anyway)
const partsOnly = (config, db, { refresh = false, limit = null } = {}) =>
  refresh
    ? []
    : songsMissingParts(db, {
        fields: _.get(config, 'analyze.fields') || analysisFields,
        limit
      });

const hours = seconds =>
  seconds >= 3600 ? `${(seconds / 3600).toFixed(1)} hours` : `${Math.ceil(seconds / 60)} minutes`;

/**
 * analyze: analyses the library's files with Essentia (tempo, key, danceability, moods), the songs
 * not analysed yet (--refresh: all, --limit N: the first N), after a confirmation (--yes: without).
 * Each file's tags are written as its analysis arrives, so a run stopped with ctrl-c goes on from there
 * next time. Recorded for musicman undo; the database is updated every 25 files and at the end.
 * --idle is the background run (the musicman-analyze timer): it starts only when idleCheck says so, with
 * analyze.idle.workers and no question, and finishes the files in progress and stops once the computer
 * goes on battery or other processes keep it busy (watchIdle). Manual and background runs hold one lock,
 * so they never analyse at the same time.
 * Dependencies (tests): confirm, run (runAnalysis), openDb, currentTags, check (idleCheck), lock
 * (takeLock), watch (watchIdle).
 */
const analyzeCommand = async ({
  options = {},
  config,
  confirm = confirmPrompt,
  run = runAnalysis,
  openDb = () => openLibrary(config),
  currentTags = currentKeyAndTempo,
  check = () => idleCheck(config),
  lock = () => takeLock(lockFile()),
  watch = watchIdle
}) => {
  const switches = _.get(options, 'switches', {});
  const idle = Boolean(switches.idle);
  if (
    idle &&
    (switches.refresh ||
      switches.limit ||
      switches.dryRun ||
      switches.restyle ||
      switches.suggestMoods)
  ) {
    throw new Error(
      'analyze --idle takes no other switches: it analyses the songs left, in the background'
    );
  }
  if (switches.restyle && (switches.refresh || switches.limit || switches.suggestMoods)) {
    throw new Error(
      'analyze --restyle takes only --dry-run and --yes: it picks the styles of every analysed song again'
    );
  }
  if (switches.suggestMoods && (switches.refresh || switches.limit)) {
    throw new Error(
      'analyze --suggest-moods takes only --dry-run and --yes: it suggests moods for every analysed song'
    );
  }
  let left = null;
  if (idle) {
    // the change log is compacted whether or not there is anything to analyse
    let db;
    try {
      db = openDb();
      compactLog(db, config);
    } catch (err) {
      logger.warn(`Change log not compacted: ${err.message}`);
    } finally {
      if (db) {
        db.close();
      }
    }
    const { ready, reason, songs } = check();
    if (!ready) {
      logger.info(`Not analysing now: ${reason}`);
      return { analyze: { songs: 0, written: 0, idle: reason } };
    }
    left = songs;
  }
  let release;
  try {
    release = lock();
  } catch (err) {
    if (idle) {
      logger.info(`Not analysing now: ${err.message}`);
      return { analyze: { songs: 0, written: 0, idle: err.message } };
    }
    throw new Error(
      err.holder
        ? `${err.message}, the background one stops with: systemctl --user stop musicman-analyze`
        : err.message,
      { cause: err }
    );
  }
  try {
    if (switches.restyle) {
      return await restyleSongs({ switches, config, confirm, openDb });
    }
    if (switches.suggestMoods) {
      return await suggestMoodsCommand({ switches, config, confirm, openDb });
    }
    if (!idle) {
      return await analyzeSongs({
        switches,
        idle,
        config,
        confirm,
        run,
        openDb,
        currentTags,
        watch
      });
    }
    // the background run: the songs left, then the mood suggestions again when it analysed any, or
    // when it only ran for them
    const result =
      left === 0
        ? { analyze: { songs: 0, written: 0 } }
        : await analyzeSongs({ switches, idle, config, confirm, run, openDb, currentTags, watch });
    if (left === 0 || result.analyze.written > 0) {
      try {
        const { analyze: suggested } = await suggestMoodsCommand({
          switches: { yes: true },
          config,
          confirm,
          openDb
        });
        result.analyze.suggested = suggested.written;
      } catch (err) {
        logger.warn(`Mood suggestions not written: ${err.message}`);
      }
    }
    return result;
  } finally {
    release();
  }
};

// how often each style is added and taken away by restyled songs: '-Grime 78, +Hip Hop 40, ...'
const styleChanges = changes => {
  const counts = _.countBy(
    _.flatMap(changes, ({ styles, before }) => [
      ..._.map(_.difference(before, styles), name => `-${name}`),
      ..._.map(_.difference(styles, before), name => `+${name}`)
    ])
  );
  return _.map(
    _.orderBy(_.toPairs(counts), [([, count]) => count, ([change]) => change], ['desc', 'asc']),
    ([change, count]) => `${change} ${count}`
  );
};

/**
 * Writes one es_ field to songs ([{ path, values }], values a list written as a comma list, empty
 * clearing it), each file as it comes, the database updated every 25 files and at the end. Recorded for
 * musicman undo with the run. Resolves to { written, failed }.
 */
const writeField = async ({ db, config, name, changes, label }) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const written = [];
  const failed = [];
  let pending = [];
  const flush = async () => {
    const files = pending;
    pending = [];
    if (files.length > 0) {
      await updateDatabase(db, { config, files });
    }
  };
  const startedAt = new Date();
  for (const [index, { path: relative, values }] of changes.entries()) {
    const file = path.join(baseDirectory, relative);
    const write = fs.existsSync(file)
      ? updateTags({ userDefinedText: [{ description: name, value: values.join(',') }] }, file)
      : new Error('file is gone');
    if (write instanceof Error) {
      failed.push({ file: relative, error: write.message });
    } else {
      written.push(relative);
      pending.push(file);
      if (pending.length >= updateEvery) {
        await flush();
      }
    }
    logger.progress(progressBar({ done: index + 1, total: changes.length, startedAt, label }));
  }
  await flush();
  logger.progressDone();
  failed.forEach(({ file, error }) => logger.warn(`FAILED  ${file}: ${error}`));
  return { written, failed };
};

/**
 * analyze --restyle and --suggest-moods: shows how many songs change and what (summary), and after a
 * confirmation (--yes: without; --dry-run: only says so) writes the field to them (writeField).
 */
const rewriteSongs = async ({
  switches,
  config,
  confirm,
  db,
  mode,
  name,
  changes,
  summary,
  label,
  done
}) => {
  logger.info(
    `${changes.length} songs get ${mode === 'restyle' ? 'other styles' : 'other mood suggestions'}${summary.length ? `: ${_.take(summary, 12).join(', ')}${summary.length > 12 ? ', ...' : ''}` : ''}`
  );
  const result = { [mode]: true, songs: changes.length, written: 0, changes: summary };
  if (changes.length === 0 || switches.dryRun) {
    return { analyze: { ...result, dryRun: Boolean(switches.dryRun) } };
  }
  if (!switches.yes && !(await confirm(`Write ${name} to ${changes.length} songs?`))) {
    logger.info('Nothing written');
    return { analyze: result };
  }
  const { written, failed } = await writeField({ db, config, name, changes, label });
  logger.info(`${done} ${written.length} songs${failed.length ? `, ${failed.length} failed` : ''}`);
  return { analyze: { ...result, written: written.length, failed } };
};

/**
 * analyze --restyle: picks the styles of every song with es_style_scores again with the analyze.styles
 * settings (restyledSongs) and writes es_styles to the songs whose styles change, after a confirmation
 * (--yes: without; --dry-run: only says what would change). No analysis: seconds for the whole library.
 * Recorded for musicman undo like an analysis.
 */
const restyleSongs = async ({ switches, config, confirm, openDb }) => {
  const db = openDb();
  try {
    const changes = restyledSongs(db, styleSettings(config));
    return await rewriteSongs({
      switches,
      config,
      confirm,
      db,
      mode: 'restyle',
      name: stylesName,
      changes: _.map(changes, ({ path: songPath, styles }) => ({ path: songPath, values: styles })),
      summary: styleChanges(changes),
      label: 'Restyling',
      done: 'Restyled'
    });
  } finally {
    db.close();
  }
};

// how often each mood suggestion is added and taken away: '+Mellow 2884, +Upbeat 1706, ...'
const suggestionChanges = changes =>
  styleChanges(_.map(changes, ({ suggested, before }) => ({ styles: suggested, before })));

/**
 * analyze --suggest-moods: suggests a mood for every analysed song from the moods given by hand
 * (analyze/moods.js, analyze.moods settings) and writes es_mood_suggested to the songs whose suggestion
 * changes, after a confirmation (--yes: without; --dry-run: only says what would change). The mood
 * field is never written. Recorded for musicman undo; run it again after giving more moods.
 */
const suggestMoodsCommand = async ({ switches, config, confirm, openDb }) => {
  const db = openDb();
  try {
    const settings = moodSettings(config);
    const suggestions = suggestMoods(moodSongs(db, config, settings), settings);
    const changes = changedSuggestions(suggestions);
    const suggested = _.filter(suggestions, ({ suggested: values }) => values.length > 0);
    logger.info(
      `${suggested.length} of ${suggestions.length} analysed songs get a mood suggestion (${_.map(
        _.orderBy(_.toPairs(_.countBy(suggested, ({ suggested: [mood] }) => mood)), [1], ['desc']),
        ([mood, count]) => `${mood} ${count}`
      ).join(', ')})`
    );
    const written = await rewriteSongs({
      switches,
      config,
      confirm,
      db,
      mode: 'suggestMoods',
      name: suggestedName,
      changes: _.map(changes, ({ path: songPath, suggested: values }) => ({
        path: songPath,
        values
      })),
      summary: suggestionChanges(changes),
      label: 'Suggesting moods',
      done: 'Wrote mood suggestions to'
    });
    if (!switches.dryRun) {
      setMeta(db, suggestedKey, new Date().toISOString());
    }
    return written;
  } finally {
    db.close();
  }
};

const analyzeSongs = async ({
  switches,
  idle,
  config,
  confirm,
  run,
  openDb,
  currentTags,
  watch
}) => {
  const fields = _.get(config, 'analyze.fields') || analysisFields;
  const settings = idleSettings(config);
  const workers = idle ? settings.workers : _.get(config, 'analyze.workers') || defaultWorkers;
  const limit = switches.limit ? Number(switches.limit) : null;
  if (switches.limit && !(Number.isInteger(limit) && limit > 0)) {
    throw new Error(`--limit needs a positive number, got '${switches.limit}'`);
  }
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const db = openDb();
  try {
    const refresh = Boolean(switches.refresh);
    const full = songsToAnalyze(db, { refresh, limit });
    // --limit counts both: the songs to analyse in full first, then those for some parts
    const left = limit ? limit - full.length : null;
    const partial = left === 0 ? [] : partsOnly(config, db, { refresh, limit: left });
    const songs = full.concat(_.map(partial, 'path'));
    // songs that failed failureLimit times are not tried again until their file changes or --refresh
    const skipped = refresh ? [] : skippedSongs(db);
    if (skipped.length > 0) {
      logger.info(
        `${skipped.length} songs left out after ${failureLimit} failed analyses (analyze --refresh tries ` +
          `them again): ${_.map(_.take(skipped, 3), 'path').join(', ')}${skipped.length > 3 ? ', ...' : ''}`
      );
    }
    const estimate = hours(
      (full.length * secondsPerFile + partial.length * secondsPerStylesFile) / Math.max(1, workers)
    );
    const partNames = _.uniq(_.flatMap(partial, 'parts')).join(' and ');
    logger.info(
      `${songs.length} songs to analyse with Essentia${partial.length ? ` (${partial.length} for their ${partNames} only)` : ''}, about ${estimate} with ${workers} workers`
    );
    if (songs.length === 0 || switches.dryRun) {
      return {
        analyze: {
          songs: songs.length,
          written: 0,
          dryRun: Boolean(switches.dryRun),
          skipped: skipped.length
        }
      };
    }
    const question = `Analyse ${songs.length} songs (about ${estimate}) and write ${fields.join(', ')}?`;
    if (!idle && !switches.yes && !(await confirm(question))) {
      logger.info('Analysis cancelled');
      return { analyze: { songs: songs.length, written: 0 } };
    }
    const written = [];
    const failed = [];
    let pending = [];
    let updates = Promise.resolve();
    const flush = () => {
      const files = pending;
      pending = [];
      if (files.length > 0) {
        updates = updates.then(() => updateDatabase(db, { config, files }));
      }
      return updates;
    };
    // a failure is recorded against the file as the database knows it, so a changed file starts again
    const fail = (relative, error) => {
      const count = recordFailure(db, relative, error);
      failed.push({ file: relative, error, ...(count ? { count } : {}) });
    };
    const startedAt = new Date();
    let done = 0;
    let stoppedBy = null;
    const {
      done: finished,
      finish = _.noop,
      active = () => workers
    } = run({
      files: _.map(full, songPath => path.join(baseDirectory, songPath)).concat(
        _.map(partial, ({ path: songPath, parts }) => ({
          file: path.join(baseDirectory, songPath),
          parts
        }))
      ),
      workers,
      onLog: line => logger.logToFile('debug', `essentia: ${line}`),
      onResult: result => {
        done += 1;
        const relative = path.relative(baseDirectory, result.file);
        if (result.error || !fs.existsSync(result.file)) {
          fail(relative, result.error || 'file is gone');
        } else {
          const { custom, standard } = analysisWrites(result, {
            fields,
            current: currentTags(result.file),
            styles: styleSettings(config)
          });
          const write = updateTags(
            {
              userDefinedText: _.map(custom, ({ name, value }) => ({ description: name, value })),
              ...standard
            },
            result.file
          );
          if (write instanceof Error) {
            fail(relative, write.message);
          } else {
            clearFailure(db, relative);
            written.push(relative);
            pending.push(result.file);
            if (pending.length >= updateEvery) {
              flush();
            }
          }
        }
        logger.progress(progressBar({ done, total: songs.length, startedAt, label: 'Analysing' }));
      }
    });
    const unwatch = idle
      ? watch({
          settings,
          workers: active,
          stop: reason => {
            stoppedBy = reason;
            logger.info(`Stopping once the files in progress are done: ${reason}`);
            finish();
          }
        })
      : _.noop;
    await finished;
    unwatch();
    await flush();
    logger.progressDone();
    failed.forEach(({ file, error, count }) =>
      logger.warn(
        `FAILED  ${file}: ${error}${
          count >= failureLimit
            ? ` (failed ${count} times: left out until the file changes or analyze --refresh)`
            : count > 1
              ? ` (failed ${count} times)`
              : ''
        }`
      )
    );
    logger.info(
      `Analysed ${written.length} songs${failed.length ? `, ${failed.length} failed` : ''}` +
        `${written.length + failed.length < songs.length ? `; ${songs.length - written.length - failed.length} left for the next run` : ''}` +
        `${stoppedBy ? ` (stopped: ${stoppedBy})` : ''}`
    );
    return {
      analyze: {
        songs: songs.length,
        written: written.length,
        failed,
        skipped: skipped.length,
        ...(stoppedBy ? { stopped: stoppedBy } : {})
      }
    };
  } finally {
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  compactLog,
  name: 'analyze',
  description:
    'Analyse the library files with Essentia: tempo and key where missing, danceability, mood probabilities, and Discogs styles',
  usage:
    'musicman analyze [--refresh] [--limit N] [--dry-run] [--yes] | --restyle | --suggest-moods [--dry-run] [--yes] | --idle',
  switches: ['refresh', 'limit', 'dry-run', 'yes', 'idle', 'restyle', 'suggest-moods'],
  switchHelp: {
    limit: 'Analyse only the first N songs not analysed yet (a trial)',
    idle: 'The background run (musicman-analyze timer): only when idle on AC power, stopping when busy',
    refresh: 'Analyse every song again, not only the ones not analysed yet',
    restyle:
      'Pick the styles again from the stored scores (analyze.styles: min, relative, max, ignore), without analysing',
    'suggest-moods':
      'Suggest a mood for each analysed song from the moods given by hand, to es_mood_suggested (mood is never written)',
    'dry-run': 'Show how many songs would be analysed and the time estimate, without analysing',
    yes: 'Start without asking first'
  },
  func: analyzeCommand,
  run: analyzeCommand,
  // a background run that will not analyse anything (busy, on battery, nothing left) is not archived
  archive: (switches, config) => (switches.idle ? idleCheck(config).ready : !switches.dryRun),
  idleCheck,
  defaultTarget,
  targetArgs: false,
  terms: false
};
