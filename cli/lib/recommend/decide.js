const _ = require('lodash');

const { refreshPlaylist } = require('../sync/cache.js');
const { cachedIn, changeTrack } = require('../sync/song.js');
const { ignorePlaylistId, ignoredTracks, likedId, playlistTargets } = require('../sync/targets.js');
const { ensurePlaylist } = require('../spotify/shuffle.js');
const {
  kinds,
  noteSong,
  playlistOfKind,
  recommendationPlaylists,
  recommendedNamed,
  savePlaylist,
  songStatus
} = require('./store.js');
const logger = require('../utils/logger.js');

/**
 * What becomes of a recommended song, one in a playlist of recommendations (recommendationPlaylists): liked or
 * rated, it is accepted, which puts it in Liked Songs and the accepted playlist and takes it out of musicman's
 * own Recommended; ignored, it is taken out of every one of those playlists that is the user's own.
 */

const defaultNames = { recommended: 'Recommended', accepted: 'Accepted Recommendations' };

const descriptions = {
  recommended: 'Songs recommended by musicman that are not decided on yet.',
  accepted: 'Recommended songs that were liked or rated.'
};

// the playlist of a kind, made on Spotify the first time
/**
 * A playlist of recommendations to fill, by name (--to; recommend.playlist without one): one musicman fills
 * already, else the user's own playlist of that name, else a new one. A playlist sync keeps, the accepted
 * one, or one added (recommend add) is refused.
 */
const ensureRecommended = async ({ db, client, config, name }) => {
  const wanted = name || _.get(config, 'recommend.playlist') || defaultNames.recommended;
  const known = recommendedNamed(db, wanted);
  if (known) {
    return known;
  }
  const { id } = await ensurePlaylist(client, {
    name: wanted,
    description: descriptions.recommended
  });
  if ([ignorePlaylistId(config), ..._.map(playlistTargets(config), 'id')].includes(id)) {
    throw new Error(`${wanted} is kept by sync (sync.playlists or sync.ignorePlaylist)`);
  }
  const other = db.prepare('SELECT * FROM recommend_playlists WHERE id = ?').get(id);
  if (other) {
    throw new Error(
      other.kind === kinds.accepted
        ? `${wanted} is the playlist of accepted recommendations`
        : `${wanted} was added with recommend add: its songs are recommendations of others`
    );
  }
  savePlaylist(db, { id, name: wanted, kind: kinds.recommended });
  // one that exists already can hold songs
  await refreshPlaylist(db, client, id);
  return recommendedNamed(db, wanted);
};

const ensureKind = async ({ db, client, config, kind }) => {
  if (kind === kinds.recommended) {
    return ensureRecommended({ db, client, config });
  }
  const known = playlistOfKind(db, kind);
  if (known) {
    return known;
  }
  const name = _.get(
    config,
    kind === kinds.accepted ? 'recommend.acceptedPlaylist' : 'recommend.playlist',
    defaultNames[kind]
  );
  const { id } = await ensurePlaylist(client, { name, description: descriptions[kind] });
  savePlaylist(db, { id, name, kind });
  // one that exists already can hold songs
  await refreshPlaylist(db, client, id);
  return playlistOfKind(db, kind);
};

// refreshes playlists' cached tracks, leaving out those Spotify no longer gives
const refreshAll = async (db, client, lists) => {
  const refreshed = [];
  for (const playlist of lists) {
    try {
      await refreshPlaylist(db, client, playlist.id);
      refreshed.push(playlist);
    } catch (err) {
      if (![403, 404].includes(err.status)) {
        throw err;
      }
      logger.warn(`Spotify does not give the playlist ${playlist.name}: left out`);
    }
  }
  return refreshed;
};

const acceptTrack = async ({ db, client, config, track, lists, like = true, isLiked = null }) => {
  const { trackId } = track;
  const changes = [];
  const add = async targetId =>
    changes.push(
      await changeTrack({
        db,
        client,
        targetId,
        trackId,
        action: 'add',
        meta: track,
        synced: false
      })
    );
  if (like) {
    const liked = _.isBoolean(isLiked)
      ? isLiked
      : (await client.get(`/me/tracks/contains?ids=${trackId}`))[0];
    if (!liked) {
      await add(likedId);
    }
  }
  const accepted = await ensureKind({ db, client, config, kind: kinds.accepted });
  if (!cachedIn(db, accepted.id, trackId)) {
    await add(accepted.id);
  }
  for (const { id } of _.filter(lists, { kind: kinds.recommended })) {
    changes.push(
      await changeTrack({ db, client, targetId: id, trackId, action: 'remove', meta: track })
    );
  }
  noteSong(db, { ...track, status: 'accepted' });
  return changes;
};

const ignoreTrack = async ({ db, client, track, lists }) => {
  const changes = [];
  for (const { id } of _.filter(lists, 'owned')) {
    changes.push(
      await changeTrack({
        db,
        client,
        targetId: id,
        trackId: track.trackId,
        action: 'remove',
        meta: track
      })
    );
  }
  noteSong(db, { ...track, status: 'ignored' });
  return changes;
};

/**
 * Carries out a decision (accept or ignore) on the track playing, { trackId, artist, title }, when it is a
 * recommendation. Resolves to { changes, notice }, or null when no playlist of recommendations holds it. like
 * false leaves Liked Songs alone (a library song is there by its rating).
 */
