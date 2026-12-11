const _ = require('lodash');
const { execFile } = require('child_process');

// how long a drawing of the menu waits for sleeve; its answer is there for the next one
const sleeveWait = 900;
const sleeveTimeout = 5000;

// lyrics text with times: <00:12.34> before words, [00:12.34] before lines
const wordTimes = /<\d+:\d\d(\.\d+)?>/;
const lineTimes = /\[\d+:\d\d(\.\d+)?\]/;

/**
 * How sleeve's lyrics are timed: words, lines, plain, instrumental, or null without any. lyrics is sleeve's
 * ({ synced, instrumental, lines: [{ text, words }] }).
 */
const sleeveKind = lyrics => {
  if (!lyrics) {
    return null;
  }
  if (lyrics.instrumental) {
    return 'instrumental';
  }
  if (_.isEmpty(lyrics.lines)) {
    return null;
  }
  if (_.some(lyrics.lines, line => !_.isEmpty(line.words))) {
    return 'words';
  }
  return lyrics.synced ? 'lines' : 'plain';
};

// the same of the lyrics tags of a file, as the library database has them ([{ frame_id, value }])
const tagKind = rows => {
  const texts = _.map(rows, ({ frame_id: frame, value }) => {
    let data = value;
    try {
      data = JSON.parse(value);
    } catch {
      // the text itself
    }
    if (frame === 'SYLT') {
      return _.isEmpty(_.get(data, 'synchronisedText')) ? '' : '[0:00]';
    }
    return `${_.get(data, 'text', _.isString(data) ? data : '')}`;
  });
  const text = texts.join('\n');
  if (wordTimes.test(text)) {
    return 'words';
  }
  if (lineTimes.test(text)) {
    return 'lines';
  }
  return text.trim() ? 'plain' : null;
};

// the lyrics of sleeve's answer: how they are timed, and who they, or their word times, are from
const sleeveLyrics = best => {
  const kind = sleeveKind(_.get(best, 'lyrics'));
  const words = kind === 'words' && _.get(best, 'wordsFrom.provider');
  return kind && { kind, source: words || _.get(best, 'provider') || 'sleeve' };
};

// what sleeve says plays, with its lyrics; null when it cannot be asked
const askSleeve = (exec = execFile) =>
  new Promise(resolve =>
    exec(
      'sleeve',
      ['now', '--once', '--json'],
      { timeout: sleeveTimeout, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout) => {
        try {
          resolve(err ? null : JSON.parse(stdout));
        } catch {
          resolve(null);
        }
      }
    )
  );

const same = (a, b) => _.toLower(_.trim(a)) === _.toLower(_.trim(b));

// whether sleeve's answer is about this track (it can still be at the one before)
const aboutTrack = (answer, track) => {
  const theirs = _.get(answer, 'track');
  return Boolean(
    theirs &&
    (track.trackId && theirs.spotifyId
      ? track.trackId === theirs.spotifyId
      : same(theirs.title, track.title) && same(theirs.artist, track.artist))
  );
};

/**
 * A lyricsOf({ track }, { file }) for the menu: the playing song's lyrics, { kind, source } or null: how
 * they are timed and where they are from, as sleeve
 * (https://github.com/njhoffman/sleeve) shows them, word times it found online included; without
 * sleeve's answer, by the lyrics tags of the song's file (tags(file): their database rows).
 */
const lyricsReader = ({ ask = askSleeve, tags = () => [], waitMs = sleeveWait } = {}) => {
  let asked = { key: null, answer: null };
  return async ({ track }, { file = null } = {}) => {
    const key = track.trackId || track.file || `${track.artist}-${track.title}`;
    if (asked.key !== key) {
      const mine = { key, answer: null };
      asked = mine;
      mine.pending = ask().then(answer => {
        mine.answer = aboutTrack(answer, track) ? answer : null;
        if (!_.get(mine.answer, 'lyrics.best') && asked === mine) {
          // asked again at the next drawing, sleeve may still be looking
          asked = { key: null, answer: null };
        }
      });
    }
    const { pending } = asked;
    const mine = asked;
    let timer;
    await Promise.race([
      pending,
      new Promise(resolve => {
        timer = setTimeout(resolve, waitMs);
      })
    ]);
    clearTimeout(timer);
    if (mine.answer) {
      return sleeveLyrics(_.get(mine.answer, 'lyrics.best'));
    }
    const kind = tagKind(file ? tags(file) : []);
    return kind && { kind, source: 'file' };
  };
};

module.exports = { lyricsReader, sleeveKind, tagKind };
