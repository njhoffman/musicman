const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const { pickWithFzf } = require('../output/fzf.js');
const logger = require('../utils/logger.js');

// a line of text typed on the terminal, value to start with; null for ctrl-c or ctrl-d
const askLine = (title, value) =>
  new Promise(resolve => {
    const lines = readline.createInterface({ input: process.stdin, output: process.stderr });
    let answer = null;
    lines.on('SIGINT', () => lines.close());
    lines.on('close', () => resolve(answer));
    lines.question(`${title}: `, text => {
      answer = text;
      lines.close();
    });
    lines.write(value);
  });

// shown also where the fzf options hide previews
const previewWindow = 'right,50%,wrap,nohidden';

// a word the shell takes as it is
const quoted = text => `'${text.replace(/'/g, "'\\''")}'`;

/**
 * The builder's questions (builder.js) in the terminal: fzf lists, with the songs beside them, and typed
 * lines. Dependencies (tests): pickLines (pickWithFzf), line (askLine).
 */
const fzfUi = ({ pickLines = pickWithFzf, line = askLine, tell = logger.info } = {}) => {
  const linesOf = options =>
    _.map(options, ({ label, disabled }, i) => `${i}\t${disabled ? `${label} (not yet)` : label}`);
  return {
    choose: async ({ title, hint, options, selected = 0, preview = null }) => {
      const directory =
        preview === null ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-smart-'));
      try {
        const file = directory && path.join(directory, 'songs');
        if (file) {
          fs.writeFileSync(file, `${preview}\n`);
        }
        const [picked] = pickLines(linesOf(options), {
          multi: false,
          prompt: title,
          header: hint,
          ...(file ? { preview: `cat ${quoted(file)}`, previewWindow } : {}),
          binds: selected > 0 ? [`load:pos(${selected + 1})`] : []
        });
        return _.isNil(picked) ? null : Number(picked);
      } finally {
        if (directory) {
          fs.rmSync(directory, { recursive: true });
        }
      }
    },
    ask: ({ title, value = '' }) => line(title, value),
    pick: async ({ title, options }) => {
      const picked = _.filter(_.range(options.length), i => options[i].picked);
      const keys = pickLines(linesOf(options), {
        prompt: title,
        header: 'Tab selects several, Enter takes them, Escape leaves them as they were',
        binds: picked.length
          ? [`load:${_.map(picked, i => `pos(${i + 1})+select`).join('+')}+first`]
          : []
      });
      return keys.length ? _.map(keys, Number) : null;
    },
    tell: async text => tell(text)
  };
};

module.exports = { askLine, fzfUi };
