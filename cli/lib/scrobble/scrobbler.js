const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const logger = require('../utils/logger.js');
const lastfm = require('./lastfm.js');

/**
 * Submits the songs played to Last.fm, for the notify daemon: those of MPD, and of Spotify the local files, which
 * Last.fm's own connection to Spotify leaves out (scrobble.spotify: all or off for others). A song counts as
 * played once half of it, or 4 minutes, were heard, when it is longer than 30 seconds: Last.fm's rule. Plays wait in
 * a file until Last.fm took them.
 */

const longestNeeded = 240;
const shortestSong = 30;
const batchSize = 50;
// Last.fm refuses older plays
const oldestDays = 13;
const retryMs = 10 * 60 * 1000;
// a song starting again: this far behind where it was, in seconds
const restartSlack = 15;

const queueFile = (env = process.env) =>
  path.join(
    env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    'musicman',
    'scrobbles.json'
  );

/** The plays waiting to be submitted: read() and write(plays). */
const playQueue = (file = queueFile()) => ({
  read: () => {
    try {
      return _.castArray(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      return [];
    }
  },
  write: plays => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(plays, null, 1));
    fs.renameSync(`${file}.tmp`, file);
  }
});

// whether the config has the songs of a player submitted
const submits = (config, source, track) => {
  const { enabled = true, mpd = true, spotify = 'local' } = _.get(config, 'scrobble') || {};
  if (!enabled) {
    return false;
  }
  return source === 'mpd'
    ? mpd
    : spotify === 'all' || (spotify === 'local' && Boolean(track.local));
};

const neededSeconds = duration => Math.min(duration / 2, longestNeeded);

/**
 * Follows the players: observe(source) is called at every event of one (mpd or spotify). Dependencies: players, queue,
 * credentials, api (lastfm.js), now, and setTimer and clearTimer.
 */
const createScrobbler = ({
  config,
  players,
  queue = playQueue(),
  credentials = lastfm.credentials,
  api = lastfm,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) => {
  const current = {};
  // the players whose first song since the start was seen: the song playing when the daemon (re)started,
  // on every publish, is credited with what played of it before, so a restart late in it does not lose it
  const credited = new Set();
  let flushing = null;
  let retry = null;

  const flushQueue = async () => {
    const creds = credentials();
    if (!api.canSubmit(creds)) {
      return;
    }
    for (;;) {
      const plays = _.filter(
        queue.read(),
        ({ startedAt }) => startedAt > now() / 1000 - oldestDays * 86400
      );
      const batch = _.take(plays, batchSize);
      if (batch.length === 0) {
        queue.write([]);
        return;
      }
      const { ignored } = await api.scrobble(batch, creds);
      if (ignored) {
        logger.warn(`Last.fm ignored ${ignored} of ${batch.length} plays`);
      }
      // those played meanwhile stay
      queue.write(_.differenceWith(queue.read(), batch, _.isEqual));
    }
  };

  // one at a time; what could not be submitted is tried again later
  const flush = () => {
    if (!flushing) {
      flushing = flushQueue()
        .catch(err => {
          logger.warn(`Plays not submitted yet: ${err.message}`);
          clearTimer(retry);
          retry = setTimer(flush, retryMs);
        })
        .finally(() => {
          flushing = null;
        });
    }
    return flushing;
  };

  const look = async source => {
    const { state, track } = await players[source].state();
    const at = now();
    const playing = state === 'playing' && Boolean(track);
    const last = current[source];
    if (last) {
      clearTimer(last.timer);
      if (last.since !== null) {
        last.heard += (at - last.since) / 1000;
        last.since = null;
      }
      if (!last.counted && last.heard >= neededSeconds(last.song.duration)) {
        last.counted = true;
        // only an account to submit to keeps plays
        if (api.canSubmit(credentials())) {
          queue.write([...queue.read(), last.song]);
          flush();
        }
      }
    }
    if (!playing) {
      return;
    }
    const key = track.file || track.localUri || track.trackId || `${track.artist}-${track.title}`;
    const same = last && last.key === key;
    // played again from the start (repeat)
    const again = same && last.counted && track.position + restartSlack < last.position;
    let song = last;
    if (!same || again) {
      delete current[source];
      if (
        !submits(config, source, track) ||
        !track.artist ||
        !track.title ||
        !(track.duration > shortestSong)
      ) {
        return;
      }
      const before = credited.has(source)
        ? 0
        : Math.min(Math.max(track.position || 0, 0), track.duration);
      credited.add(source);
      song = {
        key,
        heard: before,
        counted: false,
        song: {
          artist: track.artist,
          title: track.title,
          album: track.album || null,
          duration: track.duration,
          startedAt: Math.floor(at / 1000 - Math.min(track.position, track.duration))
        }
      };
      current[source] = song;
      const creds = credentials();
      if (api.canSubmit(creds)) {
        Promise.resolve(api.nowPlaying(song.song, creds)).catch(err =>
          logger.debug(`Not shown as playing on Last.fm: ${err.message}`)
        );
      }
    }
    song.position = track.position;
    song.since = at;
    if (!song.counted) {
      const left = neededSeconds(song.song.duration) - song.heard;
      song.timer = setTimer(() => observe(source), Math.max(left, 0) * 1000 + 500);
    }
  };

  let looking = Promise.resolve();
  const observe = source => {
    looking = looking
      .then(() => look(source))
      .catch(err => logger.warn(`Scrobbling ${source}: ${err.message}`));
    return looking;
  };

  return { observe, flush };
};

module.exports = { createScrobbler, playQueue, queueFile, submits };
