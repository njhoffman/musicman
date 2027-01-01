const _ = require('lodash');
const net = require('net');
const path = require('path');
const { execFile, spawn } = require('child_process');

// the panel theme shipped with musicman, menu.theme replaces it
const panelTheme = path.join(__dirname, '..', '..', 'share', 'rofi', 'musicman-panel.rasi');

// buttons per row at most when a menu sets no columns
const panelColumns = 6;

// Notification bodies and rofi messages are Pango markup
const escapeMarkup = text =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// a rasi string literal
const rasiString = text => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// A rasi string literal holding Pango markup. rasi rejects a string holding a line break or a quoted part,
// escaped or not, so lines are joined with its \n escape, the markup can use only attribute-free tags
// such as <b>, and quotes and backslashes in the text become entities.
const rasiMarkup = text => {
  const escaped = String(text)
    .replace(/\\/g, '&#92;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
  return `"${escaped.replace(/\n/g, '\\n')}"`;
};

// rofi has kb-custom-1 to kb-custom-19, the fork to 30 (keysSince), and ignores one past them without an
// error
const maxKeys = 19;
const maxForkKeys = 30;

// the rofi fork's build (nh.N) that can keep a menu open, see docs/07-menu.md "rofi contract"
const liveSince = 43;

// the build that flashes a picked button, and any other with the socket's `flash`
const flashSince = 54;

// the build whose letter keys act in a menu with a filter until / starts filtering (-keys-when-empty),
// and that has room for maxForkKeys
const keysSince = 56;

// the build whose open menu follows a change of a theme variable (before it, what uses one goes blank)
const accentSince = 59;

// the build number of the rofi fork from `rofi -version` (it ends in +nh.N), 0 for upstream rofi
const rofiFork = output => Number(_.get(/\+nh\.(\d+)/.exec(output), 1, 0));

// the installed rofi's fork build, 0 when it is not the fork or cannot be run
const readRofiFork = ({ exec = execFile } = {}) =>
  new Promise(resolve =>
    exec('rofi', ['-version'], { timeout: 5000 }, (err, stdout) =>
      resolve(err ? 0 : rofiFork(stdout))
    )
  );

// the key that marks a choice in a menu that stays open, rofi's kb-accept-alt by default
const markKey = 'Shift+Return';

// rofi's arguments binding keys to kb-custom-1..; keys rofi uses itself (Tab, to move between entries,
// and markKey) are unbound first
const keyArgs = keys => {
  if (keys.length > maxForkKeys) {
    throw new Error(`The menu binds ${keys.length} keys, rofi has room for ${maxForkKeys}`);
  }
  return [
    ...(keys.includes('Tab') ? ['-kb-element-next', ''] : []),
    ...(keys.includes(markKey) ? ['-kb-accept-alt', ''] : []),
    ..._.flatMap(keys, (key, index) => [`-kb-custom-${index + 1}`, key])
  ];
};

const spawnRofi = (args, { spawnProcess, keys }) =>
  spawnProcess('rofi', ['-dmenu', '-i', '-no-custom', '-format', 'i', ...keyArgs(keys), ...args], {
    stdio: ['pipe', 'pipe', 'ignore']
  });

const spawnError = err => (err.code === 'ENOENT' ? new Error('rofi is not installed') : err);

/**
 * Runs rofi -dmenu on input and resolves to the picked index, { key } for one of keys, or null when
 * dismissed. -format i returns the index, so labels are never parsed back; -no-custom rejects typed
 * text. keys are bound to kb-custom-1.., which make rofi exit with 10... Aborting signal closes rofi
 * and resolves to { redraw: true }.
 */
const runRofi = async (args, input, { spawnProcess = spawn, keys = [], signal = null } = {}) => {
  const child = spawnRofi(args, { spawnProcess, keys });
  return new Promise((resolve, reject) => {
    let output = '';
    let aborted = false;
    const abort = () => {
      aborted = true;
      child.kill();
    };
    if (signal) {
      if (signal.aborted) {
        abort();
      } else {
        signal.addEventListener('abort', abort, { once: true });
      }
    }
    child.stdout.on('data', chunk => {
      output += chunk;
    });
    child.on('error', err => reject(spawnError(err)));
    child.on('close', code => {
      if (signal) {
        signal.removeEventListener('abort', abort);
      }
      if (aborted) {
        resolve({ redraw: true });
      } else if (code === 1) {
        // rofi exits 1 when dismissed with Escape
        resolve(null);
      } else if (code >= 10 && code < 10 + keys.length) {
        // the highlighted row's index, when there is one
        const index = output.trim();
        resolve({
          key: keys[code - 10],
          ...(/^\d+$/.test(index) ? { index: Number(index) } : {})
        });
      } else if (code === 0 && /^\d+$/.test(output.trim())) {
        resolve(Number(output.trim()));
      } else {
        reject(new Error(`rofi exited with code ${code}`));
      }
    });
    child.stdin.end(input);
  });
};

/**
 * A rofi that asks for a line of text, which starts as value: resolves to the text, or null when
 * dismissed.
 */
const askRofi = (args, value, { spawnProcess = spawn } = {}) => {
  const child = spawnProcess('rofi', ['-dmenu', '-format', 'f', ...args, '-filter', value], {
    stdio: ['pipe', 'pipe', 'ignore']
  });
  return new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
    });
    child.on('error', err => reject(spawnError(err)));
    child.on('close', code => {
      if (code === 0) {
        resolve(output.replace(/\n$/, ''));
      } else if (code === 1) {
        resolve(null);
      } else {
        reject(new Error(`rofi exited with code ${code}`));
      }
    });
    child.stdin.end('');
  });
};

