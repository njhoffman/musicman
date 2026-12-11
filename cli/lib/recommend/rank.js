const _ = require('lodash');

const { songKeys } = require('../musixmatch/songs.js');
const { artistNames } = require('../youtube/videos.js');

/** Which of the similar songs to recommend. */

// songs of one artist in one go
const perArtist = 2;
// how much more a song counts for each further source that names it
const sourceBonus = 0.25;
// how much the most popular songs are marked down (popularity 100: by this much)
const popularityCost = 0.6;
// what a seed still counts for after a song like it was picked, so every seed gets its share
const seedFatigue = 0.8;

/**
 * What the sources said ([{ source, weight, seed, songs }]) by song: [{ artist, title, trackId, isrc, popularity,
 * sources, support }], support what each seed gives it as [{ seed, score }]. A seed's rating weighs its songs.
 */
const combine = found => {
  const songs = new Map();
  _.each(found, ({ source, weight, seed, songs: named }) => {
    const seedWeight = (Number(seed.rating) || 3.5) / 5;
    // a source can name a song of one seed several times (its releases); the best one counts
    const best = new Map();
    _.each(named, song => {
      const [key] = songKeys(song);
      if (key && (!best.has(key) || best.get(key).score < song.score)) {
        best.set(key, song);
      }
    });
    best.forEach((song, key) => {
      const entry = songs.get(key) || {
        ..._.pick(song, ['artist', 'title', 'trackId', 'isrc', 'popularity']),
        sources: [],
        support: []
      };
      songs.set(key, entry);
      entry.sources = _.union(entry.sources, [source]);
      const given = _.find(entry.support, other => other.seed === seed);
      const score = weight * seedWeight * song.score;
      if (given) {
        given.score += score;
      } else {
        entry.support.push({ seed, score });
      }
    });
  });
  return _.filter([...songs.values()], ({ support }) => _.sumBy(support, 'score') > 0);
};

/**
 * The best count songs of combine's, best first, at most perArtist of one artist. After each pick the seeds
 * behind it count for less, so a mixed set of seeds gets a mixed set of songs.
 */
const pickSongs = (songs, count, { most = perArtist } = {}) => {
  const fatigue = new Map();
  const taken = {};
  const picked = [];
  const left = new Set(songs);
  const worth = ({ support, sources, popularity }) =>
    _.sumBy(support, ({ seed, score }) => score * (fatigue.get(seed) || 1)) *
    (1 + sourceBonus * (sources.length - 1)) *
    (1 - popularityCost * ((popularity || 0) / 100) ** 2);
  while (picked.length < count && left.size > 0) {
    const song = _.maxBy([...left], worth);
    left.delete(song);
    const [name] = artistNames(song.artist).slice(-1);
    if ((taken[name] || 0) < most) {
      taken[name] = (taken[name] || 0) + 1;
      picked.push(song);
      _.each(song.support, ({ seed }) => fatigue.set(seed, (fatigue.get(seed) || 1) * seedFatigue));
    }
  }
  return picked;
};

// why a song is recommended, in a few words
const reasonOf = ({ support, sources }) => {
  const by = sources.join(' and ');
  const songs = _.filter(_.orderBy(support, 'score', 'desc'), 'seed.title');
  if (songs.length === 0) {
    return by;
  }
  const { seed } = songs[0];
  const others = songs.length - 1;
  return `like ${seed.artist} - ${seed.title}${others ? ` and ${others} more` : ''} (${by})`;
};

module.exports = { combine, pickSongs, reasonOf };
