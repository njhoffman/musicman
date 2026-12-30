// --help from the cache before anything else loads: fzf previews run it on every cursor move
const fs = require('fs');
const helpCache = require('./helpCache.js');

const cachedHelp = helpCache.cachedHelp(process.argv.slice(2), {
  columns: process.stdout.columns
});
if (cachedHelp !== null) {
  fs.writeSync(1, cachedHelp);
  process.exit(0);
}

// a topic of the data (help mood:Chill, help smart:study) the same way: it loads no command, and is
// never cached since the data changes
if (helpCache.wantsHelp(process.argv.slice(2))) {
  let topic = null;
  try {
    topic = require('./topics/index.js').topicOutput(process.argv.slice(2), {
      columns: process.stdout.columns
    });
  } catch (err) {
    fs.writeSync(2, `musicman: ${err.message}\n`);
    process.exit(2);
  }
  if (topic !== null) {
    fs.writeSync(1, `${topic}\n`);
    process.exit(0);
  }
}

const { loadConfig } = require('musicman-common/config');

const _ = require('lodash');

const commandParser = require('./parser/index.js');
const { commandFirst } = require('./parser/command.js');
const commands = require('./commands/index.js');
const { defaultArgs } = require('./commands/status.js');
const { getAvailableSong } = require('./clients/mpd.js');
const parseSwitches = require('./parser/options/switches.js');
const { outputFormat } = require('./output/formats.js');
const logger = require('./utils/logger.js');
const { archives, finishRun, runsDirectory, startRun } = require('./utils/runs.js');
const { beginJournal, endJournal } = require('./history/journal.js');
const { autoBackup } = require('./db/index.js');
const { publishPaths } = require('./utils/paths.js');
const { survivePipes } = require('./utils/pipes.js');
const { reportFailure } = require('./utils/errors.js');
const { version } = require('../../package.json');

// paths.json for other programs (sleeve); a failure to write it never stops musicman
const sharePaths = config => {
  try {
    publishPaths(config);
  } catch (err) {
    logger.warn(`Could not write paths.json: ${err.message}`);
  }
};

// the command that runs is archived: it changes something
let changing = false;

const run = async givenArgs => {
  let args = commandFirst(givenArgs);
  // help and version work before (and without) a config
  let help;
  try {
    // help.js loads every command: only when asked for
    help = helpCache.wantsHelp(args)
      ? require('./help.js').helpOutput(args, version, { columns: process.stdout.columns })
      : null;
  } catch (err) {
    process.stderr.write(`musicman: ${err.message}\n`);
    process.exitCode = 2;
    return;
  }
  if (help !== null) {
    process.stdout.write(`${help}\n`);
    if (help !== version) {
      helpCache.storeHelp(args, `${help}\n`, { columns: process.stdout.columns });
    }
    return;
  }
  const manpage =
    args[0] === 'manpage' ? require('./manpage.js').manpageOutput(args, { version }) : null;
  if (manpage !== null) {
    process.stdout.write(manpage);
    return;
  }
  // completion scripts too, the field names come from the config when it exists
  let completion;
  try {
    completion = (
      args[0] === 'completion' ? require('./completion/index.js').completionOutput : () => null
    )(args, {
      version,
      library: () => {
        const { smartFile } = require('./smart/presets.js');
        const { artistFolders } = require('./beets/layout.js');
        const { readBeetsConfig } = require('./spotify/beets.js');
        const config = loadConfig();
        return {
          tags: config.library.tags,
          db: config.db.path,
          runsDirectory: runsDirectory(config),
          backupDirectory: config.db.backupDirectory,
          baseDirectory: config.mpd.baseDirectory,
          smartFile: smartFile(),
          artistFolders: artistFolders(readBeetsConfig(_.get(config, 'sync.beetsConfig'))),
          ratingMax: config.rating.max
        };
      }
    });
  } catch (err) {
    logger.error(err.message);
    process.exitCode = 1;
    return;
  }
  if (completion !== null) {
    process.stdout.write(completion);
    return;
  }

  const config = loadConfig({ create: true });
  logger.configure(config.output);
  // data formats own stdout, so log messages (including the parser's) go to stderr
  try {
    // the formats of the command named (smart has tsv), without loading the others
    const named = _.find(commands, { name: args[0] });
    if (outputFormat(parseSwitches(args).switches, (named && named.formats) || []) !== 'default') {
      logger.configure({ stream: 'stderr' });
    }
  } catch (err) {
    logger.error(err.message);
    process.exitCode = 1;
    return;
  }
  logger.configureLogFile(config.logger.file);
  logger.configureColors(config.logger.colors);
  sharePaths(config);

  args = await defaultArgs(args, config);
  // only commands that can act on the playing song wait for MPD to name it
  const named = _.find(commands, { name: args[0] });
  const currentSong =
    named && named.targetArgs === false ? false : await getAvailableSong(config.mpd);
  let parsed;
  try {
    parsed = commandParser({ args, currentSong, config });
  } catch (err) {
    // mistakes on the command line are reported plainly, without a stack trace
    logger.error(err.message);
    process.exitCode = 1;
    return;
  }
  const { command, target, options } = parsed;

  if (!target) {
    throw new Error(
      `musicman ${command.name} needs a file or folder, or a song playing in MPD (musicman ${command.name} --help)`
    );
  }

  const run = archives(command, options.switches, config)
    ? startRun({ command: command.name, args, config })
    : null;
  // commands that change something back up the database first, once per db.backupInterval, and record
  // their tag and Spotify changes for musicman undo
  changing = Boolean(run);
  if (run) {
    beginJournal({ run, config });
    const backup = autoBackup(config);
    if (backup) {
      logger.info(`Backed up database to ${backup.file}`);
    }
  }
  let result;
  let error;
  // a run stopped with ctrl-c, a signal, or a closed terminal is still archived, as interrupted
  const interrupt = signal => {
    logger.progressDone();
    logger.logToFile('warn', `Interrupted by ${signal}`);
    endJournal();
    finishRun(run, { config, interrupted: true, exitCode: 130 });
    process.exit(130);
  };
  // SIGHUP comes when the terminal is closed
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  if (run) {
    signals.forEach(signal => process.once(signal, interrupt));
  }
  try {
    result = await command.func({
      target,
      options: { ...options, commandName: command.name },
      config
    });
  } catch (err) {
    error = err;
    logger.logToFile('error', err.stack || err.message);
    throw err;
  } finally {
    if (run) {
      signals.forEach(signal => process.removeListener(signal, interrupt));
      endJournal();
      finishRun(run, {
        config,
        result,
        error,
        exitCode: process.exitCode || 0,
        // a command can drop a run that did nothing (the daemon's host syncs)
        discard: _.isFunction(command.keepRun) && !command.keepRun(options.switches, result)
      });
    }
  }
};

survivePipes({ busy: () => changing });

// a command that fails prints its message, not an unhandled rejection with a stack
run(process.argv.slice(2)).catch(err => reportFailure(err));

process.on('unhandledRejection', err => {
  logger.error(`Unhandled Rejection ${err.name}: ${err.message}\n`, err.stack);
  // console.error(err);
  process.exit(1);
});

process.on('uncaughtException', err => {
  logger.error(`Unhandled Exception ${err.name}: ${err.message}\n`, err.stack);
  // console.error(err);
  process.exit(1);
});
