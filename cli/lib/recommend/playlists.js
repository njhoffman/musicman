const _ = require('lodash');

const { recordSpotify } = require('../history/journal.js');
const { playlistIdOf, findPlaylist, userPlaylists } = require('../spotify/shuffle.js');
const { noteSnapshot, refreshPlaylist } = require('../sync/cache.js');
const { playlistRequest, uri } = require('../sync/push.js');
const { recordChange } = require('../sync/song.js');
const { ignorePlaylistId, playlistTargets } = require('../sync/targets.js');
const {
  kinds,
  noteSong,
  recommendationPlaylists,
  removePlaylist,
  savePlaylist
} = require('./store.js');

/** The Spotify playlists of recommendations: adding and removing them, reading others, and filling musicman's. */

// who makes The Sound of playlists, one for each genre Spotify knows (Every Noise at Once)
const genreOwner = 'thesoundsofspotify';

const unreadable = (err, source) => {
  if (err.status !== 404 && err.status !== 403) {
    return err;
  }
  return new Error(
    `Spotify does not give the playlist ${source}. It keeps its own (radios, Discover Weekly, the mixes) from other programs: in the app, use Add to other playlist to copy its songs into one of yours, and give that one`
  );
};

// a playlist by its URL, URI, id, or the name of one of the user's
const resolvePlaylist = async (client, source) =>
  playlistIdOf(source) || findPlaylist(await userPlaylists(client), source).id;

/** Adds a playlist to those whose songs are recommendations: { id, name, owned }. */
const addPlaylist = async ({ db, client, config, source }) => {
  const id = await resolvePlaylist(client, source);
  const known = _.find(db.prepare('SELECT * FROM recommend_playlists').all(), { id });
  if (known) {
    throw new Error(`${known.name} already is one of recommend's playlists`);
  }
  if ([ignorePlaylistId(config), ..._.map(playlistTargets(config), 'id')].includes(id)) {
    throw new Error('That playlist is kept by sync (sync.playlists or sync.ignorePlaylist)');
  }
  let playlist;
  try {
    playlist = await client.get(`/playlists/${id}?fields=name,owner`);
    await refreshPlaylist(db, client, id);
  } catch (err) {
    throw unreadable(err, source);
  }
  const me = await client.get('/me');
  const owned = _.get(playlist, 'owner.id') === me.id;
  savePlaylist(db, { id, name: playlist.name, kind: kinds.added, owned });
  return { id, name: playlist.name, owned };
};

/** Takes an added playlist out again; the playlist itself stays on Spotify. */
const dropPlaylist = (db, source) => {
  const id = playlistIdOf(source);
  const found = _.filter(
    recommendationPlaylists(db),
    playlist =>
      playlist.kind === kinds.added &&
      (playlist.id === id || _.toLower(playlist.name) === _.toLower(source))
  );
  if (found.length !== 1) {
    throw new Error(
      found.length
        ? `${found.length} of the playlists are named ${source}, give its URL`
        : `${source} is none of the playlists added`
    );
  }
  removePlaylist(db, found[0].id);
  return found[0];
};

const toSong = track => ({
  trackId: track.id,
  artist: _.get(track, 'artists[0].name'),
  title: track.name,
  isrc: _.get(track, 'external_ids.isrc') || null,
  popularity: track.popularity
});

const songsOf = tracks =>
  _.map(
    _.filter(tracks, track => track && track.id && (!track.type || track.type === 'track')),
    toSong
  );

const playlistSongs = async (client, id) =>
  songsOf(
    _.map(
      await client.paginate(`/playlists/${id}/items?limit=100`),
      entry => entry.item || entry.track
    )
  );

/** The songs of a playlist of the user's choice: { name, songs }. */
const sourceSongs = async (client, source) => {
  const id = await resolvePlaylist(client, source);
  try {
    const { name } = await client.get(`/playlists/${id}?fields=name`);
    return { name, songs: await playlistSongs(client, id) };
  } catch (err) {
    throw unreadable(err, source);
  }
};

/** A genre's The Sound of playlist: { name, songs }, the most typical songs first; null when it has none. */
const genreSongs = async (client, genre) => {
  const query = new URLSearchParams({ q: `The Sound of ${genre}`, type: 'playlist', limit: '10' });
  const { playlists } = await client.get(`/search?${query}`);
  const plain = text => _.toLower(text).replace(/[^\p{L}\p{N}]/gu, '');
  const found = _.find(
    _.compact(playlists.items),
    ({ name, owner }) =>
      _.get(owner, 'id') === genreOwner && plain(name) === plain(`The Sound of ${genre}`)
  );
  return found ? { name: found.name, songs: await playlistSongs(client, found.id) } : null;
};

/** The songs Spotify plays next, e.g. of a radio started in the app. */
const queueSongs = async client => {
  const body = await client.get('/me/player/queue');
  return _.uniqBy(songsOf(_.get(body, 'queue')), 'trackId');
};

/**
 * Appends songs ({ trackId, artist, title, isrc, reason }) to musicman's playlist, and notes them, with the
 * source they were found for (sourceId, recommend_sources) when given.
 */
const fillPlaylist = async ({ db, client, playlist, songs, sourceId = null }) => {
  for (const batch of _.chunk(songs, 100)) {
    const ids = _.map(batch, 'trackId');
    const response = await playlistRequest(client, 'POST', playlist.id, ids.map(uri));
    recordSpotify({ target: playlist, action: 'add', trackIds: ids });
    noteSnapshot(db, playlist.id, _.get(response, 'snapshot_id'));
    _.each(batch, song => {
      recordChange(db, {
        targetId: playlist.id,
        trackId: song.trackId,
        action: 'add',
        meta: song,
        synced: false
      });
      noteSong(db, { ...song, status: 'recommended', sourceId });
    });
  }
};

module.exports = {
  addPlaylist,
  dropPlaylist,
  fillPlaylist,
  genreSongs,
  queueSongs,
  songsOf,
  sourceSongs
};
