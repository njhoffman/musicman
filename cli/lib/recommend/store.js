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

/**
 * Notes a song as recommended, accepted or ignored; it is never recommended again whichever it is. sourceId
 * is the run that recommended it (saveSource), kept once set.
 */
const noteSong = (
  db,
  { trackId, artist, title, isrc = null, reason = null, status, sourceId = null }
) =>
  db
    .prepare(
      `INSERT INTO recommendations (track_id, artist, title, isrc, reason, status, source_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (track_id) DO UPDATE SET status = excluded.status,
         reason = coalesce(recommendations.reason, excluded.reason),
         isrc = coalesce(recommendations.isrc, excluded.isrc),
         source_id = coalesce(recommendations.source_id, excluded.source_id), updated_at = datetime('now')`
    )
    .run(trackId, artist || null, title || null, isrc, reason, status, sourceId);

/**
 * Keeps what a run looked for songs like: { playlistId, label, kind, value }, kind one of playing, terms,
 * playlist, smart, files, genre, queue and value what it was (JSON). Resolves to its id.
 */
const saveSource = (db, { playlistId, label, kind, value = null }) =>
  Number(
    db
      .prepare(
        'INSERT INTO recommend_sources (playlist_id, label, kind, value) VALUES (?, ?, ?, ?)'
      )
      .run(playlistId, label, kind, value === null ? null : JSON.stringify(value)).lastInsertRowid
  );

/**
 * The sources of the songs in the playlists of recommendations, newest first: { id, playlistId, playlist,
 * label, kind, value, createdAt, songs }, songs how many of its songs the playlist holds now (its cached
 * tracks, refreshed by check).
 */
const listSources = db =>
  _.map(
    db
      .prepare(
        `SELECT s.id, s.playlist_id, p.name AS playlist, s.label, s.kind, s.value, s.created_at,
           (SELECT COUNT(*) FROM recommendations r JOIN spotify_playlist_tracks t
              ON t.playlist_id = s.playlist_id AND t.track_id = r.track_id
            WHERE r.source_id = s.id) AS songs
         FROM recommend_sources s LEFT JOIN recommend_playlists p ON p.id = s.playlist_id
         ORDER BY s.created_at DESC, s.id DESC`
      )
      .all(),
    row => ({
      id: row.id,
      playlistId: row.playlist_id,
      playlist: row.playlist,
      label: row.label,
      kind: row.kind,
      value: row.value === null ? null : JSON.parse(row.value),
      createdAt: row.created_at,
      songs: row.songs
    })
  );

/**
 * The sources a label names: those whose label is it (case ignored, several runs can share one), else
 * those whose label contains it, when they all share one label. Throws naming the candidates otherwise.
 */
const sourcesLabeled = (db, label) => {
  const sources = listSources(db);
  const wanted = _.toLower(_.trim(label));
  const exact = _.filter(sources, source => _.toLower(source.label) === wanted);
  if (exact.length > 0) {
    return exact;
  }
  const partial = _.filter(sources, source => _.toLower(source.label).includes(wanted));
  const labels = _.uniq(_.map(partial, 'label'));
  if (labels.length === 1) {
    return partial;
  }
  throw new Error(
    labels.length
      ? `'${label}' is part of several labels: ${labels.join(', ')}`
      : `No recommendations are labeled '${label}' (musicman recommend list)`
  );
};

/**
 * The Spotify ids of the songs of sources that their playlist still holds (decided ones leave it), in the
 * order they were recommended.
 */
const sourceTracks = (db, sources) => {
  const ids = _.uniq(_.map(sources, 'id'));
  if (ids.length === 0) {
    return [];
  }
  return _.uniq(
    _.map(
      db
        .prepare(
          `SELECT r.track_id FROM recommendations r JOIN recommend_sources s ON s.id = r.source_id
           JOIN spotify_playlist_tracks t ON t.playlist_id = s.playlist_id AND t.track_id = r.track_id
           WHERE r.source_id IN (${_.map(ids, () => '?').join(', ')})
           ORDER BY r.recommended_at, r.rowid`
        )
        .all(...ids),
      'track_id'
    )
  );
};

/** The playlist of recommendations musicman fills that is named name (case ignored), or null. */
const recommendedNamed = (db, name) =>
  _.find(
    db.prepare('SELECT * FROM recommend_playlists WHERE kind = ?').all(kinds.recommended),
    playlist => _.toLower(playlist.name) === _.toLower(name)
  ) || null;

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

const placeholders = ids => _.map(ids, () => '?').join(', ');

/**
 * Forgets sources (recommend label rm): their songs stay recommended before, without a source, so they
 * are not recommended again.
 */
const forgetSources = (db, sources) => {
  const ids = _.uniq(_.map(sources, 'id'));
  if (ids.length === 0) {
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE recommendations SET source_id = NULL WHERE source_id IN (${placeholders(ids)})`
    ).run(...ids);
    db.prepare(`DELETE FROM recommend_sources WHERE id IN (${placeholders(ids)})`).run(...ids);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

// gives sources another label (recommend label rename); one that exists already takes them in
const relabelSources = (db, sources, label) => {
  const ids = _.uniq(_.map(sources, 'id'));
  if (ids.length > 0) {
    db.prepare(`UPDATE recommend_sources SET label = ? WHERE id IN (${placeholders(ids)})`).run(
      label,
      ...ids
    );
  }
};

module.exports = {
  cached,
  forgetSources,
  relabelSources,
  kinds,
  listSources,
  noteSong,
  playlistOfKind,
  recommendationPlaylists,
  recommendedNamed,
  removePlaylist,
  savePlaylist,
  saveSource,
  songStatus,
  sourceTracks,
  sourcesLabeled
};