// writes commands (lines) to the control socket of an open rofi, which makes it shortly after starting
const sendCommands = (socketPath, text, { tries = 20, pause = 50 } = {}) =>
  new Promise((resolve, reject) => {
    const attempt = left => {
      const socket = net.connect(socketPath);
      socket.on('error', err => {
        if (left > 1 && ['ENOENT', 'ECONNREFUSED'].includes(err.code)) {
          setTimeout(() => attempt(left - 1), pause);
        } else {
          reject(err);
        }
      });
      socket.on('connect', () => socket.end(text, resolve));
    };
    attempt(tries);
  });

/**
 * Opens a rofi (the fork) that stays open after each pick: { next(), update(commands), close() }.
 * next() resolves to the following pick (an index, or { key, index }, the index the highlighted row's), or null once the menu is dismissed;
 * picks made meanwhile wait their turn. update sends control socket commands, close ends rofi and
 * resolves when it is gone (another rofi cannot open before that).
 */
const openRofi = (
  args,
  input,
  { spawnProcess = spawn, keys = [], socketPath, send = sendCommands } = {}
) => {
  const child = spawnRofi(['-persist', '-control-socket', socketPath, ...args], {
    spawnProcess,
    keys
  });
  const picks = [];
  let waiting = null;
  let ended = null;
  let buffer = '';
  // hands what is there to the next() that waits: the picks in order, then how rofi ended
  const serve = () => {
    if (!waiting || !(picks.length || ended)) {
      return;
    }
    const { resolve, reject } = waiting;
    waiting = null;
    if (picks.length) {
      resolve(picks.shift());
    } else if (ended.error) {
      reject(ended.error);
    } else {
      resolve(null);
    }
  };
  let closing = false;
  const closed = new Promise(resolve => {
    const end = error => {
      ended = ended || { error };
      serve();
      resolve();
    };
    child.on('error', err => end(spawnError(err)));
    child.on('close', code =>
      end(closing || code === 1 ? null : new Error(`rofi exited with code ${code}`))
    );
  });
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    _.each(lines, line => {
      const [event, index] = line.split('\t');
      const custom = /^kb-custom-(\d+)$/.exec(event);
      if (custom && keys[custom[1] - 1]) {
        picks.push({
          key: keys[custom[1] - 1],
          ...(/^\d+$/.test(index) ? { index: Number(index) } : {})
        });
      } else if (event === 'accept' && /^\d+$/.test(index)) {
        picks.push(Number(index));
      }
    });
    serve();
  });
  child.stdin.end(input);
  return {
    // takes back the picks no next() had yet that fn is true for
    drop: fn => _.remove(picks, fn),
    // whether the menu was closed by the user
    dismissed: () => Boolean(ended && !ended.error),
    next: () =>
      new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        serve();
      }),
    update: commands => send(socketPath, commands),
    close: () => {
      closing = true;
      if (!ended) {
        child.kill();
      }
      return closed;
    }
  };
};

