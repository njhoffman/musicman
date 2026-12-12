const _ = require('lodash');

const { versionWords } = require('../check/duplicates.js');

// how far apart (seconds) two releases of one recording may run: another edit or a remaster's silence
const lengthSlack = 10;

// the words of a title or artist, lowercase, without punctuation; a remaster note is no other recording
const words = text =>
  _.deburr(`${text || ''}`)
    .toLowerCase()
    .replace(/\s+-\s+[^-]*remaster[^-]*$/, '')
    .replace(/[([][^)\]]*remaster[^)\]]*[)\]]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// the first artist of a Spotify artists string or an artist tag (A, B / A; B / A feat. B)
const firstArtist = text =>
  words(`${text || ''}`.split(/\s*(?:,|;|\/|&|\bfeat\.?|\bft\.?)\s*/i)[0]);

const songKey = (artist, title) => `${firstArtist(artist)}\t${words(title)}`;

/**
 * A test for Spotify tracks ({ name, artists, album, duration_ms }) that are another release of a song
 * the library has under the same artist and title, within lengthSlack seconds; a track whose name or
 * album carries a version word (live, remix, acoustic...) is another recording and never one.
 */
const librarySongs = db => {
  const byKey = _.groupBy(
    db
      .prepare(
        `SELECT a.value AS artist, t.value AS title, s.duration FROM songs s
         JOIN song_tags a ON a.song_id = s.id AND a.frame_id = 'TPE1'
         JOIN song_tags t ON t.song_id = s.id AND t.frame_id = 'TIT2'
         WHERE s.duration > 0`
      )
      .all(),
    ({ artist, title }) => songKey(artist, title)
  );
  return ({ name, artists, album, duration_ms: ms }) => {
    if (!ms || versionWords.test(`${name || ''}`) || versionWords.test(`${album || ''}`)) {
      return false;
    }
    return _.some(
      byKey[songKey(artists, name)],
      ({ duration }) => Math.abs(duration - ms / 1000) <= lengthSlack
    );
  };
};

module.exports = { firstArtist, librarySongs, songKey, words };
