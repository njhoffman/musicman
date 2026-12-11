const _ = require('lodash');

// a bare video id, which any word of 11 letters may be
const bareId = /^[A-Za-z0-9_-]{11}$/;

// the 11-character id of a watch, youtu.be, shorts, live, embed or music.youtube.com url, or a bare id
const videoIdOf = text => {
  const value = _.trim(text);
  if (bareId.test(value)) {
    return value;
  }
  const match = value.match(
    /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)/
  );
  return match ? match[1] : null;
};

/**
 * The videos a command's terms name: the ids of the urls among them, and bare ids when every term is
 * one or a url. Words that only look like an id (bruce springsteen) are a search: none.
 */
const videoIdsIn = terms => {
  const ids = _.map(terms, videoIdOf);
  return _.every(ids) ? ids : _.compact(_.reject(ids, (id, i) => bareId.test(_.trim(terms[i]))));
};

module.exports = { videoIdOf, videoIdsIn };