// the keys that step a button's value (shuffle, repeat) to the next and the one before
const stepKeys = { H: -1, L: 1 };

// moving between buttons, besides rofi's own keys
const moveArgs = [
  ..._.flatMap(
    {
      'kb-row-left': 'h,Control+Page_Up',
      'kb-row-down': 'j,Down,Control+n',
      'kb-row-up': 'k,Up,Control+p',
      'kb-row-right': 'l,Control+Page_Down'
    },
    (keys, name) => [`-${name}`, keys]
  )
];

// the keys bound to moving, stepping and filtering, which no button can have
const reservedKeys = ['h', 'j', 'k', 'l', 'H', 'L', 'slash'];

// keys to bind for a menu: its buttons' keys (a button's direct ones are entries with only a key), then the
// menu-wide ones; a menu that can change which buttons it shows lists them itself (bound)
const menuKeys = menu =>
  menu.bound ||
  _.uniq([
    ..._.compact(
      _.map(
        _.flatMap(menu.entries, entry => [entry, ...(entry.direct || [])]),
        'key'
      )
    ),
    ...(menu.keys || [])
  ]);

// rofi's -a (active) or -u (urgent) argument for the entries with flag
const flagArgs = (menu, flag, option) => {
  const indexes = _.flatMap(menu.entries, (entry, index) => (entry[flag] ? [index] : []));
  return indexes.length ? [option, indexes.join(',')] : [];
};

// what a button whose change is going through shows instead of its icon, a frame at a time
const waitFrames = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'];
const waitFrameMs = 100;

// how a key is shown on its button: keysym names as the character they type, Alt+ as M-
const keySymbols = {
  minus: '-',
  equal: '=',
  comma: ',',
  period: '.',
  less: '<',
  greater: '>',
  space: '␣'
};
const keyLabel = key => {
  const alt = /^Alt\+(.+)$/.exec(key);
  return alt ? `M-${keyLabel(alt[1])}` : keySymbols[key] || key;
};

// | separates the rows rofi reads
const withoutSeparator = text => text.replace(/\|/g, '¦');

const captionOf = entry => withoutSeparator(String(entry.caption || entry.label));

// A button: a large icon (in the entry's tone) over its key (dimmed) and caption. Highlighted buttons
// have a bold caption, ones that do not apply to the song are drawn faded (the icon not, in its iconTone), as is
// the caption of one whose change is going through.
const buttonMarkup = entry => {
  const caption = escapeMarkup(captionOf(entry));
  const key = entry.key
    ? `<span alpha="55%" font_size="small">${escapeMarkup(keyLabel(entry.key))}</span>  `
    : '';
  const color = entry.iconTone || (entry.disabled ? null : entry.tone);
  const tone = color
    ? ` foreground="${color}"${entry.iconTone && entry.disabled ? ' alpha="100%"' : ''}`
    : '';
  const label = `${key}${entry.active ? `<b>${caption}</b>` : caption}`;
  const text = `<span font_size="x-large"${tone}>${entry.waiting || entry.icon || ' '}</span>\n${
    entry.waiting ? `<span alpha="45%">${label}</span>` : label
  }`;
  return entry.disabled ? `<span alpha="35%">${text}</span>` : text;
};

// A button of a plain menu, text only since rofi filters on the raw text, markup included: the icon
// and a check for highlighted ones, the caption, the key after it. Faded through the urgent state.
const buttonText = entry => {
  const checked = entry.active;
  const icon = entry.icon
    ? `${entry.icon}${entry.fresh ? ` ${freshIcon}` : ''}${checked ? ' ✓' : ''}`
    : checked
      ? '✓'
      : '';
  const key = entry.key ? `   ${keyLabel(entry.key)}` : '';
  return _.compact([icon, `${captionOf(entry)}${key}`]).join('\n');
};

// Nerd Font check boxes (Font Awesome code points)
const boxes = { empty: '\uf096', checked: '\uf14a' };

// the colors of a choice marked to be added or taken away
const markColors = { add: '#98c379', remove: '#e06c75' };

// the color and icon of a choice the library does not have yet
const freshColor = '#f5c542';
const freshIcon = '✦';

