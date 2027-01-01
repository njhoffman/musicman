const _ = require('lodash');
const fs = require('fs');
const readline = require('readline');
const { execFile: nodeExecFile, spawn: nodeSpawn } = require('child_process');

const { connectMpd } = require('../clients/mpd.js');
const { coverFor } = require('../menu/cover.js');
const { chipColors, defaultChip, tones } = require('../menu/menu.js');
const { escapeMarkup } = require('../menu/rofi.js');
const { shownAlbum } = require('../status/album.js');
const { barSettings, glyphs, heartColor } = require('../status/bar.js');
const { spotifyMprisNames } = require('../player/players.js');
const logger = require('../utils/logger.js');
const { isHearted, isReleaseHearted, likeFacts } = require('./liked.js');

// fields shown as tags when daemon.fields is not set
const defaultFields = ['context', 'mood', 'picks'];

// the app name notification daemons see (rules match on it); the player goes in the x-musicman-player hint
const appName = 'musicman';

// foreground and background of the suggested tags, a color no field's tags have (chipColors)
const suggestedColors = ['#5fd7c4', '#10262a'];

// the hint notifyd draws at the right end of the title line
const titleEndHint = 'x-notifyd-title-end';

// the font of the heart: a Nerd Font glyphs sit in the Private Use Area, where common fonts
// (Arial, Georgia) have symbols of their own that font fallback would pick; polybar's font by default
const defaultGlyphFont = 'FiraCode Nerd Font Mono';

// how long a notification waits for Spotify's word on Liked Songs before it goes with the cached one
const likedWaitMs = 1000;

// time for Spotify to report the whole new track after the first metadata change
const spotifySettleMs = 300;

// how long after a notification went without sleeve's word on the lyrics it is asked again
const lyricsLaterMs = 2000;

// the icons of timed lyrics, by how they are timed (menu/lyrics.js); others show none
const lyricsIcons = { words: glyphs.wordTimed, lines: glyphs.lineTimed };

// waits before reconnecting to MPD after the connection drops: doubled each failure up to the last
const reconnectMs = [1000, 2000, 5000, 10000, 30000];

// wait before starting playerctl again after it exits
const playerctlRestartMs = 5000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// the values of a field, multi value fields split on commas, empty items dropped
const valuesOf = value => _.compact(_.map(`${_.isNil(value) ? '' : value}`.split(','), _.trim));

// what identifies a track per player: a new key is a new track
const trackKey = (source, track) =>
  track ? `${source}:${track.trackId || track.file || `${track.artist}-${track.title}`}` : null;

// what an unrated library song shows where the rating goes: a small question mark, dimmed
const unratedMark = `<span size="small" foreground="${tones.ignore}">?</span>`;

// Pango markup of a glyph in a color, in font when one is given
const colored = (color, text, font) =>
  `<span ${font ? `font_family="${escapeMarkup(font)}" ` : ''}foreground="${escapeMarkup(
    color
  )}">${text}</span>`;

/**
 * What goes right of the title (Pango markup, for notifyd's x-notifyd-title-end hint): the icon of lyrics timed
 * by word or by line, the bar's heart (status/bar.js glyph and color) when the song is in Liked Songs
 * (dimmed when only another release of it is), then the rating of a rated library song as a number, or a
 * small question mark for an unrated one; '' when there is nothing to show. The
 * icons are drawn in font (a Nerd Font; '' for the daemon's own).
 */
const titleEnd = (notice, colors = barSettings({}).colors, font = defaultGlyphFont) => {
  const value = Number(notice.rating);
  const lyrics = lyricsIcons[notice.lyrics];
  const heart = heartColor(notice, colors);
  return _.compact([
    lyrics ? colored(colors.lyrics, lyrics, font) : null,
    heart ? colored(heart, glyphs.heart, font) : null,
    notice.inLibrary ? (value ? value.toFixed(1) : unratedMark) : null
  ]).join(' ');
};

// a tag as a colored chip (Pango markup)
const tagChip = (value, [foreground, background]) =>
  `<span foreground="${foreground}" background="${background}"> ${escapeMarkup(value)} </span>`;

