const _ = require('lodash');

// where the arc peaks, as a share of the list
const peakAt = 2 / 3;

const numberOf = value => {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * A song's energy from 0 to 1, the mean of what Essentia measured (meta by field name):
 * es_danceability (0 to about 3), es_mood_party, es_mood_aggressive, 1 - es_mood_relaxed, and bpm
 * (70 to 170) where the tag has one; null for a song not analysed.
 */
const energyOf = meta => {
  const parts = [];
  const danceability = numberOf(meta.es_danceability);
  if (danceability !== null) {
    parts.push(_.clamp(danceability / 3, 0, 1));
  }
  _.each(['es_mood_party', 'es_mood_aggressive'], name => {
    const value = numberOf(meta[name]);
    if (value !== null) {
      parts.push(_.clamp(value, 0, 1));
    }
  });
  const relaxed = numberOf(meta.es_mood_relaxed);
  if (relaxed !== null) {
    parts.push(1 - _.clamp(relaxed, 0, 1));
  }
  // most files have no bpm, or 0
  const bpm = numberOf(meta.bpm);
  if (bpm) {
    parts.push(_.clamp((bpm - 70) / 100, 0, 1));
  }
  return parts.length > 0 ? _.mean(parts) : null;
};

/**
 * Items in an arc by energy (energy(item), null for unknown): rising from the calmest to the highest at
 * two thirds of the list, then falling again. Going down from the peak, each item joins the side
 * (rise or fall) that has the larger share of its places left, so both slopes fall off evenly. Items
 * without an energy come after, in the order they came in.
 */
const arcOrder = (items, energy) => {
  const [known, unknown] = _.partition(
    _.map(items, (item, i) => ({ item, i, value: energy(item) })),
    ({ value }) => !_.isNil(value)
  );
  const sorted = _.orderBy(known, ['value', 'i'], ['desc', 'asc']);
  if (sorted.length === 0) {
    return _.map(unknown, 'item');
  }
  const [peak, ...rest] = sorted;
  const peakIndex = Math.round(peakAt * (sorted.length - 1));
  const rise = [];
  const fall = [];
  const riseSlots = peakIndex;
  const fallSlots = sorted.length - 1 - peakIndex;
  _.each(rest, entry => {
    const riseLeft = riseSlots ? (riseSlots - rise.length) / riseSlots : 0;
    const fallLeft = fallSlots ? (fallSlots - fall.length) / fallSlots : 0;
    // a tie goes to the fall, so the rise starts from the calmest
    if (rise.length < riseSlots && (riseLeft > fallLeft || fall.length >= fallSlots)) {
      rise.push(entry);
    } else {
      fall.push(entry);
    }
  });
  // rise was filled from the peak down, so it is played the other way
  return _.map([...rise.reverse(), peak, ...fall, ...unknown], 'item');
};

const energyFrames = {
  'TXXX.es_danceability': 'es_danceability',
  'TXXX.es_mood_party': 'es_mood_party',
  'TXXX.es_mood_aggressive': 'es_mood_aggressive',
  'TXXX.es_mood_relaxed': 'es_mood_relaxed',
  TBPM: 'bpm'
};

/** The energy of the library songs with a Spotify id, by that id (shuffle --order arc). */
const libraryEnergies = db => {
  const frames = _.keys(energyFrames);
  const rows = db
    .prepare(
      `SELECT id.value AS trackId, t.frame_id AS frame, t.value
       FROM song_tags id JOIN song_tags t ON t.song_id = id.song_id
       WHERE id.frame_id = 'TXXX.sp_track_id' AND t.frame_id IN (${_.map(frames, () => '?').join(', ')})`
    )
    .all(...frames);
  return new Map(
    _.map(_.groupBy(rows, 'trackId'), (values, trackId) => [
      trackId,
      energyOf(_.fromPairs(_.map(values, ({ frame, value }) => [energyFrames[frame], value])))
    ])
  );
};

module.exports = { arcOrder, energyOf, libraryEnergies };