/**
 * A button of a plain menu that stays open; a fresh one (a value the library does not have yet) is in a
 * color of its own with a star. The entries that are on have a check and (through the
 * active state) the accent color. While several are being marked (marking) every entry gets a box too,
 * and a marked one shows what Enter will do to it: a green + to add it, a red - and a line through to
 * take it away. One whose change is going through (waiting) is faded, but for its spinner.
 */
const choiceMarkup = (entry, { marking = false } = {}) => {
  const caption = escapeMarkup(captionOf(entry));
  const key = entry.key
    ? `   <span alpha="55%" font_size="small">${escapeMarkup(keyLabel(entry.key))}</span>`
    : '';
  const icons = _.compact([
    marking && !entry.disabled && (entry.marked ? boxes.checked : boxes.empty),
    entry.icon && escapeMarkup(entry.icon),
    entry.fresh && freshIcon,
    entry.active && '✓'
  ]).join(' ');
  if (entry.waiting) {
    return `<span font_size="large"><b>${entry.waiting}</b></span>\n<span alpha="45%">${caption}${key}</span>`;
  }
  if (!entry.marked) {
    const text = _.compact([icons, `${caption}${key}`]).join('\n');
    return entry.fresh ? `<span foreground="${freshColor}"><i>${text}</i></span>` : text;
  }
  const [color, text] = entry.active
    ? [markColors.remove, `− <s>${caption}</s>`]
    : [markColors.add, `+ ${caption}`];
  return `<span foreground="${color}"><b>${icons}\n${text}</b></span>${key}`;
};

// what the info panel says of a highlighted button (the `details` row option): its hint, else the
// caption a narrow button cuts short
const hintLength = 8;
const hintOf = (entry, menu) => {
  const cut = !menu.plain && captionOf(entry).length > hintLength;
  // a blank one for a choice: rofi would show its whole text, icon and key included
  const text = entry.hint || (cut ? captionOf(entry) : menu.plain ? ' ' : '');
  return escapeMarkup(text.replace(/\s+/g, ' '));
};

// the rows of a menu that stays open: one line each (the control socket takes lines), with the
// highlight's state and an id the highlight follows through a redraw
const liveRows = menu =>
  _.map(menu.entries, entry => {
    const text = menu.plain ? choiceMarkup(entry, menu) : buttonMarkup(entry);
    const hint = hintOf(entry, menu);
    // one that waits looks neither on nor pickable
    const state = entry.active && !entry.marked && !entry.waiting ? '\x1factive\x1ftrue' : '';
    return withoutSeparator(
      `${text.replace(/\n/g, '&#10;')}\0info\x1f${entry.id || entry.key || entry.label}${state}${
        menu.plain && (entry.disabled || entry.waiting) ? '\x1furgent\x1ftrue' : ''
      }${hint ? `\x1fdetails\x1f${hint}` : ''}`
    );
  });

// theme strings of the panel: the status beside the details, and the cover
const statusTheme = menu =>
  `textbox-status { content: ${rasiMarkup((menu.status || []).join('\n') || ' ')}; }`;
const accentTheme = menu => `* { accent: ${menu.accent}; }`;
const coverTheme = menu => `icon-cover { filename: ${rasiString(menu.cover || '')}; }`;

// control socket commands are lines, and \n in a message is a line break
const commandText = text => String(text).replace(/\n/g, ' ');
const messageText = text => String(text).replace(/\\/g, '&#92;').replace(/\n/g, '\\n');

// the control socket commands that draw menu in an open rofi, with its accent when that is another
const updateCommands = (menu, { accent = false } = {}) => {
  const rows = liveRows(menu);
  return `${[
    `prompt ${commandText(menu.title)}`,
    `message ${messageText(menu.message || ' ')}`,
    // layout rather than theme: the status gets the width its text needs
    `layout ${accent ? `${accentTheme(menu)} ` : ''}${statusTheme(menu)} ${coverTheme(menu)}`,
    `rows ${rows.length}`,
    ...rows
  ].join('\n')}\n`;
};

// letters act in a menu with a filter box until / starts filtering
const keysWhenEmpty = ['-keys-when-empty', '-theme-str', 'entry { placeholder: "/ to filter"; }'];

// a menu that only asks for a line of text
const promptTheme = ['-theme-str', 'listview { enabled: false; } entry { placeholder: ""; }'];