/**
 * The command and arguments that show a song notification: the title as the summary, with the heart
 * and rating right of it (titleEnd, in notifyd's x-notifyd-title-end hint, which other daemons
 * leave out), and as the body (Pango markup) the artist and album, 'not in library' for a song outside
 * it, then each of daemon.fields as colored tags, and on a line of their own, in one color, the tags
 * suggested for the song. The app name is musicman and the player (mpd, spotify) goes in the
 * x-musicman-player hint, so daemon rules can match songs; daemon.duration, when set, asks for a display time (else the daemon
 * decides). The cover, when daemon.icon is on, goes in the image-path hint, which daemons show as the
 * notification's image (--icon is only the small app icon). replaceId replaces the last notification,
 * and --print-id reports the id of this one. colors are the bar's (barSettings), and the heart is
 * drawn in daemon.glyphFont.
 */
const buildNotification = (
  notice,
  { bin, icon = true, duration, urgency, fields, glyphFont = defaultGlyphFont },
  replaceId,
  colors = undefined
) => {
  const end = titleEnd(notice, colors, glyphFont);
  const shown = fields || defaultFields;
  const tags = _.flatMap(shown, field =>
    _.map(valuesOf(notice.meta && notice.meta[field]), value =>
      tagChip(value, chipColors[field] || defaultChip)
    )
  );
  const suggested = _.map(notice.suggested, ({ value }) => tagChip(value, suggestedColors));
  const body = _.compact([
    _.compact([
      notice.artist && `<b>${escapeMarkup(notice.artist)}</b>`,
      notice.album && escapeMarkup(notice.album)
    ]).join('  ·  '),
    notice.inLibrary ? null : `<span foreground="${tones.ignore}"><i>not in library</i></span>`,
    notice.addedBySmartShuffle
      ? `<span foreground="${tones.rating}"><i>added by Smart Shuffle</i></span>`
      : null,
    tags.length ? tags.join(' ') : null,
    suggested.length ? suggested.join(' ') : null
  ]).join('\n');
  const args = [
    `--urgency=${_.toLower(urgency || 'low')}`,
    ...(_.isNil(duration) ? [] : [`--expire-time=${duration}`]),
    `--app-name=${appName}`,
    '--print-id',
    ...(replaceId ? [`--replace-id=${replaceId}`] : []),
    ...(notice.player ? [`--hint=string:x-musicman-player:${notice.player}`] : []),
    ...(end ? [`--hint=string:${titleEndHint}:${end}`] : []),
    ...(icon && notice.cover ? [`--hint=string:image-path:file://${notice.cover}`] : []),
    // a title can start with a dash
    '--',
    notice.title || '',
    body
  ];
  return { bin, args };
};

// ask(trackId)'s answer when it comes within ms, else null (no usable answer, a failure, too slow)
const answerWithin = (ask, trackId, ms) =>
  new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    Promise.resolve()
      .then(() => ask(trackId))
      .then(
        answer => resolve(_.isBoolean(answer) ? answer : null),
        () => resolve(null)
      )
      .finally(() => clearTimeout(timer));
  });

// the tags suggest(meta) gives for a library song; a failure leaves them out, not the notification
const suggestedFor = (meta, suggest) => {
  try {
    return meta && suggest ? suggest(meta) : [];
  } catch (err) {
    logger.debug(`No suggested tags: ${err.message}`);
    return [];
  }
};

