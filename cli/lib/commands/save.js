const _ = require('lodash');
const fs = require('fs');

const { reportErrors } = require('./common.js');
const { openLibrary } = require('../db/index.js');
const { mpdPlayer } = require('../player/players.js');
const { confirm } = require('../utils/confirm.js');
const { saveQueue } = require('../player/saveQueue.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const logger = require('../utils/logger.js');

// asks where to save on a terminal; without one the switches have to say
const askWhere = async () => {
  const to = [];
  for (const [where, name] of [
    ['spotify', 'Spotify'],
    ['mpd', 'MPD']
  ]) {
    if (await confirm(`Save to ${name}?`)) {
      to.push(where);
    }
  }
  return to;
};

/**
 * save NAME: keeps MPD's queue, such as the temporary playlist musicman play made, as a playlist of its
 * own on Spotify (--spotify), in MPD (--mpd), or both.
 */
const saveCommand = async ({
  options = {},
  config,
  env = process.env,
  mpd = mpdPlayer(config),
  client = lazyUserClient(config, env),
  openDb = () => (fs.existsSync(config.db.path) ? openLibrary(config) : null),
  input = process.stdin,
  ask = askWhere
}) => {
  const switches = options.switches || {};
  const name = (options.terms || []).join(' ');
  if (!name) {
    throw new Error('save needs a name for the playlist, e.g. musicman save "Rainy day" --spotify');
  }
  let to = _.compact([switches.spotify && 'spotify', switches.mpd && 'mpd']);
  if (to.length === 0) {
    if (!input.isTTY) {
      throw new Error('Say where to save: --spotify, --mpd, or both');
    }
    to = await ask();
    if (to.length === 0) {
      return { name, to, lines: [] };
    }
  }
  const lines = await saveQueue({ name, to, mpd, client, openDb, config });
  _.each(lines, line => logger.info(line));
  return { name, to, lines };
};

module.exports = {
  name: 'save',
  ownTerms: true,
  description:
    'Save the songs queued in MPD (musicman play) as a playlist on Spotify, in MPD, or both',
  usage: 'musicman save <name> [--spotify] [--mpd]',
  switches: ['spotify', 'mpd'],
  switchHelp: {
    spotify: 'Save to a new private Spotify playlist (the songs Spotify has)',
    mpd: 'Save to a new MPD playlist (every song)'
  },
  completes: [],
  func: reportErrors(saveCommand),
  run: saveCommand,
  defaultTarget: baseDirectory => baseDirectory,
  targetArgs: false
};
