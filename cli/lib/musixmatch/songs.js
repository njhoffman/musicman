const _ = require('lodash');

const { artistNames, songTitle } = require('../youtube/videos.js');

/**
 * What Musixmatch knows about a song, as the mx_ fields: moods and themes of its lyrics (mx_moods,
 * mx_themes), who they suit (mx_audience: G, PG, PG-13, R), mx_explicit (yes or no), mx_genre and
 * mx_popularity (0 to 100), and instrumental (yes) for a song without words. The moods are of the words, not of the sound.
 */

// the ISRCs in a tag, as Musixmatch has them: one holding several has ; or nothing between them
const isrcsOf = value =>
  _.uniq(
    `${value || ''}`
      .toUpperCase()
      .replace(/[-\s]/g, '')
      .match(/[A-Z]{2}[A-Z0-9]{3}\d{7}/g) || []
  );

// the most ISRCs of one song asked for
const mostIsrcs = 3;

// one name for a song's artist and title, however each place writes them, a key per name of the artist
const songKeys = ({ artist, title }) => {
  const name = songTitle(title);
  return name ? _.map(artistNames(artist), artistName => `${artistName}|${name}`) : [];
};

const isSameSong = (a, b) => _.intersection(songKeys(a), songKeys(b)).length > 0;

// the values of a multi value field, whose separator is the comma
const multiValue = values =>
  _.uniq(
    _.compact(
      _.map(values, value =>
        `${value}`
          .replace(/\s*,\s*/g, ' / ')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase()
      )
    )
  ).join(',');

// the fields of a song from Musixmatch's track and analysis, those it says nothing about left out
const songFields = (track, analysis) =>
  _.omitBy(
    {
      mx_moods: multiValue(_.get(analysis, 'moods.main_moods')),
      mx_themes: multiValue(_.map(_.get(analysis, 'themes.main_themes'), 'theme')),
      mx_audience: _.get(analysis, 'rating.audience') || '',
      mx_explicit: _.isNil(track.explicit) ? '' : track.explicit ? 'yes' : 'no',
      mx_genre: multiValue(
        _.map(_.get(track, 'primary_genres.music_genre_list'), 'music_genre.music_genre_name')
      ),
      mx_popularity: track.track_rating ? `${track.track_rating}` : '',
      instrumental: track.instrumental && !analysis ? 'yes' : ''
    },
    value => value === ''
  );

// an analysis can be there with every section empty
const isEmptyAnalysis = analysis =>
  !_.get(analysis, 'moods.main_moods.length') &&
  !_.get(analysis, 'themes.main_themes.length') &&
  !_.get(analysis, 'meaning.explanation');

/**
 * Looks a song { artist, title, isrc } up: the track of its ISRC (the first of several with an
 * analysis) and, when that has no analysis (it can be another release's), the one Musixmatch finds by name, as long as that is the same song. Resolves to
 * { track, analysis, asked }, track and analysis null when there are none, asked whether the analysis was
 * asked for (which counts against the plan's daily lyrics calls).
 */
const lookUp = async (client, { artist, title, isrc }) => {
  const trackOf = async switches =>
    _.get(await client.call('track.get', {}, switches), 'track', null);
  // Musixmatch answers some of the ISRCs it does not know with 400 (bad request) rather than nothing
  const trackOfIsrc = code =>
    trackOf({ for: `isrc:${code}` }).catch(err => {
      if (err.status === 400) {
        return null;
      }
      throw err;
    });
  const tracks = [];
  for (const code of _.take(isrcsOf(isrc), mostIsrcs)) {
    if (!_.some(tracks, 'has_lyrics_analysis')) {
      tracks.push(await trackOfIsrc(code));
    }
  }
  if (!_.some(tracks, 'has_lyrics_analysis') && artist && title) {
    const named = await trackOf({ artist, title });
    if (
      named &&
      isSameSong({ artist, title }, { artist: named.artist_name, title: named.track_name })
    ) {
      tracks.push(named);
    }
  }
  const found = _.compact(tracks);
  const analysed = _.find(found, 'has_lyrics_analysis');
  if (!analysed) {
    return { track: found[0] || null, analysis: null, asked: false };
  }
  const body = await client.call('track.lyrics.analysis.get', { track_id: analysed.track_id });
  const analysis = _.get(body, 'analysis', null);
  return {
    track: analysed,
    analysis: isEmptyAnalysis(analysis) ? null : analysis,
    asked: true
  };
};

/**
 * Keeps what a lookup found (the musixmatch table): the track's id, what the lyrics mean, and that the song was
 * looked up, so a run goes on where the last one stopped.
 */
const saveLookup = (db, songId, { track, analysis, asked }) =>
  db
    .prepare(
      `INSERT INTO musixmatch (song_id, track_id, status, meaning, asked) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (song_id) DO UPDATE SET track_id = excluded.track_id, status = excluded.status,
         meaning = excluded.meaning, asked = excluded.asked, looked_up_at = datetime('now')`
    )
    .run(
      songId,
      track ? track.track_id : null,
      analysis ? 'analysis' : track ? 'track' : 'none',
      _.get(analysis, 'meaning.explanation') || null,
      asked ? 1 : 0
    );

// the songs whose analysis was asked for today, in UTC as Musixmatch counts
const askedToday = db =>
  db
    .prepare('SELECT COUNT(*) AS count FROM musixmatch WHERE asked = 1 AND looked_up_at >= ?')
    .get(new Date().toISOString().slice(0, 10)).count;

// songs by path with their id, ISRC, whether they were looked up, and what their lyrics mean
const songRows = db =>
  new Map(
    _.map(
      db
        .prepare(
          `SELECT s.id, s.path, m.status, m.meaning,
             (SELECT value FROM song_tags t WHERE t.song_id = s.id AND t.value <> ''
               AND t.frame_id IN ('TSRC', 'TXXX.sp_isrc') ORDER BY t.frame_id LIMIT 1) AS isrc
           FROM songs s LEFT JOIN musixmatch m ON m.song_id = s.id`
        )
        .all(),
      row => [row.path, row]
    )
  );

// where a song is now: the long run of a library outlasts files moving
const pathOf = (db, songId) =>
  _.get(db.prepare('SELECT path FROM songs WHERE id = ?').get(songId), 'path', null);

module.exports = {
  askedToday,
  isrcsOf,
  lookUp,
  pathOf,
  saveLookup,
  songFields,
  songKeys,
  songRows
};
