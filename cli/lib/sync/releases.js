const _ = require('lodash');

const { excludedTracks } = require('../db/exclusions.js');
const { rejectedTracks, spotifyIdFrame } = require('./match.js');
const { ignoredTracks } = require('./targets.js');

/**
 * Other releases of a library song: Spotify lists one recording under several track ids (the album, the
 * deluxe edition, a compilation), all with the recording's ISRC. A track with the ISRC of a library song
 * stands for that song, so sync does not pull it and the player lookups find the song while it plays.
 * The playlist cache has the ISRCs of tracks in synced playlists; the notification daemon fetches the
 * ISRC of another track once, when it plays (learnIsrc).
 */

// frame holding a song's Spotify ISRC: the spotify.fields entry for track.external_ids.isrc
const isrcFrame = config =>
  `TXXX.${_.get(
    _.find(_.get(config, 'spotify.fields', []), { path: 'track.external_ids.isrc' }),
    'name',
    'sp_isrc'
  )}`;

// an ISRC as compared: upper case, without hyphens or spaces (Spotify can give one in lower case)
const isrcKey = isrc => _.toUpper(`${isrc || ''}`).replace(/[^A-Z0-9]/g, '');

/**
 * The ISRCs of the library's songs linked to a Spotify track, as { isrc, track_id } rows: Spotify's
 * (sp_isrc) and the file's own TSRC, which beets fills with every ISRC MusicBrainz has for the recording
 * (several, separated by ';'), so another release of a song is known by any of them.
 */
const isrcRows = (db, config) =>
  _.flatMap(
    db
      .prepare(
        `SELECT i.value AS isrc, t.value AS track_id FROM song_tags i
         JOIN song_tags t ON t.song_id = i.song_id AND t.frame_id = ?
         WHERE i.frame_id IN (?, 'TSRC') AND i.value != ''`
      )
      .all(spotifyIdFrame, isrcFrame(config)),
    ({ isrc, track_id: trackId }) =>
      _.map(_.compact(`${isrc}`.split(/[;,/]/).map(_.trim)), one => ({
        isrc: one,
        track_id: trackId
      }))
  );

// library track id of every ISRC the library's songs have (by isrcKey), the lowest when songs of one
// recording are linked to different tracks
const isrcTracks = (db, config) => {
  const rows = isrcRows(db, config);
  return new Map(
    _.map(
      _.groupBy(rows, row => isrcKey(row.isrc)),
      (group, isrc) => [isrc, _.min(_.map(group, 'track_id'))]
    )
  );
};

// every library track id of each ISRC the library's songs have (by isrcKey), sorted: copies of one
// recording (an album and a compilation) each have their own
const isrcTrackLists = (db, config) => {
  const rows = isrcRows(db, config);
  return new Map(
    _.map(
      _.groupBy(rows, row => isrcKey(row.isrc)),
      (group, isrc) => [isrc, _.sortBy(_.uniq(_.map(group, 'track_id')))]
    )
  );
};

/**
 * The ISRC known for a Spotify track: the playlist cache's (tracks in synced playlists), else the one
 * fetched for it before (spotify_track_isrcs); null when neither has one.
 */
const trackIsrc = (db, trackId) => {
  const row = db
    .prepare(
      `SELECT isrc FROM spotify_playlist_tracks WHERE track_id = ? AND isrc IS NOT NULL AND isrc != ''
       UNION ALL
       SELECT isrc FROM spotify_track_isrcs WHERE track_id = ? AND isrc != ''
       LIMIT 1`
    )
    .get(trackId, trackId);
  return row ? row.isrc : null;
};

// whether a track's ISRC is known, or known to be missing: in the playlist cache, or fetched before
const isrcKnown = (db, trackId) =>
  Boolean(
    db
      .prepare(
        `SELECT 1 FROM spotify_playlist_tracks WHERE track_id = ? AND isrc IS NOT NULL
         UNION ALL SELECT 1 FROM spotify_track_isrcs WHERE track_id = ? LIMIT 1`
      )
      .get(trackId, trackId)
  );

// whether a track's ISRC is worth fetching: no song is linked to it, and its ISRC is not known
const needsIsrc = (db, trackId) =>
  !isrcKnown(db, trackId) &&
  !db
    .prepare('SELECT 1 FROM song_tags WHERE frame_id = ? AND value = ? LIMIT 1')
    .get(spotifyIdFrame, trackId);

/**
 * Whether a track is never counted as another release of a library song, as in the sync plan: rejected
 * in review, the track of a song taken out of the library, or in sync.ignorePlaylist.
 */
const notRelease = (db, config, trackId) =>
  rejectedTracks(db, config).has(trackId) ||
  excludedTracks(db).has(trackId) ||
  ignoredTracks(db, config).has(trackId);

/**
 * The library track id a Spotify track that no song is linked to stands for: the one with its ISRC
 * (trackIsrc), the lowest when several songs have it; null when the ISRC is unknown, no song has it, or
 * the track is never counted as another release (notRelease).
 */
const releaseTrack = (db, config, trackId) => {
  if (!trackId) {
    return null;
  }
  const isrc = isrcKey(trackIsrc(db, trackId));
  if (!isrc || notRelease(db, config, trackId)) {
    return null;
  }
  return isrcTracks(db, config).get(isrc) || null;
};

/**
 * releaseTrack for many tracks: the library's ISRCs and the tracks never counted as releases are read
 * once, on the first lookup.
 */
const releaseFinder = (db, config) => {
  let known = null;
  return trackId => {
    const isrc = trackId && isrcKey(trackIsrc(db, trackId));
    if (!isrc) {
      return null;
    }
    known = known || {
      isrcs: isrcTracks(db, config),
      skipped: [rejectedTracks(db, config), excludedTracks(db), ignoredTracks(db, config)]
    };
    return _.some(known.skipped, tracks => tracks.has(trackId))
      ? null
      : known.isrcs.get(isrc) || null;
  };
};

// the ISRC Spotify gives for a track, '' when it has none; rejects when the request fails
const fetchIsrc = client => async trackId => {
  const track = await client().get(`/tracks/${encodeURIComponent(trackId)}`);
  return `${_.get(track, 'external_ids.isrc') || ''}`.trim();
};

/**
 * Fetches the ISRC of a track no song is linked to and whose ISRC is not known (needsIsrc) with
 * fetch(trackId) and keeps it in
 * spotify_track_isrcs ('' for a track without one), so it is fetched once. Resolves to whether it kept
 * one; a failed request keeps nothing, so the next play asks again. openDb() is the library database or
 * null without one, opened only for the moment it is used.
 */
const learnIsrc = async ({ openDb, fetch }, trackId) => {
  const withDb = fn => {
    const db = openDb();
    if (!db) {
      return null;
    }
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };
  if (!trackId || withDb(db => needsIsrc(db, trackId)) !== true) {
    return false;
  }
  const isrc = await fetch(trackId);
  if (typeof isrc !== 'string') {
    return false;
  }
  withDb(db =>
    db
      .prepare('INSERT OR REPLACE INTO spotify_track_isrcs (track_id, isrc) VALUES (?, ?)')
      .run(trackId, isrc)
  );
  return isrc !== '';
};

module.exports = {
  isrcTrackLists,
  fetchIsrc,
  isrcFrame,
  isrcKey,
  isrcKnown,
  isrcTracks,
  learnIsrc,
  needsIsrc,
  notRelease,
  releaseFinder,
  releaseTrack,
  trackIsrc
};
