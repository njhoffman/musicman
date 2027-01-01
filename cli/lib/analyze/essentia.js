const _ = require('lodash');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const { skippedSql } = require('./failures.js');

/**
 * Audio analysis of the library's own files with Essentia (cli/scripts/essentia-analyze.py, run through
 * uv): tempo and key for the songs ReccoBeats left without them, danceability, mood probabilities,
 * Discogs styles, and MTG-Jamendo moods and themes. Essentia's numbers are on scales of their own, so they go to es_<field> tags, never to
 * rb_* ones.
 */
const analyzeScript = path.join(__dirname, '..', '..', 'scripts', 'essentia-analyze.py');

// the fields analyze writes (analyze.fields picks among them); tempo and key fill TBPM and TKEY when empty
const analysisFields = [
  'tempo',
  'key',
  'danceability',
  'mood_happy',
  'mood_sad',
  'mood_relaxed',
  'mood_aggressive',
  'mood_party',
  'styles',
  'moodthemes'
];

const analysisPrefix = 'es_';
const analyzedName = `${analysisPrefix}analyzed_at`;
const analysisName = field => `${analysisPrefix}${field}`;
// the styles field writes the chosen styles (multi value) and the scores they were chosen from
const stylesName = analysisName('styles');
const styleScoresName = analysisName('style_scores');
// the moodthemes field writes the 5 best labels (multi value) and every label's score
const moodthemesName = analysisName('moodthemes');
const moodthemeScoresName = analysisName('moodtheme_scores');
const moodthemeCount = 5;

// the fields taken from the embeddings alone, which a song analysed before them gets alone (about a
// third of the time of a full analysis): the analysis part, and the field whose absence says it is due
const partialParts = [
  { part: 'styles', scores: styleScoresName },
  { part: 'moodthemes', scores: moodthemeScoresName }
];

// half the last place es_style_scores keeps (2 decimals), with room for float error
const roundingMargin = 0.005 + 1e-9;

/**
 * Which Discogs styles a song gets from its scores (the script's [name, score] pairs, best first):
 * at most max of them, each scoring at least min and at least relative times the best score, leaving out
 * the ignored ones (any case) as if they had not scored. The defaults come from a sample of 44 songs
 * (2026-11-28): the scores are low (the best is often under 0.3), so a fixed high threshold leaves most
 * songs without a style. The whole library (2026-12-04) kept them: a higher min takes styles from
 * hundreds of songs and few wrong ones, which are particular styles (ignore) heard at any score.
 * Scores picked again from es_style_scores are rounded: given kept (the song's styles now, a Set), a
 * score within rounding of the cut keeps the decision the analysis made from the exact score.
 */
const defaultStyleSettings = {
  min: 0.12,
  relative: 0.5,
  max: 3,
  ignore: ['Horrorcore', 'Britcore', 'Grime', 'Speedcore']
};
const styleSettings = config => ({
  ...defaultStyleSettings,
  ..._.pick(_.get(config, 'analyze.styles') || {}, ['min', 'relative', 'max', 'ignore'])
});
const pickStyles = (
  allScores,
  { min, relative, max, ignore = [] } = defaultStyleSettings,
  { kept = null } = {}
) => {
  const ignored = new Set(_.map(ignore, name => _.toLower(_.trim(name))));
  const scores = _.reject(allScores, ([name]) => ignored.has(_.toLower(name)));
  const best = _.get(scores, [0, 1], 0);
  const cut = Math.max(min, relative * best);
  // a rounded score this close to the cut may have been on either side of it
  const borderline = score => Math.abs(score - cut) < roundingMargin;
  return _.take(
    _.filter(scores, ([name, score]) =>
      kept && borderline(score) ? kept.has(name) : score >= cut
    ).map(([name]) => name),
    max
  );
};
// the scores as written to es_style_scores: Name=0.43; Other=0.36 (';', since styles are a comma list);
// es_moodtheme_scores keeps 4 places, its scores being often under 0.01
const styleScoresText = (scores, places = 2) =>
  _.map(scores, ([name, score]) => `${name}=${score.toFixed(places)}`).join('; ');

