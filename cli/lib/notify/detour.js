const { setMeta } = require('../db/database.js');
const { resumeKey } = require('../player/back.js');
const { detourKey, readDetour } = require('../player/detour.js');

/**
 * Plays the songs waiting for the end of a Spotify track (musicman add of songs Spotify does not have,
 * player/detour.js) in MPD when Spotify moves on to another one, which then starts over when they end.
 * Returns check(), for each Spotify event, resolving to whether it played them. Dependencies: openDb(),
 * spotify (player), play(files), which plays them as a side trip that returns by itself.
 */
const detour =
  ({ openDb, spotify, play }) =>
  async () => {
    const db = openDb();
    if (!db) {
      return false;
    }
    let files;
    try {
      const waiting = readDetour(db);
      if (!waiting) {
        return false;
      }
      const { state, track } = await spotify.state();
      if (state !== 'playing' || !track || resumeKey(track) === waiting.after) {
        return false;
      }
      setMeta(db, detourKey, null);
      ({ files } = waiting);
    } finally {
      db.close();
    }
    await spotify.seekTo(0);
    await play(files);
    return true;
  };

module.exports = { detour };
