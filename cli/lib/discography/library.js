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

module.exports = { albumArtists, albumSongs, findArtist, nameKey, songsBy };
