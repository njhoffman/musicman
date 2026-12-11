const _ = require('lodash');

const { comparable } = require('../youtube/musicbrainz.js');
const { songLayout } = require('../beets/layout.js');

/** The albums the library has, and the artists with a directory of albums. */

const frames = {
  TALB: 'album',
  TPE1: 'artist',
  TPE2: 'albumArtist',
  'TXXX.MusicBrainz Album Artist Id': 'artistId',
  'TXXX.MusicBrainz Release Group Id': 'groupId'
};

// an artist's directory of albums: .../Artists/<artist>/album/<year> - <album>/<track>
const albumDirectory = /(?:^|\/)Artists\/[^/]+\/album\//;

// several artists' albums under one name are no discography
const variousArtists = '89ad4ac3-39f7-470e-963a-56509c546377';

// a name or title for comparing; one of symbols only (a bracketed title, say) as it is
const nameKey = text => comparable(text) || _.toLower(_.trim(text));

const idsOf = value => `${value || ''}`.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || [];
// the id, when there is only one
const idOf = value => (idsOf(value).length === 1 ? idsOf(value)[0] : null);

// every library song with an album: { path, album, artist, artistId, groupId, several, inAlbum }, several when it
// is by several artists together, inAlbum when beets files it
// in an album's folder rather than as a single
const albumSongs = (db, layouts) => {
  const names = _.keys(frames);
  const songs = new Map();
  _.each(
    db
      .prepare(
        `SELECT s.id, s.path, t.frame_id AS frame, t.value FROM songs s JOIN song_tags t ON t.song_id = s.id
         WHERE t.value <> '' AND t.frame_id IN (${_.map(names, () => '?').join(', ')})`
      )
      .all(...names),
    ({ id, path, frame, value }) => {
      if (!songs.has(id)) {
        songs.set(id, { path });
      }
      songs.get(id)[frames[frame]] = value;
    }
  );
  return _.map(
    _.filter([...songs.values()], 'album'),
    ({ path, album, artist, albumArtist, artistId, groupId }) => ({
      path,
      album,
      artist: albumArtist || artist,
      artistId: idOf(artistId),
      groupId: idOf(groupId),
      several: idsOf(artistId).length > 1,
      inAlbum: songLayout(layouts, path) === 'album'
    })
  );
};

const mostCommon = values => _.first(_.maxBy(_.entries(_.countBy(_.compact(values))), 1)) || null;

const artistOf = songs => ({
  name: mostCommon(_.map(songs, 'artist')),
  id: mostCommon(_.map(songs, 'artistId'))
});

// the artists (not several together) with a directory of albums, by name: { name, id }, id (MusicBrainz) null when no tag has it
const albumArtists = songs =>
  _.sortBy(
    _.reject(
      _.map(
        _.values(
          _.groupBy(
            _.filter(
              songs,
              ({ path, artist, several }) => artist && !several && albumDirectory.test(path)
            ),
            ({ artist }) => nameKey(artist)
          )
        ),
        artistOf
      ),
      ({ id, name }) => id === variousArtists || nameKey(name) === 'variousartists'
    ),
    ({ name }) => _.toLower(name)
  );

// the artist of a name as the library has it, or null
const findArtist = (songs, name) => {
  const own = _.filter(songs, ({ artist }) => artist && nameKey(artist) === nameKey(name));
  return own.length > 0 ? artistOf(own) : null;
};

// the songs of albums by an artist { name, id }
const songsBy = (songs, { name, id }) =>
  _.filter(
    songs,
    song => (id && song.artistId === id) || (song.artist && nameKey(song.artist) === nameKey(name))
  );

// a credit without its featured artists: 20syl feat. Oddisee is 20syl
const leadArtist = credit =>
  _.trim(`${credit || ''}`.split(/\s+(?:feat|featt|ft|featuring)\.?\s+/i)[0]);

/**
 * The artists of the singles in the library (songs a beets path rule without $album files) by how many,
 * most first: { name, id, singles, albums }. A single counts for its lead artist: the first MusicBrainz
 * artist id, else the credit without its featured artists. albums is how many albums of the artist
 * the library holds in an album directory (songs from albumSongs). Artists with fewer than min singles
 * are left out.
 */
const singleArtists = (db, layouts, songs, { min = 2 } = {}) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.path, t.frame_id AS frame, t.value FROM songs s JOIN song_tags t ON t.song_id = s.id
       WHERE t.value <> '' AND t.frame_id IN ('TPE1', 'TXXX.MusicBrainz Artist Id')`
    )
    .all();
  const singles = _.filter(
    _.map(_.groupBy(rows, 'id'), tags => ({
      path: tags[0].path,
      name: leadArtist(_.get(_.find(tags, { frame: 'TPE1' }), 'value')),
      id:
        _.first(idsOf(_.get(_.find(tags, { frame: 'TXXX.MusicBrainz Artist Id' }), 'value'))) ||
        null
    })),
    ({ path, name }) => name && songLayout(layouts, path) === 'single'
  );
  // a name stands for the id its other singles have, so an untagged single joins them
  const idOfName = _.mapValues(
    _.groupBy(_.filter(singles, 'id'), ({ name }) => nameKey(name)),
    named => mostCommon(_.map(named, 'id'))
  );
  // the albums held in album directories, by artist id and by name (songsBy, looked up once)
  const held = _.filter(songs, ({ path, album }) => album && albumDirectory.test(path));
  const byId = _.groupBy(_.filter(held, 'artistId'), 'artistId');
  const byName = _.groupBy(_.filter(held, 'artist'), ({ artist }) => nameKey(artist));
  const albumsOf = ({ name, id }) =>
    _.uniq(
      _.map([...((id && byId[id]) || []), ...(byName[nameKey(name)] || [])], ({ album }) =>
        nameKey(album)
      )
    ).length;
  const artists = _.map(
    _.groupBy(singles, ({ id, name }) => id || idOfName[nameKey(name)] || nameKey(name)),
    group => {
      const artist = { name: mostCommon(_.map(group, 'name')), id: mostCommon(_.map(group, 'id')) };
      return {
        ...artist,
        singles: group.length,
        albums: albumsOf(artist)
      };
    }
  );
  return _.orderBy(
    _.reject(
      artists,
      ({ id, name, singles: count }) =>
        count < min || id === variousArtists || nameKey(name) === 'variousartists'
    ),
    ['singles', ({ name }) => _.toLower(name)],
    ['desc', 'asc']
  );
};

module.exports = {
  albumArtists,
  albumSongs,
  findArtist,
  leadArtist,
  nameKey,
  singleArtists,
  songsBy
};
