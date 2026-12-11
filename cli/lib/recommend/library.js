const _ = require('lodash');

const { isrcsOf, songKeys } = require('../musixmatch/songs.js');
const { trackIdName } = require('../spotify/fields.js');
const { artistNames } = require('../youtube/videos.js');

/** The library's songs as recommend needs them, and which songs are known already. */

const frames = {
  TPE1: 'artist',
  TPE2: 'albumArtist',
  TIT2: 'title',
  TSRC: 'isrc',
  'TXXX.sp_isrc': 'spotifyIsrc',
  [`TXXX.${trackIdName}`]: 'trackId',
  'TXXX.sp_genres': 'genres',
  'TXXX.MusicBrainz Artist Id': 'artistMbid',
  UFID: 'mbid'
};

// the MusicBrainz recording id in a UFID frame, as the database has it (songs.mb_track_id is the one of the
// track on its release); null in another one
const recordingId = value => {
  try {
    const { ownerIdentifier, identifier } = JSON.parse(value);
    const id = Buffer.from(identifier.data).toString();
    return /musicbrainz/.test(ownerIdentifier) && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  } catch {
    return null;
  }
};

// every library song: { path, rating, mbid, artistMbid, artist, title, trackId, isrcs, genres }
const librarySongs = db => {
  const songs = new Map(
    _.map(db.prepare('SELECT id, path, rating FROM songs').all(), ({ id, ...song }) => [id, song])
  );
  const names = _.keys(frames);
  const rows = db
    .prepare(
      `SELECT song_id, frame_id, value FROM song_tags
       WHERE value <> '' AND frame_id IN (${_.map(names, () => '?').join(', ')})`
    )
    .all(...names);
  _.each(rows, ({ song_id: id, frame_id: frame, value }) => {
    const song = songs.get(id);
    if (song) {
      const field = frames[frame];
      // each genre has a row of its own
      if (field === 'genres') {
        song.genres = _.compact([song.genres, value]).join(';');
      } else if (field === 'mbid') {
        song.mbid = recordingId(value) || song.mbid;
      } else if (field === 'artistMbid') {
        // the first of several artists
        song.artistMbid = _.get(/[0-9a-f-]{36}/.exec(value), 0);
      } else {
        song[field] = value;
      }
    }
  });
  return _.map([...songs.values()], song => ({
    ...song,
    isrcs: isrcsOf(`${song.isrc || ''};${song.spotifyIsrc || ''}`),
    genres: _.uniq(_.compact(_.map(`${song.genres || ''}`.split(/[,;]/), _.trim)))
  }));
};

/**
 * Tells the songs recommend leaves out: those in the library, those in any Spotify playlist musicman keeps a copy
 * of (Liked Songs, the ignored ones and the playlists with recommendations among them), and those recommended
 * before. { song({ artist, title, trackId, isrc }), artist(name) } answer whether one is known.
 */
const knownSongs = (db, songs = librarySongs(db)) => {
  const ids = new Set();
  const isrcs = new Set();
  const keys = new Set();
  const add = ({ artist, title, trackId, isrc }) => {
    if (trackId) {
      ids.add(trackId);
    }
    _.each(isrcsOf(isrc), code => isrcs.add(code));
    _.each(songKeys({ artist, title }), key => keys.add(key));
  };
  _.each(songs, song => add({ ...song, isrc: song.isrcs.join(';') }));
  _.each(
    db
      .prepare(
        `SELECT track_id AS trackId, artists AS artist, name AS title, isrc FROM spotify_playlist_tracks
         UNION ALL SELECT track_id, artist, title, isrc FROM recommendations`
      )
      .all(),
    add
  );
  const artists = new Set(
    _.flatMap(songs, ({ artist, albumArtist }) => [
      ...artistNames(artist),
      ...artistNames(albumArtist)
    ])
  );
  return {
    song: ({ artist, title, trackId = null, isrc = null }) =>
      ids.has(trackId) ||
      _.some(isrcsOf(isrc), code => isrcs.has(code)) ||
      _.some(songKeys({ artist, title }), key => keys.has(key)),
    artist: name => _.some(artistNames(name), key => artists.has(key))
  };
};

module.exports = { knownSongs, librarySongs };
