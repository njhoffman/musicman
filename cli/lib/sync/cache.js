const _ = require('lodash');

const { transaction } = require('../db/database.js');
const logger = require('../utils/logger.js');
const { likedId } = require('./targets.js');

// fields kept from playlist items, the track is under item (current API) or track (older responses)
const trackFields = 'id,name,duration_ms,artists(name),album(name),external_ids(isrc)';
const itemFields = `items(added_at,is_local,item(${trackFields}),track(${trackFields})),next`;

const toRow = entry => {
  const track = entry.item || entry.track || {};
  return {
    track_id: track.id || null,
    is_local: entry.is_local ? 1 : 0,
    name: track.name || null,
    artists: _.map(track.artists, 'name').join(', ') || null,
    album: _.get(track, 'album.name') || null,
    duration_ms: track.duration_ms || null,
    added_at: entry.added_at || null,
    isrc: _.get(track, 'external_ids.isrc') || null
  };
};

const storePlaylist = (db, { id, name, snapshotId, rows }) =>
  transaction(db, () => {
    db.prepare(
      `INSERT INTO spotify_playlists (id, name, snapshot_id, synced_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, snapshot_id = excluded.snapshot_id,
         synced_at = excluded.synced_at`
    ).run(id, name, snapshotId);
    db.prepare('DELETE FROM spotify_playlist_tracks WHERE playlist_id = ?').run(id);
    const insert = db.prepare(
      `INSERT INTO spotify_playlist_tracks
         (playlist_id, track_id, is_local, name, artists, album, duration_ms, added_at, isrc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    rows.forEach(row =>
      insert.run(
        id,
        row.track_id,
        row.is_local,
        row.name,
        row.artists,
        row.album,
        row.duration_ms,
        row.added_at,
        row.isrc
      )
    );
  });

/**
 * Keeps a cached playlist's snapshot_id current after a change musicman just made to it (the response
 * of the add or remove; recordChange keeps its rows), so the next refreshPlaylist finds it unchanged
 * instead of fetching all of it again: for the menu, every tag press on a playlist did, up to 30 pages.
 * A playlist never fetched (no snapshot_id) keeps none, so its first refresh still fetches it whole.
 * A change made elsewhere at the same moment (the app, a phone) is not seen until a sync refreshes it.
 */
const noteSnapshot = (db, id, snapshotId) =>
  Boolean(snapshotId) &&
  db
    .prepare(
      'UPDATE spotify_playlists SET snapshot_id = ? WHERE id = ? AND snapshot_id IS NOT NULL'
    )
    .run(snapshotId, id).changes > 0;

/**
 * Refreshes the cached tracks of one playlist, unless its snapshot_id did not change since the last
 * refresh. Resolves to 'refreshed' with the track count, or 'unchanged'.
 */
// the cached rows of one target in playlist order, as toRow gives them
const cachedRows = (db, id) =>
  db
    .prepare(
      `SELECT track_id, is_local, name, artists, album, duration_ms, added_at, isrc
       FROM spotify_playlist_tracks WHERE playlist_id = ? ORDER BY rowid`
    )
    .all(id)
    .map(row => ({ ...row }));

const cachedSnapshot = (db, id) =>
  _.get(
    db.prepare('SELECT snapshot_id FROM spotify_playlists WHERE id = ?').get(id),
    'snapshot_id'
  ) || null;

const refreshPlaylist = async (db, client, id, { onPage = _.noop } = {}) => {
  const cached = db.prepare('SELECT snapshot_id FROM spotify_playlists WHERE id = ?').get(id);
  const playlist = await client.get(`/playlists/${id}?fields=name,snapshot_id`);
  if (playlist.snapshot_id && playlist.snapshot_id === _.get(cached, 'snapshot_id')) {
    return { status: 'unchanged', name: playlist.name };
  }
  const items = await client.paginate(
    `/playlists/${id}/items?limit=100&fields=${encodeURIComponent(itemFields)}`,
    { onPage: (fetched, total) => onPage(playlist.name, fetched, total) }
  );
  storePlaylist(db, {
    id,
    name: playlist.name,
    snapshotId: playlist.snapshot_id,
    rows: _.map(items, toRow)
  });
  return { status: 'refreshed', count: items.length, name: playlist.name };
};

/**
 * Liked Songs as rows, with its snapshot id. /me/tracks never lists local files, so with
 * sync.likedPlaylistId it comes from the playlist the player reports while playing Liked Songs, which holds
 * the same tracks and the local files (undocumented, so a playlist Spotify refuses falls back to
 * /me/tracks, snapshotId null: a non-null one says local files are listed).
 */
const fetchLiked = async (client, config, { onPage = _.noop, known = null } = {}) => {
  const playlistId = _.get(config, 'sync.likedPlaylistId');
  if (playlistId) {
    try {
      const { snapshot_id: snapshotId } = await client.get(
        `/playlists/${playlistId}?fields=snapshot_id`
      );
      if (known && snapshotId === known) {
        return { unchanged: true, rows: null, snapshotId };
      }
      const items = await client.paginate(
        `/playlists/${playlistId}/items?limit=100&fields=${encodeURIComponent(itemFields)}`,
        { onPage }
      );
      return { rows: _.map(items, toRow), snapshotId: snapshotId || null };
    } catch (err) {
      if (![403, 404].includes(err.status)) {
        throw err;
      }
      logger.warn(
        `Could not read sync.likedPlaylistId, local files in Liked Songs are not listed: ${err.message}`
      );
    }
  }
  const liked = await client.paginate('/me/tracks?limit=50', { onPage });
  return { rows: _.map(liked, toRow), snapshotId: null };
};

/**
 * Refreshes the local cache of Liked Songs and the playlists in playlistIds. Playlists whose
 * snapshot_id did not change since the last refresh are not fetched again. onTarget(id, status,
 * count) is called after each target; onProgress({ done, total, name, fetched, tracks }) while it
 * works: targets done of total, and the tracks fetched of the one being fetched (name).
 */
const refreshCache = async (
  db,
  client,
  playlistIds,
  { config = null, onTarget = _.noop, onProgress = _.noop } = {}
) => {
  const summary = { refreshed: [], unchanged: [] };
  const ids = _.uniq(playlistIds);
  const total = ids.length + 1;
  let done = 0;
  const pageProgress = (name, fetched, tracks) =>
    onProgress({ done, total, name, fetched, tracks });
  pageProgress('Liked Songs', 0, null);

  const liked = await fetchLiked(client, config, {
    onPage: (fetched, tracks) => pageProgress('Liked Songs', fetched, tracks),
    known: cachedSnapshot(db, likedId)
  });
  if (liked.unchanged) {
    summary.unchanged.push(likedId);
    done += 1;
    onTarget(likedId, 'unchanged');
    onProgress({ done, total, name: 'Liked Songs', fetched: 0, tracks: 0 });
  } else {
    storePlaylist(db, {
      id: likedId,
      name: 'Liked Songs',
      snapshotId: liked.snapshotId,
      rows: liked.rows
    });
    summary.refreshed.push(likedId);
    done += 1;
    onTarget(likedId, 'refreshed', liked.rows.length);
    onProgress({
      done,
      total,
      name: 'Liked Songs',
      fetched: liked.rows.length,
      tracks: liked.rows.length
    });
  }

  for (const id of ids) {
    const { status, count, name } = await refreshPlaylist(db, client, id, { onPage: pageProgress });
    summary[status].push(id);
    done += 1;
    onTarget(id, status, count);
    onProgress({ done, total, name: name || id, fetched: count || 0, tracks: count || 0 });
  }
  return summary;
};

module.exports = {
  cachedRows,
  cachedSnapshot,
  noteSnapshot,
  fetchLiked,
  itemFields,
  refreshCache,
  refreshPlaylist,
  toRow
};
