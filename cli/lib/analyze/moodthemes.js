const _ = require('lodash');

const { eachStyleScore, moodthemeScoresName, parseStyleScores } = require('./essentia.js');

/**
 * New moods from Essentia's MTG-Jamendo mood and theme labels (es_moodtheme_scores, every label's
 * score). The scores are low and on scales of their own per label: love, energetic and melodic are among
 * the 5 best of most songs whatever they sound like (190 songs, 2026-12-04). So a label is notable for a
 * song by how far its score is above the label's mean over the library, in standard deviations (z), and
 * only labels at least minZ above it count. Themes rather than moods (ignore) never count, nor labels
 * the library already uses as moods: those are what analyze --suggest-moods suggests from.
 */

const defaultMoodthemeSettings = {
  count: 2,
  minZ: 1.5,
  // songs with scores needed before a label's mean and spread mean anything
  minSongs: 100,
  ignore: [
    'advertising',
    'background',
    'children',
    'christmas',
    'commercial',
    'corporate',
    'documentary',
    'film',
    'game',
    'holiday',
    'movie',
    'soundtrack',
    'sport',
    'trailer',
    'travel'
  ],
  // labels that say what a tag of the library says in another word: the tag's value
  synonyms: { relaxing: 'Relax' }
};
const moodthemeSettings = config => ({
  ...defaultMoodthemeSettings,
  ..._.pick(_.get(config, 'analyze.moodthemes') || {}, [
    'count',
    'minZ',
    'minSongs',
    'ignore',
    'synonyms'
  ])
});

/**
 * Each label's mean and standard deviation over the songs with es_moodtheme_scores:
 * { songs, labels: { [label]: { mean, std } } }, or null with fewer than minSongs such songs.
 */
const labelStats = (db, { minSongs = defaultMoodthemeSettings.minSongs } = {}) => {
  const rows = db
    .prepare('SELECT value FROM song_tags WHERE frame_id = ?')
    .all(`TXXX.${moodthemeScoresName}`);
  if (rows.length < minSongs) {
    return null;
  }
  // a Map: as an object's keys, the labels cut from the text cost most of the time
  const sums = new Map();
  _.each(rows, ({ value }) => {
    eachStyleScore(value, (label, score) => {
      let sum = sums.get(label);
      if (!sum) {
        sum = { n: 0, total: 0, squares: 0 };
        sums.set(label, sum);
      }
      sum.n += 1;
      sum.total += score;
      sum.squares += score * score;
    });
  });
  const labels = _.mapValues(Object.fromEntries(sums), ({ n, total, squares }) => {
    const mean = total / n;
    return { mean, std: Math.sqrt(Math.max(0, squares / n - mean * mean)) };
  });
  return { songs: rows.length, labels };
};

// a label as a mood value, spelled the way the library's moods are: Melancholic
const moodName = label => _.upperFirst(_.trim(label));

/**
 * The labels notable for a song (its es_moodtheme_scores text) as mood values, most notable first: at
 * most count of them, each at least minZ standard deviations above the label's library mean (stats,
 * labelStats), leaving out the ignored themes and exclude (the moods to leave out, any case). None
 * without stats.
 */
const notableMoods = (scoresText, stats, settings = defaultMoodthemeSettings, exclude = []) => {
  if (!stats || !scoresText) {
    return [];
  }
  const { count, minZ, ignore = [] } = { ...defaultMoodthemeSettings, ...settings };
  const left = new Set([..._.map(ignore, _.toLower), ..._.map(exclude, _.toLower)]);
  const scored = _.compact(
    _.map(parseStyleScores(scoresText), ([label, score]) => {
      const stat = stats.labels[label];
      if (!stat || !(stat.std > 0) || left.has(_.toLower(label))) {
        return null;
      }
      const z = (score - stat.mean) / stat.std;
      return z >= minZ ? { label, z } : null;
    })
  );
  return _.map(_.take(_.orderBy(scored, ['z', 'label'], ['desc', 'asc']), count), ({ label }) =>
    moodName(label)
  );
};

/**
 * The moods Musixmatch gives a song's lyrics (mx_moods) as mood values: at most count of them, the ones the
 * fewest songs have first (counts, songs by lower case mood), since the common ones (reflection: most songs)
 * say little; without the ignored and excluded ones (any case).
 */
const lyricsMoods = (moods, counts, settings = defaultMoodthemeSettings, exclude = []) => {
  const { count, ignore = [] } = { ...defaultMoodthemeSettings, ...settings };
  const left = new Set([..._.map(ignore, _.toLower), ..._.map(exclude, _.toLower)]);
  const usable = _.reject(moods, mood => left.has(_.toLower(mood)));
  return _.map(
    _.take(
      _.sortBy(usable, mood => counts[_.toLower(mood)] || 0),
      count
    ),
    moodName
  );
};

module.exports = {
  defaultMoodthemeSettings,
  labelStats,
  lyricsMoods,
  moodName,
  moodthemeSettings,
  notableMoods
};