// where the control socket goes, null without a runtime directory (a menu then closes to be redrawn)
const defaultSocketPath = (env = process.env) =>
  env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, `musicman-menu-${process.pid}.sock`) : null;

/**
 * Draws a menu as a grid of buttons under the song: a title (the source), the cover beside the song's
 * details and the menu's status, all set per menu with -theme-str. Entries hold a line break, so they
 * are separated by | instead; three lines of height fit the large icon and caption.
 * Menus are { title, message, status, cover, accent, columns, entries: [{ icon, label, caption, key,
 * tone, iconTone, active, disabled }], keys, selected, signal }; aborting signal closes the menu to redraw it.
 * A plain menu (submenus) is text only and shows a filter box, typing filters its buttons; disabled
 * buttons are marked urgent, which the theme fades. height sets lines of text per button, maxLines the
 * rows shown at most (the rest scroll), align 'left' left-aligns the text (lines of details), bare leaves
 * out the cover and status.
 * fork is the rofi fork's build (readRofiFork), 0 for upstream. On a new enough one the view also has
 * open(menu), a menu that stays open ({ next, update(menu), wait(indexes), close }, see openRofi; update
 * resolves to false when the menu has to be opened again). wait animates the buttons at indexes until the
 * next update, and resolves to a function that drops their picks made since. A plain one can mark several choices (choiceMarkup).
 */
