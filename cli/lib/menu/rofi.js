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

// rofi has kb-custom-1 to kb-custom-19, and ignores one past them without an error
const maxKeys = 19;

// the rofi fork's build (nh.N) that has everything a feature needs, see docs/07-menu.md "rofi contract"
const forkSince = { live: 43, multiSelect: 53 };

// the row that stays checked in a multi-select menu (see multiRows)
const applyLabel = 'Enter applies';

// keys of a multi-select menu: uncheck every row (redrawn by the menu), flip the shown ones (rofi's)
const clearKey = 'Alt+n';
const invertKey = 'Alt+i';

// the build number of the rofi fork from `rofi -version` (it ends in +nh.N), 0 for upstream rofi
const rofiFork = output => Number(_.get(/\+nh\.(\d+)/.exec(output), 1, 0));

// the installed rofi's fork build, 0 when it is not the fork or cannot be run
const readRofiFork = ({ exec = execFile } = {}) =>
  new Promise(resolve =>
    exec('rofi', ['-version'], { timeout: 5000 }, (err, stdout) =>
      resolve(err ? 0 : rofiFork(stdout))
    )
  );

// rofi's arguments binding keys to kb-custom-1..; Tab moves between entries by default, so it is
// unbound first
const keyArgs = keys => {
  if (keys.length > maxKeys) {
    throw new Error(`The menu binds ${keys.length} keys, rofi has room for ${maxKeys}`);
  }
  return [
    ...(keys.includes('Tab') ? ['-kb-element-next', ''] : []),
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
 * and resolves to { redraw: true }. With multi (a -multi-select menu) it resolves to { checked } with
 * the indexes of the checked rows, and the key when one closed it.
 */
const runRofi = async (
  args,
  input,
  { spawnProcess = spawn, keys = [], signal = null, multi = false } = {}
) => {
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
      const checked = multi ? _.map(output.match(/^\d+$/gm), Number) : null;
      if (aborted) {
        resolve({ redraw: true });
      } else if (code === 1) {
        // rofi exits 1 when dismissed with Escape
        resolve(null);
      } else if (code >= 10 && code < 10 + keys.length) {
        resolve({ key: keys[code - 10], ...(multi ? { checked } : {}) });
      } else if (code === 0 && multi) {
        resolve({ checked });
      } else if (code === 0 && /^\d+$/.test(output.trim())) {
        resolve(Number(output.trim()));
      } else {
        reject(new Error(`rofi exited with code ${code}`));
      }
    });
    child.stdin.end(input);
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
 * next() resolves to the following pick (an index or { key }), or null once the menu is dismissed;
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
        picks.push({ key: keys[custom[1] - 1] });
      } else if (event === 'accept' && /^\d+$/.test(index)) {
        picks.push(Number(index));
      }
    });
    serve();
  });
  child.stdin.end(input);
  return {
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

// keys to bind for a menu: its buttons' keys, then the menu-wide ones
const menuKeys = menu => _.uniq([..._.compact(_.map(menu.entries, 'key')), ...(menu.keys || [])]);

// rofi's -a (active) or -u (urgent) argument for the entries with flag
const flagArgs = (menu, flag, option) => {
  const indexes = _.flatMap(menu.entries, (entry, index) => (entry[flag] ? [index] : []));
  return indexes.length ? [option, indexes.join(',')] : [];
};

// how a key is shown on its button: keysym names as the character they type, Alt+ as M-
const keySymbols = { minus: '-', equal: '=', comma: ',', period: '.', space: '␣' };
const keyLabel = key => {
  const alt = /^Alt\+(.+)$/.exec(key);
  return alt ? `M-${keyLabel(alt[1])}` : keySymbols[key] || key;
};

// | separates entries, so it is replaced in captions
const captionOf = entry => String(entry.caption || entry.label).replace(/\|/g, '¦');

// A button: a large icon (in the entry's tone) over its key (dimmed) and caption. Highlighted buttons
// have a bold caption, ones that do not apply to the song are drawn faded.
const buttonMarkup = entry => {
  const caption = escapeMarkup(captionOf(entry));
  const key = entry.key
    ? `<span alpha="55%" font_size="small">${escapeMarkup(keyLabel(entry.key))}</span>  `
    : '';
  const tone = entry.tone && !entry.disabled ? ` foreground="${entry.tone}"` : '';
  const text = `<span font_size="x-large"${tone}>${entry.icon || ' '}</span>\n${key}${
    entry.active ? `<b>${caption}</b>` : caption
  }`;
  return entry.disabled ? `<span alpha="35%">${text}</span>` : text;
};

// A button of a plain menu, text only since rofi filters on the raw text, markup included: the icon
// and a check for highlighted ones, the caption, the key after it. Faded through the urgent state.
// In a multi-select menu rofi's check box shows the highlighted ones instead.
const buttonText = (entry, { multi = false } = {}) => {
  const checked = entry.active && !multi;
  const icon = entry.icon ? `${entry.icon}${checked ? ' ✓' : ''}` : checked ? '✓' : '';
  const key = entry.key ? `   ${keyLabel(entry.key)}` : '';
  return _.compact([icon, `${captionOf(entry)}${key}`]).join('\n');
};

// the rows of a multi-select menu, the active entries checked. rofi returns the highlighted row when
// none is checked, which would add a tag when the last one is unchecked, so a row that cannot be
// unchecked comes last.
const multiRows = entries => [
  ..._.map(entries, entry => {
    const text = buttonText(entry, { multi: true });
    return entry.active ? `${text}\0selected\x1ftrue` : text;
  }),
  `${applyLabel}\0selected\x1ftrue\x1fnonselectable\x1ftrue`
];

// The picks of a multi-select menu without its last row (multiRows). When that one is missing something
// else unchecked it, and nothing tells the checked rows from the highlighted one: no pick.
const multiPick = (picked, count) => {
  if (!picked || !picked.checked) {
    return picked;
  }
  return picked.checked.includes(count)
    ? { ...picked, checked: _.without(picked.checked, count) }
    : { redraw: true };
};

// the rows of a menu that stays open: one line each (the control socket takes lines), with the
// highlight's state and an id the highlight follows through a redraw
const liveRows = entries =>
  _.map(
    entries,
    entry =>
      `${buttonMarkup(entry).replace(/\n/g, '&#10;')}\0info\x1f${entry.key || entry.label}${
        entry.active ? '\x1factive\x1ftrue' : ''
      }`
  );

// theme strings of the panel: the status beside the details, and the cover
const statusTheme = menu =>
  `textbox-status { content: ${rasiMarkup((menu.status || []).join('\n') || ' ')}; }`;
const coverTheme = menu => `icon-cover { filename: ${rasiString(menu.cover || '')}; }`;

// control socket commands are lines, and \n in a message is a line break
const commandText = text => String(text).replace(/\n/g, ' ');
const messageText = text => String(text).replace(/\\/g, '&#92;').replace(/\n/g, '\\n');

// the control socket commands that draw menu in an open rofi
const updateCommands = menu => {
  const rows = liveRows(menu.entries);
  return `${[
    `prompt ${commandText(menu.title)}`,
    `message ${messageText(menu.message || ' ')}`,
    // layout rather than theme: the status gets the width its text needs
    `layout ${statusTheme(menu)} ${coverTheme(menu)}`,
    `rows ${rows.length}`,
    ...rows
  ].join('\n')}\n`;
};

// where the control socket goes, null without a runtime directory (a menu then closes to be redrawn)
const defaultSocketPath = (env = process.env) =>
  env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, `musicman-menu-${process.pid}.sock`) : null;

