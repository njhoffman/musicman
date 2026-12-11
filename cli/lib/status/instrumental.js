const _ = require('lodash');
const path = require('path');

/**
 * Whether a song is an instrumental, which is not the same as one whose lyrics are missing: the
 * instrumental field (yes or no, given by hand or by musicman musixmatch), else lyrics that only say so, as
 * lyrics sites have for them. Without either, sleeve may know (menu/lyrics.js).
 */

const instrumentalFrame = 'TXXX.instrumental';
const factFrames = [instrumentalFrame, 'USLT', 'SYLT'];

// the text of a lyrics tag, as the library database has it ({ frame_id, value })
const lyricsText = ({ frame_id: frame, value }) => {
  let data = value;
  try {
    data = JSON.parse(value);
  } catch {
    // the text itself
  }
  if (frame === 'SYLT') {
    return _.map(_.get(data, 'synchronisedText'), 'text').join('\n');
  }
  return `${_.get(data, 'text', _.isString(data) ? data : '')}`;
};

// lyrics of the one word: [Instrumental], with a time before it or not
const saysInstrumental = text =>
  /^\W*instrumental\W*$/i.test(text.replace(/[[<]\d+:\d\d(\.\d+)?[\]>]/g, ''));

/**
 * The tags ({ frame_id, value }) of a song as true (an instrumental), false (it has words), or null when they do
 * not say.
 */
const instrumentalOf = rows => {
  const field = _.toLower(_.trim(_.get(_.find(rows, { frame_id: instrumentalFrame }), 'value')));
  if (['yes', 'no'].includes(field)) {
    return field === 'yes';
  }
  const texts = _.filter(
    _.map(_.reject(rows, { frame_id: instrumentalFrame }), lyricsText),
    _.trim
  );
  return texts.length > 0 ? _.every(texts, saysInstrumental) : null;
};

// the tags of a library file (absolute path) that say it
const instrumentalTags = (db, config, file) =>
  db
    .prepare(
      `SELECT t.frame_id, t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE s.path = ? AND t.frame_id IN (${_.map(factFrames, () => '?').join(', ')})`
    )
    .all(path.relative(path.resolve(config.mpd.baseDirectory), file), ...factFrames);

module.exports = { instrumentalFrame, instrumentalOf, instrumentalTags };
