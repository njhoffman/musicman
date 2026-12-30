const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const { inspect } = require('util');
const chalk = require('chalk').default;
// string-width is an ES module that takes tens of milliseconds to load: loaded on first use
let measure;
const stringWidth = text => {
  measure = measure || require('string-width').default;
  return measure(text);
};

const { defaultConfig } = require('musicman-common/config');
const { logLevels } = require('musicman-common/config/validator');

// position of a level name in logLevels (error, warn, info, debug, trace), higher is more detailed
const levelIndex = name => logLevels.indexOf(name);

// log files written by log messages: the appended main log (configureLogFile) and the log of the
// current run (configureRunLog)
const logFiles = { main: null, run: null };

// level badge colors (logger.colors), defaults until configureColors is called with the loaded config
let colors = _.get(defaultConfig, 'logger.colors', {});

// output settings start from the defaults until configure is called with the loaded config
let settings = _.pick(defaultConfig.output, ['padding', 'verbosity']);

// terminal columns left after the left padding added by consoleLog, unlimited when not a terminal
const availableWidth = () => (process.stdout.columns || Infinity) - settings.padding;

// eslint-disable-next-line no-control-regex
const stripAnsi = text => text.replace(/\u001b\[[0-9;]*m/g, '');

// status line kept as a footer below log output, null when there is none
let footer = null;

// text cut to width visible characters, keeping its colors and resetting them at the cut
const truncateAnsi = (text, width) => {
  // eslint-disable-next-line no-control-regex
  const escape = /\u001b\[[0-9;]*m/y;
  let visible = 0;
  let output = '';
  for (let i = 0; i < text.length;) {
    escape.lastIndex = i;
    const match = escape.exec(text);
    if (match) {
      output += match[0];
      i += match[0].length;
      continue;
    }
    // whole code points by their width on screen: CJK takes two columns, an emoji is one code point
    const char = String.fromCodePoint(text.codePointAt(i));
    const columns = stringWidth(char);
    if (visible + columns > width) {
      break;
    }
    output += char;
    visible += columns;
    i += char.length;
  }
  return `${output}\u001b[0m`;
};

// footer cut to the terminal width, a wrapped footer could not be redrawn in place
const fitFooter = message => {
  const columns = process.stderr.columns || Infinity;
  if (stringWidth(message) < columns) {
    return message;
  }
  return truncateAnsi(message, columns - 1);
};

// dim rule drawn above the footer so it stands apart from the log lines, one column short of the
// terminal width so it never wraps
const footerRule = () => chalk.dim('─'.repeat(Math.max((process.stderr.columns || 80) - 1, 0)));

// whether the rule and footer are on screen: the cursor is then at the end of the footer line
let footerShown = false;

// escape sequence erasing the footer and the rule above it, leaving the cursor where the rule was
const eraseFooter = () => (footerShown ? '\r\x1b[K\x1b[1A\r\x1b[K' : '');

const drawFooter = () => {
  if (footer !== null) {
    process.stderr.write(`${eraseFooter()}${footerRule()}\n\r\x1b[K${fitFooter(footer)}`);
    footerShown = true;
  }
};

const clearFooter = () => {
  if (footerShown) {
    process.stderr.write(eraseFooter());
    footerShown = false;
  }
};

// single updating status line on stderr below a dim rule, only shown when stderr is a terminal; log
// messages are printed above both so they stay on the last two lines
// without a terminal (a script, musicman ui, a service) the status line is a log line now and then:
// the first one, then one each 5% further on, or a minute after the last; null when this one is not due.
// The percent is the message's own (progressBar), else done/total; a message with neither goes by time
const plainProgress = (message, last, now = Date.now()) => {
  const text = stripAnsi(message).replace(/[━─]+/g, '').replace(/\s+/g, ' ').trim();
  const percent = text.match(/(\d+)%/);
  const count = text.match(/(\d+)\/(\d+)/);
  let step = null;
  if (percent) {
    step = Math.floor(Number(percent[1]) / 5);
  } else if (count && Number(count[2]) > 0) {
    step = Math.floor((Number(count[1]) * 20) / Number(count[2]));
  }
  if (
    !last ||
    (step !== null && last.step !== null && step > last.step) ||
    now - last.at >= 60000
  ) {
    return { text, step, at: now };
  }
  return null;
};

// the last plain progress line of the run going on, null before the first
let lastPlain = null;

const progress = (message, { isTTY = process.stderr.isTTY, now = Date.now() } = {}) => {
  if (isTTY) {
    footer = message;
    if (footerShown) {
      process.stderr.write(`\r\x1b[K${fitFooter(footer)}`);
    } else {
      drawFooter();
    }
    return null;
  }
  const due = plainProgress(message, lastPlain, now);
  if (due) {
    lastPlain = due;
    log(levelIndex('info'), due.text);
  }
  return due && due.text;
};

const progressDone = () => {
  if (process.stderr.isTTY) {
    process.stderr.write(eraseFooter() || '\r\x1b[K');
  }
  footer = null;
  footerShown = false;
  lastPlain = null;
};

// stream is stdout, or stderr when stdout carries data (--format csv, json, ...)
const configure = output => {
  settings = { ...settings, ..._.pick(output, ['padding', 'verbosity', 'stream']) };
};

// the main log is moved to <name>.1 (the one there before dropped) past this size, by the run that finds it
// so; every run and the notify daemon append to it
const defaultLogBytes = 10 * 1024 * 1024;
// how many lines a long run (the notify daemon) writes between looks at its log file
const logCheckLines = 200;

const rotateLog = (name, maxBytes) => {
  try {
    if (fs.statSync(name).size > maxBytes) {
      fs.renameSync(name, `${name}.1`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
};

const openLogFile = (slot, { name, level = 'debug', maxBytes = null } = {}) => {
  if (logFiles[slot]) {
    fs.closeSync(logFiles[slot].fd);
    logFiles[slot] = null;
  }
  if (name) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    if (maxBytes) {
      rotateLog(name, maxBytes);
    }
    logFiles[slot] = {
      fd: fs.openSync(name, 'a'),
      level: levelIndex(level),
      name,
      maxBytes,
      options: { name, level, maxBytes },
      lines: 0
    };
  }
};

/**
 * A log written for a long time (the notify daemon's) opened again when it grew past its size, or was
 * moved or removed meanwhile (by another run's rotation, or logrotate): its descriptor would otherwise
 * write on to a file no one reads.
 */
const checkLogFile = slot => {
  const file = logFiles[slot];
  if (!file || !file.maxBytes) {
    return;
  }
  file.lines += 1;
  if (file.lines < logCheckLines) {
    return;
  }
  file.lines = 0;
  // null when moved or removed
  const current = fs.statSync(file.name, { throwIfNoEntry: false }) || null;
  const own = fs.fstatSync(file.fd);
  if (!current || current.ino !== own.ino || own.size > file.maxBytes) {
    openLogFile(slot, file.options);
  }
};

/**
 * Appends log messages up to level (a logLevels name) to file, without colors and with a timestamp and
 * level. Called with no file to stop writing.
 */
const configureLogFile = options =>
  openLogFile('main', options && { maxBytes: defaultLogBytes, ...options });

// same as configureLogFile for the log archived with the current run, written alongside the main log
const configureRunLog = options => openLogFile('run', options);

// objects are wrapped at the terminal width, or 80 columns when not a terminal
const inspectOptions = () => ({
  colors: true,
  compact: false,
  breakLength: process.stdout.columns || 80
});

/* eslint-disable no-console */
const consoleLog = message => {
  const { NODE_ENV, NODE_TEST_LOG } = process.env;
  const { padding } = settings;

  const leftPadding = Array(padding + 1).join(' ');
  let parsed = message;
  if (_.isObject(message)) {
    parsed = inspect(message, inspectOptions());
  } else if (parsed.includes('\n')) {
    parsed = parsed
      .split('\n')
      .map(line => `${leftPadding}${line}`)
      .join('\n');
  } else {
    parsed = `${leftPadding}${parsed}`;
  }

  if (NODE_ENV !== 'test' && !NODE_TEST_LOG) {
    clearFooter();
    if (settings.stream === 'stderr') {
      console.error(parsed);
    } else {
      console.log(parsed);
    }
    drawFooter();
  }
  return parsed;
};
/* eslint-enable no-console */

const writeLogFile = (logLevel, message) => {
  const files = _.filter(_.values(logFiles), file => file && logLevel <= file.level);
  if (files.length === 0) {
    return;
  }
  const text = _.isString(message)
    ? message
    : inspect(message, { compact: true, breakLength: Infinity });
  const line = `${new Date().toISOString()} ${logLevels[logLevel]
    .toUpperCase()
    .padEnd(5)} ${stripAnsi(text)}\n`;
  files.forEach(file => fs.writeSync(file.fd, line));
  checkLogFile('main');
};

// log file only, for detail that would flood the terminal (e.g. every file of a library update)
const logToFile = (levelName, message) => writeLogFile(levelIndex(levelName), message);

const configureColors = levelColors => {
  colors = levelColors || {};
};

// level name colored with the level's fg, bg, and gui from logger.colors, padded after the color so
// messages of every level start in the same column
const badge = levelName => {
  const { fg, bg, gui } = colors[levelName] || {};
  let style = chalk;
  if (fg) {
    style = style.hex(fg);
  }
  if (bg) {
    style = style.bgHex(bg);
  }
  if (['bold', 'italic', 'underline'].includes(gui)) {
    style = style[gui];
  }
  return `${style(` ${levelName.toUpperCase()} `)}${' '.repeat(5 - levelName.length)}`;
};

// badge before the first line of text, after any leading blank lines
const withBadge = (levelName, message) => {
  const text = _.isString(message) ? message : inspect(message, inspectOptions());
  const [, leading, rest] = text.match(/^(\n*)([\s\S]*)$/);
  return `${leading}${badge(levelName)} ${rest}`;
};

const log = (logLevel, message) => {
  writeLogFile(logLevel, message);
  if (levelIndex(settings.verbosity) >= logLevel) {
    return consoleLog(withBadge(logLevels[logLevel], message));
  }
  return message;
};

const logger = _.fromPairs(logLevels.map(name => [name, log.bind(null, levelIndex(name))]));

module.exports = {
  availableWidth,
  configure,
  configureColors,
  configureLogFile,
  configureRunLog,
  logToFile,
  stripAnsi,
  truncateAnsi,
  consoleLog,
  plainProgress,
  progress,
  progressDone,
  ...logger
};
