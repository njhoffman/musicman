const _ = require('lodash');
const path = require('path');

const { nameKey } = require('./store.js');

/** The library's artists, from the songs' tags: each song counts for its first (main) artist. */

const frames = {
  TPE1: 'artist',
  'TXXX.MusicBrainz Artist Id': 'mbid',
  'TXXX.sp_artist_id': 'spotifyId',
  'TXXX.sp_artist': 'spotifyName'
};

const uuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;

// the first of several artists: "A feat. B", "A / B", "A; B" give A. Commas and "&" stay: they are part
// of names (Earth, Wind & Fire), and the ids group the songs of collaborations anyway
const firstName = name =>
  _.trim(`${name || ''}`.split(/\s*[/;]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0]);

// several Spotify ids are kept as id/id
const firstSpotifyId = value => _.trim(`${value || ''}`.split('/')[0]) || null;

const firstMbid = value => {
  const [id] = `${value || ''}`.match(uuid) || [];
  return id || null;
};

// an artist's folder of albums: .../Artists/<artist>/...
const artistFolder = /^(.*?(?:^|\/)Artists\/[^/]+)\//;

const mostCommon = values => _.first(_.maxBy(_.entries(_.countBy(_.compact(values))), 1)) || null;

/**
 * Every artist of the library: [{ name, mbid, spotifyId, songs, songIds, folders }], the songs grouped by MusicBrainz
 * id, else Spotify id, else name; folders the artist's folders of albums (relative paths), where its own
 * pictures (artist.jpg, fanart.jpg, extrafanart/) are looked for. Songs with neither id nor artist name are left
 * out.
 */
const artistGroups = db => {
  const names = _.keys(frames);
  const songs = new Map();
  _.each(
    db
      .prepare(
        `SELECT s.id, s.path, t.frame_id AS frame, t.value FROM songs s JOIN song_tags t ON t.song_id = s.id
         WHERE t.value <> '' AND t.frame_id IN (${_.map(names, () => '?').join(', ')})`
      )
      .all(...names),
    ({ id, path: file, frame, value }) => {
      if (!songs.has(id)) {
        songs.set(id, { id, path: file });
      }
      songs.get(id)[frames[frame]] = value;
    }
  );
  const entries = _.compact(
    _.map([...songs.values()], song => {
      // sp_artist joins Spotify's artists with ", "
      const name = firstName(song.artist) || _.trim(`${song.spotifyName || ''}`.split(', ')[0]);
      const mbid = firstMbid(song.mbid);
      const spotifyId = firstSpotifyId(song.spotifyId);
      if (!name) {
        return null;
      }
      const [, folder = null] = artistFolder.exec(song.path) || [];
      return { id: song.id, name, mbid, spotifyId, folder };
    })
  );
  // an artist is known by any of its ids or its name: songs sharing one belong together, also through a song
  // that has the ids of two groups met before (union-find over the keys)
  const parent = new Map();
  const root = key => {
    let at = key;
    while (parent.get(at) !== at) {
      at = parent.get(at);
    }
    parent.set(key, at);
    return at;
  };
  const keysOf = entry =>
    _.compact([
      entry.mbid && `mb:${entry.mbid}`,
      entry.spotifyId && `sp:${entry.spotifyId}`,
      !entry.mbid && !entry.spotifyId && `name:${nameKey(entry.name)}`
    ]);
  _.each(entries, entry => {
    const keys = keysOf(entry);
    _.each(keys, key => {
      if (!parent.has(key)) {
        parent.set(key, key);
      }
    });
    _.each(_.tail(keys), key => parent.set(root(key), root(keys[0])));
  });
  const groups = _.values(_.groupBy(entries, entry => root(keysOf(entry)[0])));
  return _.sortBy(
    _.map(groups, group => ({
      name: mostCommon(_.map(group, 'name')),
      mbid: mostCommon(_.map(group, 'mbid')),
      spotifyId: mostCommon(_.map(group, 'spotifyId')),
      songs: group.length,
      songIds: _.map(group, 'id'),
      folders: _.uniq(_.compact(_.map(group, 'folder'))).sort()
    })),
    ({ name }) => nameKey(name)
  );
};

// artistGroups without the ids of the songs
const libraryArtists = db => _.map(artistGroups(db), artist => _.omit(artist, 'songIds'));

// an artist's folders of albums, absolute
const artistFolders = (artist, baseDirectory) =>
  _.map(artist.folders, folder => path.join(baseDirectory, folder));

module.exports = {
  artistFolders,
  artistGroups,
  firstMbid,
  firstName,
  firstSpotifyId,
  libraryArtists
};
