const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * MPD's shuffle modes besides its random: the queue itself put in another order, once, with random off.
 * albums plays whole albums in random order, each in its own order; ratings a random order in which
 * higher rated songs tend to come sooner. The song playing keeps playing.
 */

// how much sooner a song tends to come per star over another (its weight doubles)
const unratedWeight = 1;
const ratingWeight = rating => (Number(rating) > 0 ? 2 ** (Number(rating) - 3) : unratedWeight);

const numberOf = text => parseInt(text, 10) || 0;

const shuffled = (items, random) => _.sortBy(items, () => random());

// what makes two songs of one album; singles (no album tag, or isSingle) are albums of their own
const albumKey = (song, isSingle) =>
  song.Album && !isSingle(song)
    ? JSON.stringify([song.AlbumArtist || path.dirname(song.file), song.Album])
    : song.Id;

// the ids of songs, whole albums in random order, the one the current song is on first
const orderAlbums = (songs, { currentId = null, isSingle = () => false, random = Math.random }) => {
  const albums = _.map(_.values(_.groupBy(songs, song => albumKey(song, isSingle))), album =>
    _.sortBy(album, [song => numberOf(song.Disc), song => numberOf(song.Track), 'file'])
  );
  const [current, others] = _.partition(albums, album => _.some(album, { Id: currentId }));
  return _.map(_.flatten([...current, ...shuffled(others, random)]), 'Id');
};

// the ids of songs in a random order weighted by rating (Efraimidis-Spirakis), the current song first
const orderRatings = (songs, { currentId = null, ratingOf = () => null, random = Math.random }) => {
  const [current, others] = _.partition(songs, { Id: currentId });
  const keyed = _.map(others, song => ({
    id: song.Id,
    key: Math.log(random() || Number.MIN_VALUE) / ratingWeight(ratingOf(song))
  }));
  return [..._.map(current, 'Id'), ..._.map(_.orderBy(keyed, 'key', 'desc'), 'id')];
};

// the MPD commands that put the queue in the order of ids
const orderCommands = ids => _.map(ids, (id, place) => `moveid ${id} ${place}`);

/**
 * Which of these modes the queue was last put in, as { mode, ids }, in the runtime directory: ids are
 * MPD's song ids, which a song keeps while it is queued, so the mode holds while one of them plays.
 */
const orderStore = (env = process.env) => {
  const file = path.join(env.XDG_RUNTIME_DIR || os.tmpdir(), 'musicman-mpd-order.json');
  return {
    read: () => {
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    write: order => {
      if (order) {
        fs.writeFileSync(file, JSON.stringify(order));
      } else {
        fs.rmSync(file, { force: true });
      }
    }
  };
};

module.exports = { orderAlbums, orderCommands, orderRatings, orderStore, ratingWeight };
