const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { comparable } = require('../youtube/musicbrainz.js');

/**
 * The artists and artist_pictures tables (migration: artist pictures). An artist is found by its MusicBrainz
 * id, its Spotify id, or its name; the ids learned later are added to the row found, so the library's artist
 * and the same artist met on Spotify stay one.
 */

const nameKey = text => comparable(text) || _.toLower(_.trim(text));

const mbidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const spotifyIdPattern = /^[0-9A-Za-z]{22}$/;

const columns = `id, name, name_key AS nameKey, mbid, spotify_id AS spotifyId, in_library AS inLibrary,
  checked_at AS checkedAt, status, error`;

const byId = (db, id) => db.prepare(`SELECT ${columns} FROM artists WHERE id = ?`).get(id) || null;

/**
 * The artist row for { mbid, spotifyId, name }: by mbid, else spotifyId, else (only when neither id is
 * given, or no row has them) the one row with that name and no conflicting id. Null when none.
 */
const findArtist = (db, { mbid, spotifyId, name } = {}) => {
  if (mbid) {
    const row = db.prepare(`SELECT ${columns} FROM artists WHERE mbid = ?`).get(mbid);
    if (row) {
      return row;
    }
  }
  if (spotifyId) {
    const row = db.prepare(`SELECT ${columns} FROM artists WHERE spotify_id = ?`).get(spotifyId);
    if (row) {
      return row;
    }
  }
  if (!name) {
    return null;
  }
  const named = _.filter(
    db.prepare(`SELECT ${columns} FROM artists WHERE name_key = ?`).all(nameKey(name)),
    row => (!mbid || !row.mbid) && (!spotifyId || !row.spotifyId)
  );
  return named.length === 1 ? named[0] : null;
};

/**
 * The artist's row, created when missing; ids it lacks are added (one another row holds stays there).
 * inLibrary marks a library artist (never unmarked here). Returns the row.
 */
