const _ = require('lodash');

const { filterProblems } = require('musicman-common/config/validator.js');
const { joinTerms } = require('./presets.js');

/**
 * The terms of a smart playlist as rows a builder edits: { field, match, values }, match being any (one
 * of the values), all (every one, multi value fields), or none. The rating has one value: a number (and
 * up), a range, or '' for unrated. A text row holds the terms that are no such row: free text words, and
 * filters mixing any and all.
 */
const textField = 'text';
const ratingField = 'rating';

const tagOf = (field, config) => _.find(_.get(config, 'library.tags'), { name: field });

const rowOf = (term, config) => {
  const [, not, field, text] = /^(~?)([\w-]+):(.*)$/.exec(term) || [];
  const tag = tagOf(field, config);
  const match = not ? 'none' : 'any';
  if (field === ratingField && !text.includes('|')) {
    return { field, match, values: [text] };
  }
  if (!tag) {
    return { field: textField, match: 'all', values: [term] };
  }
  const values = _.map(text.split('|'), _.trim);
  if (!tag.multi || !_.some(values, value => value.includes(','))) {
    return { field, match, values };
  }
  if (values.length > 1) {
    return { field: textField, match: 'all', values: [term] };
  }
  // a song left out has none of ~field:a,b
  return { field, match: not ? 'none' : 'all', values: _.map(text.split(','), _.trim) };
};

const rowsOf = (terms, config) => {
  const rows = _.map(terms, term => rowOf(term, config));
  const [texts, fields] = _.partition(rows, { field: textField });
  return texts.length
    ? [...fields, { field: textField, match: 'all', values: _.flatMap(texts, 'values') }]
    : fields;
};

// the terms of one row; none for a row without values yet
const termsOfRow = ({ field, match, values }, config) => {
  const given = _.uniq(_.map(values, value => _.trim(value)));
  if (field === textField) {
    return _.compact(given);
  }
  if (given.length === 0) {
    return [];
  }
  const odd = _.find(given, value => value.includes('|'));
  if (odd) {
    throw new Error(`A filter value cannot hold a |: '${odd}'`);
  }
  const multi = Boolean(_.get(tagOf(field, config), 'multi'));
  const joined = given.join(match === 'all' && multi ? ',' : '|');
  return [`${match === 'none' ? '~' : ''}${field}:${joined}`];
};

const termsOf = (rows, config) => _.flatMap(rows, row => termsOfRow(row, config));

const ratingText = value => {
  if (!value) {
    return 'unrated';
  }
  const [min, max] = value.split('-');
  if (_.isNil(max)) {
    return `${min} and up`;
  }
  return Number(min) === Number(max) ? `exactly ${min}` : `${min} to ${max}`;
};

// a row in words: context is any of Mellow, Relax
const describeRow = ({ field, match, values }) => {
  if (field === textField) {
    return `artist or title has ${values.join(' ')}`;
  }
  if (field === ratingField) {
    return `rating is ${match === 'none' ? 'not ' : ''}${ratingText(values[0])}`;
  }
  const shown = _.map(values, value => value || '(nothing)').join(', ');
  const several = values.length > 1;
  return `${field} ${
    {
      any: several ? 'is any of' : 'is',
      all: 'has all of',
      none: several ? 'is none of' : 'is not'
    }[match]
  } ${shown}`;
};

/**
 * Refuses terms whose field:value names a field that is not a library tag (or rating): search would
 * take it as free text and the playlist would quietly match something else. Also a field given twice,
 * of which a search takes the last only, and a rating that is none. Free text words and mpc style pairs
 * pass.
 */
const checkTerms = (terms, config) => {
  if (terms.length === 0) {
    throw new Error('A smart playlist needs search terms, e.g. context:Study rating:4.5');
  }
  const fieldNames = new Set(_.map(_.get(config, 'library.tags'), 'name'));
  const filterLike = _.filter(terms, term => /^~?[\w-]+:/.test(term));
  const [problem] = filterProblems(filterLike, fieldNames);
  if (problem) {
    throw new Error(
      `Filter ${problem}: fields are rating, ${_.sortBy([...fieldNames]).join(', ')}`
    );
  }
  const fields = _.map(filterLike, term => term.split(':')[0]);
  const repeated = _.find(fields, (field, i) => fields.indexOf(field) < i);
  if (repeated) {
    throw new Error(
      `${repeated} is there twice: ${repeated}:a,b finds songs with both values, ${repeated}:a|b with either`
    );
  }
  const rating = _.find(
    filterLike,
    term => /^~?rating:/.test(term) && !/^~?rating:(\d+(\.\d+)?(-\d+(\.\d+)?)?)?$/.test(term)
  );
  if (rating) {
    throw new Error(`Filter ${rating}: a rating is a number (and up) or a range, rating:4-4.5`);
  }
};

// a preset's terms and settings in one line
const describePreset = ({ terms, order, limit, spotify }) =>
  _.compact([
    joinTerms(terms),
    order && `by ${order}`,
    limit && `first ${limit}`,
    spotify && 'kept on Spotify'
  ]).join(', ');

module.exports = {
  checkTerms,
  describePreset,
  describeRow,
  ratingField,
  ratingText,
  rowsOf,
  termsOf,
  textField
};
