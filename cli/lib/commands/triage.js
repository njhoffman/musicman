const { reportErrors } = require('./common.js');
const { findSongs } = require('./search.js');
const logger = require('../utils/logger.js');

// the label of the side trip triage plays, which tells the menu to move on after a rating
const triageLabel = 'triage';
// where in a song triage starts it: past most intros
const triageStart = 0.3;

// seconds into a track triage starts it at, null without a length
const startOf = track =>
  track && track.duration > 0 ? Math.round(track.duration * triageStart) : null;

/**
 * Seeks the song playing in player (MPD) to where triage starts it, once it plays; wait(ms) between
 * looks, at most tries of them.
 */
const seekToStart = async (player, { wait, tries = 10 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    const { track } = await player.state();
    const at = startOf(track);
    if (at !== null) {
      await player.seekTo(at);
      return at;
    }
    await wait(200);
  }
  return null;
};

/**
 * triage [FILTER ...]: the unrated songs (rating: empty, and the filters) in random order as a side trip
 * in MPD labelled triage, so player back returns to what played; the first starts 30% in, then the menu
 * opens, where a rating (or a genre for a rated song) moves on to the next one, started 30% in as well.
 * --dry-run counts the songs and plays nothing. Dependencies (tests): find (findSongs), play (the player
 * command's run), menu (the menu command), mpd (the MPD player), wait.
 */
const triageCommand = async ({
  options = {},
  config,
  env = process.env,
  find = findSongs,
  play = (...args) => require('./player.js').run(...args),
  menu = (...args) => require('./menu.js').func(...args),
  mpd = null,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms))
}) => {
  const switches = options.switches || {};
  const terms = ['rating:', ...(options.terms || [])];
  if (switches.dryRun) {
    const songs = await find({ terms, config });
    logger.info(
      `${songs.length} unrated songs match: ${['musicman triage', ...terms.slice(1)].join(' ')}`
    );
    return { songs: songs.length };
  }
  const result = await play({
    options: {
      terms: ['mpd', 'play', ...terms],
      switches: { shuffle: true, return: true },
      label: triageLabel
    },
    config,
    env
  });
  const player = mpd || require('../player/players.js').mpdPlayer(config);
  await seekToStart(player, { wait });
  await menu({ config, env });
  return result;
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'triage',
  switches: ['dry-run'],
  completes: ['filters'],
  ownTerms: true,
  func: reportErrors(triageCommand),
  run: triageCommand,
  defaultTarget,
  targetArgs: false,
  seekToStart,
  startOf,
  triageLabel
};
