const _ = require('lodash');
const path = require('path');

const { getMeta, setMeta } = require('../db/database.js');

// set once every play up to the first fetch was read; until then each fetch goes on with older ones
const completeKey = 'plays.complete';
const defaultMonths = 6;
const defaultRating = 4.5;

const wait = ms =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

// saves plays, those known already left alone; resolves to how many were new
const savePlays = (db, plays) => {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO plays (played_at, artist, title, album, mbid) VALUES (?, ?, ?, ?, ?)'
  );
  db.exec('BEGIN');
  try {
    const added = _.sumBy(plays, ({ at, artist, title, album, mbid }) =>
      Number(insert.run(at, artist, title, album, mbid).changes)
    );
    db.exec('COMMIT');
    return added;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

const playBounds = db =>
  db
    .prepare(
      'SELECT count(*) AS count, min(played_at) AS oldest, max(played_at) AS newest FROM plays'
    )
    .get();

/**
 * Reads the account's Last.fm plays into the plays table: those newer than the newest kept, then, until
 * all of them were read once, the older ones, page by page (newest first), so a fetch stopped part way
 * goes on where it was. newerOnly skips the older ones. api is lastfm.js; onProgress({ page, pages,
 * added }) after each page. Resolves to { added, total, complete }.
 */
const fetchPlays = async ({
  db,
  creds,
  api,
  newerOnly = false,
  sleep = wait,
  pause = 250,
  now = Date.now,
  onProgress = _.noop
}) => {
  const { count, oldest, newest } = playBounds(db);
  let added = 0;
  const pages = async range => {
    let page = 1;
    let last;
    do {
      if (page > 1) {
        await sleep(pause);
      }
      const result = await api.playsPage(creds, { page, ...range });
      last = result.pages;
      added += savePlays(db, result.plays);
      onProgress({ page, pages: last, added });
      page += 1;
    } while (page <= last);
  };
  if (count > 0) {
    await pages({ from: newest + 1 });
  }
  const complete = Boolean(getMeta(db, completeKey));
  if (!complete && !newerOnly) {
    // a fixed end, so plays scrobbled meanwhile do not move the pages
    await pages({ to: count > 0 ? oldest - 1 : Math.floor(now() / 1000) });
    setMeta(db, completeKey, true);
  }
  return {
    added,
    total: playBounds(db).count,
    complete: complete || !newerOnly
  };
};

// an artist or title as plays and tags are compared: case, accents, (versions), feat. and punctuation dropped
const normal = text =>
  _.deburr(_.toLower(text))
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+.*\b(remaster(ed)?|live|version|edit|mix|mono|stereo)\b.*$/, '')
    .replace(/\s+(feat|ft|featuring)\.?\s.*$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const playKey = (artist, title) => `${normal(artist)}\t${normal(title)}`;

/**
 * The songs rated rating or more (null: every rated one) that no play since months ago matches, by
 * MusicBrainz id or by artist and title: [{ path, file, rating, lastPlayed }], lastPlayed in seconds or
 * null when never played. paths (relative), when given, keeps only these songs.
 */
const forgottenSongs = (
  db,
  { baseDirectory, months = defaultMonths, rating = defaultRating, paths = null, now = Date.now }
) => {
  const cutoff = Math.floor(now() / 1000) - Math.round(months * 30 * 86400);
  const lastByKey = new Map();
  const lastByMbid = new Map();
  _.each(db.prepare('SELECT played_at, artist, title, mbid FROM plays').all(), play => {
    const key = playKey(play.artist, play.title);
    lastByKey.set(key, Math.max(lastByKey.get(key) || 0, play.played_at));
    if (play.mbid) {
      lastByMbid.set(play.mbid, Math.max(lastByMbid.get(play.mbid) || 0, play.played_at));
    }
  });
  const songs = db
    .prepare(
      `SELECT s.path, s.rating, s.mb_track_id AS mbid,
         (SELECT value FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = 'TPE1') AS artist,
         (SELECT value FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = 'TIT2') AS title
       FROM songs s WHERE s.rating IS NOT NULL AND s.rating >= ? ORDER BY s.path`
    )
    .all(_.isNil(rating) ? 0 : rating);
  return _.compact(
    _.map(songs, song => {
      if (paths && !paths.has(song.path)) {
        return null;
      }
      const last =
        Math.max(
          lastByKey.get(playKey(song.artist || '', song.title || '')) || 0,
          (song.mbid && lastByMbid.get(song.mbid)) || 0
        ) || null;
      return last && last >= cutoff
        ? null
        : {
            path: song.path,
            file: path.join(baseDirectory, song.path),
            rating: song.rating,
            lastPlayed: last
          };
    })
  );
};

module.exports = {
  defaultMonths,
  defaultRating,
  fetchPlays,
  forgottenSongs,
  normal,
  playBounds,
  playKey,
  savePlays
};
