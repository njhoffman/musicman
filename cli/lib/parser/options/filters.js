const _ = require('lodash');

const parseRating = (rating, type) => ({
  min: rating.split('-')[0],
  max: rating.split('-')[1],
  exclude: type === 'exclude'
});

// one value of a filter: a list for a multi value field, whose items a song needs all of; an empty
// value matches songs without the field, multi value or not
const parseValue = (text, multi) =>
  multi && text !== '' ? text.split(',').map(item => item.trim()) : text;

// field:a|b is { any: [a, b] }, for songs that match either
const parseField = (text, multi) =>
  text.includes('|')
    ? { any: text.split('|').map(item => parseValue(item.trim(), multi)) }
    : parseValue(text, multi);

const parseFilters = (optionList, config, commandName) => {
  const filters = {
    include: {},
    exclude: {},
    rating: { min: null, max: null, exclude: false }
  };

  optionList.forEach(option => {
    const [key, ...rest] = option.split(':');
    const val = rest.length ? rest.join(':') : undefined;
    const filterKey = key.replace(/^~/, '');
    const tagConfig = _.find(config.library.tags, { name: filterKey });
    const tagValue = `${val}`.replace(/"/g, '');
    const type = /^~/.test(key) ? 'exclude' : 'include';

    if (/^\d+(?:\.\d+)?$/.test(option) && commandName !== 'edit') {
      // if argument is numeric and not editing command, assume it's a rating
      filters.rating = parseRating(option, type);
    } else if (filterKey === 'rating') {
      filters.rating = parseRating(tagValue, type);
    } else if (tagConfig) {
      filters[type][filterKey] = parseField(tagValue, tagConfig.multi);
    }
  });
  return filters;
};

module.exports = parseFilters;