/**
 * What a notification shows for a player's track: the track, and for a song in the library (MPD's file,
 * the one linked to the Spotify track, or the one a Spotify local file was made from) its tags and
 * rating; the cover of either; and whether it is in Liked Songs, decided as the bar decides it
 * (notify/liked.js), from Spotify's answer when it comes within likedWait ms, else the cached Liked Songs.
 * Dependencies: openDb() the library database or null without one, readSong(file) its parsed tags,
 * liked(trackId) Spotify's answer (optional; the daemon shares it with the bar), likes the local likes
 * (optional), smart(context) (optional) whether Smart Shuffle added the track (status/context.js
 * smartShuffleAdded), learn(trackId) (optional) fetching and keeping the ISRC of a Spotify track the library
 * does not know (sync/releases.js learnIsrc), resolving to whether it kept one, and for tests
 * confirmedLiked(file). lyrics(context, { file }) (optional) resolves to how its lyrics are timed, as { kind, source }
 * or null. suggest(meta) (optional) is the tags suggested for a library song, as [{ field, value }]
 * (menu/suggestions.js). A track found nowhere waits up to likedWait ms for its ISRC, so another release
 * of a library song shows as that song the first time it plays.
 */
const songNotice = async (
  { player, track },
  {
    config,
    openDb,
    readSong,
    cover = coverFor,
    liked = null,
    likes = null,
    learn = null,
    lyrics = null,
    smart = null,
    suggest = null,
    confirmedLiked = undefined,
    likedWait = likedWaitMs
  }
) => {
  const context = { player, track };
  const libraryFacts = () => {
    const db = openDb();
    if (!db) {
      return null;
    }
    try {
      return likeFacts(db, config, context, { confirmedLiked });
    } finally {
      db.close();
    }
  };
  let facts = libraryFacts() || likeFacts(null, config, context, { confirmedLiked });
  const answering = liked && facts.trackId ? answerWithin(liked, facts.trackId, likedWait) : null;
  const learning =
    learn && player.source === 'spotify' && track.trackId && !track.local
      ? Promise.resolve()
          .then(() => learn(track.trackId))
          .catch(err => {
            logger.debug(`Could not fetch the ISRC of ${track.trackId}: ${err.message}`);
            return false;
          })
      : null;
  if (learning && !facts.file && (await answerWithin(() => learning, null, likedWait))) {
    facts = libraryFacts() || facts;
  }
  const { file } = facts;
  const [meta, answer, releaseAnswer, art, timed, shuffled] = await Promise.all([
    file ? Promise.resolve(readSong(file)).then(read => read || null) : null,
    answering,
    liked && facts.releaseId ? answerWithin(liked, facts.releaseId, likedWait) : null,
    Promise.resolve()
      .then(() => cover(track, { file }))
      .catch(() => null),
    Promise.resolve()
      .then(() => (lyrics ? lyrics(context, { file }) : null))
      .catch(() => null),
    Promise.resolve()
      .then(() => (smart ? smart(context) : null))
      .catch(() => null)
  ]);
  const known = {
    ...facts,
    ...(_.isBoolean(answer) ? { catalogLiked: answer } : {}),
    ...(_.isBoolean(releaseAnswer) ? { releaseLiked: releaseAnswer } : {})
  };
  return {
    source: player.name,
    player: player.source,
    title: track.title,
    artist: track.artist,
    album: shownAlbum(config, { source: player.source, file, meta, album: track.album }),
    rating: meta && meta.rating ? meta.rating : null,
    inLibrary: Boolean(meta),
    liked: isHearted(known, likes),
    releaseLiked: isReleaseHearted(known, likes),
    meta,
    suggested: suggestedFor(meta, suggest),
    cover: art,
    file,
    lyrics: _.get(timed, 'kind', null),
    lyricsFrom: _.get(timed, 'source', null),
    addedBySmartShuffle: Boolean(shuffled && shuffled.added)
  };
};

/**
 * Notifies about track changes: check(player) reads the player's state and, when it is playing a track
 * other than the last one notified for that player, sends a notification that replaces the previous one
 * (any player's). Pausing, seeking, or a track starting again changes nothing.
 * Dependencies: describe(context) builds the notice (songNotice), send(notice, replaceId) shows it and
 * resolves to its id, and later(context, notice) (optional) resolves to the notice with what took longer to
 * find, or null; it replaces the one shown while its song is still the last one notified.
 */