const decide = async ({ db, client, config, track, decision, like = true }) => {
  const all = recommendationPlaylists(db);
  if (!track || !track.trackId || all.length === 0) {
    return null;
  }
  const lists = _.filter(await refreshAll(db, client, all), ({ id }) =>
    cachedIn(db, id, track.trackId)
  );
  if (lists.length === 0) {
    return null;
  }
  const song = _.pick(track, ['trackId', 'artist', 'title', 'album']);
  if (decision === 'accept') {
    const changes = await acceptTrack({ db, client, config, track: song, lists, like });
    const { name } = playlistOfKind(db, kinds.accepted);
    return { changes, notice: `Accepted: ${like ? 'in Liked Songs and ' : 'in '}${name}` };
  }
  const changes = await ignoreTrack({ db, client, track: song, lists });
  const kept = _.map(_.reject(lists, 'owned'), 'name');
  return {
    changes,
    notice: _.compact([
      changes.length && `Ignored: removed from ${_.map(changes, 'name').join(', ')}`,
      kept.length && `still in ${kept.join(', ')}, which is not yours`
    ]).join('; ')
  };
};

// when tracks were liked: the newest pages of Liked Songs, back to since
const likedSince = async (client, since, { pages = 20 } = {}) => {
  const times = new Map();
  let next = '/me/tracks?limit=50';
  for (let page = 0; next && page < pages; page += 1) {
    const body = await client.get(next);
    _.each(body.items, entry => {
      const track = entry.track || entry.item;
      if (track && track.id) {
        times.set(track.id, entry.added_at);
      }
    });
    next = _.get(_.last(body.items), 'added_at', '') >= since ? body.next : null;
  }
  return times;
};

/**
 * Carries out what was decided on recommendations elsewhere (in the Spotify app, or by a tag): songs of the
 * playlists that were liked or rated after they came into it are accepted, those in sync.ignorePlaylist are
 * taken out. A song already liked when it came into the playlist is no decision. Resolves to { accepted, ignored } songs.
 * dryRun changes nothing.
 */
const checkPlaylists = async ({ db, client, config, dryRun = false }) => {
  const ignoreId = ignorePlaylistId(config);
  const ratings = _.filter(playlistTargets(config), ({ filter }) => /^rating:\S+$/.test(filter));
  await refreshAll(
    db,
    client,
    _.map(_.compact([ignoreId, ..._.uniq(_.map(ratings, 'id'))]), id => ({ id, name: id }))
  );
  const lists = await refreshAll(db, client, recommendationPlaylists(db));
  const rowsOf = db.prepare(
    `SELECT track_id AS trackId, name AS title, artists AS artist, album, isrc, added_at AS at
     FROM spotify_playlist_tracks WHERE playlist_id = ? AND track_id IS NOT NULL`
  );
  const songs = _.values(
    _.groupBy(
      _.flatMap(lists, list => _.map(rowsOf.all(list.id), row => ({ ...row, list }))),
      'trackId'
    )
  );
  const ignoredIds = ignoredTracks(db, config);
  const [ignored, open] = _.partition(songs, ([{ trackId }]) => ignoredIds.has(trackId));
  const undecided = _.reject(open, ([{ trackId }]) => songStatus(db, trackId) === 'accepted');

  const liked = new Set();
  for (const batch of _.chunk(undecided, 50)) {
    const ids = _.map(batch, '[0].trackId');
    const answers = await client.get(`/me/tracks/contains?ids=${ids.join(',')}`);
    _.each(ids, (id, i) => answers[i] && liked.add(id));
  }
  const cameIn = rows => _.min(_.map(rows, 'at')) || '';
  const since = _.min(
    _.map(
      _.filter(undecided, ([{ trackId }]) => liked.has(trackId)),
      cameIn
    )
  );
  const likedAt = since ? await likedSince(client, since) : new Map();
  const ratedAt = new Map(
    _.flatMap(ratings, ({ id }) => _.map(rowsOf.all(id), ({ trackId, at }) => [trackId, at]))
  );
  const accepted = _.filter(undecided, rows => {
    const [{ trackId }] = rows;
    const at = cameIn(rows);
    const after = times => times.has(trackId) && (times.get(trackId) || '') >= at;
    return after(likedAt) || after(ratedAt);
  });

  const inLibrary = db.prepare(
    "SELECT 1 FROM song_tags WHERE frame_id = 'TXXX.sp_track_id' AND value = ?"
  );
  const songOf = rows => _.pick(rows[0], ['trackId', 'title', 'artist', 'album', 'isrc']);
  if (!dryRun) {
    for (const rows of ignored) {
      await ignoreTrack({ db, client, track: songOf(rows), lists: _.map(rows, 'list') });
    }
    for (const rows of accepted) {
      await acceptTrack({
        db,
        client,
        config,
        track: songOf(rows),
        lists: _.map(rows, 'list'),
        isLiked: liked.has(rows[0].trackId),
        // a library song is in Liked Songs by its rating
        like: !inLibrary.get(rows[0].trackId)
      });
    }
  }
  const removable = _.filter(ignored, rows => _.some(rows, 'list.owned'));
  return { accepted: _.map(accepted, songOf), ignored: _.map(removable, songOf) };
};

module.exports = { checkPlaylists, decide, defaultNames, ensureKind, ensureRecommended };
