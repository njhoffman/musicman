const _ = require('lodash');

const { excludedTracks } = require('../db/exclusions.js');
const { rejectedTracks, spotifyIdFrame } = require('./match.js');
const { ignoredTracks } = require('./targets.js');

/**
 * Other releases of a library song: Spotify lists one recording under several track ids (the album, the
 * deluxe edition, a compilation), all with the recording's ISRC. A track with the ISRC of a library song
 * stands for that song, so sync does not pull it and the player lookups find the song while it plays.
 */

// frame holding a song's Spotify ISRC: the spotify.fields entry for track.external_ids.isrc
const isrcFrame = config =>
  `TXXX.${_.get(
    _.find(_.get(config, 'spotify.fields', []), { path: 'track.external_ids.isrc' }),
    'name',
    'sp_isrc'
  )}`;

// library track id of every ISRC the library's songs have, the lowest when songs of one recording are
// linked to different tracks
const isrcTracks = (db, config) => {
  const rows = db
    .prepare(
      `SELECT i.value AS isrc, t.value AS track_id FROM song_tags i
       JOIN song_tags t ON t.song_id = i.song_id AND t.frame_id = ?
       WHERE i.frame_id = ? AND i.value != ''`
    )
    .all(spotifyIdFrame, isrcFrame(config));
  return new Map(
    _.map(_.groupBy(rows, 'isrc'), (group, isrc) => [isrc, _.min(_.map(group, 'track_id'))])
  );
};

/**
 * The library track id a Spotify track that no song is linked to stands for: the one isrcTracks gives
 * for the ISRC the playlist cache has for it; null when the cache does not know the track (only tracks in
 * synced playlists are cached), no song has its ISRC, or it is never counted as another release, as in
 * the sync plan: rejected in review, the track of a song taken out of the library, or in
 * sync.ignorePlaylist.
 */
const releaseTrack = (db, config, trackId) => {
  if (!trackId) {
    return null;
  }
  const cached = db
    .prepare(
      `SELECT isrc FROM spotify_playlist_tracks
       WHERE track_id = ? AND isrc IS NOT NULL AND isrc != '' LIMIT 1`
    )
    .get(trackId);
  if (
    !cached ||
    rejectedTracks(db, config).has(trackId) ||
    excludedTracks(db).has(trackId) ||
    ignoredTracks(db, config).has(trackId)
  ) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT MIN(t.value) AS track_id FROM song_tags i
       JOIN song_tags t ON t.song_id = i.song_id AND t.frame_id = ?
       WHERE i.frame_id = ? AND i.value = ?`
    )
    .get(spotifyIdFrame, isrcFrame(config), cached.isrc);
  return (row && row.track_id) || null;
};

module.exports = { isrcFrame, isrcTracks, releaseTrack };