// calls each(name, score) for every item of es_style_scores (or es_moodtheme_scores) that parses, in the
// order written; unsorted, it is several times faster than parseStyleScores over the whole library
const eachStyleScore = (text, each) => {
  for (const item of `${text || ''}`.split(';')) {
    const at = item.lastIndexOf('=');
    const name = item.slice(0, at).trim();
    const score = Number(item.slice(at + 1));
    if (at > 0 && name && Number.isFinite(score)) {
      each(name, score);
    }
  }
};

// es_style_scores (or es_moodtheme_scores) back to [name, score] pairs, best first; items that do not
// parse are left out
const parseStyleScores = text => {
  const scores = [];
  eachStyleScore(text, (name, score) => scores.push([name, score]));
  return _.orderBy(scores, [([, score]) => score], ['desc']);
};

// Essentia names some keys with flats; TKEY gets the sharps ReccoBeats' keys are written with
const sharps = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
const keyName = (key, scale) =>
  key ? `${sharps[key] || key}${scale === 'minor' ? 'm' : ''}` : null;

/**
 * The tag writes for one analysis: { custom: [{ name, value }], standard: { TBPM, TKEY } }. Tempo and
 * key go only into empty frames (current: the file's TBPM and TKEY), the rest into es_<field> with
 * es_analyzed_at stamped at now. Styles write es_styles (pickStyles with styles settings, empty when
 * none is sure enough) and es_style_scores; moodthemes es_moodthemes (the 5 best labels, unfiltered:
 * their scores are on scales of their own per label, so which labels suit a song is left to whatever
 * reads es_moodtheme_scores) and es_moodtheme_scores (all 56). A field the result lacks (a styles only
 * analysis has no tempo or moods) is left as it is.
 */
const analysisWrites = (
  result,
  { fields = analysisFields, current = {}, now = new Date(), styles = defaultStyleSettings } = {}
) => {
  const custom = [];
  const standard = {};
  _.each(fields, field => {
    if (field === 'styles') {
      if (_.isArray(result.styles)) {
        custom.push({ name: stylesName, value: pickStyles(result.styles, styles).join(',') });
        custom.push({ name: styleScoresName, value: styleScoresText(result.styles) });
      }
    } else if (field === 'moodthemes') {
      if (_.isArray(result.moodthemes)) {
        const ranked = parseStyleScores(styleScoresText(result.moodthemes, 4));
        custom.push({
          name: moodthemesName,
          value: _.map(_.take(ranked, moodthemeCount), 0).join(',')
        });
        custom.push({ name: moodthemeScoresName, value: styleScoresText(ranked, 4) });
      }
    } else if (field === 'tempo') {
      if (!current.TBPM && _.isNumber(result.bpm) && result.bpm > 0) {
        standard.TBPM = `${Math.round(result.bpm)}`;
      }
    } else if (field === 'key') {
      const key = keyName(result.key, result.scale);
      if (!current.TKEY && key) {
        standard.TKEY = key;
      }
    } else {
      const value = field.startsWith('mood_')
        ? _.get(result, ['moods', field.slice(5)])
        : result[field];
      if (_.isNumber(value)) {
        custom.push({ name: analysisName(field), value: value.toFixed(2) });
      }
    }
  });
  custom.push({ name: analyzedName, value: now.toISOString().slice(0, 10) });
  return { custom, standard };
};

