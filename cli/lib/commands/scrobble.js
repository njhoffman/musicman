const _ = require('lodash');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const lastfm = require('../scrobble/lastfm.js');
const { playQueue } = require('../scrobble/scrobbler.js');
const { openBrowser } = require('../spotify/login.js');
const logger = require('../utils/logger.js');
const { openLibrary } = require('../db/index.js');
const { fetchPlays } = require('../scrobble/plays.js');
const { wantsJson, writeJson } = require('../output/formats.js');

const dim = text => chalk.hex('#777788')(text);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const recentCount = 5;

const ago = (at, now) => {
  const minutes = Math.max(0, Math.round((now / 1000 - at) / 60));
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  return minutes < 2880
    ? `${Math.round(minutes / 60)} hours ago`
    : `${Math.round(minutes / 1440)} days ago`;
};

const spotifyPlays = {
  local: "the local files in Spotify (Last.fm's own connection to Spotify submits the rest)",
  all: 'Spotify on this computer'
};

/**
 * scrobble: whether plays are submitted to Last.fm (by the musicman-notify daemon, scrobble/scrobbler.js), and the
 * account's last ones; scrobble login connects the account. Dependencies (tests): api, queue, open, now.
 */
const scrobbleCommand = async ({
  options = {},
  config,
  env = process.env,
  api = lastfm,
  queue = playQueue(),
  open = openBrowser,
  now = Date.now,
  out = process.stdout,
  openDb = openLibrary,
  sleep
}) => {
  const [action, ...rest] = options.terms || [];
  if ((action && !['login', 'status', 'fetch'].includes(action)) || rest.length > 0) {
    throw new Error('musicman scrobble takes login, status or fetch');
  }
  const creds = api.credentials(env);
  const file = api.envFile(env);
  const missing = _.compact([
    creds.key ? null : 'LASTFM_API_KEY',
    creds.secret ? null : 'LASTFM_API_SECRET'
  ]);
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(' and ')} missing in ${file}: see https://www.last.fm/api/accounts`
    );
  }
  if (action === 'login') {
    const session = await api.login(creds, {
      onUrl: url => {
        logger.info('Allow access to your account in the browser:');
        logger.info(url);
        open(url);
      }
    });
    api.saveSession(session, env);
    logger.info(`Logged in to Last.fm as ${session.user}`);
    return { user: session.user };
  }
  if (!creds.session) {
    throw new Error('Not logged in to Last.fm, run: musicman scrobble login');
  }
  if (action === 'fetch') {
    const db = openDb(config);
    try {
      const fetched = await fetchPlays({
        db,
        creds,
        api,
        ...(sleep ? { sleep } : {}),
        onProgress: ({ page, pages, added }) =>
          logger.progress(`Reading Last.fm plays: page ${page} of ${pages}, ${added} new`)
      });
      logger.progressDone();
      logger.info(
        `${plural(fetched.added, 'new play')} of ${creds.user}; ${plural(fetched.total, 'play')} kept`
      );
      return fetched;
    } finally {
      db.close();
    }
  }
  const { enabled = true, mpd = true, spotify = 'local' } = _.get(config, 'scrobble') || {};
  const sources = _.compact([mpd ? 'MPD' : null, spotifyPlays[spotify]]);
  const waiting = queue.read().length;
  if (wantsJson(options.switches, 'scrobble status')) {
    const plays = await api.recentPlays(creds, recentCount);
    writeJson({ user: creds.user, enabled: Boolean(enabled), sources, waiting, plays }, out);
    return { user: creds.user, waiting, plays };
  }
  logger.info(
    enabled && sources.length
      ? `Submitting to ${creds.user}: ${sources.join(' and ')}`
      : 'Scrobbling is off (scrobble in the config)'
  );
  if (waiting > 0) {
    logger.info(`${plural(waiting, 'play')} waiting to be submitted`);
  }
  const plays = await api.recentPlays(creds, recentCount);
  _.each(plays, ({ artist, title, at }) =>
    logger.info(`${artist} - ${title}  ${dim(at ? ago(at, now()) : 'playing now')}`)
  );
  return { user: creds.user, waiting, plays };
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'scrobble',
  ownTerms: true,
  words: ['status', 'login', 'fetch'],
  switches: ['format'],
  func: reportErrors(scrobbleCommand),
  run: scrobbleCommand,
  defaultTarget,
  targetArgs: false
};
