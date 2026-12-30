const sinon = require('sinon');
const { expect } = require('chai');
const logger = require('./logger.js');

describe('Logger', () => {
  describe('availableWidth', () => {
    let originalColumns;

    beforeEach(() => {
      originalColumns = process.stdout.columns;
    });

    afterEach(() => {
      process.stdout.columns = originalColumns;
      logger.configure({ padding: 1 });
    });

    it('should subtract the configured left padding from terminal columns', () => {
      process.stdout.columns = 80;
      logger.configure({ padding: 3 });
      expect(logger.availableWidth()).to.equal(77);
    });

    it('should be unlimited when output is not a terminal', () => {
      process.stdout.columns = undefined;
      expect(logger.availableWidth()).to.equal(Infinity);
    });
  });

  describe('progress', () => {
    const chalk = require('chalk').default;
    const erase = '\r\x1b[K\x1b[1A\r\x1b[K';
    const rule = chalk.dim('─'.repeat(19));
    const drawn = status => `${rule}\n\r\x1b[K${status}`;
    let originalIsTTY;
    let originalColumns;
    let write;

    beforeEach(() => {
      originalIsTTY = process.stderr.isTTY;
      originalColumns = process.stderr.columns;
      process.stderr.columns = 20;
      write = sinon.stub(process.stderr, 'write');
    });

    afterEach(() => {
      write.restore();
      process.stderr.isTTY = originalIsTTY;
      process.stderr.columns = originalColumns;
    });

    const written = () => write.args.map(([text]) => text);

    it('should draw the status line below a dim rule and erase both when done', () => {
      process.stderr.isTTY = true;
      logger.progress('Reading 1/2 files');
      logger.progressDone();
      expect(written()).to.deep.equal([drawn('Reading 1/2 files'), erase]);
    });

    it('should rewrite only the status line on updates', () => {
      process.stderr.isTTY = true;
      logger.progress('Reading 1/2 files');
      logger.progress('Reading 2/2 files');
      logger.progressDone();
      expect(written()).to.deep.equal([
        drawn('Reading 1/2 files'),
        '\r\x1b[KReading 2/2 files',
        erase
      ]);
    });

    it('should clear the line when done without a status line shown', () => {
      process.stderr.isTTY = true;
      logger.progressDone();
      expect(written()).to.deep.equal(['\r\x1b[K']);
    });

    it('should keep the rule and status line below messages logged while they are shown', () => {
      process.stderr.isTTY = true;
      const { NODE_ENV } = process.env;
      const consoleLog = sinon.stub(console, 'log');
      try {
        process.env.NODE_ENV = 'development';
        logger.progress('Matching 1/2 songs');
        logger.consoleLog('matched song.mp3');
        logger.progress('Matching 2/2 songs');
        logger.progressDone();
        logger.consoleLog('after');
      } finally {
        process.env.NODE_ENV = NODE_ENV;
        consoleLog.restore();
      }
      expect(written()).to.deep.equal([
        drawn('Matching 1/2 songs'),
        erase,
        drawn('Matching 1/2 songs'),
        '\r\x1b[KMatching 2/2 songs',
        erase
      ]);
      expect(consoleLog.args.map(([text]) => text)).to.deep.equal([' matched song.mp3', ' after']);
    });

    it('should cut the status line to the terminal width and keep its colors', () => {
      process.stderr.isTTY = true;
      process.stderr.columns = 10;
      logger.progress('\u001b[31m0123456789abc\u001b[39m');
      logger.progressDone();
      expect(write.firstCall.args[0]).to.equal(
        `${chalk.dim('─'.repeat(9))}\n\r\x1b[K\u001b[31m012345678\u001b[0m`
      );
    });

    it('should count wide characters as two columns, so a status line never wraps', () => {
      process.stderr.isTTY = true;
      process.stderr.columns = 10;
      logger.progress('DJ 久遠 - Kuon');
      logger.progressDone();
      // 9 columns: "DJ " 3, 久遠 4, " -" 2
      expect(write.firstCall.args[0]).to.equal(
        `${chalk.dim('─'.repeat(9))}\n\r\x1b[KDJ 久遠 -\u001b[0m`
      );
    });

    it('should not write anything when stderr is not a terminal', () => {
      process.stderr.isTTY = false;
      logger.progress('Reading 1/2 files');
      logger.progressDone();
      expect(write).to.not.have.been.called;
    });
  });

  describe('progress without a terminal', () => {
    const { progressBar } = require('../output/progress.js');
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const bar = done => progressBar({ done, total: 200, label: 'Analysing', unit: 'files' });
    let directory;

    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-progress-'));
      logger.configureLogFile({ name: path.join(directory, 'log'), level: 'info' });
    });

    afterEach(() => {
      logger.progressDone();
      logger.configureLogFile();
      fs.rmSync(directory, { recursive: true, force: true });
    });

    it('should log the first line, then one each 5% further, or after a minute', () => {
      const shown = [];
      const at = (done, seconds) =>
        shown.push(logger.progress(bar(done), { isTTY: false, now: seconds * 1000 }));
      at(0, 0);
      at(5, 1);
      at(9, 2);
      at(10, 3);
      at(12, 70);
      at(13, 80);
      expect(shown).to.deep.equal([
        'Analysing 0% 0/200 files',
        null,
        null,
        'Analysing 5% 10/200 files',
        'Analysing 6% 12/200 files',
        null
      ]);
      const logged = fs.readFileSync(path.join(directory, 'log'), 'utf8').trim().split('\n');
      expect(logged).to.have.length(3);
      expect(logged[1]).to.match(/ INFO {2}Analysing 5% 10\/200 files$/);
    });

    it('should start again after progressDone, and go by done/total or by time alone', () => {
      expect(logger.progress('Reading 1/10', { isTTY: false, now: 0 })).to.equal('Reading 1/10');
      expect(logger.progress('Reading 2/10', { isTTY: false, now: 1 })).to.equal('Reading 2/10');
      expect(logger.progress('Reading 2/10 again', { isTTY: false, now: 2 })).to.equal(null);
      logger.progressDone();
      expect(logger.progress('Waiting', { isTTY: false, now: 3 })).to.equal('Waiting');
      expect(logger.progress('Waiting', { isTTY: false, now: 59000 })).to.equal(null);
      expect(logger.progress('Waiting', { isTTY: false, now: 60003 })).to.equal('Waiting');
    });
  });

  describe('log file', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    let directory;
    let logFile;
    const lines = () => fs.readFileSync(logFile, 'utf8').trim().split('\n');

    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-log-'));
      logFile = path.join(directory, 'logs', 'musicman.log');
    });

    afterEach(() => {
      logger.configureLogFile();
      fs.rmSync(directory, { recursive: true, force: true });
    });

    it('should write messages up to the configured level with timestamp and level', () => {
      logger.configureLogFile({ name: logFile, level: 'info' });
      logger.info('info message');
      logger.debug('debug message');
      logger.warn('warn message');
      expect(lines()).to.have.length(2);
      expect(lines()[0]).to.match(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z INFO {2}info message$/);
      expect(lines()[1]).to.match(/ WARN {2}warn message$/);
    });

    it('should strip colors and append to an existing log', () => {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, 'existing\n');
      logger.configureLogFile({ name: logFile, level: 'debug' });
      logger.debug('\u001b[31mred\u001b[39m text');
      expect(lines()).to.have.length(2);
      expect(lines()[1]).to.match(/ DEBUG red text$/);
    });

    it('should move a log past its size to .1 when opened, and open it again when moved meanwhile', () => {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, 'x'.repeat(2000));
      logger.configureLogFile({ name: logFile, level: 'info', maxBytes: 1000 });
      expect(fs.readFileSync(`${logFile}.1`, 'utf8')).to.have.length(2000);
      logger.info('fresh');
      expect(lines()).to.have.length(1);
      // another run moved it: a long run writes to the new file within a few hundred lines
      fs.renameSync(logFile, `${logFile}.1`);
      for (let i = 0; i < 200; i += 1) {
        logger.info(`line ${i}`);
      }
      logger.info('after');
      expect(lines()[lines().length - 1]).to.match(/ INFO {2}after$/);
      expect(lines().length).to.be.below(5);
    });

    it('should write file only messages without logging to the console', () => {
      logger.configureLogFile({ name: logFile, level: 'debug' });
      expect(logger.logToFile('debug', 'added song.mp3')).to.be.undefined;
      expect(lines()[0]).to.match(/ DEBUG added song.mp3$/);
    });

    it('should also write messages to the run log at its own level', () => {
      const runLog = path.join(directory, 'runs', 'run.log');
      logger.configureLogFile({ name: logFile, level: 'info' });
      logger.configureRunLog({ name: runLog, level: 'debug' });
      logger.info('both');
      logger.debug('run only');
      logger.configureRunLog();
      logger.info('main only');
      expect(lines()).to.have.length(2);
      expect(lines()[1]).to.match(/ INFO {2}main only$/);
      const runLines = fs.readFileSync(runLog, 'utf8').trim().split('\n');
      expect(runLines).to.have.length(2);
      expect(runLines[1]).to.match(/ DEBUG run only$/);
    });

    it('should not write anything without a log file', () => {
      logger.configureLogFile();
      logger.error('not written');
      expect(fs.existsSync(logFile)).to.be.false;
    });
  });

  describe('verbosity', () => {
    afterEach(() => {
      logger.configure({ verbosity: 'info' });
    });

    it('should show messages up to the configured level name', () => {
      // shown messages come back padded by consoleLog, hidden ones come back unchanged
      logger.configureColors({});
      logger.configure({ verbosity: 'info' });
      expect(logger.info('shown')).to.equal('  INFO   shown');
      expect(logger.debug('hidden')).to.equal('hidden');
      logger.configure({ verbosity: 'trace' });
      expect(logger.trace('shown')).to.equal('  TRACE  shown');
      logger.configureColors(require('musicman-common/config').defaultConfig.logger.colors);
    });
  });

  describe('level badges', () => {
    let originalLevel;
    const chalk = require('chalk').default;

    beforeEach(() => {
      originalLevel = chalk.level;
      chalk.level = 3;
    });

    afterEach(() => {
      chalk.level = originalLevel;
      logger.configureColors(require('musicman-common/config').defaultConfig.logger.colors);
    });

    it('should color the level badge with the configured fg, bg, and gui', () => {
      logger.configureColors({ warn: { fg: '#FFFFFF', bg: '#B43C14', gui: 'bold' } });
      const output = logger.warn('careful');
      expect(output).to.equal(` ${chalk.hex('#FFFFFF').bgHex('#B43C14').bold(' WARN ')}  careful`);
    });

    it('should leave the badge uncolored for a level without colors', () => {
      logger.configureColors({});
      expect(logger.info('plain')).to.equal('  INFO   plain');
      expect(logger.error('aligned')).to.equal('  ERROR  aligned');
    });

    it('should put the badge after leading blank lines', () => {
      logger.configureColors({});
      expect(logger.info('\nSummary')).to.equal(' \n  INFO   Summary');
    });

    it('should not add badges to the log file', () => {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-badge-'));
      const file = path.join(directory, 'musicman.log');
      logger.configureLogFile({ name: file, level: 'info' });
      logger.info('message');
      logger.configureLogFile();
      expect(fs.readFileSync(file, 'utf8')).to.match(/Z INFO {2}message\n$/);
      fs.rmSync(directory, { recursive: true, force: true });
    });
  });
});
