const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { Menu, notifyError, notifyNotice } = require('../menu/menu.js');
const { songActions: createSongActions } = require('../menu/actions.js');
const { mpdPlayer, spotifyConnectPlayer, spotifyPlayer } = require('../player/players.js');
const { panelTheme, panelView, readRofiFork } = require('../menu/rofi.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { movedTo } = require('../db/moved.js');
const { autoBackup, getMeta, openLibrary } = require('../db/index.js');
const playerCommand = require('./player.js');
const shuffleCommand = require('./shuffle.js');
const { readBack } = require('../player/back.js');
const { spotifyContextOf } = require('../status/context.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { finishRun, startRun } = require('../utils/runs.js');
const {
  assignMetadata,
  getFilteredFiles,
  saveMetadata,
  sortEditedFiles,
  updateLibraryFiles
} = require('./common.js');

// files beets moved during this menu session (old path to new)
const movedFiles = new Map();

// where a file is now: MPD knows the playing song by its old path after beets moved it, in this menu or
// before it opened (the library database remembers)
const currentPath = config => file => {
  const known = movedFiles.get(file) || file;
  const dbPath = _.get(config, 'db.path');
  if (fs.existsSync(known) || !dbPath || !fs.existsSync(dbPath)) {
    return known;
  }
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const db = openLibrary(config);
  try {
    const moved = movedTo(db, path.relative(baseDirectory, known));
    return moved ? path.join(baseDirectory, moved) : known;
  } finally {
    db.close();
  }
};

// [file, metadata] of files, without those that are gone
const readSongs = config => files =>
  getFilteredFiles(
    { options: {}, config },
    _.filter(_.map(files, currentPath(config)), file => fs.existsSync(file))
  );

// writes assignments to one file the way edit does, resolving to the metadata read back; a song in
// Unrated the change gave a rating and a grouping is filed away by beets right away, and said so
const writeSong =
  (config, { notice = notifyNotice, sortFiles = sortEditedFiles } = {}) =>
  async (file, assignments) => {
    const [song] = await readSongs(config)([file]);
    if (!song) {
      throw new Error(`Not found: ${file}`);
    }
    saveMetadata([assignMetadata(assignments)(song)], config);
    await updateLibraryFiles({ files: [currentPath(config)(file)], options: {}, config });
    const [[, after]] = await readSongs(config)([file]);
    const sorted = await sortFiles({ files: [currentPath(config)(file)], options: {}, config });
    const baseDirectory = path.resolve(config.mpd.baseDirectory);
    for (const { to, grouping, status } of sorted) {
      if (status === 'sorted' && to) {
        movedFiles.set(file, path.join(baseDirectory, to));
      }
      if (status === 'sorted') {
        await notice(`Moved to ${to || `its ${grouping} folder`}`);
      }
    }
    return after;
  };

// each menu action is archived as its own run, so musicman undo takes back one press at a time
const withRun = config => async (label, action) => {
  const run = startRun({ command: 'menu', args: [label], config });
  beginJournal({ run, config });
  autoBackup(config);
  let result;
  let error;
  try {
    result = await action();
    return result;
  } catch (err) {
    error = err;
    throw err;
  } finally {
    endJournal();
    finishRun(run, { config, result, error });
  }
};

const openDb = config => () => {
  if (!fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  return openLibrary(config);
};

/**
 * The source the menu's reshuffle button shuffles for a Spotify track: the playlist or Liked Songs it
 * plays from (contextOf), unless that is the shuffle playlist itself; else the last musicman shuffle
 * source. Resolves to { name, terms } or null.
 */
const reshuffleSource = async ({ track, contextOf, lastSource, shufflePlaylistId }) => {
  const context = await contextOf(track).catch(() => null);
  if (context && context.type === 'collection') {
    return { name: 'Liked Songs', terms: ['liked'] };
  }
  if (
    context &&
    context.type === 'playlist' &&
    context.uri &&
    context.uri !== `spotify:playlist:${shufflePlaylistId}`
  ) {
    return { name: context.name || 'this playlist', terms: [context.uri] };
  }
  return lastSource ? { name: lastSource.name, terms: lastSource.terms } : null;
};

// the menu's reshuffle button: the source reshuffleSource picks when the menu is drawn, shuffled again
const reshuffle = (config, env) => {
  let db = null;
  let picked = null;
  const contextOf = spotifyContextOf(lazyUserClient(config, env));
  return {
    source: async track => {
      if (!db && fs.existsSync(config.db.path)) {
        db = openLibrary(config);
      }
      picked = await reshuffleSource({
        track,
        contextOf,
        lastSource: db && getMeta(db, shuffleCommand.lastSourceKey),
        shufflePlaylistId: db && getMeta(db, shuffleCommand.playlistIdKey)
      });
      return picked ? picked.name : null;
    },
    run: () => shuffleCommand.run({ options: { terms: picked ? picked.terms : [] }, config, env })
  };
};

/**
 * The menu's back button: point() names what musicman player back returns to (artist - title of the
 * back point), null when there is none; run() goes back (the player command's back, on its player).
 */
const backButton = (config, env, { player = playerCommand.run } = {}) => ({
  point: async () => {
    if (!fs.existsSync(config.db.path)) {
      return null;
    }
    const db = openLibrary(config);
    try {
      const point = readBack(db);
      return point
        ? _.compact([point.track.artist, point.track.title]).join(' - ') || 'the last playback'
        : null;
    } finally {
      db.close();
    }
  },
  run: () => player({ options: { terms: ['back'], switches: {} }, config, env })
});

// menu: a rofi menu with playback controls and tag buttons for the song playing in MPD or Spotify
const menuCommand = async ({
  config,
  players,
  view,
  songActions,
  env = process.env,
  notify = notifyError
}) => {
  let menu;
  try {
    // which rofi it is (the fork can change an open menu) is asked once per menu
    const fork = view ? 0 : await readRofiFork();
    menu = createMenu({ config, players, view, songActions, env, fork });
  } catch (err) {
    // a mistake in menu.buttons is announced like the menu's other errors
    await notify(err.message);
    throw err;
  }
  await menu.open();
  return true;
};

// Spotify on another device (a phone, a speaker) is asked through the Web API only when neither the
// desktop app nor MPD is playing
const createMenu = ({ config, players, view, songActions, env, fork = 0 }) => {
  const client = lazyUserClient(config, env);
  return new Menu({
    reshuffle: reshuffle(config, env),
    back: backButton(config, env),
    players: players || [spotifyPlayer(), mpdPlayer(config), spotifyConnectPlayer({ client })],
    view:
      view ||
      panelView({
        args: _.get(config, 'menu.rofiArgs') || [],
        theme: _.get(config, 'menu.theme') || panelTheme,
        fork
      }),
    songActions:
      songActions ||
      createSongActions({
        config,
        openDb: openDb(config),
        client,
        readSongs: readSongs(config),
        writeSong: writeSong(config),
        withRun: withRun(config),
        currentFile: currentPath(config)
      })
  });
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  backButton,
  currentPath,
  name: 'menu',
  description:
    'Open a rofi menu for the song playing in MPD or Spotify: playback controls, tag and rating buttons',
  usage: 'musicman menu',
  switches: [],
  completes: [],
  func: menuCommand,
  defaultTarget,
  targetArgs: false,
  readSongs,
  reshuffleSource,
  withRun,
  writeSong
};
