const _ = require('lodash');

const logger = require('../utils/logger.js');
const { goBack, onSideTrip, readBack } = require('../player/back.js');

/**
 * Goes back to what played before a temporary playlist (a side trip with returnWhenDone), once MPD stops (the
 * end of its queue, or stopped by hand; pausing does not count). Only a side trip seen playing is
 * returned from (or one whose point has returnAfter, the song to go back after), so a daemon started with MPD stopped (a login) never starts music. Returns check(), for
 * each MPD player event, resolving to whether it went back; checks run one at a time.
 * Dependencies: openDb() the library database or null, mpd and spotify (players), client() the Spotify
 * user client, back (goBack).
 */
const backWhenDone = ({ openDb, mpd, spotify, client, back = goBack, startedAt = Date.now() }) => {
  // the back point (by when it was saved) whose side trip was seen playing
  let seen = null;
  // the one whose returnAfter song was seen playing; one set before the daemon started needs that
  let seenAfter = null;
  let queue = Promise.resolve();

  const check = async () => {
    const db = openDb();
    if (!db) {
      return false;
    }
    try {
      const point = readBack(db);
      if (!point || !(point.returnWhenDone || point.returnAfter)) {
        seen = null;
        return false;
      }
      const status = await mpd.state();
      // past the song to go back after: MPD paused at the start of the next one (single oneshot), or it
      // was skipped
      const after = _.get(status, 'track.file');
      if (point.returnAfter) {
        const { file, at } = point.returnAfter;
        seenAfter = after === file ? point.savedAt : seenAfter;
        if (after === file || (seenAfter !== point.savedAt && at < startedAt)) {
          return false;
        }
        seenAfter = null;
        seen = null;
        await back({ db, mpd, spotify, client });
        logger.info('The song ended, back to what played before it');
        return true;
      }
      if (status.state === 'playing') {
        // songs added to the queue by other programs still belong to the side trip
        seen = onSideTrip(point, mpd, status) ? point.savedAt : seen;
        return false;
      }
      if (status.state !== 'stopped' || seen !== point.savedAt) {
        return false;
      }
      seen = null;
      await back({ db, mpd, spotify, client });
      logger.info('The side trip ended, back to what played before it');
      return true;
    } finally {
      db.close();
    }
  };

  return () => {
    queue = queue.then(check).catch(err => {
      logger.error(`Going back after the side trip: ${err.message}`);
      return false;
    });
    return queue;
  };
};

module.exports = { backWhenDone };
