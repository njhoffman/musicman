const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { cachedRows, cachedSnapshot, fetchLiked, toRow } = require('./cache.js');
const logger = require('../utils/logger.js');
const { likedId, playlistTargets } = require('./targets.js');

// fields kept from playlist items, the track is under item (current API) or track (older responses)
const trackFields = 'id,name,uri,duration_ms,artists(name),album(name)';
const itemFields = `items(added_at,is_local,item(${trackFields}),track(${trackFields})),next`;

const snapshotDirectory = config =>
  path.join(_.get(config, 'db.backupDirectory') || config.mpd.baseDirectory, 'spotify');

const stamp = now =>
  now
    .toISOString()
    .replace(/\.\d{3}Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-');

// a snapshot file's content, compressed (.json.gz) or not; a .json path that was compressed since is
// read from its .gz
const readSnapshot = file => {
  if (!file) {
    return null;
  }
  const found = [file, `${file}.gz`].find(candidate => fs.existsSync(candidate));
  if (!found) {
    return null;
  }
  const raw = fs.readFileSync(found);
  return JSON.parse((found.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8'));
};

// the plain snapshots older versions wrote, compressed beside themselves (about a fifth of the size)
const compressOld = directory => {
  fs.readdirSync(directory)
    .filter(name => name.endsWith('.json'))
    .forEach(name => {
      const file = path.join(directory, name);
      try {
        fs.writeFileSync(`${file}.gz`, zlib.gzipSync(fs.readFileSync(file)));
        fs.unlinkSync(file);
      } catch (err) {
        logger.warn(`Could not compress ${file}: ${err.message}`);
      }
    });
};

/**
 * Saves the current contents of Liked Songs and every mapped playlist to
 * <db.backupDirectory>/spotify/<time>.json.gz (<time>-2.json.gz for another in the same second): per target
 * its name, snapshot id, and tracks in order with their id, name, artists, album, and when they were added.
 * With db, a target whose snapshot id is the one cached is taken from the cache (refreshCache just fetched
 * it, or a change musicman made kept it in step) instead of fetched again. only (undo) names the targets to
 * save, any playlist, in place of all. Returns the file and per target counts.
 */
const saveSnapshot = async (
  client,
  config,
  { db = null, now = new Date(), onTarget = _.noop, only = null } = {}
) => {
  const targets = [];
  if (!only || only.includes(likedId)) {
    const liked = await fetchLiked(client, config, { known: db && cachedSnapshot(db, likedId) });
    const likedRows = liked.unchanged ? cachedRows(db, likedId) : liked.rows;
    targets.push({
      id: likedId,
      name: 'Liked Songs',
      snapshotId: liked.snapshotId,
      tracks: likedRows
    });
    onTarget(likedId, likedRows.length);
  }

  for (const id of _.without(only || _.map(playlistTargets(config), 'id'), likedId)) {
    const playlist = await client.get(`/playlists/${id}?fields=name,snapshot_id`);
    const cached = db && playlist.snapshot_id && playlist.snapshot_id === cachedSnapshot(db, id);
    const tracks = cached
      ? cachedRows(db, id)
      : _.map(
          await client.paginate(
            `/playlists/${id}/items?limit=100&fields=${encodeURIComponent(itemFields)}`
          ),
          toRow
        );
    targets.push({ id, name: playlist.name, snapshotId: playlist.snapshot_id, tracks });
    onTarget(id, tracks.length);
  }

  const directory = snapshotDirectory(config);
  fs.mkdirSync(directory, { recursive: true });
  compressOld(directory);
  // a second snapshot in the same second (a push undone right away) never replaces the first
  let file = path.join(directory, `${stamp(now)}.json.gz`);
  for (let n = 2; fs.existsSync(file); n += 1) {
    file = path.join(directory, `${stamp(now)}-${n}.json.gz`);
  }
  fs.writeFileSync(
    file,
    zlib.gzipSync(`${JSON.stringify({ savedAt: now.toISOString(), targets }, null, 2)}\n`)
  );
  return {
    file,
    targets: _.map(targets, ({ id, name, tracks }) => ({ id, name, tracks: tracks.length }))
  };
};

module.exports = { readSnapshot, saveSnapshot, snapshotDirectory };
