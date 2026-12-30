const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * The --help cache: an fzf preview runs musicman SUB --help on every cursor move, and loading the commands
 * takes most of a quarter second, so the rendered help is kept in $XDG_CACHE_HOME/musicman/help/ and read
 * by cli.js before anything else loads. Written on first use, keyed by the code (where it is, and when the
 * files the help comes from changed), the command, the width and the color; only the current code's
 * entries are kept. This module loads nothing but fs, os, path and crypto.
 */

const helpArgs = ['--help', '-h'];
const versionArgs = ['--version', '-V'];

const maxWidth = 100;
const defaultWidth = 80;

// what the help is made of, besides commands/: a change to any of them is new help
const sources = [
  '../../package.json',
  'help.js',
  'helpLayout.js',
  'helpExamples.js',
  'manpage.js',
  'completion/index.js',
  'parser/options/switchMap.js',
  'parser/options/globalSwitches.js',
  'fields/catalog.js'
];

/** Whether args ask for help or the version. */
const wantsHelp = args =>
  args.some(arg => helpArgs.includes(arg) || versionArgs.includes(arg)) || args[0] === 'help';

const word = text => /^[a-z][a-z-]*$/.test(text || '');

/**
 * The topic help is asked for: help CMD, CMD --help, or with the word after it (help player seek,
 * player seek --help) 'CMD WORD', whose page help.js prints when there is one; undefined for the
 * top-level help (also with a target or a filter before --help: musicman rating:4 --help). help TOPIC
 * takes any topic as it is (help smart:study).
 */
const askedFor = args => {
  const [first, second, third] = args;
  if (first === 'help') {
    if (!second || helpArgs.includes(second)) {
      return undefined;
    }
    return word(second) && word(third) ? `${second} ${third}` : second;
  }
  if (!word(first)) {
    return undefined;
  }
  return word(second) ? `${first} ${second}` : first;
};

/**
 * How wide the help is: FZF_PREVIEW_COLUMNS, then COLUMNS, then the terminal (columns), at most 100; 80
 * when none is known.
 */
const helpWidth = ({ env = process.env, columns = null } = {}) => {
  const known = [env.FZF_PREVIEW_COLUMNS, env.COLUMNS, columns].find(value => Number(value) > 0);
  return known ? Math.min(Number(known), maxWidth) : defaultWidth;
};

/**
 * The color level (chalk's): none with NO_COLOR; true color with CLICOLOR_FORCE (an fzf preview pipes the
 * help); on a terminal true color when COLORTERM says so, else 256 colors; none when stdout is no terminal.
 */
const colorLevel = ({ env = process.env, isTTY = Boolean(process.stdout.isTTY) } = {}) => {
  if (env.NO_COLOR) {
    return 0;
  }
  if (env.CLICOLOR_FORCE && env.CLICOLOR_FORCE !== '0') {
    return 3;
  }
  if (!isTTY) {
    return 0;
  }
  return /truecolor|24bit/i.test(env.COLORTERM || '') ? 3 : 2;
};

const cacheDirectory = (env = process.env) =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'musicman', 'help');

// the code the help comes from: where it is, and when its files changed
const codeKey = (base = __dirname) => {
  let commandFiles;
  try {
    commandFiles = fs.readdirSync(path.join(base, 'commands')).map(file => `commands/${file}`);
  } catch {
    commandFiles = [];
  }
  const stamps = [...sources, ...commandFiles].map(file => {
    try {
      return fs.statSync(path.join(base, file)).mtimeMs;
    } catch {
      return 0;
    }
  });
  return crypto
    .createHash('sha1')
    .update([base, ...stamps].join('\n'))
    .digest('hex')
    .slice(0, 16);
};

/** The cache file of the help args ask for, or null when they ask for none (or for the version). */
const cacheFile = (args, { env = process.env, columns = null, isTTY, base } = {}) => {
  if (!wantsHelp(args) || args.some(arg => versionArgs.includes(arg))) {
    return null;
  }
  const name = askedFor(args) || 'musicman';
  // a topic of the data (help smart:study, help mood:Chill) changes with it: never kept
  if (/^[a-z][a-z_]*:/.test(name)) {
    return null;
  }
  const width = helpWidth({ env, columns });
  const level = colorLevel({ env, ...(isTTY === undefined ? {} : { isTTY }) });
  // a topic may hold spaces, slashes or colons (help smart:My Mix)
  const key = encodeURIComponent(name).replace(/%20/g, '_');
  return path.join(cacheDirectory(env), codeKey(base), `${key}-${width}-${level}.txt`);
};

/** The cached help args ask for, or null (none kept, or no help asked for). */
const cachedHelp = (args, options = {}) => {
  const file = cacheFile(args, options);
  if (!file) {
    return null;
  }
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/**
 * Keeps the help rendered for args; the entries of other code (an older build) go. A failure to write
 * is no error: the help was printed.
 */
const storeHelp = (args, text, options = {}) => {
  const file = cacheFile(args, options);
  if (!file) {
    return false;
  }
  try {
    const directory = path.dirname(file);
    if (!fs.existsSync(directory)) {
      const root = path.dirname(directory);
      if (fs.existsSync(root)) {
        fs.readdirSync(root).forEach(entry =>
          fs.rmSync(path.join(root, entry), { recursive: true, force: true })
        );
      }
      fs.mkdirSync(directory, { recursive: true });
    }
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
};

module.exports = {
  askedFor,
  cacheDirectory,
  cachedHelp,
  colorLevel,
  helpWidth,
  storeHelp,
  wantsHelp
};