/**
 * Analyses files with workers processes of the script, each taking files from a shared queue as it
 * finishes one, and calls onResult(result) for each JSON line ({ file, ... } or { file, error }).
 * A worker that dies holding a file (Essentia's decoder segfaults on some broken mp3s, so the script
 * cannot report it) reports that file as { file, error, crashed: true } and is replaced while files are
 * left. Only once the worker said it is ready (its models loaded): one that dies before, e.g. without
 * uv or its models, blames no file and is not replaced, so a broken setup cannot fail every song.
 * Resolves when every worker exits; stop() ends them (their files in progress are left for next time,
 * not failed), finish() lets each worker finish the file it has and then exit, and active() counts the
 * workers left. Dependencies: spawnProcess, command (uv run --script <script>).
 */
// uv exits 128 + N when the python under it dies of signal N (139: SIGSEGV)
const signalOfCode = code =>
  code > 128 ? _.findKey(os.constants.signals, number => number === code - 128) : null;
const crashText = (code, signal) => {
  const name = signal || signalOfCode(code);
  if (name) {
    return `the analysis worker crashed on it (${name}${signal ? '' : `, exit code ${code}`})`;
  }
  return `the analysis worker exited with code ${code} on it`;
};

// a file the worker holds longer than this is given up: the worker is stopped and the file counted as a crash
// (failures.js leaves it out after a few), so a hung worker cannot hold analyze --idle and its lock for ever
const defaultFileTimeoutMs = 15 * 60 * 1000;

const runAnalysis = ({
  files,
  workers = 4,
  onResult,
  onLog = _.noop,
  spawnProcess = spawn,
  command = ['uv', ['run', '--script', analyzeScript]],
  fileTimeoutMs = defaultFileTimeoutMs
}) => {
  const queue = [...files];
  const children = [];
  let running = 0;
  let stopping = false;
  const startWorker = () => {
    const child = spawnProcess(command[0], command[1], { stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    running += 1;
    let ready = false;
    // the file the worker has now, until its result arrives
    let current = null;
    // the time limit of the file it has, from when the models are loaded
    let timer = null;
    let timedOut = false;
    const watch = () => {
      clearTimeout(timer);
      timer =
        ready && current
          ? setTimeout(() => {
              timedOut = true;
              child.kill('SIGKILL');
            }, fileTimeoutMs)
          : null;
    };
    // one file at a time, the next once its result arrives, so a fast worker takes more of them
    // a file is a path (every part) or { file, parts }, sent as path<TAB>part,part
    const feed = () => {
      const file = queue.shift();
      if (file) {
        current = file;
        child.stdin.write(
          _.isString(file) ? `${file}\n` : `${file.file}\t${file.parts.join(',')}\n`
        );
      } else {
        current = null;
        child.stdin.end();
      }
      watch();
    };
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let result;
      try {
        result = JSON.parse(line);
      } catch {
        return;
      }
      if (result.ready) {
        ready = true;
        watch();
        return;
      }
      current = null;
      onResult(result);
      feed();
    });
    readline.createInterface({ input: child.stderr }).on('line', line => onLog(line));
    feed();
    // a worker that fails to start may report error without close, or both: counted down once
    let ended = false;
    const end = () => {
      if (!ended) {
        ended = true;
        running -= 1;
      }
    };
    return new Promise(resolve => {
      child.on('error', err => {
        onLog(`analysis worker: ${err.message}`);
        end();
        resolve();
      });
      child.on('close', (code, signal) => {
        end();
        clearTimeout(timer);
        const held = current;
        current = null;
        if (held && ready && !stopping) {
          const file = _.isString(held) ? held : held.file;
          const error = timedOut
            ? `the analysis worker took over ${Math.round(fileTimeoutMs / 60000)} minutes on it and was stopped`
            : crashText(code, signal);
          onLog(`analysis worker: ${error}: ${file}`);
          onResult({ file, error, crashed: true });
          if (queue.length > 0) {
            startWorker().then(resolve);
            return;
          }
        }
        resolve();
      });
    });
  };
  const done = _.times(Math.min(workers, queue.length), startWorker);
  return {
    done: Promise.all(done),
    stop: () => {
      stopping = true;
      queue.length = 0;
      children.forEach(child => child.kill('SIGTERM'));
    },
    finish: () => {
      queue.length = 0;
    },
    active: () => running
  };
};

