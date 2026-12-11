const _ = require('lodash');

const { getMeta, setMeta } = require('./database.js');

/**
 * Songs taken out of the library while their files stay on disk (duplicate copies, check --fix): db
 * --update, the commands reading the library, and the drift check skip their paths, and sync removes
 * their Spotify tracks from the playlists instead of pulling them. A trashed copy is listed too, for its
 * Spotify track. Paths are relative to mpd.baseDirectory.
 */

// the audio hash of excluded files that were there at a db --update, by path: they are known by it once
// moved. In the meta table, which every musicman version reads
const audioKey = 'db.excludedAudio';
const excludedAudio = db => getMeta(db, audioKey) || {};
const setExcludedAudio = (db, hashes) => setMeta(db, audioKey, hashes);
const forgetAudio = (db, path) => {
  const hashes = excludedAudio(db);
  if (path in hashes) {
    delete hashes[path];
    setExcludedAudio(db, hashes);
  }
};

// the excluded paths, a Set
const excludedPaths = db =>
  new Set(_.map(db.prepare('SELECT path FROM excluded_songs').all(), 'path'));

// the Spotify track of each excluded song, a Map of track id to its path
const excludedTracks = db =>
  new Map(
    _.map(
      db.prepare('SELECT track_id, path FROM excluded_songs WHERE track_id IS NOT NULL').all(),
      ({ track_id: trackId, path }) => [trackId, path]
    )
  );

// the copy kept in the library (its path) for the Spotify track of an excluded song, when one was
// kept and is still in the library; null otherwise
const keptCopyOfTrack = (db, trackId) => {
  const row = db
    .prepare(
      `SELECT e.kept FROM excluded_songs e JOIN songs s ON s.path = e.kept
       WHERE e.track_id = ? AND e.kept IS NOT NULL ORDER BY e.kept LIMIT 1`
    )
    .get(trackId);
  return row ? row.kept : null;
};

// takes a song out of the library: listed as excluded (why, and the copy kept), its row removed
const excludeSong = (db, { path, trackId = null, kept = null, reason = null }) => {
  db.prepare(
    `INSERT INTO excluded_songs (path, track_id, kept, reason) VALUES (?, ?, ?, ?)
     ON CONFLICT (path) DO UPDATE SET track_id = excluded.track_id, kept = excluded.kept,
       reason = excluded.reason, excluded_at = datetime('now')`
  ).run(path, trackId, kept, reason);
  forgetAudio(db, path);
  db.prepare('DELETE FROM songs WHERE path = ?').run(path);
};

// the exclusion of a path, null when it is not excluded
const exclusionOf = (db, path) => {
  const row = db.prepare('SELECT * FROM excluded_songs WHERE path = ?').get(path);
  return row ? { ...row } : null;
};

// every exclusion, newest first: [{ path, track_id, kept, reason, excluded_at }]
const excludedSongs = db =>
  _.map(db.prepare('SELECT * FROM excluded_songs ORDER BY excluded_at DESC, path').all(), row => ({
    ...row
  }));

// lets an excluded path back in (db --update reads it again)
const includeSong = (db, path) => {
  forgetAudio(db, path);
  return db.prepare('DELETE FROM excluded_songs WHERE path = ?').run(path).changes > 0;
};

module.exports = {
  excludeSong,
  excludedAudio,
  setExcludedAudio,
  keptCopyOfTrack,
  excludedPaths,
  excludedSongs,
  excludedTracks,
  exclusionOf,
  includeSong
};