const createNotifier = ({ describe, send, later = null, onTrack = null }) => {
  const last = {};
  let shown = null;
  let replaceId = null;
  let queue = Promise.resolve();
  const check = async player => {
    const status = await player.state();
    const key = trackKey(player.source, status.track);
    if (status.state !== 'playing' || !key || last[player.source] === key) {
      return null;
    }
    last[player.source] = key;
    if (onTrack) {
      // what else follows the songs (the shuffle handoff); its failure never stops the notification
      await Promise.resolve(onTrack({ player, status })).catch(err =>
        logger.error(`After the song change in ${player.name}: ${err.message}`)
      );
    }
    const context = { player, track: status.track };
    const notice = await describe(context);
    replaceId = (await send(notice, replaceId)) || replaceId;
    shown = key;
    if (later) {
      // not waited for: the next song is not held up
      Promise.resolve()
        .then(() => later(context, notice))
        .then(
          fuller =>
            fuller && shown === key && last[player.source] === key && send(fuller, replaceId)
        )
        .catch(err => logger.debug(`Nothing more about ${notice.title}: ${err.message}`));
    }
    return notice;
  };
  return {
    // checks run one at a time, so two events for one track never notify twice
    check: player => {
      queue = queue
        .then(() => check(player))
        .catch(err => {
          logger.error(`Song notification for ${player.name} failed: ${err.message}`);
          return null;
        });
      return queue;
    }
  };
};

/**
 * A later(context, notice) for createNotifier: the notice with the lyrics' icon, when sleeve did not answer in time
 * and knows them timed (better) after a moment; else null.
 */
const lyricsLater =
  (lyrics, { waitMs = lyricsLaterMs } = {}) =>
  async (context, notice) => {
    if (notice.lyrics === 'instrumental' || (notice.lyricsFrom && notice.lyricsFrom !== 'file')) {
      return null;
    }
    await wait(waitMs);
    const { kind, source } = (await lyrics(context, { file: notice.file })) || {};
    return lyricsIcons[kind] && kind !== notice.lyrics
      ? { ...notice, lyrics: kind, lyricsFrom: source }
      : null;
  };

/**
 * Shows a notice with the daemon config; resolves to the notification id notify-send prints, or null.
 * Arguments go to the binary directly, so song metadata is never interpreted by a shell; a failure is
 * logged, not thrown.
 */
const sendNotification = (
  notice,
  daemonConfig,
  replaceId,
  { execFile = nodeExecFile, colors = undefined } = {}
) => {
  const { bin, args } = buildNotification(notice, daemonConfig, replaceId, colors);
  logger.debug(['Sending notification:', ...args].join('\n\t'));
  return new Promise(resolve =>
    execFile(bin, args, (err, stdout) => {
      if (err) {
        logger.error(`Failed to send notification: ${err.message}`);
        resolve(null);
        return;
      }
      resolve(_.trim(stdout) || null);
    })
  );
};

/**
 * Calls onChange on each MPD player event (song change, play, pause) over an idle connection,
 * reconnecting with growing waits when MPD is unreachable or the connection drops. Resolves to stop().
 */
const watchMpd = async (
  mpdConfig,
  onChange,
  { connect = connectMpd, waits = reconnectMs } = {}
) => {
  let stopped = false;
  let client = null;
  let failures = 0;
  const run = async () => {
    while (!stopped) {
      try {
        client = await connect(mpdConfig);
        failures = 0;
        logger.info(`Watching MPD at ${mpdConfig.host}:${mpdConfig.port}`);
        onChange();
        await new Promise(resolve => {
          client.on('system', name => name === 'player' && onChange());
          client.on('error', resolve);
          client.on('end', resolve);
          if (client.socket) {
            client.socket.on('close', resolve);
          }
        });
        // the old socket, after an error, is closed before the next one is opened
        if (client.socket && !client.socket.destroyed) {
          client.socket.destroy();
        }
        if (!stopped) {
          logger.warn('MPD connection closed, reconnecting');
        }
      } catch (err) {
        if (failures === 0) {
          logger.warn(`MPD is not available (${err.message}), retrying`);
        }
        failures += 1;
      }
      if (!stopped) {
        await wait(waits[Math.min(Math.max(failures - 1, 0), waits.length - 1)]);
      }
    }
  };
  const running = run();
  return async () => {
    stopped = true;
    if (client && client.socket) {
      client.socket.destroy();
    }
    await running;
  };
};

