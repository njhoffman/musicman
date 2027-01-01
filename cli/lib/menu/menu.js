const _ = require('lodash');
const { execFile } = require('child_process');

const { coverFor } = require('./cover.js');
const { choosePlayer, repeatCycle, seekStep, stepMode } = require('../player/players.js');
const { glyphs } = require('../status/bar.js');
const { escapeMarkup, markKey, menuKeys, stepKeys, waitFrames } = require('./rofi.js');

// Nerd Font glyphs (Font Awesome code points); the star is the plain Unicode one
const icons = {
  spotify: '',
  mpd: '',
  prev: '',
  play: '',
  pause: '',
  next: '',
  back: '',
  forward: '',
  tag: '',
  tags: '\uf02c',
  details: '\uf05a',
  context: '\uf041',
  mood: '\uf118',
  picks: '\uf004',
  rating: '★',
  like: '',
  ignore: '',
  shuffle: '\uf074',
  repeat: '\uf01e',
  reshuffle: '\uf021',
  // player back (the undo arrow); back above is the seek backwards button
  sideTripBack: '\uf0e2',
  grouping: '\uf07b',
  save: '\uf0c7',
  smart: '\uf0eb',
  playlists: '\uf0ca',
  undo: '\uf0e2',
  video: '\uf008',
  // where the song plays from
  from: '\uf03a'
};

// the icon of lyrics timed by word and by line, and of an instrumental; others are not shown
const lyricsIcons = {
  words: glyphs.wordTimed,
  lines: glyphs.lineTimed,
  instrumental: glyphs.instrumental
};

// characters of where the song plays from in the status, beside the song
const fromLength = 32;

// what the play order button and its menu say of each mode
const shuffleLabels = {
  off: 'shuffle off',
  on: 'shuffle on',
  smart: 'smart shuffle',
  reshuffle: 'reshuffled',
  albums: 'albums',
  ratings: 'by rating'
};
const repeatLabels = {
  off: 'repeat off',
  playlist: 'repeat playlist',
  track: 'repeat track',
  consume: 'play once',
  back: 'back after'
};
// the repeat modes as the button has room for them
const repeatCaptions = { playlist: 'repeat', track: 'repeat 1' };

// keys of the playback buttons, then of the play order button, what it holds, back, save and smart
const controlKeys = {
  prev: 'comma',
  toggle: 't',
  next: 'period',
  back: 'less',
  forward: 'greater'
};
const modeKeys = {
  order: 'p',
  shuffle: 'u',
  repeat: 'r',
  reshuffle: 'o',
  back: 'b',
  save: 's',
  smart: 'm',
  playlists: 'n',
  undo: 'z',
  video: 'v'
};

// accent colors per source, so which player the menu controls shows at a glance
const accents = { spotify: '#1db954', mpd: '#e5c07b' };

// icon colors per kind of button: playback takes the source's accent, the rest a color of their own
const tones = {
  mode: '#61afef',
  song: '#c678dd',
  rating: '#f5c542',
  like: '#e06c75',
  likeDim: '#8a474d',
  ignore: '#7f8796'
};

// colors of the song's tags in the details: a foreground and a dark background per field
const chipColors = {
  context: ['#8cc8ff', '#132130'],
  mood: ['#dda0f0', '#221932'],
  picks: ['#ff9aa2', '#2f191d']
};
const defaultChip = ['#b8e09a', '#1b2415'];

// the key the main menu answers besides its buttons': q closes it (submenus filter as you type, so
// Escape goes back there)
// mode buttons placed after the song's tags and rating buttons
const afterTags = ['smart', 'playlist'];

const quitKey = 'q';

// how long a mode set from the menu is shown while the player catches up: Spotify takes a moment, and the
// next step would start from the mode before
const modeSettles = 3000;

// characters of the progress bar in the details
const progressWidth = 28;

// time for a player to report the next song after a skip, before the menu is drawn again
const settleMs = 400;

// buttons per row in a menu of choices, unless the entry sets its own
const choiceColumns = 4;

// rows of buttons on the main menu
const mainRows = 2;

// how often the open menu checks whether the song changed, to draw it again
const followMs = 1000;

// what a menu that can mark several choices adds to its title, before and while some are marked
const markHelp = 'Shift+Enter selects several';
const markingHelp = count => `${count} selected: Enter applies, Esc drops`;

// what identifies a choice through a redraw
const choiceId = choice => (choice.field ? `${choice.field}=${choice.value}` : choice.label);

// what identifies the song a menu shows: its player and track
const trackKey = active =>
  active && active.status.track
    ? `${active.player.source}:${
        active.status.track.trackId ||
        active.status.track.localUri ||
        active.status.track.file ||
        `${active.status.track.artist}-${active.status.track.title}`
      }`
    : null;