const saveArtist = (db, { name, mbid = null, spotifyId = null, inLibrary = false }) => {
  const found = findArtist(db, { mbid, spotifyId, name });
  if (!found) {
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO artists (name, name_key, mbid, spotify_id, in_library) VALUES (?, ?, ?, ?, ?)`
      )
      .run(name, nameKey(name), mbid, spotifyId, inLibrary ? 1 : 0);
    return byId(db, Number(lastInsertRowid));
  }
  const taken = (column, value) =>
    Boolean(
      value &&
      db.prepare(`SELECT 1 FROM artists WHERE ${column} = ? AND id <> ?`).get(value, found.id)
    );
  const addMbid = !found.mbid && mbid && !taken('mbid', mbid) ? mbid : null;
  const addSpotifyId =
    !found.spotifyId && spotifyId && !taken('spotify_id', spotifyId) ? spotifyId : null;
  // nothing new: no write, which every library artist would otherwise cost each time
  if (!addMbid && !addSpotifyId && (found.inLibrary || !inLibrary)) {
    return found;
  }
  db.prepare(
    `UPDATE artists SET mbid = COALESCE(mbid, ?), spotify_id = COALESCE(spotify_id, ?),
       in_library = MAX(in_library, ?) WHERE id = ?`
  ).run(addMbid, addSpotifyId, inLibrary ? 1 : 0, found.id);
  return byId(db, found.id);
};

/**
 * Makes the artist fromId part of intoId: its pictures move (one from an origin intoId has already goes), its
 * ids and library mark are added where intoId lacks them, and its row goes. Returns intoId's row.
 */
const mergeArtist = (db, fromId, intoId) => {
  const from = byId(db, fromId);
  db.prepare(
    `DELETE FROM artist_pictures WHERE artist_id = ? AND origin IN
       (SELECT origin FROM artist_pictures WHERE artist_id = ?)`
  ).run(fromId, intoId);
  db.prepare(`UPDATE artist_pictures SET artist_id = ? WHERE artist_id = ?`).run(intoId, fromId);
  db.prepare(`DELETE FROM artists WHERE id = ?`).run(fromId);
  db.prepare(
    `UPDATE artists SET mbid = COALESCE(mbid, ?), spotify_id = COALESCE(spotify_id, ?),
       in_library = MAX(in_library, ?) WHERE id = ?`
  ).run(from.mbid, from.spotifyId, from.inLibrary, intoId);
  return byId(db, intoId);
};

/**
 * Gives the artist its MusicBrainz id; when another row has that id already, the two are one artist and are
 * merged into that one. Returns the artist's row.
 */
const setMbid = (db, id, mbid) => {
  const other = db.prepare(`SELECT id FROM artists WHERE mbid = ? AND id <> ?`).get(mbid, id);
  if (other) {
    return mergeArtist(db, id, other.id);
  }
  db.prepare(`UPDATE artists SET mbid = ? WHERE id = ?`).run(mbid, id);
  return byId(db, id);
};

// what the lookup of an artist came to: found, none or failed (error why), at now
const markChecked = (db, id, { status, error = null, now = new Date() }) =>
  db
    .prepare(`UPDATE artists SET checked_at = ?, status = ?, error = ? WHERE id = ?`)
    .run(now.toISOString(), status, error, id);

const pictureColumns = `id, artist_id AS artistId, kind, source, origin, file, width, height, banned,
  added_at AS addedAt`;

// an artist's pictures, banned ones only with all: portraits first, then its own and added ones, Spotify's last
const picturesOf = (db, artistId, { all = false } = {}) =>
  db
    .prepare(
      `SELECT ${pictureColumns} FROM artist_pictures WHERE artist_id = ? ${all ? '' : 'AND banned = 0'}
       ORDER BY kind DESC,
         CASE source WHEN 'file' THEN 0 WHEN 'manual' THEN 1 WHEN 'theaudiodb' THEN 2
           WHEN 'fanarttv' THEN 3 ELSE 4 END, id`
    )
    .all(artistId);

// whether a picture from origin (its url, or its file) is kept for the artist, banned or not
const hasPicture = (db, artistId, origin) =>
  Boolean(
    db
      .prepare(`SELECT 1 FROM artist_pictures WHERE artist_id = ? AND origin = ?`)
      .get(artistId, origin)
  );

/** Keeps a picture: { kind, source, origin, file, width, height }. One from an origin kept already is left. */
const savePicture = (db, artistId, { kind, source, origin, file, width = null, height = null }) =>
  db
    .prepare(
      `INSERT INTO artist_pictures (artist_id, kind, source, origin, file, width, height)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (artist_id, origin) DO NOTHING`
    )
    .run(artistId, kind, source, origin, file, width, height).changes > 0;

const pictureById = (db, id) =>
  db.prepare(`SELECT ${pictureColumns} FROM artist_pictures WHERE id = ?`).get(id) || null;

// bans or unbans pictures by id; returns the ids that exist
const setBanned = (db, ids, banned) =>
  _.filter(
    ids,
    id =>
      db.prepare(`UPDATE artist_pictures SET banned = ? WHERE id = ?`).run(banned ? 1 : 0, id)
        .changes > 0
  );

// a lookup that failed is tried again a day after, not on every fetch
const retryFailedMs = 24 * 60 * 60 * 1000;

/**
 * Library artists not looked up yet, or whose lookup failed over a day before now (every one with refresh),
 * by name.
 */
const artistsToCheck = (db, { refresh = false, now = new Date() } = {}) =>
  db
    .prepare(
      `SELECT ${columns} FROM artists WHERE in_library = 1
         ${refresh ? '' : `AND (checked_at IS NULL OR (status = 'failed' AND checked_at < ?))`}
       ORDER BY name_key`
    )
    .all(...(refresh ? [] : [new Date(now.getTime() - retryFailedMs).toISOString()]));

/**
 * Removes the files in directory (the pictures musicman saved, a folder per artist) that no picture names:
 * those of rows a merge dropped and of addresses a source changed. The artists' own files are elsewhere and
 * never touched; a banned picture keeps its file, for unban. Returns the files removed.
 */
const pruneFiles = (db, directory) => {
  if (!fs.existsSync(directory)) {
    return [];
  }
  const named = new Set(
    _.map(db.prepare('SELECT file FROM artist_pictures WHERE file IS NOT NULL').all(), 'file')
  );
  const removed = [];
  _.each(fs.readdirSync(directory), folder => {
    const dir = path.join(directory, folder);
    if (!fs.statSync(dir).isDirectory()) {
      return;
    }
    _.each(fs.readdirSync(dir), name => {
      const file = path.join(dir, name);
      if (!named.has(file)) {
        fs.rmSync(file, { force: true });
        removed.push(file);
      }
    });
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  });
  return removed;
};

const counts = db =>
  db
    .prepare(
      `SELECT COUNT(*) AS artists, SUM(checked_at IS NOT NULL) AS checked,
         (SELECT COUNT(*) FROM artist_pictures WHERE banned = 0) AS pictures
       FROM artists WHERE in_library = 1`
    )
    .get();

module.exports = {
  pruneFiles,
  artistsToCheck,
  byId,
  counts,
  findArtist,
  hasPicture,
  markChecked,
  mbidPattern,
  mergeArtist,
  nameKey,
  pictureById,
  picturesOf,
  saveArtist,
  savePicture,
  setBanned,
  setMbid,
  spotifyIdPattern
};
