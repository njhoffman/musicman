const { getMeta } = require('../db/database.js');

/**
 * Songs waiting to interrupt Spotify: library songs it does not have, added to its queue (musicman add).
 * Meta { files (absolute), after (the Spotify track playing then, back.js resumeKey), at }. The notify
 * daemon plays them in MPD when that track is over (notify/detour.js) and goes back.
 */
const detourKey = 'player.detour';

// songs added this long ago no longer interrupt what plays
const detourHours = 6;

// the songs waiting, or null when there are none or they waited too long
const readDetour = (db, now = Date.now()) => {
  const detour = getMeta(db, detourKey);
  return detour && now - Date.parse(detour.at) < detourHours * 3600 * 1000 ? detour : null;
};

module.exports = { detourHours, detourKey, readDetour };