/**
 * Library songs to analyse: those without es_analyzed_at, every song with refresh, as paths relative
 * to mpd.baseDirectory, the first limit of them when given. Songs whose file failed too often
 * (failures.js) are left out, except with refresh.
 */
const songsToAnalyze = (db, { refresh = false, limit = null } = {}) => {
  const rows = db
    .prepare(
      `SELECT s.path FROM songs s
       WHERE ? OR (
         NOT EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = ?)
         AND NOT ${skippedSql}
       )
       ORDER BY s.path`
    )
    .all(refresh ? 1 : 0, `TXXX.${analyzedName}`);
  return _.map(limit ? _.take(rows, limit) : rows, 'path');
};

/**
 * Songs analysed before some of the embeddings' fields were (es_analyzed_at without es_style_scores
 * or es_moodtheme_scores), for an analysis of only those, which skips tempo, key, and danceability and
 * takes about a third of the time: [{ path, parts }], parts the missing ones of fields (analyze.fields),
 * by path, without the songs whose file failed too often.
 */
const songsMissingParts = (db, { fields = analysisFields, limit = null } = {}) => {
  const wanted = _.filter(partialParts, ({ part }) => _.includes(fields, part));
  if (wanted.length === 0) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT s.path, ${wanted
        .map(
          (_part, i) =>
            `EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = ?) AS has${i}`
        )
        .join(', ')}
       FROM songs s
       WHERE EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = ?)
         AND NOT ${skippedSql}
       ORDER BY s.path`
    )
    .all(..._.map(wanted, ({ scores }) => `TXXX.${scores}`), `TXXX.${analyzedName}`);
  const missing = _.compact(
    _.map(rows, row => {
      const parts = _.map(
        _.filter(wanted, (_part, i) => !row[`has${i}`]),
        'part'
      );
      return parts.length > 0 ? { path: row.path, parts } : null;
    })
  );
  return limit ? _.take(missing, limit) : missing;
};

/**
 * The songs whose styles change when picked again from their es_style_scores with settings
 * (styleSettings): [{ path, styles, before }], styles in pick order, by path. A score within rounding
 * of the cut keeps the song's current decision (pickStyles kept), so only a settings change moves
 * styles. Takes seconds where analysing again takes hours, so changed styles settings reach the songs
 * analysed before.
 */
const restyledSongs = (db, settings) => {
  const rows = db
    .prepare(
      `SELECT s.path, sc.value AS scores,
         (SELECT group_concat(st.value, ',') FROM song_tags st
          WHERE st.song_id = s.id AND st.frame_id = ?) AS styles
       FROM songs s JOIN song_tags sc ON sc.song_id = s.id AND sc.frame_id = ?
       ORDER BY s.path`
    )
    .all(`TXXX.${stylesName}`, `TXXX.${styleScoresName}`);
  return _.compact(
    _.map(rows, row => {
      // one row a style, or one comma list where the database keeps the frame as written; styles
      // never hold a comma, which separates them in the file
      const before = _.uniq(_.compact(_.map(`${row.styles || ''}`.split(','), _.trim)));
      const styles = pickStyles(parseStyleScores(row.scores), settings, { kept: new Set(before) });
      return _.isEqual(_.sortBy(styles), _.sortBy(before))
        ? null
        : { path: row.path, styles, before };
    })
  );
};

module.exports = {
  analysisFields,
  analysisName,
  analysisWrites,
  analyzeScript,
  analyzedName,
  defaultStyleSettings,
  moodthemeScoresName,
  moodthemesName,
  keyName,
  eachStyleScore,
  parseStyleScores,
  pickStyles,
  restyledSongs,
  runAnalysis,
  songsToAnalyze,
  songsMissingParts,
  styleSettings,
  stylesName
};
