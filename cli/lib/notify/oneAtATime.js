const _ = require('lodash');

const { abandonSideTrip } = require('../player/back.js');

/**
 * Keeps MPD and Spotify on this computer from playing together: when one starts, the other is paused.
 * Spotify started by hand during a side trip in MPD is the new main list: the side trip ends without
 * going back. Returns check(source), for each player event (mpd or spotify), resolving to 'paused',
 * 'ended', or null. Dependencies: openDb() the library database or null, players { mpd, spotify }.
 */
const oneAtATime = ({ openDb, players, env = process.env }) => {
  // each player's state at its last event
  const last = {};

  // going back clears the back point before Spotify resumes, so one still there means it was by hand
  const endSideTrip = async () => {
    const db = openDb();
    if (!db) {
      return false;
    }
    try {
      return await abandonSideTrip({ db, mpd: players.mpd, env });
    } finally {
      db.close();
    }
  };

  return async source => {
    const { state } = await players[source].state();
    const before = last[source];
    last[source] = state;
    if (state !== 'playing' || before === 'playing') {
      return null;
    }
    // the first event only says how things were when the daemon started
    if (source === 'spotify' && before !== undefined && (await endSideTrip())) {
      return 'ended';
    }
    const other = players[_.find(_.keys(players), name => name !== source)];
    if ((await other.state()).state !== 'playing') {
      return null;
    }
    await other.pause();
    return 'paused';
  };
};

module.exports = { oneAtATime };
