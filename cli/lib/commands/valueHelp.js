const _ = require('lodash');

const { checks } = require('../check/index.js');
const { fieldEntry } = require('../fields/catalog.js');

/**
 * A one-line description of each value a switch completes, by the switch's placeholder (format,
 * repeat, order, checks, fields): completion shows it beside the value, and the switch's own help
 * entry stays its preview.
 */
const orderHelp = {
  rating: 'Highest rated first',
  added: 'Newest in the library first',
  year: 'Newest year first',
  popularity: 'Most popular on Spotify first',
  artist: 'By artist, A to Z',
  title: 'By title, A to Z',
  album: 'By album, A to Z'
};
const reversed = {
  rating: 'Lowest rated first',
  added: 'Oldest in the library first',
  year: 'Oldest year first',
  popularity: 'Least popular on Spotify first',
  artist: 'By artist, Z to A',
  title: 'By title, Z to A',
  album: 'By album, Z to A'
};

const valueHelp = {
  format: {
    default: 'The aligned view, for reading',
    oneline: 'One line a song, as --fzf reads them',
    csv: 'Comma separated values, a header first',
    tsv: 'Tab separated lines',
    json: 'Data, for scripts and status bars',
    html: 'An HTML page of tables'
  },
  repeat: {
    off: 'Do not repeat',
    playlist: 'Repeat the songs',
    track: 'Repeat the song playing'
  },
  kind: {
    portrait: 'Placed like an album cover',
    background: 'Wide, about 16:9, for full-screen looks'
  },
  order: {
    ...orderHelp,
    ..._.mapKeys(reversed, (text, name) => `-${name}`),
    random: 'In random order',
    arc: 'By energy, rising to a peak at two thirds and down again'
  },
  checks: {
    ..._.fromPairs(
      _.map(checks, ({ name, description }) => [name, _.upperFirst(description || name)])
    ),
    // shorter than the check's own description, to fit a line
    artwork: 'Songs without a cover, a broken one, or singles on the default image'
  }
};

/** The description of a value of a switch whose placeholder is kind, or undefined. */
const valueDescription = (kind, word) => {
  if (kind === 'fields') {
    const entry = fieldEntry(word);
    return entry ? entry.summary : undefined;
  }
  return _.get(valueHelp, [kind, word]);
};

module.exports = { valueDescription, valueHelp };