const panelView = ({
  args = [],
  theme = panelTheme,
  spawnProcess = spawn,
  fork = 0,
  socketPath = defaultSocketPath(),
  send = sendCommands
} = {}) => {
  // the grid of a menu's buttons
  const gridOf = menu => {
    const count = Math.max(1, menu.entries.length);
    const rows = Math.ceil(count / (menu.columns || panelColumns));
    return { rows, columns: Math.ceil(count / rows) };
  };

  const menuArgs = (menu, { live = false, prompt = false } = {}) => {
    const { rows, columns } = gridOf(menu);
    const lines = menu.maxLines ? Math.min(rows, menu.maxLines) : rows;
    const height = menu.height || (menu.plain ? 2 : 3);
    return [
      ...(menu.plain && !live ? [] : ['-markup-rows']),
      '-sep',
      '|',
      '-eh',
      `${height}`,
      '-theme',
      theme,
      '-theme-str',
      `listview { columns: ${columns}; lines: ${lines}; scrollbar: ${lines < rows}; }`,
      ...(menu.plain
        ? ['-theme-str', 'inputbar { children: [ "prompt", "textbox-sep", "entry" ]; }']
        : []),
      // only a live menu's rows say something of themselves: rofi would repeat the row's text
      ...(live ? [] : ['-theme-str', 'box-song { children: [ "message" ]; }']),
      // a menu that is not about a song has one line of text there
      ...(menu.bare
        ? ['-theme-str', 'info { children: [ "box-song" ]; } message { vertical-align: 0; }']
        : []),
      ...(menu.align === 'left'
        ? [
            '-theme-str',
            'element-text { horizontal-align: 0; }',
            '-theme-str',
            'element { padding: 2px 10px; }'
          ]
        : []),
      '-theme-str',
      statusTheme(menu),
      ...(menu.accent ? ['-theme-str', accentTheme(menu)] : []),
      ...(menu.cover ? ['-theme-str', coverTheme(menu)] : []),
      '-p',
      menu.title,
      '-mesg',
      menu.message || ' ',
      // the rows of a live menu carry their own state
      ...(live ? [] : flagArgs(menu, 'active', '-a')),
      ...(menu.plain && !live ? flagArgs(menu, 'disabled', '-u') : []),
      ...(menu.selected > 0 ? ['-selected-row', `${menu.selected}`] : []),
      // letters move, or filter in a plain menu of a rofi that cannot tell when they should
      ...(prompt || (menu.plain && fork < keysSince) ? [] : moveArgs),
      ...(!prompt && menu.plain && fork >= keysSince ? keysWhenEmpty : []),
      ...(prompt ? promptTheme : []),
      ...args
    ];
  };

  // an older rofi has room for fewer keys, and types letters into the filter of a plain menu
  const keysOf = menu => {
    const keys = menuKeys(menu);
    if (fork >= keysSince) {
      return keys;
    }
    const usable = menu.plain ? _.reject(keys, key => key.length === 1) : keys;
    return _.take(usable, maxKeys);
  };

  const view = menu => {
    const rows = _.map(menu.entries, entry =>
      withoutSeparator(menu.plain ? buttonText(entry) : buttonMarkup(entry))
    );
    return runRofi(menuArgs(menu), rows.join('|'), {
      spawnProcess,
      keys: keysOf(menu),
      signal: menu.signal || null
    });
  };

  // asks for a line of text under the song's panel, e.g. the new value of a tag
  view.prompt = ({ value = '', ...menu }) =>
    askRofi(menuArgs({ ...menu, plain: true, entries: [] }, { prompt: true }), value, {
      spawnProcess
    });

  if (fork >= liveSince && socketPath) {
    view.open = menu => {
      const session = openRofi(menuArgs(menu, { live: true }), liveRows(menu).join('|'), {
        spawnProcess,
        keys: keysOf(menu),
        socketPath,
        send
      });
      let shown = menu;
      const grid = gridOf(menu);
      // the button a pick is of: the one with its key, else the one under the cursor for a key that acts there
      const buttonOf = (pick, { entries }) => {
        if (_.isNumber(pick)) {
          return pick;
        }
        const own = _.findIndex(entries, entry =>
          _.some([entry, ...(entry.direct || [])], { key: pick.key })
        );
        return own === -1 && (pick.key === markKey || stepKeys[pick.key]) ? pick.index : own;
      };
      // the animation of the buttons that wait: its timer and the frame being sent
      let timer = null;
      let sending = Promise.resolve();
      const stopWaiting = () => {
        clearInterval(timer);
        return sending;
      };
      const wait = async indexes => {
        await stopWaiting();
        const waited = shown;
        let busy = false;
        let frame = 0;
        const draw = () => {
          if (busy) {
            return;
          }
          busy = true;
          const waiting = waitFrames[frame % waitFrames.length];
          frame += 1;
          const rows = liveRows({
            ...waited,
            entries: _.map(waited.entries, (entry, index) =>
              indexes.includes(index) ? { ...entry, waiting } : entry
            )
          });
          sending = send(socketPath, `${[`rows ${rows.length}`, ...rows].join('\n')}\n`, {
            tries: 1
          })
            .catch(_.noop)
            .then(() => {
              busy = false;
            });
        };
        draw();
        timer = setInterval(draw, waitFrameMs);
        // shown before the change starts, which can keep node busy
        await sending;
        return () => {
          session.drop(pick => indexes.includes(buttonOf(pick, waited)));
        };
      };
      // rofi flashes a button picked with Enter or the mouse; one picked with its own key, or marked,
      // is not the pick rofi knows of, so it is told which
      const flash = pick => {
        const button = buttonOf(pick, shown);
        if (fork >= flashSince && button >= 0) {
          session.update(`flash ${button}\n`).catch(_.noop);
        }
      };
      return {
        ...session,
        wait,
        close: async () => {
          await stopWaiting();
          return session.close();
        },
        next: async () => {
          const pick = await session.next();
          if (_.has(pick, 'key')) {
            flash(pick);
          }
          return pick;
        },
        // other keys need a new rofi, as do buttons that take more or fewer rows of the open one's columns, as does a menu that cannot be reached, and on an older rofi
        // another accent (player)
        update: async next => {
          const accent = next.accent !== shown.accent;
          if (
            (accent && !(next.accent && fork >= accentSince)) ||
            !_.isEqual(menuKeys(next), menuKeys(menu)) ||
            (!next.plain && Math.ceil(next.entries.length / grid.columns) !== grid.rows)
          ) {
            return false;
          }
          shown = next;
          await stopWaiting();
          return session.update(updateCommands(next, { accent })).then(
            () => true,
            // closed by the user meanwhile: next() says so
            () => session.dismissed()
          );
        }
      };
    };
  }
  return view;
};

module.exports = {
  buttonMarkup,
  buttonText,
  choiceMarkup,
  askRofi,
  keyLabel,
  escapeMarkup,
  markKey,
  maxForkKeys,
  maxKeys,
  menuKeys,
  openRofi,
  panelTheme,
  panelView,
  rasiMarkup,
  rasiString,
  readRofiFork,
  reservedKeys,
  rofiFork,
  runRofi,
  sendCommands,
  keysSince,
  stepKeys,
  waitFrames
};
