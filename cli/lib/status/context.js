const _ = require('lodash');

/**
 * A contextOf(track) for nowPlaying: what the Spotify track plays from, as { type, name, uri } (playlist,
 * album, artist, or collection for Liked Songs), from GET /me/player. Resolves to null when Spotify
 * plays a list of tracks without a context (musicman shuffle), plays something else than track (another
 * device), or reports nothing.
 */
const spotifyContextOf = (getClient, { onSmart = null } = {}) => {
  // names of playlists and artists asked for before, by their uri
  const known = new Map();
  return async track => {
    const client = getClient();
    const playing = await client.get('/me/player');
    // Spotify's smart shuffle, which only the Web API shows (smart_shuffle, with shuffle_state false);
    // onSmart(seen, plain) keeps it once seen, forgets it when plain shuffle is on instead, and answers
    // whether it is kept
    const seen = Boolean(playing && playing.smart_shuffle);
    const plain = Boolean(playing && playing.shuffle_state && !seen);
    const smart = (onSmart && playing ? onSmart(seen, plain) : seen) ? { smartShuffle: true } : {};
    const context = playing && playing.context;
    if (!context || !context.uri) {
      return null;
    }
    const playingId = _.get(playing, 'item.id');
    if (track.trackId && playingId && playingId !== track.trackId) {
      return null;
    }
    const id = context.uri.split(':').pop();
    const names = {
      playlist: async () => (await client.get(`/playlists/${id}?fields=name`)).name,
      album: async () => _.get(playing, 'item.album.name') || track.album || null,
      artist: async () => (await client.get(`/artists/${id}`)).name,
      collection: async () => 'Liked Songs'
    };
    const name =
      known.get(context.uri) || (names[context.type] ? await names[context.type]() : null) || null;
    if (name) {
      known.set(context.uri, name);
    }
    return { type: context.type, name, uri: context.uri, ...smart };
  };
};

/**
 * A contextOf(track) that names the source of a musicman shuffle: when Spotify plays the shuffle playlist,
 * or plays a list without a context and the track is one of the last shuffle's, the context is
 * { type: 'shuffle', name } with the name of the shuffled source. readShuffle() gives { source, playlistId,
 * order, smart } (the last source, the shuffle playlist id, the shuffled track ids, each null when
 * unknown, and whether Smart Shuffle is kept as on). Under Smart Shuffle a track of the shuffle playlist
 * outside the order is one Spotify added: added is true, never while the order is unknown. Other contexts,
 * and every context when no shuffle is known, are those of contextOf, with smartShuffle when it is kept.
 */
const withShuffleSource = (contextOf, readShuffle) => async track => {
  const context = await contextOf(track).catch(() => null);
  const { source, playlistId, order, smart: kept } = readShuffle() || {};
  const smart = Boolean(kept || (context && context.smartShuffle));
  if (!source || !source.name) {
    return context && smart ? { ...context, smartShuffle: true } : context;
  }
  const shufflePlaylist = Boolean(
    context && playlistId && context.uri === `spotify:playlist:${playlistId}`
  );
  const shuffledList = !context && Boolean(track.trackId) && _.includes(order || [], track.trackId);
  if (!shufflePlaylist && !shuffledList) {
    return context && smart ? { ...context, smartShuffle: true } : context;
  }
  // a shuffle from before orders were kept has none: no track can be told apart then
  const added =
    smart &&
    shufflePlaylist &&
    !_.isEmpty(order) &&
    Boolean(track.trackId) &&
    !_.includes(order, track.trackId);
  return {
    type: 'shuffle',
    name: source.name,
    uri: context ? context.uri : null,
    ...(smart ? { smartShuffle: true } : {}),
    ...(added ? { added: true } : {})
  };
};

/**
 * For the notify daemon: whether Smart Shuffle added the Spotify track that plays, as
 * { smartShuffle: true, added } or null. It asks Spotify (contextOf, GET /me/player) only while Smart
 * Shuffle is kept as on and a shuffle is known; readShuffle(db) gives what withShuffleSource reads, read
 * again after the answer, which can end Smart Shuffle, and openDb() the library database (null without one).
 */
const smartShuffleAdded =
  ({ openDb, contextOf, readShuffle }) =>
  async ({ player, track }) => {
    if (player.source !== 'spotify' || !track || !track.trackId) {
      return null;
    }
    const read = () => {
      const db = openDb();
      if (!db) {
        return null;
      }
      try {
        return readShuffle(db);
      } finally {
        db.close();
      }
    };
    let shuffle = read();
    if (!shuffle || !shuffle.smart) {
      return null;
    }
    const context = await withShuffleSource(contextOf, () => {
      shuffle = read();
      return shuffle;
    })(track);
    return shuffle && shuffle.smart
      ? { smartShuffle: true, added: Boolean(context && context.added) }
      : null;
  };

module.exports = { smartShuffleAdded, spotifyContextOf, withShuffleSource };