// a rating as stars, a half star for .5
const stars = rating => {
  const value = Number(rating) || 0;
  return `${'★'.repeat(Math.floor(value))}${value % 1 ? '½' : ''}`;
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const clock = seconds => {
  const total = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(total / 60)}:${`${total % 60}`.padStart(2, '0')}`;
};

// errors go to a notification, opened from a keybinding there is no terminal to read them in
// a bar of how far the song has played, the played part in accent
const progressBar = (position, duration, accent, width = progressWidth) => {
  const played = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
  const filled = Math.round(played * (width - 1));
  return `<span foreground="${accent}">${'━'.repeat(filled)}●</span><span alpha="35%">${'─'.repeat(
    width - 1 - filled
  )}</span>`;
};

// notifications show markup (dunst markup = full): names such as Ambient & Instrumental are escaped
const notifyError = (message, { exec = execFile } = {}) =>
  new Promise(resolve =>
    exec(
      'notify-send',
      ['-u', 'critical', '-a', 'musicman', '--', 'musicman menu', escapeMarkup(message)],
      () => resolve()
    )
  );

const notifyNotice = (message, { exec = execFile } = {}) =>
  new Promise(resolve =>
    exec(
      'notify-send',
      ['-u', 'normal', '-a', 'musicman', '--', 'musicman menu', escapeMarkup(message)],
      () => resolve()
    )
  );

/**
 * A rofi menu for the song playing in MPD or Spotify (Spotify when both play): playback controls for
 * either player, with the same layout for both, and the source shown in the title, the accent color,
 * and the status. It opens with next highlighted and stays open after each action until q or Escape.
 * songActions (optional) adds buttons that act on the song: { song(context), entries(context) } where
 * context is { player, status, track } and each entry has run().
 * Players with shuffle and repeat get a play order button for them; reshuffle (optional) is
 * { source(track): name of the source it would shuffle, or null, run() }. An entry with choices()
 * opens a second menu of them (see choose); one with step(by) changes its value with H and L, one that is
 * hidden is not drawn, and the ones in its direct have only a key.
 * back (optional) is { point(): the song player back returns to, or null, run(), repeat({ player,
 * status, mode }) }; save (optional) { suggest(): a name, run(to, name): what was saved } saves MPD's
 * queue as a playlist; smart (optional) { open(view, tell) } opens the smart playlists, and playlists
 * (optional) { open(view, tell) } the MPD and Spotify playlists to play, and undo (optional) { available(),
 * run() } undoes the last press of this menu, video (optional) { available(active), run(active) } opens the
 * video of the song playing, and triage (optional) { status(active) } resolves to
 * { left } while musicman triage plays, shown in the status. from(active) and lyrics(active, song) (optional) resolve to where the song plays
 * from and to its lyrics, { kind (words, lines, plain, instrumental), source }, or null.
 */
class Menu {
  constructor({
    players,
    view,
    songActions = null,
    reshuffle = null,
    back = null,
    save = null,
    smart = null,
    playlists = null,
    undo = null,
    video = null,
    triage = null,
    from = async () => null,
    lyrics = async () => null,
    cover = coverFor,
    notify = notifyError,
    notice = notifyNotice,
    settle = settleMs,
    follow = followMs
  }) {
    this.players = players;
    this.view = view;
    this.songActions = songActions;
    this.reshuffle = reshuffle;
    this.back = back;
    this.save = save;
    this.smart = smart;
    this.playlists = playlists;
    this.undo = undo;
    this.video = video;
    this.triage = triage;
    this.from = from;
    this.lyrics = lyrics;
    this.cover = cover;
    this.notify = notify;
    this.notice = notice;
    this.settle = settle;
    this.follow = follow;
    // the modes set last, see modeSettles
    this.modeSet = null;
  }

  // the player to control: the one playing, else a paused one, else any running one
  async current() {
    const { active, all } = await choosePlayer(this.players);
    const found = active || _.find(all, ({ status }) => status.state) || null;
    return { active: found && this.withModeSet(found) };
  }

  // a player's status with the mode just set on it, which it may not report yet
  withModeSet(active) {
    const { name, values, until } = this.modeSet || {};
    return name === active.player.name && Date.now() < until
      ? { ...active, status: { ...active.status, ...values } }
      : active;
  }

  // sets a mode with set(), and shows it (values of the status) from then on
  async setMode(player, values, set) {
    const result = await set();
    const before = _.get(this.modeSet, 'name') === player.name ? this.modeSet.values : {};
    this.modeSet = {
      name: player.name,
      values: { ...before, ...values },
      until: Date.now() + modeSettles
    };
    return result;
  }

  async open() {
    for (;;) {
      let result;
      try {
        result = await this.mainMenu();
      } catch (err) {
        await this.notify(err.message);
        throw err;
      }
      if (result.quit) {
        return;
      }
    }
  }

  // runs a picked action; an error, or a notice the action returns, is announced and the menu stays open
  async attempt(action) {
    try {
      const result = (await action()) || {};
      if (result.notice) {
        await this.notice(result.notice);
      }
      // announced once: a choice runs inside the attempt of the entry that opened it
      return _.omit(result, 'notice');
    } catch (err) {
      await this.notify(err.message);
      return {};
    }
  }

  // title, details (Pango markup), status lines, accent and cover of the playing song
  async describe(
    { player, status },
    song = {},
    { from = null, lyrics = null, triage = null } = {}
  ) {
    const { track } = status;
    const badge = `${icons[player.source]}  ${player.name}`;
    if (!track) {
      return {
        title: badge,
        message: escapeMarkup(`${player.name}: nothing playing`),
        status: [`<b>${escapeMarkup(player.name)}</b>`, escapeMarkup(status.state || '')],
        accent: accents[player.source]
      };
    }
    const accent = accents[player.source];
    const progress = `${status.state === 'playing' ? '▶' : '⏸'}  ${clock(
      track.position
    )}  ${progressBar(track.position, track.duration, accent)}  ${clock(track.duration)}`;
    const details = [
      `<span font_size="large"><b>${escapeMarkup(track.title)}</b></span>`,
      _.compact([
        track.artist && `<b>${escapeMarkup(track.artist)}</b>`,
        (song.album || track.album) &&
          `<span alpha="65%">${escapeMarkup(song.album || track.album)}</span>`
      ]).join('  ·  '),
      progress,
      ...(song.details || [])
    ];
    return {
      title: badge,
      message: details.join('\n'),
      status: [
        `<b>${escapeMarkup(player.name)}</b>`,
        ...this.describePlaying({ from, lyrics }),
        ...(triage ? [escapeMarkup(`triage: ${triage.left} left`)] : []),
        ...(song.status || [])
      ],
      accent,
      cover: await this.cover(track, { file: song.file })
    };
  }

  // the status lines of where the song plays from and of timed lyrics: their icon and where they are from; an
  // instrumental says so instead
  describePlaying({ from, lyrics }) {
    const kind = _.get(lyrics, 'kind');
    const icon = lyricsIcons[kind];
    return _.compact([
      from && escapeMarkup(_.truncate(from, { length: fromLength, omission: '…' })),
      icon &&
        escapeMarkup(
          kind === 'instrumental'
            ? `${icon} (instrumental)`
            : _.compact([icon, lyrics.source]).join('  ')
        )
    ]);
  }

  // the playback buttons, the same for MPD and Spotify; settle waits for the player to change songs. The ones
  // with repeats can be pressed again while a press is going through
  controls({ player, status }) {
    const playing = status.state === 'playing';
    const tone = accents[player.source];
    const control = (icon, label, key, run, extra = {}) => ({
      icon,
      label,
      key,
      run,
      tone,
      ...extra
    });
    return [
      control(
        icons.prev,
        'prev',
        controlKeys.prev,
        async () => {
          await player.prev();
          await wait(this.settle);
        },
        { repeats: true }
      ),
      control(
        playing ? icons.pause : icons.play,
        playing ? 'pause' : 'play',
        controlKeys.toggle,
        async () => {
          await player.toggle();
          await wait(this.settle);
        }
      ),
      control(
        icons.next,
        'next',
        controlKeys.next,
        async () => {
          await player.next();
          await wait(this.settle);
        },
        { repeats: true }
      ),
      control(icons.back, `-${seekStep}s`, controlKeys.back, () => player.seek(-seekStep), {
        repeats: true,
        disabled: !status.track
      }),
      control(icons.forward, `+${seekStep}s`, controlKeys.forward, () => player.seek(seekStep), {
        repeats: true,
        disabled: !status.track
      })
    ];
  }

  // play order (shuffle, repeat and reshuffle in one menu, each with a key of its own: direct), back, save and
  // smart; back and save are hidden when there is nothing to go back to or to save
  async modes(active) {
    const { player, status } = active;
    const canShuffle = Boolean(player.shuffle) && _.isBoolean(status.shuffle);
    const canRepeat = Boolean(player.repeat) && Boolean(status.repeat);
    const source =
      this.reshuffle && player.source === 'spotify' && status.track
        ? await this.reshuffle.source(status.track)
        : null;
    // what player back returns to (the song before the last player play <terms>), or null
    const backTo = this.back ? await this.back.point() : null;
    const hasVideo = Boolean(this.video && status.track && (await this.video.available(active)));
    // Spotify's shuffle and musicman's own order are one choice in the menu of them; the reshuffled
    // order plays with Spotify's shuffle off. H and L leave it out: each press would shuffle again
    const steppedModes = player.shuffleModes || ['off', 'on'];
    const shuffleModes = [...(canShuffle ? steppedModes : []), ...(source ? ['reshuffle'] : [])];
    const reshuffled = this.reshuffle && this.reshuffle.playing && this.reshuffle.playing();
    const smart = this.reshuffle && this.reshuffle.smart && this.reshuffle.smart();
    let shuffleMode = status.shuffleMode || (status.shuffle ? 'on' : 'off');
    // Smart Shuffle comes with Spotify's shuffle off (shuffle_state false), and is kept once seen
    if (player.source === 'spotify' && smart) {
      shuffleMode = 'smart';
    } else if (player.source === 'spotify' && shuffleMode === 'off' && reshuffled) {
      shuffleMode = 'reshuffle';
    }
    // shuffle set from the menu ends Smart Shuffle, which musicman then no longer keeps as on
    const forgetSmart = () =>
      smart && this.reshuffle && this.reshuffle.forgetSmart && this.reshuffle.forgetSmart();
    const setShuffle = async mode => {
      if (mode === 'reshuffle') {
        await this.reshuffle.run();
        await wait(this.settle);
      } else {
        await this.setMode(player, { shuffle: mode !== 'off', shuffleMode: mode }, () =>
          player.shuffle(mode)
        );
        forgetSmart();
      }
    };
    // where H and L step from: what is on when it is none of their modes
    const steppedFrom = steppedModes.includes(shuffleMode)
      ? shuffleMode
      : status.shuffle
        ? 'on'
        : 'off';
    const repeatModes = _.filter(
      player.repeatModes || repeatCycle,
      mode => mode !== 'back' || (backTo && status.track)
    );
    const setRepeat = mode =>
      this.setMode(player, { repeat: mode }, () =>
        this.back && this.back.repeat
          ? this.back.repeat({ player, status, mode })
          : player.repeat(mode)
      );
    const canSave =
      Boolean(this.save) && player.source === 'mpd' && _.get(status, 'queue.length', 0) > 0;
    // what the keys of the play order button do
    const direct = [
      {
        key: modeKeys.shuffle,
        disabled: !canShuffle,
        // from Smart Shuffle the key turns shuffle off
        run: async () => {
          const turnOn = shuffleMode !== 'smart' && !status.shuffle;
          await this.setMode(player, { shuffle: turnOn, shuffleMode: turnOn ? 'on' : 'off' }, () =>
            player.shuffle(shuffleMode === 'smart' ? 'off' : 'toggle')
          );
          forgetSmart();
        }
      },
      {
        key: modeKeys.repeat,
        disabled: !canRepeat,
        run: () => setRepeat(stepMode(repeatModes, status.repeat))
      },
      { key: modeKeys.reshuffle, disabled: !source, run: () => setShuffle('reshuffle') }
    ];
    const shuffleChoices = _.map(shuffleModes, mode => ({
      icon: mode === 'reshuffle' ? icons.reshuffle : icons.shuffle,
      label: mode === 'reshuffle' ? `reshuffle ${source}` : _.get(shuffleLabels, mode, mode),
      active: mode === shuffleMode,
      run: () => setShuffle(mode)
    }));
    const repeatChoices = canRepeat
      ? _.map(repeatModes, mode => ({
          icon: icons.repeat,
          label: _.get(repeatLabels, mode, mode),
          active: mode === status.repeat,
          run: () => setRepeat(mode)
        }))
      : [];
    const modeLabels = _.compact([
      canShuffle && _.get(shuffleLabels, shuffleMode, shuffleMode),
      canRepeat && _.get(repeatLabels, status.repeat, status.repeat)
    ]);
    // the button has the icons of what is on and names it when it is one thing, the info panel says both
    const on = _.compact([
      canShuffle &&
        shuffleMode !== 'off' && {
          icon: shuffleMode === 'reshuffle' ? icons.reshuffle : icons.shuffle,
          name: shuffleMode === 'on' ? 'shuffle' : modeLabels[0]
        },
      canRepeat &&
        status.repeat !== 'off' && {
          icon: icons.repeat,
          name: _.get(repeatCaptions, status.repeat, _.last(modeLabels))
        }
    ]);
    const orderable = canShuffle || canRepeat || Boolean(source);
    return [
      {
        icon: _.map(on, 'icon').join(' ') || icons.shuffle,
        label: 'play order',
        caption: on.length > 1 ? 'play order' : _.get(on, '0.name', 'in order'),
        hint: orderable
          ? [...modeLabels, `${modeKeys.shuffle} shuffle`, `${modeKeys.repeat} repeat`]
              .concat(source ? `${modeKeys.reshuffle} reshuffle ${source}` : [])
              .join('   ·   ')
          : null,
        key: modeKeys.order,
        tone: tones.mode,
        active: on.length > 0,
        disabled: !orderable,
        direct,
        columns: shuffleChoices.length || repeatChoices.length,
        choices: () => [...shuffleChoices, ...repeatChoices],
        ...(canShuffle ? { step: by => setShuffle(stepMode(steppedModes, steppedFrom, by)) } : {})
      },
      {
        icon: icons.sideTripBack,
        label: 'back',
        caption: backTo ? `back to ${backTo}` : 'back',
        key: modeKeys.back,
        tone: tones.mode,
        hidden: !backTo,
        run: async () => {
          await this.back.run();
          await wait(this.settle);
        }
      },
      {
        icon: icons.undo,
        label: 'undo',
        hint: 'undo the last press in this menu',
        key: modeKeys.undo,
        tone: tones.mode,
        hidden: !(this.undo && this.undo.available()),
        run: () => this.undo.run()
      },
      {
        icon: icons.video,
        label: 'video',
        hint: "watch the song's video in mpv, muted",
        key: modeKeys.video,
        tone: tones.mode,
        hidden: !hasVideo,
        run: () => this.video.run(active)
      },
      {
        icon: icons.save,
        label: 'save',
        hint: canSave ? "save MPD's queue as a playlist" : null,
        key: modeKeys.save,
        tone: tones.mode,
        hidden: !canSave || !this.view.prompt,
        columns: 3,
        // its choices open a rofi of their own
        asks: true,
        choices: () =>
          _.map(
            [
              ['Spotify', ['spotify']],
              ['MPD', ['mpd']],
              ['both', ['spotify', 'mpd']]
            ],
            ([label, to]) => ({ icon: icons.save, label, run: () => this.saveAs(to, active) })
          )
      },
      ...(this.smart && this.view.prompt
        ? [
            {
              icon: icons.smart,
              label: 'smart',
              hint: 'smart playlists: play, edit, or make one',
              key: modeKeys.smart,
              tone: tones.mode,
              // menus of its own, with the main one closed
              opens: () => this.smart.open(this.view, text => this.notice(text))
            }
          ]
        : []),
      ...(this.playlists
        ? [
            {
              icon: icons.playlists,
              label: 'playlist',
              hint: 'play an MPD or Spotify playlist',
              key: modeKeys.playlists,
              tone: tones.mode,
              // a menu of its own, with the main one closed
              opens: () =>
                this.playlists.open(this.view, text => this.notice(text), {
                  spotify: icons.spotify,
                  mpd: icons.mpd
                })
            }
          ]
        : [])
    ];
  }

  // asks for a name and saves the queue as a playlist to to (spotify, mpd)
  async saveAs(to, active) {
    const name = await this.view.prompt({
      ...(await this.describe(active)),
      title: 'Save as',
      value: (await this.save.suggest()) || ''
    });
    return _.trim(name) ? { notice: await this.save.run(to, name) } : {};
  }

  // checks every follow ms whether the song changed (another track, or another player taking over):
  // { changed, a promise resolving once it did, stop() }
  watch(shownKey) {
    let timer;
    let stopped = !this.follow;
    const changed = new Promise(resolve => {
      const check = async () => {
        try {
          const { active } = await this.current();
          if (!stopped && trackKey(active) !== shownKey) {
            stopped = true;
            resolve();
            return;
          }
        } catch {
          // a player that cannot be asked right now changes nothing
        }
        if (!stopped) {
          timer = setTimeout(check, this.follow);
        }
      };
      if (!stopped) {
        timer = setTimeout(check, this.follow);
      }
    });
    return {
      changed,
      stop: () => {
        stopped = true;
        clearTimeout(timer);
      }
    };
  }

  /**
   * Shows menu and resolves to the pick; while it is open, checks every follow ms whether the song
   * changed (another track, or another player taking over) and then closes it to be drawn again.
   */
  async show(menu, shownKey) {
    if (!this.follow) {
      return this.view(menu);
    }
    const controller = new AbortController();
    const watched = this.watch(shownKey);
    watched.changed.then(() => controller.abort());
    try {
      return await this.view({ ...menu, signal: controller.signal });
    } finally {
      watched.stop();
      controller.abort();
    }
  }

  /**
   * A second menu for an entry with choices() (genre, tags, details): the same song panel with the
   * choices as buttons, drawn as plain text so typing filters them; Escape goes back to the main menu.
   * The entry sets columns, height (lines of text per button), maxLines (rows shown, scrolled past),
   * align ('left' for lines of text) and
   * stay: after a pick the menu is drawn again with the song read anew (refresh() resolves to the fresh
   * { entry, item }), so several tags can be toggled in a row. A choice without run() only goes back.
   * An entry's editKey edits the choice under the cursor, one with edit ({ value, save(text) }), and
   * stays. Where rofi can stay open (view.open) a picked choice shows that it waits until it is done, unless
   * the entry has an editKey or asks (its choices open a rofi). An entry with apply(choices) keeps its menu open where rofi can (view.open), see chooseSeveral.
   */
  async choose(entry, item, refresh) {
    if (entry.apply && this.view.open) {
      return this.chooseSeveral(entry, item, refresh);
    }
    if (this.view.open && !entry.editKey && !entry.asks && !entry.stay) {
      return this.chooseOne(entry, item);
    }
    let current = entry;
    let panel = item;
    let selected = 0;
    for (;;) {
      const choices = await current.choices();
      const picked = await this.view({
        ...this.choicesMenu(current, panel, choices),
        keys: _.compact([current.editKey]),
        selected
      });
      if (picked === null || picked.redraw) {
        return {};
      }
      if (picked.key && picked.key === current.editKey) {
        selected = picked.index || 0;
        await this.edit(choices[selected], panel);
        ({ entry: current, item: panel } = await refresh());
        if (!current || !current.choices) {
          return {};
        }
        continue;
      }
      const choice = picked.key ? _.find(choices, { key: picked.key }) : choices[picked];
      if (!choice || !choice.run || (choice.disabled && !current.stay)) {
        return {};
      }
      const result = choice.disabled ? {} : await this.attempt(choice.run);
      if (!current.stay) {
        return result;
      }
      ({ entry: current, item: panel } = await refresh());
      if (!current || !current.choices) {
        return result;
      }
    }
  }

  // the second menu of an entry's choices
  choicesMenu(entry, panel, choices) {
    return {
      ...panel,
      title: `${panel.title}  ·  ${entry.label}`,
      entries: choices,
      plain: true,
      columns: entry.columns || choiceColumns,
      height: entry.height,
      maxLines: entry.maxLines,
      align: entry.align
    };
  }

  // the second menu of an entry of which one choice is taken, open until that is done
  async chooseOne(entry, item) {
    const choices = await entry.choices();
    const session = this.view.open(this.choicesMenu(entry, item, choices));
    try {
      const picked = await session.next();
      const index = _.isNumber(picked)
        ? picked
        : _.findIndex(choices, { key: _.get(picked, 'key', null) });
      const choice = choices[index];
      if (!choice || !choice.run || choice.disabled) {
        return {};
      }
      await session.wait([index]);
      return await this.attempt(choice.run);
    } finally {
      await session.close();
    }
  }

  // asks for a new value of a choice with edit ({ value, save(text), clears: it may be empty }) and saves it
  async edit(choice, panel) {
    if (!choice || !choice.edit) {
      await this.notice(`${(choice && choice.field) || 'This line'} cannot be edited`);
      return;
    }
    const text = await this.view.prompt({
      ...panel,
      title: `Edit ${choice.field}`,
      value: choice.edit.value
    });
    if (text !== null && text.trim() !== choice.edit.value && (text.trim() || choice.edit.clears)) {
      await this.attempt(() => choice.edit.save(text.trim()));
    }
  }

  /**
   * The second menu of an entry whose choices are on or off (tags), open until Escape: Enter flips the
   * choice under the cursor right away. Shift+Enter marks it instead; while any is marked the menu
   * shows boxes, Shift+Enter and a choice's key mark and unmark, Enter flips all the marked ones at
   * once (entry.apply) and Escape drops the marks. Choices keep their places while it is open. Picks made
   * while one is going through wait their turn, each shown waiting and not to be picked again; Escape goes
   * back once they are done.
   */
  async chooseSeveral(entry, item, refresh) {
    let current = entry;
    let panel = item;
    let session = null;
    const marked = new Set();
    const places = new Map();
    // what was picked and is not done yet, in order: the ids of the choices, flipped together when several; one runs
    // at a time, since each starts from what the one before wrote
    let jobs = [];
    const pending = () => new Set(_.flatMap(jobs, 'ids'));
    const read = async () => {
      const choices = _.map(await current.choices(), choice => ({
        ...choice,
        id: choiceId(choice)
      }));
      _.each(choices, ({ id }) => places.has(id) || places.set(id, places.size));
      return _.sortBy(choices, ({ id }) => places.get(id));
    };
    const draw = async choices => {
      const busy = pending();
      const menu = {
        ...this.choicesMenu(current, panel, choices),
        title: `${panel.title}  ·  ${current.label}  ·  ${marked.size ? markingHelp(marked.size) : markHelp}`,
        entries: _.map(choices, choice => ({
          ...choice,
          marked: marked.has(choice.id),
          ...(busy.has(choice.id) ? { waiting: waitFrames[0] } : {})
        })),
        keys: [markKey],
        marking: marked.size > 0
      };
      if (session && !(await session.update(menu))) {
        await session.close();
        session = null;
      }
      session = session || this.view.open(menu);
    };
    let choices = [];
    // carries out the first job and reads the choices again: { entry, item, choices }, choices null when the entry
    // has none any more
    const carryOut = async ({ ids, several }) => {
      const flipped = _.filter(choices, ({ id, disabled }) => ids.includes(id) && !disabled);
      if (flipped.length) {
        const applying = current;
        await this.attempt(several ? () => applying.apply(flipped) : flipped[0].run);
      }
      const fresh = await refresh();
      if (!fresh.entry || !fresh.entry.choices) {
        return { ...fresh, choices: null };
      }
      current = fresh.entry;
      return { ...fresh, choices: await read() };
    };
    let work = null;
    const start = () => {
      if (!work && jobs.length) {
        work = carryOut(jobs[0]).then(
          fresh => ({ fresh }),
          error => ({ error })
        );
      }
    };
    // takes what the running job left; false when the menu is over
    const finish = ({ fresh, error }) => {
      work = null;
      jobs = _.tail(jobs);
      if (error) {
        throw error;
      }
      ({ entry: current, item: panel } = fresh);
      choices = fresh.choices || [];
      return Boolean(fresh.choices);
    };
    try {
      choices = await read();
      await draw(choices);
      let next = session.next();
      let done = _.noop;
      // the buttons of what is not done yet
      const showBusy = async () => {
        const busy = pending();
        const indexes = _.filter(_.range(choices.length), index => busy.has(choices[index].id));
        return indexes.length ? session.wait(indexes) : _.noop;
      };
      // draws the menu again, in a new rofi when it has to be
      const redraw = async () => {
        const before = session;
        await draw(choices);
        if (session !== before) {
          next = session.next();
        }
      };
      for (;;) {
        start();
        const picking = next.then(picked => ({ picked }));
        const event = await Promise.race(
          _.compact([picking, work && work.then(result => ({ result }))])
        );
        if (event.result) {
          if (!finish(event.result)) {
            return {};
          }
          await redraw();
          done();
          done = await showBusy();
          continue;
        }
        const { picked } = event;
        if (picked === null) {
          if (marked.size === 0) {
            while (work) {
              if (!finish(await work)) {
                return {};
              }
              start();
            }
            return {};
          }
          marked.clear();
          // its animation of the busy tags ends with it
          await session.close();
          session = null;
          await redraw();
          done = await showBusy();
          continue;
        }
        next = session.next();
        const choice =
          _.isNumber(picked) || picked.key === markKey
            ? choices[_.isNumber(picked) ? picked : picked.index]
            : _.find(choices, { key: picked.key });
        const usable = choice && !choice.disabled && !pending().has(choice.id);
        // a key acts on its choice, so only Enter itself applies the marks
        if (picked.key === markKey || (picked.key && marked.size > 0)) {
          if (usable) {
            marked[marked.has(choice.id) ? 'delete' : 'add'](choice.id);
            await redraw();
            done = await showBusy();
          }
          continue;
        }
        if (marked.size > 0) {
          jobs.push({ ids: [...marked], several: true });
          marked.clear();
          await redraw();
        } else if (usable && choice.run) {
          jobs.push({ ids: [choice.id] });
        } else {
          continue;
        }
        done = await showBusy();
      }
    } finally {
      // a menu that failed leaves no change half done
      if (work) {
        await work;
      }
      if (session) {
        await session.close();
      }
    }
  }

  // the main menu of the song playing now: { menu, entries, shownKey, build }, see mainMenu
  async draw() {
    const { active } = await this.current();
    if (!active) {
      throw new Error('Neither MPD nor Spotify is running');
    }
    const context = { player: active.player, status: active.status, track: active.status.track };
    // the song panel and its buttons, built again after a change made from a submenu
    const build = async () => {
      const [song, from] = await Promise.all([
        this.songActions ? this.songActions.song(context) : {},
        context.track ? this.from(context) : null
      ]);
      const lyrics = context.track ? await this.lyrics(context, song) : null;
      const triage = this.triage ? await this.triage.status(active) : null;
      const item = await this.describe(active, song, { from, lyrics, triage });
      const actions = this.songActions ? await this.songActions.entries({ ...context, song }) : [];
      return { item, actions };
    };
    const { item, actions } = await build();
    const controls = this.controls(active);
    const modes = await this.modes(active);
    // the smart and playlist buttons come after the song's tags and rating buttons, when it has them
    const [moved, otherModes] = _.partition(modes, ({ label }) => afterTags.includes(label));
    const tagsAt = _.findLastIndex(
      actions,
      ({ label }) => label === 'tags' || _.startsWith(label, 'rating ')
    );
    const all =
      tagsAt < 0
        ? [...controls, ...modes, ...actions]
        : [
            ...controls,
            ...otherModes,
            ...actions.slice(0, tagsAt + 1),
            ...moved,
            ...actions.slice(tagsAt + 1)
          ];
    const entries = _.reject(all, 'hidden');
    const keys = [quitKey, ..._.keys(stepKeys)];
    return {
      item,
      entries,
      actions,
      build,
      shownKey: trackKey(active),
      menu: {
        ...item,
        entries,
        keys,
        // the keys of hidden buttons too, so the open menu can show them
        bound: menuKeys({ entries: all, keys }),
        columns: Math.ceil(entries.length / mainRows),
        selected: _.findIndex(entries, { label: 'next' })
      }
    };
  }

  // the entry picked from a drawn main menu, null for none or one that does not apply to the song
  pickedEntry({ entries }, picked) {
    const entry = _.isNumber(picked)
      ? entries[picked]
      : _.find(
          _.flatMap(entries, shown => [shown, ...(shown.direct || [])]),
          { key: picked.key }
        );
    return entry && !entry.disabled ? entry : null;
  }

  // whether a pick is of a button that acts on the song, not on the player
  actsOnSong(drawn, picked) {
    if (picked === null || picked.redraw) {
      return false;
    }
    const entry = stepKeys[picked.key]
      ? drawn.entries[picked.index]
      : this.pickedEntry(drawn, picked);
    return _.some(drawn.actions, shown => [shown, ...(shown.direct || [])].includes(entry));
  }

  // whether a pick opens the entry's menu of choices: its own key does what the entry runs, when it runs
  // something
  opensChoices(entry, picked) {
    return Boolean(entry && entry.choices && (_.isNumber(picked) || !entry.run));
  }

  // what a pick does: steps the value of the button under the cursor (H, L) or runs the picked one;
  // null for a pick that does nothing
  pickedAction(drawn, picked) {
    const by = stepKeys[picked.key];
    if (!by) {
      const entry = this.pickedEntry(drawn, picked);
      return entry ? entry.run : null;
    }
    const entry = drawn.entries[picked.index];
    return entry && entry.step && !entry.disabled ? () => entry.step(by) : null;
  }

  // opens the second menu of an entry with choices
  openChoices(entry, { item, build }) {
    const refresh = async () => {
      const fresh = await build();
      return { entry: _.find(fresh.actions, { key: entry.key }) || null, item: fresh.item };
    };
    return this.attempt(() => this.choose(entry, item, refresh));
  }

  async mainMenu() {
    const drawn = await this.draw();
    if (this.view.open) {
      return this.liveMenu(drawn);
    }
    const picked = await this.show(drawn.menu, drawn.shownKey);
    if (picked === null || picked.key === quitKey) {
      return { quit: true };
    }
    if (picked.redraw) {
      return {};
    }
    const entry = this.pickedEntry(drawn, picked);
    if (this.opensChoices(entry, picked)) {
      return this.openChoices(entry, drawn);
    }
    if (entry && entry.opens) {
      return this.attempt(entry.opens);
    }
    const action = this.pickedAction(drawn, picked);
    return action ? this.attempt(action) : {};
  }

  /**
   * The main menu where rofi can change an open one (view.open): it stays open through picks and song
   * changes, drawn again in place, until it is dismissed ({ quit: true }), a second menu opens, or it
   * cannot show the song in place (another player took over).
   */
  async liveMenu(first) {
    let drawn = first;
    const session = this.view.open(drawn.menu);
    try {
      let next = session.next();
      // draws the menu again; what was picked for a song that is not shown any more is dropped. Resolves to
      // whether it could
      const redraw = async () => {
        const before = drawn;
        drawn = await this.draw();
        if (!(await session.update(drawn.menu))) {
          return false;
        }
        if (drawn.shownKey !== before.shownKey) {
          const stale = pick => this.actsOnSong(before, pick);
          if (session.drop) {
            session.drop(stale);
          }
          const early = await Promise.race([next, new Promise(resolve => setImmediate(resolve))]);
          if (early !== undefined && stale(early)) {
            next = session.next();
          }
        }
        return true;
      };
      for (;;) {
        const watched = this.watch(drawn.shownKey);
        let picked;
        try {
          picked = await Promise.race([next, watched.changed.then(() => ({ redraw: true }))]);
        } finally {
          watched.stop();
        }
        if (picked === null || picked.key === quitKey) {
          return { quit: true };
        }
        if (!picked.redraw) {
          const entry = this.pickedEntry(drawn, picked);
          if (this.opensChoices(entry, picked) || (entry && entry.opens)) {
            await session.close();
            return await (entry.opens ? this.attempt(entry.opens) : this.openChoices(entry, drawn));
          }
          const action = this.pickedAction(drawn, picked);
          if (!action) {
            next = session.next();
            continue;
          }
          // the button shows that its change is going through, and its picks meanwhile are dropped
          const button = stepKeys[picked.key] ? drawn.entries[picked.index] : entry;
          const done = button.repeats
            ? _.noop
            : await session.wait([
                _.findIndex(drawn.entries, shown =>
                  [shown, ...(shown.direct || [])].includes(button)
                )
              ]);
          // an action that opens a window of its own closes the menu ({ quit: true })
          if ((await this.attempt(action)).quit) {
            done();
            return { quit: true };
          }
          // the next pick is asked for once the new drawing is up, see redraw
          next = new Promise(_.noop);
          if (!(await redraw())) {
            return {};
          }
          done();
          next = session.next();
          continue;
        }
        if (!(await redraw())) {
          return {};
        }
      }
    } finally {
      await session.close();
    }
  }
}

module.exports = {
  Menu,
  accents,
  chipColors,
  clock,
  controlKeys,
  defaultChip,
  icons,
  modeKeys,
  notifyError,
  notifyNotice,
  progressBar,
  quitKey,
  stars,
  tones
};