/**
 * Calls onChange each time Spotify on this computer (the desktop app, Soloist or spotifyd) reports new metadata or
 * a play state (MPRIS PropertiesChanged, through playerctl -a --follow), after a short wait for the rest
 * of it. playerctl keeps running while they are closed and reopened; it is started again if it exits.
 * Returns stop().
 */
const watchSpotify = (
  onChange,
  { spawn = nodeSpawn, settle = spotifySettleMs, restart = playerctlRestartMs } = {}
) => {
  let stopped = false;
  let child = null;
  let timer = null;
  // playerctl not installed: said once, not started again every few seconds
  let missing = false;
  const start = () => {
    child = spawn(
      'playerctl',
      [
        '-a',
        '-p',
        spotifyMprisNames.join(','),
        '--follow',
        'metadata',
        '--format',
        '{{playerName}} {{status}} {{xesam:url}}'
      ],
      {
        stdio: ['ignore', 'pipe', 'ignore']
      }
    );
    readline.createInterface({ input: child.stdout }).on('line', line => {
      if (_.trim(line)) {
        clearTimeout(timer);
        timer = setTimeout(onChange, settle);
      }
    });
    child.on('error', err => {
      missing = err.code === 'ENOENT';
      logger.error(
        err.code === 'ENOENT'
          ? 'playerctl is not installed, Spotify songs are not notified'
          : `playerctl failed: ${err.message}`
      );
    });
    child.on('close', () => {
      // started again however it ended, also by a signal (code null), unless it is not installed
      if (stopped || missing) {
        return;
      }
      setTimeout(() => !stopped && start(), restart);
    });
  };
  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (child) {
      child.kill();
    }
  };
};

/**
 * Notifies about each new track MPD or the Spotify desktop app plays, starting with the ones playing now.
 * Dependencies: players { mpd, spotify } (player objects with state()), openDb, readSong, liked and likes
 * for the heart, lyrics for the icon of timed lyrics, learn for the ISRC of a track the library does not
 * know, and suggest for the suggested tags (songNotice), and the watchers, notify-send runner and cover lookup for tests. onEvent
 * (optional) is told of each player event, with the player it came from (mpd or spotify).
 */
const watchSongs = async (
  config,
  {
    players,
    openDb,
    readSong,
    send = (notice, replaceId) =>
      sendNotification(notice, config.daemon, replaceId, { colors: barSettings(config).colors }),
    cover,
    liked = null,
    likes = null,
    learn = null,
    lyrics = null,
    smart = null,
    suggest = null,
    onTrack = null,
    onEvent = _.noop,
    mpdWatcher = watchMpd,
    spotifyWatcher = watchSpotify
  }
) => {
  const notifier = createNotifier({
    describe: context =>
      songNotice(context, {
        config,
        openDb,
        readSong,
        cover,
        liked,
        likes,
        learn,
        lyrics,
        smart,
        suggest
      }),
    send,
    later: lyrics && lyricsLater(lyrics),
    onTrack
  });
  const stopSpotify = spotifyWatcher(() => {
    onEvent('spotify');
    notifier.check(players.spotify);
  });
  notifier.check(players.spotify);
  const stopMpd = await mpdWatcher(config.mpd, () => {
    onEvent('mpd');
    notifier.check(players.mpd);
  });
  return async () => {
    stopSpotify();
    await stopMpd();
  };
};

// the library database when there is one, for the daemon's lookups of Spotify tracks
const libraryDb = (config, openLibrary) => () =>
  fs.existsSync(config.db.path) ? openLibrary(config) : null;

module.exports = {
  buildNotification,
  createNotifier,
  defaultGlyphFont,
  titleEnd,
  defaultFields,
  libraryDb,
  lyricsLater,
  sendNotification,
  songNotice,
  trackKey,
  watchMpd,
  watchSongs,
  watchSpotify
};
