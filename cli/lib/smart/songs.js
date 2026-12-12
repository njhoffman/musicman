const _ = require('lodash');

const { playlistScope } = require('../sync/targets.js');
const fs = require('fs');
const path = require('path');

const { openLibrary } = require('../db/index.js');
const { shuffleOrder } = require('../spotify/shuffle.js');
const { arcOrder, energyOf } = require('./arc.js');

const numberOf = value => {
  const number = parseFloat(value);
  return _.isNaN(number) ? null : number;
};
const textOf = value => _.toLower(value) || null;

// the orders of a smart playlist: what each sorts by, and whether the highest comes first
const orders = {
  rating: { by: ({ rating }) => numberOf(rating), descending: true },
  // when the song came into the library database
  added: { by: (meta, added) => added || null, descending: true },
  year: { by: ({ year }) => numberOf(year), descending: true },
  popularity: { by: meta => numberOf(meta.sp_popularity), descending: true },
  artist: { by: ({ artist }) => textOf(artist) },
  title: { by: ({ title }) => textOf(title) },
  album: { by: ({ album }) => textOf(album) }
};
const randomOrder = 'random';
// rising by energy to a peak at two thirds, then falling (smart/arc.js)
const arcName = 'arc';
const orderNames = [..._.keys(orders), randomOrder, arcName];
// the orders that cannot be turned around
const oneWay = [randomOrder, arcName];

// an order as written (rating, or -rating for the other way around), or an error listing them
const checkOrder = order => {
  const name = `${order}`.replace(/^-/, '');
  if (!orderNames.includes(name) || (`${order}`.startsWith('-') && oneWay.includes(name))) {
    throw new Error(
      `A smart playlist's order is ${orderNames.join(', ')} (a - before one but random and arc turns it around), not '${order}'`
    );
  }
  return `${order}`;
};

const checkLimit = limit => {
  const count = Number(limit);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`A smart playlist's limit is a count of songs, not '${limit}'`);
  }
  return count;
};

// when each song came into the library database: absolute path to 'YYYY-MM-DD HH:MM:SS' (UTC)
const addedDates = config => {
  if (!fs.existsSync(_.get(config, 'db.path', ''))) {
    return new Map();
  }
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const db = openLibrary(config);
  try {
    return new Map(
      _.map(db.prepare('SELECT path, added_at FROM songs').all(), row => [
        path.join(baseDirectory, row.path),
        row.added_at
      ])
    );
  } finally {
    db.close();
  }
};

/**
 * Songs ([file, meta] pairs) in an order (orders, random, or null for the one they come in). Songs
 * without the value come last, whichever way it goes; equal ones keep their order.
 */
const sortSongs = (songs, order, { added = new Map(), random = Math.random } = {}) => {
  if (!order) {
    return songs;
  }
  if (order === randomOrder) {
    return shuffleOrder(songs, random);
  }
  if (order === arcName) {
    return arcOrder(songs, ([, meta]) => energyOf(meta || {}));
  }
  const { by, descending = false } = orders[order.replace(/^-/, '')];
  const [known, unknown] = _.partition(
    _.map(songs, song => ({ song, value: by(song[1] || {}, added.get(song[0])) })),
    ({ value }) => !_.isNil(value)
  );
  const direction = descending !== order.startsWith('-') ? 'desc' : 'asc';
  return _.map([..._.orderBy(known, ['value'], [direction]), ...unknown], 'song');
};

/**
 * The songs of a smart playlist now: those its terms find within playlist.scope, in its order, up to its limit. Resolves to
 * { songs, found }, found the number before the limit.
 */
const smartSongs = async (
  { terms, order = null, limit = null },
  { config, find, dates = addedDates, random }
) => {
  const all = _.filter(await find({ terms, config }), playlistScope(config));
  const isAdded = /^-?added$/.test(order || '');
  const sorted = sortSongs(all, order, { added: isAdded ? dates(config) : undefined, random });
  return { songs: limit ? _.take(sorted, limit) : sorted, found: all.length };
};

module.exports = {
  addedDates,
  checkLimit,
  checkOrder,
  oneWay,
  orderNames,
  smartSongs,
  sortSongs
};
