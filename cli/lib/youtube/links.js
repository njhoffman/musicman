const _ = require('lodash');

// the 11-character id of a watch, youtu.be, shorts, live, embed or music.youtube.com url, or a bare id
const videoIdOf = text => {
  const value = _.trim(text);
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) {
    return value;
  }
  const match = value.match(
    /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)/
  );
  return match ? match[1] : null;
};

module.exports = { videoIdOf };
