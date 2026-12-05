const _ = require('lodash');

/**
 * Mood suggestions from Essentia's numbers, learnt from the moods given by hand: a song's 15 nearest
 * songs with a mood (by es_mood_happy, sad, relaxed, aggressive, party and es_danceability) vote, and
 * the mood most of them have is suggested when enough of them agree. Measured on the library on
 * 2026-12-04 by suggesting each tagged song's mood from the others: at 70% of the votes, 72% of the
 * songs got a suggestion and 91% of those were one of the song's moods. The suggestions go to
 * es_mood_suggested only; the mood field stays the user's.
 *
 * The voters are the songs of the same genre (the grouping's part before the dot, AlternativeMetal of
 * AlternativeMetal.Artists) when it has at least neighbours of them, else all: Essentia scores most
 * rap as calm as folk, and two thirds of the hand-given moods were Mellow, so across genres metal
 * and rap songs were suggested Mellow from downbeat and folk songs (2026-12-04: 67 untagged
 * AlternativeMetal songs; by genre none, 41 Hardcore, with the same 90% right on the tagged songs).
 */

const suggestedName = 'es_mood_suggested';

// the numbers a song is placed by; danceability runs from 0 to about 3, so it is scaled to the others
const featureFields = [
  ['es_mood_happy', 1],
  ['es_mood_sad', 1],
  ['es_mood_relaxed', 1],
  ['es_mood_aggressive', 1],
  ['es_mood_party', 1],
  ['es_danceability', 3]
];

const defaultMoodSettings = {
  field: 'mood',
  neighbours: 15,
  minVotes: 0.7,
  minSongs: 40,
  byGenre: true
};
const moodSettings = config => ({
  ...defaultMoodSettings,
  ..._.pick(_.get(config, 'analyze.moods') || {}, [
    'field',
    'neighbours',
    'minVotes',
    'minSongs',
    'byGenre'
  ])
});

// the frame id of a field name (config.tags), e.g. mood: TXXX.Mood
const frameOf = (config, name) => {
  const tag = _.find(_.get(config, 'tags') || [], { name });
  return tag ? tag.id : `TXXX.${name}`;
};

// the genre of a grouping value: its part before the dot (Downbeat of Downbeat.Singles), '' for none
const genreOf = grouping => _.trim(`${grouping || ''}`.split(',')[0].split('.')[0]);

// a multi value field's values, as stored in one row a value or one comma list
const valuesOf = text => _.uniq(_.compact(_.map(`${text || ''}`.split(','), _.trim)));

/**
 * The songs to suggest moods for and to learn from: [{ path, features, moods, suggested, genre }] for
 * every song with all of Essentia's numbers, by path; moods (the field's values) and suggested
 * (es_mood_suggested) as lists, genre from the grouping (genreOf).
 */
const moodSongs = (db, config, { field }) => {
  const moodFrame = frameOf(config, field);
  const groupingFrame = frameOf(config, 'grouping');
  const frames = [..._.map(featureFields, ([name]) => `TXXX.${name}`), moodFrame, groupingFrame];
  const rows = db
    .prepare(
      `SELECT s.path, t.frame_id, group_concat(t.value, ',') AS value
       FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE t.frame_id IN (${frames.map(() => '?').join(', ')}, ?)
       GROUP BY s.id, t.frame_id`
    )
    .all(...frames, `TXXX.${suggestedName}`);
  const songs = _.map(_.groupBy(rows, 'path'), (group, songPath) => {
    const byFrame = _.fromPairs(_.map(group, ({ frame_id: frame, value }) => [frame, value]));
    const features = _.map(
      featureFields,
      ([name, scale]) => Number(byFrame[`TXXX.${name}`]) / scale
    );
    return {
      path: songPath,
      features: _.every(features, Number.isFinite) ? features : null,
      moods: _.sortBy(valuesOf(byFrame[moodFrame])),
      suggested: valuesOf(byFrame[`TXXX.${suggestedName}`]),
      genre: genreOf(byFrame[groupingFrame])
    };
  });
  return _.sortBy(_.filter(songs, 'features'), 'path');
};

// squared distance between two songs' numbers (the order of distances is all the vote needs)
const distance = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += (a[i] - b[i]) ** 2;
  }
  return sum;
};

// the k teachers nearest a song, not the song itself, nearest first: kept in a small sorted list
const nearestTeachers = (song, teachers, k) => {
  const near = [];
  for (const teacher of teachers) {
    if (teacher !== song) {
      const at = distance(song.features, teacher.features);
      if (near.length < k || at < near[near.length - 1].at) {
        let i = near.length;
        while (i > 0 && near[i - 1].at > at) {
          i -= 1;
        }
        near.splice(i, 0, { teacher, at });
        if (near.length > k) {
          near.pop();
        }
      }
    }
  }
  return near;
};

/**
 * The mood suggested for each song (moodSongs): [{ path, moods, suggested, before }], suggested the mood
 * most of its neighbours (settings.neighbours, the nearest songs with a mood, not the song itself) have
 * when at least minVotes of them have it, else none. Only moods at least minSongs songs have are
 * suggested, so a mood given a few times is never guessed from too few examples. With byGenre the
 * neighbours are the song's genre's when it has at least neighbours songs with a mood (the song itself
 * aside), else the whole library's.
 */
const suggestMoods = (songs, { neighbours, minVotes, minSongs, byGenre = true }) => {
  const counts = _.countBy(_.flatMap(songs, 'moods'));
  const learnt = new Set(_.filter(_.keys(counts), mood => counts[mood] >= minSongs));
  const teachers = _.filter(songs, song => _.some(song.moods, mood => learnt.has(mood)));
  const byGenreTeachers = _.groupBy(teachers, 'genre');
  const teachersOf = song => {
    const same = song.genre ? byGenreTeachers[song.genre] || [] : [];
    const others = same.length - (_.includes(same, song) ? 1 : 0);
    return byGenre && others >= neighbours ? same : teachers;
  };
  return _.map(songs, song => {
    const nearest = nearestTeachers(song, teachersOf(song), neighbours);
    const votes = _.countBy(
      _.flatMap(nearest, ({ teacher }) => _.filter(teacher.moods, mood => learnt.has(mood)))
    );
    const [best, count] = _.head(
      _.orderBy(_.toPairs(votes), [([, n]) => n, ([mood]) => mood], ['desc', 'asc'])
    ) || [null, 0];
    const suggested =
      best && nearest.length > 0 && count / nearest.length >= minVotes ? [best] : [];
    return { path: song.path, moods: song.moods, suggested, before: song.suggested };
  });
};

// the songs whose es_mood_suggested changes (suggestMoods), by path
const changedSuggestions = suggestions =>
  _.filter(
    suggestions,
    ({ suggested, before }) => !_.isEqual(_.sortBy(suggested), _.sortBy(before))
  );

module.exports = {
  changedSuggestions,
  defaultMoodSettings,
  featureFields,
  genreOf,
  moodSettings,
  moodSongs,
  suggestMoods,
  suggestedName
};
