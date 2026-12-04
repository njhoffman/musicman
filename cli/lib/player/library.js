const _ = require('lodash');
const path = require('path');

const { keptCopyOfTrack } = require('../db/exclusions.js');
const { isLocalTrackOf } = require('../sync/localFiles.js');
const { spotifyIdFrame } = require('../sync/match.js');
const { notRelease, releaseTrack } = require('../sync/releases.js');
const { likedId } = require('../sync/targets.js');

// the library file (absolute) tagged with a Spotify track id, the first by path, or null
const fileTaggedWith = (db, config, trackId) => {
  const row = db
    .prepare(
      `SELECT s.path FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE t.frame_id = ? AND t.value = ? ORDER BY s.path LIMIT 1`
    )
    .get(spotifyIdFrame, trackId);
  return row ? path.join(path.resolve(config.mpd.baseDirectory), row.path) : null;
};

/**
 * The library file (absolute) linked to a Spotify track id by its TXXX.sp_track_id tag, the first one when
 * several copies share it; else, for the track of a copy taken out of the library as a duplicate, the
 * copy kept; else, for another release of a library song (a compilation of the album
 * track, as sync/releases.js finds it by the ISRC known for the track), that song's file; null when
 * neither.
 */
const libraryFileForTrack = (db, config, trackId) => {
  if (!trackId) {
    return null;
  }
  const own = fileTaggedWith(db, config, trackId);
  if (own) {
    return own;
  }
  const kept = keptCopyOfTrack(db, trackId);
  if (kept) {
    return path.join(path.resolve(config.mpd.baseDirectory), kept);
  }
  const release = releaseTrack(db, config, trackId);
  return release ? fileTaggedWith(db, config, release) : null;
};

/**
 * The library file (absolute) of a track by its tags ({ title, artist, album, duration }): the song with
 * the same title, artist, and length (within 5 seconds, as the export matches them), preferring the same
 * album, then the first by path; null when none matches. Finds the song of a Spotify local file, which has
 * no Spotify id and is named by the file's tags, and of a Spotify track known neither by its id nor by
 * its ISRC.
 */
const libraryFileForLocalTrack = (db, config, track) => {
  if (!track || !track.title) {
    return null;
  }
  const rows = db
    .prepare(
      `SELECT s.path, s.duration, a.value AS artist, t.value AS title, al.value AS album
       FROM song_tags t
       JOIN songs s ON s.id = t.song_id
       JOIN song_tags a ON a.song_id = s.id AND a.frame_id = 'TPE1'
       LEFT JOIN song_tags al ON al.song_id = s.id AND al.frame_id = 'TALB'
       WHERE t.frame_id = 'TIT2' AND t.value = ? COLLATE NOCASE`
    )
    .all(`${track.title}`.trim());
  const playing = {
    artists: track.artist,
    name: track.title,
    duration_ms: track.duration ? track.duration * 1000 : null
  };
  const sameAlbum = row => _.toLower(row.album || '') === _.toLower(track.album || '');
  const match = _.sortBy(
    _.filter(rows, row => isLocalTrackOf(row, playing)),
    [row => (sameAlbum(row) ? 0 : 1), 'path']
  )[0];
  return match ? path.join(path.resolve(config.mpd.baseDirectory), match.path) : null;
};

/**
 * The library file of the track a player plays: MPD's own file; for a Spotify track the one linked to its
 * id or its ISRC (libraryFileForTrack), else the one with its tags (libraryFileForLocalTrack) unless the
 * track is never counted as another release (rejected in review, excluded, ignored); for a Spotify local
 * file the one with its tags; null when none.
 */
const libraryFileForPlaying = (db, config, player, track) => {
  if (!track) {
    return null;
  }
  if (player.source === 'mpd') {
    return track.file || null;
  }
  if (!db) {
    return null;
  }
  if (track.trackId) {
    return (
      libraryFileForTrack(db, config, track.trackId) ||
      (notRelease(db, config, track.trackId) ? null : libraryFileForLocalTrack(db, config, track))
    );
  }
  return track.local ? libraryFileForLocalTrack(db, config, track) : null;
};

// the Spotify track id tagged on a library file (absolute path), or null
const trackForLibraryFile = (db, config, file) => {
  const relative = path.relative(path.resolve(config.mpd.baseDirectory), file);
  const row = db
    .prepare(
      `SELECT t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE s.path = ? AND t.frame_id = ? LIMIT 1`
    )
    .get(relative, spotifyIdFrame);
  return row ? row.value : null;
};

/**
 * The cached Spotify playlists (Liked Songs first, then by name) holding a track, as { id, name }; as
 * current as the last sync refreshed the cache.
 */
const cachedPlaylists = (db, trackId) =>
  trackId
    ? _.map(
        db
          .prepare(
            `SELECT DISTINCT p.id, p.name FROM spotify_playlist_tracks t
             JOIN spotify_playlists p ON p.id = t.playlist_id
             WHERE t.track_id = ? ORDER BY p.id = 'liked' DESC, p.name COLLATE NOCASE`
          )
          .all(trackId),
        ({ id, name }) => ({ id, name })
      )
    : [];

/**
 * The cached playlists (Liked Songs first, then by name) holding a local file like a track without its own
 * Spotify id ({ title, artist, duration }), as { id, name }. Liked Songs lists local files only when
 * sync.likedPlaylistId is set.
 */
const cachedLocalPlaylists = (db, { title, artist, duration }) =>
  title
    ? _.map(
        _.uniqBy(
          _.filter(
            db
              .prepare(
                `SELECT p.id, p.name AS playlist, t.name, t.artists, t.duration_ms
                 FROM spotify_playlist_tracks t JOIN spotify_playlists p ON p.id = t.playlist_id
                 WHERE t.is_local = 1 AND t.name = ? COLLATE NOCASE
                 ORDER BY p.id = 'liked' DESC, p.name COLLATE NOCASE`
              )
              .all(`${title}`.trim()),
            row => isLocalTrackOf({ artist, title, duration }, row)
          ),
          'id'
        ),
        ({ id, playlist }) => ({ id, name: playlist })
      )
    : [];

/**
 * Whether the cached Liked Songs holds a local file like a track without its own Spotify id, or null when
 * the cache does not list local files there (no sync.likedPlaylistId, or a sync before it was set).
 */
const cachedLocalLiked = (db, track) => {
  const row = db.prepare('SELECT snapshot_id FROM spotify_playlists WHERE id = ?').get(likedId);
  return row && row.snapshot_id ? _.some(cachedLocalPlaylists(db, track), { id: likedId }) : null;
};

module.exports = {
  cachedLocalLiked,
  cachedLocalPlaylists,
  cachedPlaylists,
  libraryFileForLocalTrack,
  libraryFileForPlaying,
  libraryFileForTrack,
  trackForLibraryFile
};
