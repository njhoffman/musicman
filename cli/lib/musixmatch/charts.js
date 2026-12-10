const _ = require('lodash');

const { normalIsrc, songKeys } = require('./songs.js');
const { artistNames } = require('../youtube/videos.js');

/** Musixmatch's charts, and which of their songs and artists the library has. */

// the most entries Musixmatch gives at once
const mostEntries = 100;

const valuesOf = (db, frames) =>
  db
    .prepare(
      `SELECT s.id, s.path, s.rating, t.frame_id AS frame, t.value FROM songs s
       JOIN song_tags t ON t.song_id = s.id
       WHERE t.frame_id IN (${_.map(frames, () => '?').join(', ')}) AND t.value <> ''`
    )
    .all(...frames);

// what finds the library's song of a chart entry: by ISRC, else by artist and title, the best rated copy
const songFinder = db => {
  const songs = new Map();
  const add = (key, song) => {
    const known = songs.get(key);
    if (!known || (song.rating || 0) > (known.rating || 0)) {
      songs.set(key, song);
    }
  };
  _.each(valuesOf(db, ['TSRC', 'TXXX.sp_isrc']), ({ value, ...song }) =>
    add(normalIsrc(value), song)
  );
  _.each(_.groupBy(valuesOf(db, ['TPE1', 'TIT2']), 'id'), rows => {
    const value = frame => _.get(_.find(rows, { frame }), 'value');
    _.each(songKeys({ artist: value('TPE1'), title: value('TIT2') }), key => add(key, rows[0]));
  });
  return ({ isrcs, artist, title }) => {
    const key = _.find([...isrcs, ...songKeys({ artist, title })], name => songs.has(name));
    return key ? _.pick(songs.get(key), ['path', 'rating']) : null;
  };
};

/**
 * The top tracks of a country: [{ rank, artist, title, spotifyId, song }], song being the library's
 * { path, rating } of it, or null.
 */
const chartTracks = async ({ client, db, country, limit }) => {
  const body = await client.call('chart.tracks.get', {
    chart_name: 'top',
    country,
    page_size: limit
  });
  const find = songFinder(db);
  return _.map(_.get(body, 'track_list'), ({ track }, i) => {
    const entry = { artist: track.artist_name, title: track.track_name };
    const isrcs = _.compact(
      _.map(_.flattenDeep([track.track_isrc, track.commontrack_isrcs]), normalIsrc)
    );
    return {
      rank: i + 1,
      ...entry,
      spotifyId: /^[A-Za-z0-9]{22}$/.test(track.track_spotify_id || '')
        ? track.track_spotify_id
        : null,
      song: find({ ...entry, isrcs })
    };
  });
};

// the top artists of a country: [{ rank, artist, songs }], songs being how many of theirs the library has
const chartArtists = async ({ client, db, country, limit }) => {
  const body = await client.call('chart.artists.get', { country, page_size: limit });
  const counts = _.countBy(_.flatMap(valuesOf(db, ['TPE1']), ({ value }) => artistNames(value)));
  return _.map(_.get(body, 'artist_list'), ({ artist }, i) => ({
    rank: i + 1,
    artist: artist.artist_name,
    songs: counts[artistNames(artist.artist_name)[0]] || 0
  }));
};

module.exports = { chartArtists, chartTracks, mostEntries };
