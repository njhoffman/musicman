const _ = require('lodash');

const {
  labelStats,
  lyricsMoods,
  moodthemeSettings,
  notableMoods
} = require('../analyze/moodthemes.js');

/**
 * The values of fields used in the library as { field, value, count }, most used first. Values that
 * differ only in case are one, spelled the way most songs spell it.
 */
const libraryTagValues = (db, fields) => {
  if (!fields.length) {
    return [];
  }
  const byId = _.keyBy(fields, 'id');
  const rows = db
    .prepare(
      `SELECT frame_id, value, COUNT(*) AS count FROM song_tags
       WHERE frame_id IN (${_.map(fields, () => '?').join(', ')})
       GROUP BY frame_id, value`
    )
    .all(..._.map(fields, 'id'));
  const merged = _.map(
    _.groupBy(
      _.filter(rows, ({ value }) => _.trim(value)),
      ({ frame_id: id, value }) => `${id}\u0000${_.toLower(_.trim(value))}`
    ),
    group => ({
      field: byId[group[0].frame_id].name,
      value: _.trim(_.maxBy(group, 'count').value),
      count: _.sumBy(group, 'count')
    })
  );
  return _.orderBy(merged, ['count', 'value'], ['desc', 'asc']);
};

const hasValue = (meta, { field, value }) =>
  _.some(
    `${(meta && meta[field]) || ''}`.split(','),
    item => _.toLower(item.trim()) === _.toLower(value)
  );

// the values of a multi value field; stored values can carry empty items (a trailing comma)
const valuesOf = (meta, field) =>
  _.compact(_.map(`${(meta && meta[field]) || ''}`.split(','), _.trim));

// the field moods are suggested for
const moodFieldOf = config => _.get(config, 'analyze.moods.field') || 'mood';

/**
 * The tags suggested for a song that it does not have, as { field, value }: its es_mood_suggested (from
 * analyze --suggest-moods), then those of newMoods (createSuggester) the library has as a tag (known).
 */
const offeredTags = (meta, { moodField = 'mood', newMoods = [] } = {}) =>
  _.uniqBy(
    [
      ..._.map(valuesOf(meta, 'es_mood_suggested'), value => ({ field: moodField, value })),
      ..._.map(_.filter(newMoods, 'known'), tag => _.pick(tag, ['field', 'value']))
    ].filter(tag => !hasValue(meta, tag)),
    ({ field, value }) => `${field}:${_.toLower(value)}`
  );

/**
 * Suggests moods from a song's mood and theme labels (es_moodtheme_scores) and its lyrics' moods
 * (mx_moods). newMoods(meta) is [{ field, value, known }], known for a tag the library has in one of fields
 * ({ name, id }); suggested(meta) is what to offer as tags (offeredTags). They are judged by figures of the
 * whole library (the labels' means, the moods in use), read from openDb() (null without a library) when first
 * needed and again once they are keepMs old.
 */
const createSuggester = ({ config, fields, openDb, keepMs = Infinity, now = Date.now }) => {
  const moodField = moodFieldOf(config);
  const moodFrame = _.get(_.find(_.get(config, 'library.tags'), { name: moodField }), 'id');
  const moodthemes = moodthemeSettings(config);
  // a label with a synonym is the tag of that name, in whichever field the library has it
  const synonyms = _.mapKeys(moodthemes.synonyms, (value, label) => _.toLower(label));
  let kept = null;
  let keptAt = 0;

  const readBasis = () => {
    const db = openDb();
    if (!db) {
      return null;
    }
    try {
      return {
        stats: labelStats(db, moodthemes),
        // a row can hold a comma list of moods
        used: _.flatMap(libraryTagValues(db, [{ name: moodField, id: moodFrame }]), ({ value }) =>
          _.map(value.split(','), _.trim)
        ),
        tags: libraryTagValues(db, fields),
        // songs with each of Musixmatch's moods
        lyrics: _.mapValues(
          _.keyBy(libraryTagValues(db, [{ name: 'mx_moods', id: 'TXXX.mx_moods' }]), ({ value }) =>
            _.toLower(value)
          ),
          'count'
        )
      };
    } finally {
      db.close();
    }
  };
  const basisNow = () => {
    if (!kept || now() - keptAt >= keepMs) {
      kept = readBasis();
      keptAt = now();
    }
    return kept;
  };

  const newMoods = meta => {
    const lyrics = valuesOf(meta, 'mx_moods');
    if (!moodFrame || !(_.get(meta, 'es_moodtheme_scores') || lyrics.length)) {
      return [];
    }
    const basis = basisNow();
    if (!basis) {
      return [];
    }
    const tagOf = mood => {
      const value = synonyms[_.toLower(mood)] || mood;
      const known = _.find(basis.tags, tag => _.toLower(tag.value) === _.toLower(value));
      return known
        ? { field: known.field, value: known.value, known: true }
        : { field: moodField, value };
    };
    const given = _.filter(_.keys(synonyms), label =>
      _.some([moodField, ..._.map(fields, 'name')], field =>
        hasValue(meta, { ...tagOf(label), field })
      )
    );
    const own = [...valuesOf(meta, moodField), ...valuesOf(meta, 'es_mood_suggested'), ...given];
    const moods = [
      ...notableMoods(meta.es_moodtheme_scores, basis.stats, moodthemes, [
        ..._.reject(basis.used, value => synonyms[_.toLower(value)]),
        ...own
      ]),
      // a mood of the lyrics the library uses is suggested too, unless the song has that tag
      ...lyricsMoods(
        _.reject(lyrics, mood => hasValue(meta, tagOf(mood))),
        basis.lyrics,
        moodthemes,
        own
      )
    ];
    return _.uniqBy(_.map(moods, tagOf), ({ field, value }) => `${field}:${_.toLower(value)}`);
  };

  return {
    newMoods,
    suggested: meta => offeredTags(meta, { moodField, newMoods: newMoods(meta) })
  };
};

module.exports = {
  createSuggester,
  hasValue,
  libraryTagValues,
  moodFieldOf,
  offeredTags,
  valuesOf
};
