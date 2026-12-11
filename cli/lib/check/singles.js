const _ = require('lodash');

const { singlesAlbums } = require('../beets/layout.js');

/**
 * Singles whose album is a collection name off the <Genre> Singles scheme: a song filed under a
 * *.Singles grouping is named after the genre folder of its beets path rule (singlesAlbums), so its
 * album reads 'Downbeat & Chillout Singles'. Only collection names are renamed: none, Unsorted Singles,
 * Handpicked ..., another ... Singles, or a genre folder's name; a single that keeps the title of the
 * album it came from is left alone.
 */

const frameOf = (config, name, fallback) =>
  _.get(_.find(_.get(config, 'library.tags', []), { name }), 'id', fallback);

// whether an album names a collection of singles rather than a release
const collectionName = (album, genres) =>
  !album || /^handpicked\s/i.test(album) || / Singles$/.test(album) || genres.has(album);

const singles = ({ db, config, beets }) => {
  const albums = singlesAlbums(beets);
  if (_.isEmpty(albums)) {
    return [];
  }
  const genres = new Set(_.map(_.values(albums), album => album.replace(/ Singles$/, '')));
  const grouping = frameOf(config, 'grouping', 'TIT1');
  const album = frameOf(config, 'album', 'TALB');
  const rows = db
    .prepare(
      `SELECT songs.path, g.value AS grouping, a.value AS album FROM song_tags g
       JOIN check_scope s ON s.id = g.song_id JOIN songs ON songs.id = g.song_id
       LEFT JOIN song_tags a ON a.song_id = g.song_id AND a.frame_id = ?
       WHERE g.frame_id = ? ORDER BY songs.path`
    )
    .all(album, grouping);
  return _.compact(
    _.map(_.groupBy(rows, 'path'), (songRows, file) => {
      const expected = _.uniq(
        _.compact(
          _.flatMap(songRows, row => _.map(`${row.grouping}`.split(/\s+/), value => albums[value]))
        )
      );
      const current = _.get(_.find(songRows, 'album'), 'album') || '';
      // a song filed under two singles groupings is for the exclusive check, not this one
      if (expected.length !== 1 || current === expected[0] || !collectionName(current, genres)) {
        return null;
      }
      return {
        file,
        detail: `album ${current ? `'${current}'` : 'missing'}, should be '${expected[0]}'`,
        album: expected[0]
      };
    })
  );
};

module.exports = { collectionName, singles };
