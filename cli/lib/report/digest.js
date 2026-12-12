const _ = require('lodash');

const { isFilledField } = require('../history/changes.js');
const { downloadedFiles, pendingTracks, readManifest } = require('../sync/download.js');

const topCount = 10;

// SQLite's datetime('now') text (UTC) for a Date
const sqliteTime = date => date.toISOString().replace('T', ' ').slice(0, 19);

/**
 * What changed in the library since a Date, and what waits: { since, rated, imported, tags, plays,
 * spotify, waiting }. rated: the songs rated for the first time and those rated again; imported: the
 * songs that came into the library; tags: the changes of fields edited by hand, by field; plays: the
 * Last.fm plays kept (scrobble fetch) and the most played songs; spotify: the tracks pushed to and the
 * changes pulled from Spotify; waiting: unrated songs, Spotify matches to review, songs Spotify lacks,
 * and the tracks of the download manifest and the downloads not imported yet (given, as they are files).
 */
const digest = (db, { since, manifest = null, downloads = 0 }) => {
  const from = since.toISOString();
  const ratings = db
    .prepare(
      `SELECT coalesce((SELECT s.path FROM songs s WHERE s.audio_hash = c.song_hash LIMIT 1), c.song_path)
         AS path, c.value, c.previous
       FROM changes c WHERE c.at >= ? AND c.kind = 'set' AND c.field = 'rating' ORDER BY c.id`
    )
    .all(from);
  // a song rated twice in the period counts once, with its last rating
  const lastRatings = _.values(_.keyBy(ratings, 'path'));
  const imported = db
    .prepare('SELECT path FROM songs WHERE added_at >= ? ORDER BY added_at, path')
    .all(sqliteTime(since));
  const fieldChanges = _.filter(
    db
      .prepare(
        `SELECT field, kind FROM changes
         WHERE at >= ? AND field IS NOT NULL AND field <> 'rating'`
      )
      .all(from),
    ({ field }) => !isFilledField(field)
  );
  const plays = db
    .prepare('SELECT artist, title FROM plays WHERE played_at >= ?')
    .all(Math.floor(since.getTime() / 1000));
  const pushed = db
    .prepare(
      `SELECT c.action, c.target_name AS target FROM spotify_changes c
       JOIN history_runs r ON r.id = c.run_id WHERE r.started_at >= ?`
    )
    .all(from);
  // the values sync --pull wrote, without the filled-in fields it fills along the way
  const pulled = _.reject(
    db
      .prepare(
        `SELECT c.field FROM changes c JOIN history_runs r ON r.id = c.run_id
         WHERE c.at >= ? AND r.command = 'sync' AND r.args LIKE '%--pull%'`
      )
      .all(from),
    ({ field }) => isFilledField(field)
  ).length;
  const count = sql => Number(db.prepare(sql).get().n);
  return {
    since: from,
    rated: {
      first: _.filter(ratings, ({ previous }) => _.isNil(previous) || previous === '').length,
      again: _.filter(ratings, ({ previous }) => !_.isNil(previous) && previous !== '').length,
      top: _.take(_.orderBy(lastRatings, [({ value }) => Number(value)], ['desc']), topCount).map(
        ({ path, value }) => ({ path, rating: Number(value) })
      )
    },
    imported: { count: imported.length, paths: _.take(_.map(imported, 'path'), topCount) },
    tags: _.orderBy(
      _.map(_.groupBy(fieldChanges, 'field'), (changes, field) => ({
        field,
        changes: changes.length
      })),
      ['changes', 'field'],
      ['desc', 'asc']
    ),
    plays: {
      count: plays.length,
      top: _.take(
        _.orderBy(
          _.map(
            _.groupBy(plays, ({ artist, title }) => `${artist}\t${title}`),
            (group, key) => ({
              artist: key.split('\t')[0],
              title: key.split('\t')[1],
              plays: group.length
            })
          ),
          ['plays', 'artist'],
          ['desc', 'asc']
        ),
        topCount
      )
    },
    spotify: {
      added: _.filter(pushed, { action: 'add' }).length,
      removed: _.filter(pushed, { action: 'remove' }).length,
      playlists: _.uniq(_.compact(_.map(pushed, 'target'))).sort(),
      pulled
    },
    waiting: {
      unrated: count('SELECT count(*) AS n FROM songs WHERE rating IS NULL'),
      review: count("SELECT count(*) AS n FROM spotify_matches WHERE status = 'review'"),
      missing: count("SELECT count(*) AS n FROM spotify_matches WHERE status = 'missing'"),
      manifest: manifest ? _.size(manifest.tracks) : 0,
      downloads
    }
  };
};

// the digest of the library since a Date, with the download manifest's tracks left to download and the
// downloads left to import, read from sync.downloadDirectory (none without one)
const libraryDigest = (db, config, since) => {
  const directory = _.get(config, 'sync.downloadDirectory');
  const files = directory ? downloadedFiles(config) : [];
  const manifest = directory ? readManifest(config) : null;
  return digest(db, {
    since,
    manifest: manifest ? { tracks: pendingTracks(manifest, files) } : null,
    downloads: files.length
  });
};

module.exports = { digest, libraryDigest, sqliteTime };
