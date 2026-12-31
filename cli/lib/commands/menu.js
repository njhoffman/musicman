const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { Menu, clock, notifyError, notifyNotice } = require('../menu/menu.js');
const { libraryFileForPlaying } = require('../player/library.js');
const { launchMpv, openVideo, videoOf } = require('../player/video.js');
const { songActions: createSongActions } = require('../menu/actions.js');
const { createPressQueue } = require('../menu/pressQueue.js');
const { mpdPlayer, spotifyConnectPlayer, spotifyPlayer } = require('../player/players.js');
const { browsePlaylists, configuredPlaylists } = require('../player/playlists.js');
const { keysSince, panelTheme, panelView, readRofiFork } = require('../menu/rofi.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const { movedTo } = require('../db/moved.js');
const { autoBackup, getMeta, openLibrary } = require('../db/index.js');
const {
  forgetSmartShuffle,
  keptSmartShuffle,
  noteShuffleReading
} = require('../status/smartShuffle.js');
const playerCommand = require('./player.js');
const shuffleCommand = require('./shuffle.js');
const { onSideTrip, readBack, setRepeat } = require('../player/back.js');
const { saveQueue } = require('../player/saveQueue.js');
const { lyricsReader } = require('../menu/lyrics.js');
const { browseSmart } = require('../smart/builder.js');
const { rofiUi } = require('../smart/rofiUi.js');
const { smartService } = require('../smart/service.js');
const { spotifyContextOf, withShuffleSource } = require('../status/context.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { within } = require('../utils/promise.js');
const { finishRun, startRun } = require('../utils/runs.js');
const { applyUndo, listHistory, planUndo } = require('../history/undo.js');
const {
  assignedFields,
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
    const [failed] = saveMetadata([assignedFields(assignments)(song)], config);
    if (failed) {
      throw failed.error;
    }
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

/**
 * The press queue of the menu, whose jobs the song actions of queue.actions carry out (applyLocal); what
 * a press tells (a move, a notice) and a press that fails come as notifications.
 */
const pressQueue = (config, { notice = notifyNotice, error = notifyError, ...options } = {}) => {
  const queue = createPressQueue({
    run: job => queue.actions.applyLocal(job),
    onResult: (job, result) => (result && result.notice ? notice(result.notice) : null),
    onError: (job, err) => error(`${job.track.artist} - ${job.track.title}: ${err.message}`),
    ...options
  });
  return queue;
};

/**
 * Writes the presses a menu queued and did not write (it was killed): the next menu does it when it
 * opens, the notify daemon when it starts. Resolves once the queue is empty, or another process works it.
 */
const finishPresses = (config, env = process.env) => {
  const queue = pressQueue(config);
  queue.actions = createSongActions({
    config,
    openDb: openDb(config),
    client: lazyUserClient(config, env),
    readSongs: readSongs(config),
    writeSong: writeSong(config),
    withRun: withRun(config),
    currentFile: currentPath(config)
  });
  return queue.work();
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
const reshuffle = (config, env, { contextOf, readDb }) => {
  let picked = null;
  let context = null;
  return {
    source: async track => {
      const db = readDb();
      context = await contextOf(track).catch(() => null);
      picked = await reshuffleSource({
        track,
        contextOf,
        lastSource: db && getMeta(db, shuffleCommand.lastSourceKey),
        shufflePlaylistId: db && getMeta(db, shuffleCommand.playlistIdKey)
      });
      return picked ? picked.name : null;
    },
    // whether the last shuffle's order plays, and whether Spotify's smart shuffle is on
    playing: () => _.get(context, 'type') === 'shuffle',
    smart: () => Boolean(_.get(context, 'smartShuffle')),
    // the menu set shuffle: Smart Shuffle is no longer kept as on
    forgetSmart: () => readDb() && forgetSmartShuffle(readDb()),
    run: () => shuffleCommand.run({ options: { terms: picked ? picked.terms : [] }, config, env })
  };
};

/**
 * The menu's back button: point() names what musicman player back returns to (artist - title of the
 * back point), null when there is none; run() goes back (the player command's back, on its player).
 */
const backButton = (config, env, { player = playerCommand.run } = {}) => ({
  // a repeat mode, back after this song among them
  repeat: async ({ player: target, status, mode }) => {
    const db = fs.existsSync(config.db.path) ? openLibrary(config) : null;
    try {
      await setRepeat({ db, player: target, status, mode, env });
    } finally {
      if (db) {
        db.close();
      }
    }
  },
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

// answers kept for a moment after they came: a drawing of the menu asks where the song plays from twice.
// A drawing does not wait longer than patience ms for one, null until it is there
const contextKept = 1500;
const contextPatience = 1000;
const keepAnswer = (
  ask,
  keyOf,
  { ms = contextKept, patience = contextPatience, now = Date.now } = {}
) => {
  let kept = null;
  return input => {
    const key = keyOf(input);
    if (!kept || kept.key !== key || now() - kept.at > ms) {
      const mine = { key, asked: now(), at: Infinity, answer: ask(input) };
      const came = () => {
        mine.at = now();
      };
      mine.answer.then(came, came);
      kept = mine;
    }
    return within(kept.answer, Math.max(0, kept.asked + patience - now()));
  };
};

// what a context (status/context.js) is called in the menu
const contextName = context => {
  const name = _.get(context, 'name');
  if (!name) {
    return null;
  }
  return (
    { album: `${name} (album)`, artist: `${name} (artist)`, shuffle: `${name} (reshuffled)` }[
      context.type
    ] || name
  );
};

/**
 * Where the menu's song plays from: the playlist, album or artist of Spotify's (contextOf), the search
 * or smart playlist of a temporary playlist in MPD, else the MPD playlist its queue was loaded from;
 * with the song's place in MPD's queue. Null when nothing says.
 */
const playsFrom = async ({ player, status, track }, { contextOf, point }) => {
  if (player.source !== 'mpd') {
    return contextName(await contextOf(track).catch(() => null));
  }
  const { position, length } = status.queue || {};
  const place = position ? `${position}/${length}` : null;
  const back = point();
  let name = status.playlist || null;
  if (onSideTrip(back, player, status)) {
    name = `temporary: ${back.side.label || 'picked songs'}`;
  }
  return _.compact([name || (place && 'queue'), place]).join('  ') || null;
};

// the menu's save button: MPD's queue as a playlist, named after what was searched for
const saveButton = (config, env, { client, mpd, readDb }) => ({
  suggest: async () => _.get(readBack(readDb()), 'side.label') || '',
  run: async (to, name) => {
    const lines = await saveQueue({ name, to, mpd, client, openDb: openDb(config), config });
    return lines.join('\n');
  }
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
  // presses an earlier menu queued and did not write (it was killed) are written meanwhile
  if (menu.pressQueue && menu.pressQueue.pending().length > 0) {
    menu.pressQueue.work();
  }
  await menu.open();
  // the menu process stays until the presses it queued are written
  if (menu.pressQueue) {
    await menu.pressQueue.idle();
  }
  return true;
};

/**
 * Triage in the menu (musicman triage): while MPD plays the side trip labelled triage, status(active)
 * resolves to { left } (the songs from the one playing to the end of the queue) and moveOn() skips to the
 * next song and starts it 30% in, the last one ending the trip as player back would. Null otherwise.
 * readDb is the menu's connection, mpd the MPD player.
 */
const triageMode = ({
  readDb,
  mpd,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms))
}) => {
  const triage = () => require('./triage.js');
  const active = () =>
    Boolean(readDb()) && _.get(readBack(readDb()), 'side.label') === triage().triageLabel;
  return {
    status: async ({ player, status }) => {
      if (player.source !== 'mpd' || !active() || !status.queue) {
        return null;
      }
      const { position, length } = status.queue;
      return { left: position ? length - position + 1 : length };
    },
    moveOn: async () => {
      if (!active()) {
        return {};
      }
      const { queue } = await mpd.state();
      if (queue && queue.position && queue.position >= queue.length) {
        return { notice: 'Triage done: every song of it is rated' };
      }
      await mpd.next();
      await triage().seekToStart(mpd, { wait });
      return {};
    }
  };
};

// the runs of menu presses since opened (an ISO time) not yet undone, newest first; undo runs left out
const pressRuns = (db, opened) =>
  _.filter(
    listHistory(db),
    run =>
      run.command === 'menu' &&
      run.startedAt >= opened &&
      !run.undoneBy &&
      !run.undoes &&
      !/^undo /.test(run.args[0] || '')
  );

/**
 * The menu's undo button: available() says whether a press of this menu (since opened) can be undone,
 * run() writes the presses still queued, then undoes the newest one as a run of its own (so it can be
 * undone in turn) and resolves to { notice }. client is the lazy Spotify user client, asked only when the
 * press changed Spotify (a like). Dependencies (tests): openDb (a library connection, closed after),
 * readDb (the menu's own connection), withRun, queue (the press queue), now.
 */
/**
 * The video button: shown when the song playing has a video_url, it opens it in mpv (player/video.js),
 * muted at the song's place, and the menu closes.
 */
const videoButton = (config, { readDb, launch = launchMpv }) => {
  const fileOf = ({ player, status }) => {
    const relative = libraryFileForPlaying(readDb(), config, player, status.track);
    return relative ? path.resolve(config.mpd.baseDirectory, relative) : null;
  };
  return {
    available: async active => {
      const file = readDb() && fileOf(active);
      return Boolean(file && videoOf(readDb(), config, file));
    },
    run: async ({ player, status }) => {
      // the song may have moved on since the menu was drawn
      const now = await player.state();
      const opened = openVideo({ player, status: now || status, config, db: readDb(), launch });
      return { quit: true, notice: `Video at ${clock(opened.position)}` };
    }
  };
};

const undoButton = (
  config,
  {
    client,
    readDb,
    openDb: openUndoDb = () => openLibrary(config),
    withRun: runAs,
    queue,
    now = new Date()
  }
) => {
  const opened = now.toISOString();
  return {
    available: () => {
      const db = readDb();
      return Boolean(
        db &&
        db
          .prepare(
            `SELECT 1 FROM history_runs WHERE command = 'menu' AND started_at >= ?
               AND undone_by IS NULL AND undoes IS NULL AND args NOT LIKE '["undo %' LIMIT 1`
          )
          .get(opened)
      );
    },
    run: async () => {
      if (queue) {
        await queue.idle();
      }
      const db = openUndoDb();
      try {
        const [run] = pressRuns(db, opened);
        if (!run) {
          return { notice: 'Nothing pressed in this menu to undo' };
        }
        const label = run.args[0] || run.id;
        const plan = planUndo(db, run, {
          baseDirectory: path.resolve(config.mpd.baseDirectory)
        });
        const result = await runAs(`undo ${label}`, () =>
          applyUndo({ db, config, client: plan.spotify.length > 0 ? client() : null, plan })
        );
        return {
          notice: result.complete
            ? `Undid ${label}`
            : `Undid part of ${label}: musicman undo ${run.id} tries the rest`
        };
      } finally {
        db.close();
      }
    }
  };
};

// Spotify on another device (a phone, a speaker) is asked through the Web API only when neither the
// desktop app nor MPD is playing
const createMenu = ({ config, players, view, songActions, env, fork = 0 }) => {
  const client = lazyUserClient(config, env);
  // one connection to the database for what is read at every drawing, opened when first needed
  let db = null;
  const readDb = () => {
    if (!db && fs.existsSync(config.db.path)) {
      db = openLibrary(config);
    }
    return db;
  };
  const meta = key => (readDb() ? getMeta(readDb(), key) : null);
  const contextOf = keepAnswer(
    withShuffleSource(
      spotifyContextOf(client, {
        onSmart: (smart, plain) => noteShuffleReading(readDb(), { smart, plain })
      }),
      () => ({
        source: meta(shuffleCommand.lastSourceKey),
        playlistId: meta(shuffleCommand.playlistIdKey),
        order: meta(shuffleCommand.orderKey),
        smart: keptSmartShuffle(readDb())
      })
    ),
    track => track.trackId || track.localUri || track.title
  );
  const lyricsTags = file =>
    readDb()
      ? readDb()
          .prepare(
            `SELECT t.frame_id, t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
             WHERE s.path = ? AND t.frame_id IN ('USLT', 'SYLT', 'TXXX.instrumental')`
          )
          .all(path.relative(path.resolve(config.mpd.baseDirectory), file))
      : [];
  const mpd = mpdPlayer(config);
  // tag, rating and grouping presses are drawn at once and written from a queue (menu/pressQueue.js)
  const queue = songActions ? null : pressQueue(config);
  const triage = triageMode({ readDb, mpd });
  const menuPlayers = players || [spotifyPlayer(), mpd, spotifyConnectPlayer({ client })];
  const menu = new Menu({
    reshuffle: reshuffle(config, env, { contextOf, readDb }),
    back: backButton(config, env),
    save: saveButton(config, env, { client, mpd, readDb }),
    undo: undoButton(config, { client, readDb, withRun: withRun(config), queue }),
    video: videoButton(config, { readDb }),
    triage,
    playlists: {
      open: (shownView, tell, icons) =>
        browsePlaylists({
          ui: rofiUi({ view: shownView, tell }),
          icons,
          service: configuredPlaylists({
            config,
            client,
            players: menuPlayers,
            readDb,
            playDevice: shuffleCommand.playDevice
          })
        })
    },
    smart: {
      open: (shownView, tell) =>
        browseSmart({
          ui: rofiUi({ view: shownView, tell }),
          service: smartService({ config, env, client })
        })
    },
    from: context => playsFrom(context, { contextOf, point: () => readDb() && readBack(readDb()) }),
    lyrics: lyricsReader({ tags: lyricsTags }),
    players: menuPlayers,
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
        plainKeys: fork >= keysSince,
        withRun: withRun(config),
        currentFile: currentPath(config),
        queue,
        onRated: () => triage.moveOn()
      })
  });
  if (queue) {
    queue.actions = menu.songActions;
    menu.pressQueue = queue;
  }
  return menu;
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  backButton,
  finishPresses,
  triageMode,
  undoButton,
  videoButton,
  pressQueue,
  currentPath,
  name: 'menu',
  switches: [],
  completes: [],
  func: menuCommand,
  defaultTarget,
  targetArgs: false,
  contextName,
  keepAnswer,
  playsFrom,
  readSongs,
  reshuffleSource,
  withRun,
  writeSong
};
