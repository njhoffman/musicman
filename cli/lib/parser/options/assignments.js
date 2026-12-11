const _ = require('lodash');

// a pair of quotes around a value is dropped, any other is part of it (12" Mix)
const unquoted = text => text.replace(/^"(.*)"$/s, '$1');

// a rating to write: half steps from 0 to rating.max, or empty to remove it
const ratingOf = (text, config) => {
  const max = _.get(config, 'rating.max', 5);
  if (text !== '' && !(/^\d+(?:\.\d+)?$/.test(text) && text <= max && Number.isInteger(text * 2))) {
    throw new Error(`Not a rating: '${text}', ratings go from 0 to ${max} in half steps`);
  }
  return text;
};

const parseAssignments = (optionList, config, commandName) => {
  const assignments = {};

  optionList.forEach(option => {
    if (/^\d+(?:\.\d+)?$/.test(option)) {
      if (commandName === 'edit') {
        assignments.rating = ratingOf(option, config);
      }
      return;
    }
    const end = option.indexOf('=');
    if (end === -1) {
      return;
    }
    const key = option.slice(0, end);
    const tagValue = unquoted(option.slice(end + 1));
    const tagConfig = _.find(config.library.tags, { name: key });

    if (key === 'rating') {
      assignments.rating = commandName === 'edit' ? ratingOf(tagValue, config) : tagValue;
    } else if (tagConfig) {
      // just assign whole string if not a multi field
      assignments[key] = tagConfig.multi ? tagValue.split(',').map(tv => tv.trim()) : tagValue;
    }
  });
  return assignments;
};

module.exports = parseAssignments;
