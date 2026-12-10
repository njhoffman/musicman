const _ = require('lodash');

const { videoIdOf } = require('./links.js');
const { videoUrlFrame } = require('./videos.js');

/**
 * The library's songs and their YouTube videos: which have none yet, and what searching for the others
 * found (the video_searches table, for songs without a sure video).
 */

// songs by path with what a search needs: their id and length, whether they have a video, the status of
// an earlier search, the video they were imported from (own), and other YouTube videos their tags link
const songRows = db => {
  const rows = db
    .prepare(
      `SELECT s.id, s.path, s.duration, v.status,
         EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = s.id AND t.frame_id = ?
           AND t.value != '') AS found
       FROM songs s LEFT JOIN video_searches v ON v.song_id = s.id`
    )
    .all(videoUrlFrame);
  const links = _.groupBy(
    db
      .prepare(
        `SELECT song_id, frame_id, value FROM song_tags
         WHERE value LIKE '%youtu%' AND frame_id NOT IN ('USLT', ?)`
      )
      .all(videoUrlFrame),
    'song_id'
  );
  return new Map(
    _.map(rows, row => {
      const [own, others] = _.partition(links[row.id] || [], { frame_id: 'TXXX.yt_url' });
      const ids = list => _.uniq(_.compact(_.map(list, ({ value }) => videoIdOf(value))));
      return [
        row.path,
        { ..._.omit(row, 'found'), found: Boolean(row.found), own: ids(own), links: ids(others) }
      ];
    })
  );
};

const songIdAt = (db, songPath) =>
  _.get(db.prepare('SELECT id FROM songs WHERE path = ?').get(songPath), 'id', null);

// stores that a search found no sure video for a song: the candidates to review, or none
const saveSearch = (db, songId, candidates, status = candidates.length > 0 ? 'review' : 'none') =>
  db
    .prepare(
      `INSERT INTO video_searches (song_id, status, candidates) VALUES (?, ?, ?)
       ON CONFLICT (song_id) DO UPDATE SET status = excluded.status,
         candidates = excluded.candidates, searched_at = datetime('now')`
    )
    .run(songId, status, JSON.stringify(candidates));

const clearSearch = (db, songId) =>
  db.prepare('DELETE FROM video_searches WHERE song_id = ?').run(songId);

// the candidates of a song waiting for review
const candidatesOf = (db, songId) => {
  const row = db
    .prepare("SELECT candidates FROM video_searches WHERE song_id = ? AND status = 'review'")
    .get(songId);
  return row ? JSON.parse(row.candidates) : [];
};

module.exports = { candidatesOf, clearSearch, saveSearch, songIdAt, songRows };
