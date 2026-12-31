const { getMeta, setMeta } = require('../db/database.js');

/**
 * Spotify's Smart Shuffle, kept as on once seen. GET /me/player reports it as smart_shuffle (with
 * shuffle_state false), and neither the Web API nor MPRIS can turn it on. Once seen it stays on in the
 * database until the user turns shuffle off through musicman (spotify shuffle off, player spotify shuffle off,
 * the menu's shuffle), a command that needs shuffle off (shuffle, player back) has ended it, or Spotify
 * reports plain shuffle on, which it never does under Smart Shuffle.
 */
const smartShuffleKey = 'spotify.smartShuffle';

// whether Smart Shuffle is kept as on
const keptSmartShuffle = db => Boolean(db && getMeta(db, smartShuffleKey));

// keeps Smart Shuffle as on when seen is true; a reading without it changes nothing. Returns whether it is kept
const noteSmartShuffle = (db, seen, now = new Date()) => {
  if (!db) {
    return false;
  }
  if (seen && !getMeta(db, smartShuffleKey)) {
    setMeta(db, smartShuffleKey, { since: now.toISOString() });
  }
  return keptSmartShuffle(db);
};

// forgets Smart Shuffle; returns whether it was kept
const forgetSmartShuffle = db => {
  const kept = keptSmartShuffle(db);
  if (kept) {
    setMeta(db, smartShuffleKey, null);
  }
  return kept;
};

/**
 * Keeps what a reading of GET /me/player says: smart (smart_shuffle) keeps Smart Shuffle as on, plain
 * (shuffle_state without it) forgets it, neither changes nothing. Returns whether it is kept.
 */
const noteShuffleReading = (db, { smart, plain }) => {
  if (db && plain && !smart) {
    forgetSmartShuffle(db);
  }
  return noteSmartShuffle(db, smart);
};

const smartShuffleEnded =
  'Smart Shuffle ended: this plays with shuffle off; turn it on again in the Spotify app';

module.exports = {
  forgetSmartShuffle,
  keptSmartShuffle,
  noteShuffleReading,
  noteSmartShuffle,
  smartShuffleEnded,
  smartShuffleKey
};