/**
 * Draws a menu as a grid of buttons under the song: a title (the source), the cover beside the song's
 * details and the menu's status, all set per menu with -theme-str. Entries hold a line break, so they
 * are separated by | instead; three lines of height fit the large icon and caption.
 * Menus are { title, message, status, cover, accent, columns, entries: [{ icon, label, caption, key,
 * tone, active, disabled }], keys, selected, signal }; aborting signal closes the menu to redraw it.
 * A plain menu (submenus) is text only and shows a filter box, typing filters its buttons; disabled
 * buttons are marked urgent, which the theme fades. height sets lines of text per button, maxLines the
 * rows shown at most (the rest scroll), align 'left' left-aligns the text (lines of details).
 * fork is the rofi fork's build (readRofiFork), 0 for upstream. On a new enough one the view also has
 * open(menu), a main menu that stays open ({ next, update(menu), close }, see openRofi; update resolves
 * to false when the menu has to be opened again), and multiSelect: a menu with multi is drawn with a
 * check box per button and resolves to { checked, key }.
 */
const panelView = ({
  args = [],
  theme = panelTheme,
  spawnProcess = spawn,
  fork = 0,
  socketPath = defaultSocketPath(),
  send = sendCommands
} = {}) => {
  const menuArgs = (menu, { live = false, multi = false } = {}) => {
    const count = Math.max(1, menu.entries.length + (multi ? 1 : 0));
    const rows = Math.ceil(count / (menu.columns || panelColumns));
    const columns = Math.ceil(count / rows);
    const lines = menu.maxLines ? Math.min(rows, menu.maxLines) : rows;
    const height = menu.height || (menu.plain ? 2 : 3);
    return [
      ...(menu.plain ? [] : ['-markup-rows']),
      ...(multi ? ['-multi-select', '-kb-select-invert', invertKey] : []),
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
      ...(menu.accent ? ['-theme-str', `* { accent: ${menu.accent}; }`] : []),
      ...(menu.cover ? ['-theme-str', coverTheme(menu)] : []),
      '-p',
      menu.title,
      '-mesg',
      menu.message || ' ',
      // the rows of a live or multi-select menu carry their own state
      ...(live || multi ? [] : flagArgs(menu, 'active', '-a')),
      ...(menu.plain ? flagArgs(menu, 'disabled', '-u') : []),
      ...(menu.selected > 0 ? ['-selected-row', `${menu.selected}`] : []),
      ...args
    ];
  };

  const multiSelect = fork >= forkSince.multiSelect;
  const view = async menu => {
    const multi = Boolean(menu.multi) && multiSelect;
    const rows = multi
      ? multiRows(menu.entries)
      : _.map(menu.entries, entry => (menu.plain ? buttonText(entry) : buttonMarkup(entry)));
    const picked = await runRofi(menuArgs(menu, { multi }), rows.join('|'), {
      spawnProcess,
      keys: menuKeys(menu),
      signal: menu.signal || null,
      multi
    });
    return multi ? multiPick(picked, menu.entries.length) : picked;
  };
  view.multiSelect = multiSelect;

  if (fork >= forkSince.live && socketPath) {
    view.open = menu => {
      const session = openRofi(menuArgs(menu, { live: true }), liveRows(menu.entries).join('|'), {
        spawnProcess,
        keys: menuKeys(menu),
        socketPath,
        send
      });
      return {
        ...session,
        // a theme variable cannot change in an open rofi, so another accent (player) needs a new one,
        // as do other keys or a menu that cannot be reached
        update: async next => {
          if (next.accent !== menu.accent || !_.isEqual(menuKeys(next), menuKeys(menu))) {
            return false;
          }
          return session.update(updateCommands(next)).then(
            () => true,
            () => false
          );
        }
      };
    };
  }
  return view;
};

module.exports = {
  applyLabel,
  buttonMarkup,
  buttonText,
  clearKey,
  keyLabel,
  escapeMarkup,
  maxKeys,
  menuKeys,
  openRofi,
  panelTheme,
  panelView,
  rasiMarkup,
  rasiString,
  readRofiFork,
  rofiFork,
  runRofi,
  sendCommands
};
