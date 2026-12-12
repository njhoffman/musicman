const _ = require('lodash');
const fs = require('fs');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const { openLibrary } = require('../db/index.js');
const { musixmatchClient } = require('../musixmatch/client.js');
const { chartArtists, chartTracks, mostEntries } = require('../musixmatch/charts.js');
const { saveTracks } = require('../player/saveQueue.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { confirm: confirmPrompt } = require('../utils/confirm.js');
const logger = require('../utils/logger.js');
const { countryCodes } = require('../musixmatch/countries.js');
const { wantsJson, writeJson } = require('../output/formats.js');

const defaultCountry = 'us';
const defaultLimit = 50;

const dim = text => chalk.hex('#777788')(text);
const own = text => chalk.hex('#55CC55')(text);

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

/**
 * charts [artists] [country]: the top tracks (or artists) of a country on Musixmatch, and which of them the
 * library has. --spotify saves the tracks it lacks as a new private Spotify playlist, after asking (--yes:
 * without). Dependencies (tests): client (musixmatchClient), open, spotify (the Spotify user client), confirm,
 * now.
 */
const chartsCommand = async ({
  options = {},
  config,
  env = process.env,
  client = musixmatchClient(),
  open = openDb(config),
  spotify = lazyUserClient(config, env),
  confirm = confirmPrompt,
  now = () => new Date(),
  out = process.stdout
}) => {
  const switches = options.switches || {};
  const json = wantsJson(switches, 'charts');
  if (json && switches.spotify) {
    throw new Error('--format json lists the chart; --spotify saves it');
  }
  const [artists, others] = _.partition(options.terms, term => _.toLower(term) === 'artists');
  const [given = defaultCountry, ...more] = others;
  if (more.length > 0 || !countryCodes.includes(_.toLower(given))) {
    throw new Error(
      `charts takes a country's two letters (us, gb; xw: the world), not '${others.join(' ')}'`
    );
  }
  const country = _.toLower(given);
  const limit = Number(_.isNil(switches.limit) ? defaultLimit : switches.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > mostEntries) {
    throw new Error(`--limit takes 1 to ${mostEntries}, not '${switches.limit}'`);
  }
  if (artists.length > 0 && switches.spotify) {
    throw new Error('--spotify saves tracks, not artists');
  }
  const db = open();
  try {
    if (artists.length > 0) {
      const top = await chartArtists({ client, db, country, limit });
      if (json) {
        writeJson(top, out);
        return { artists: top };
      }
      _.each(top, ({ rank, artist, songs }) =>
        logger.info(
          `${`${rank}`.padStart(3)}  ${songs ? own(artist) : artist}${songs ? `  ${dim(plural(songs, 'song'))}` : ''}`
        )
      );
      return { artists: top };
    }
    const tracks = await chartTracks({ client, db, country, limit });
    if (json) {
      // the library song as its path and rating
      writeJson(
        _.map(tracks, ({ song, ...track }) => ({
          ...track,
          song: song ? _.pick(song, ['path', 'rating']) : null
        })),
        out
      );
      return { tracks };
    }
    _.each(tracks, ({ rank, artist, title, song }) =>
      logger.info(
        `${`${rank}`.padStart(3)}  ${song ? own(`${artist} - ${title}`) : `${artist} - ${title}`}${song ? `  ${dim(song.rating ? `rated ${song.rating}` : 'in the library')}` : ''}`
      )
    );
    const missing = _.reject(tracks, 'song');
    const trackIds = _.uniq(_.compact(_.map(missing, 'spotifyId')));
    logger.info(
      `${tracks.length - missing.length} of ${plural(tracks.length, 'track')} in the library`
    );
    if (!switches.spotify) {
      return { tracks };
    }
    if (trackIds.length === 0) {
      logger.info('None of the others has a Spotify id');
      return { tracks, saved: null };
    }
    const name = `Charts ${country.toUpperCase()} ${now().toISOString().slice(0, 10)}`;
    if (switches.dryRun) {
      logger.info(
        `Would save ${plural(trackIds.length, 'track')} the library lacks as the Spotify playlist '${name}'`
      );
      return { tracks, saved: null };
    }
    const question = `Save the ${plural(trackIds.length, 'track')} the library lacks as the Spotify playlist '${name}'?`;
    if (!switches.yes && !(await confirm(question))) {
      return { tracks, saved: null };
    }
    const { id, count } = await saveTracks({
      client: spotify(),
      name,
      trackIds,
      description: 'Tracks of the Musixmatch chart that are not in the library, saved by musicman.'
    });
    logger.info(`Saved ${plural(count, 'track')}: https://open.spotify.com/playlist/${id}`);
    return { tracks, saved: { id, name, count } };
  } finally {
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'charts',
  // the terms are a country and the word artists
  ownTerms: true,
  switches: ['limit', 'spotify', 'yes', 'dry-run', 'format'],
  words: ['artists'],
  completes: ['countries'],
  func: reportErrors(chartsCommand),
  run: chartsCommand,
  defaultTarget,
  targetArgs: false
};
