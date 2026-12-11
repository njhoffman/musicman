const _ = require('lodash');

/**
 * What recommend keeps in the library database: the Spotify playlists that hold recommendations
 * (recommend_playlists: the one musicman fills, the accepted one, and those added), every song recommended or
 * decided on (recommendations), and the answers of the sources (recommend_cache).
 */

const kinds = { recommended: 'recommended', accepted: 'accepted', added: 'added' };

const savePlaylist = (db, { id, name, kind, owned = true }) =>
  db
    .prepare(
      `INSERT INTO recommend_playlists (id, name, kind, owned) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, kind = excluded.kind, owned = excluded.owned`
    )
    .run(id, name, kind, owned ? 1 : 0);

const playlistOfKind = (db, kind) =>
  db.prepare('SELECT * FROM recommend_playlists WHERE kind = ? ORDER BY added_at').get(kind) ||
  null;

const removePlaylist = (db, id) =>
  db.prepare('DELETE FROM recommend_playlists WHERE id = ?').run(id);

// the playlists whose songs are recommendations: all but the accepted one
const recommendationPlaylists = db =>
  _.map(
    db
      .prepare('SELECT * FROM recommend_playlists WHERE kind <> ? ORDER BY kind DESC, name')
      .all(kinds.accepted),
    row => ({ ...row, owned: Boolean(row.owned) })
  );

/** Notes a song as recommended, accepted or ignored; it is never recommended again whichever it is. */
const noteSong = (db, { trackId, artist, title, isrc = null, reason = null, status }) =>
  db
    .prepare(
      `INSERT INTO recommendations (track_id, artist, title, isrc, reason, status) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (track_id) DO UPDATE SET status = excluded.status,
         reason = coalesce(recommendations.reason, excluded.reason),
         isrc = coalesce(recommendations.isrc, excluded.isrc), updated_at = datetime('now')`
    )
    .run(trackId, artist || null, title || null, isrc, reason, status);

const songStatus = (db, trackId) =>
  _.get(
    db.prepare('SELECT status FROM recommendations WHERE track_id = ?').get(trackId),
    'status',
    null
  );

// the answer kept under key when it is younger than days, else what fetch resolves to, kept
const cached = async (db, key, days, fetch) => {
  const row = db
    .prepare(`SELECT value FROM recommend_cache WHERE key = ? AND fetched_at >= datetime('now', ?)`)
    .get(key, `-${days} days`);
  if (row) {
    return JSON.parse(row.value);
  }
  const value = await fetch();
  db.prepare(
    `INSERT INTO recommend_cache (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, fetched_at = datetime('now')`
  ).run(key, JSON.stringify(_.isUndefined(value) ? null : value));
  return value;
};

module.exports = {
  cached,
  kinds,
  noteSong,
  playlistOfKind,
  recommendationPlaylists,
  removePlaylist,
  savePlaylist,
  songStatus
};
