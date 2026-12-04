const _ = require('lodash');

const { likedId } = require('./targets.js');
const { recordSpotify } = require('../history/journal.js');

// most ids per Liked Songs request and most uris per playlist request the Web API accepts
const likedBatch = 50;
const playlistBatch = 100;

// playlist items endpoints were renamed from /tracks to /items; fall back when /items is not found.
// position (adding only) inserts the items there instead of at the end
const playlistRequest = async (client, method, id, items, { position } = {}) => {
  const added = { uris: _.map(items, 'uri'), ...(_.isNil(position) ? {} : { position }) };
  try {
    return await client.request(
      method,
      `/playlists/${id}/items`,
      method === 'DELETE' ? { items } : added
    );
  } catch (err) {
    if (err.status !== 404) {
      throw err;
    }
    return client.request(
      method,
      `/playlists/${id}/tracks`,
      method === 'DELETE' ? { tracks: items } : added
    );
  }
};

const uri = trackId => ({ uri: `spotify:track:${trackId}` });

/**
 * Applies a sync plan (syncPlan): adds songs to Liked Songs and playlists, and with prune removes
 * tracks whose local song no longer belongs. Each request that succeeds is recorded for musicman undo.
 * Returns the number of tracks added and removed per target. onProgress({ done, total, target }) is
 * called after each request with the tracks done so far across all targets and the target's name;
 * onBatch({ target, action, ids, response }) after each request that succeeds, with Spotify's answer
 * (a playlist's carries its new snapshot_id).
 */
const pushPlan = async (
  client,
  plan,
  { prune = false, onTarget = _.noop, onProgress = _.noop, onBatch = _.noop } = {}
) => {
  const changes = _.map(plan, target => ({
    target,
    addIds: _.uniq(_.map(target.add, 'trackId')),
    // tracks rejected in review are always removed, other tracks only with prune
    removeIds: _.uniq([
      ..._.map(target.reject || [], 'track_id'),
      ...(prune ? _.map(target.prune, 'track_id') : [])
    ])
  }));
  const total = _.sumBy(changes, ({ addIds, removeIds }) => addIds.length + removeIds.length);
  let done = 0;
  const results = [];
  for (const { target, addIds, removeIds } of changes) {
    // one request per batch, each recorded as it succeeds
    const sendBatches = async (action, batches, request) => {
      for (const ids of batches) {
        const response = await request(ids);
        recordSpotify({ target, action, trackIds: ids });
        onBatch({ target, action, ids, response });
        done += ids.length;
        onProgress({ done, total, target: target.name });
      }
    };
    if (target.id === likedId) {
      await sendBatches('add', _.chunk(addIds, likedBatch), ids =>
        client.request('PUT', '/me/tracks', { ids })
      );
      await sendBatches('remove', _.chunk(removeIds, likedBatch), ids =>
        client.request('DELETE', '/me/tracks', { ids })
      );
    } else {
      await sendBatches('add', _.chunk(addIds, playlistBatch), ids =>
        playlistRequest(client, 'POST', target.id, ids.map(uri))
      );
      await sendBatches('remove', _.chunk(removeIds, playlistBatch), ids =>
        playlistRequest(client, 'DELETE', target.id, ids.map(uri))
      );
    }
    const result = {
      id: target.id,
      name: target.name,
      added: addIds.length,
      removed: removeIds.length
    };
    results.push(result);
    onTarget(result);
  }
  return results;
};

module.exports = { likedBatch, playlistBatch, playlistRequest, pushPlan, uri };
