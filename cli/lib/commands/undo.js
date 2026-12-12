const _ = require('lodash');
const chalk = require('chalk').default;
const path = require('path');
const { confirm: confirmPrompt } = require('../utils/confirm.js');

const { createClient } = require('../spotify/api.js');
const { readTokens, userAccessToken } = require('../spotify/auth.js');
const { getCredentials, tokenPath } = require('../spotify/credentials.js');
const { applyUndo, findHistoryRun, listHistory, planUndo } = require('../history/undo.js');
const { openLibrary } = require('../db/index.js');
const { dim } = require('../output/emit.js');
const logger = require('../utils/logger.js');
const { wantsJson, writeJson } = require('../output/formats.js');
const { pickWithFzf, previewCommand } = require('../output/fzf.js');

const runLine = run =>
  [
    run.id.padEnd(30),
    `${run.files} files`.padEnd(10),
    `${run.spotify} Spotify`.padEnd(11),
    run.matches ? `${run.matches} matches` : '',
    run.moves ? `${run.moves} moved` : '',
    run.undoneBy ? chalk.hex('#DDCC44')(`undone by ${run.undoneBy}`) : '',
    run.undoes ? dim(`undoes ${run.undoes}`) : '',
    dim(run.args.join(' '))
  ]
    .filter(Boolean)
    .join('  ');

const shortPath = (config, file) => {
  const relative = path.relative(path.resolve(config.mpd.baseDirectory), file);
  return relative.startsWith('..') ? file : relative;
};

// what undoing a run does: files restored, held back, or gone, and the Spotify changes reversed
const describePlan = (config, plan) => {
  const byStatus = _.groupBy(plan.files, 'status');
  // the recorded args start with the command name
  const lines = [`Undo ${plan.run.id} (${plan.run.args.join(' ')})`];
  (plan.moves || []).forEach(({ action, file, movedTo, status }) => {
    if (status === 'restore' && (action === 'exclude' || action === 'include')) {
      lines.push(
        `  ${action === 'exclude' ? 'INCLUDE' : 'EXCLUDE'} ${shortPath(config, file)} ${dim(
          action === 'exclude' ? 'back in the library' : 'out of the library again'
        )}`
      );
    } else if (status === 'restore') {
      lines.push(
        `  MOVE    ${shortPath(config, file)} ${dim(`back from ${shortPath(config, movedTo)}`)}`
      );
    } else if (status === 'changed') {
      lines.push(
        chalk.hex('#DDCC44')(`  CHANGED ${shortPath(config, file)}`) +
          dim(' a file is there again, left where it is')
      );
    } else {
      lines.push(
        chalk.hex('#DD7744')(`  MISSING ${shortPath(config, movedTo)}`) + dim(' moved or deleted')
      );
    }
  });
  (byStatus.restore || []).forEach(({ file, frames, changed = [] }) =>
    lines.push(
      `  RESTORE ${shortPath(config, file)} ${dim(_.map(frames, 'frame').join(', '))}` +
        (changed.length > 0
          ? chalk.hex('#DDCC44')(` kept ${changed.join(', ')}`) +
            dim(' (changed since, --force restores it too)')
          : '')
    )
  );
  (byStatus.changed || []).forEach(({ file, changed }) =>
    lines.push(
      chalk.hex('#DDCC44')(`  CHANGED ${shortPath(config, file)}`) +
        dim(` ${changed.join(', ')} changed since, --force restores it anyway`)
    )
  );
  (byStatus.missing || []).forEach(({ file }) =>
    lines.push(
      chalk.hex('#DD7744')(`  MISSING ${shortPath(config, file)}`) + dim(' moved or deleted')
    )
  );
  (plan.matches || []).forEach(({ path: songPath, before, status }) => {
    const back = before ? `back to ${before.status}` : 'removed';
    if (status === 'restore') {
      lines.push(`  MATCH   ${songPath} ${dim(`Spotify match ${back}`)}`);
    } else if (status === 'changed') {
      lines.push(
        chalk.hex('#DDCC44')(`  CHANGED ${songPath}`) +
          dim(' Spotify match changed since (sync --match?), --force puts it back anyway')
      );
    } else {
      lines.push(chalk.hex('#DD7744')(`  MISSING ${songPath}`) + dim(' no longer in the library'));
    }
  });
  _.each(_.groupBy(plan.spotify, 'targetName'), (changes, name) => {
    const [added, removed] = _.partition(changes, { action: 'add' });
    lines.push(
      `  SPOTIFY ${name}: remove ${_.uniqBy(added, 'trackId').length} added, add back ${
        _.uniqBy(removed, 'trackId').length
      } removed`
    );
  });
  return lines.join('\n');
};

// Spotify requests for the logged in user, null when not logged in
const spotifyClient = ({ config, env, fetchImpl, file }) => {
  if (!readTokens(file)) {
    return null;
  }
  const credentials = getCredentials(config, env);
  return createClient({
    getToken: () => userAccessToken({ credentials, file, fetchImpl }),
    fetchImpl,
    requestsPerSecond: _.get(config, 'spotify.requestsPerSecond')
  });
};

// undo [--list]: list recent runs with changes; undo <run | latest> [--dry-run] [--force]: undo one
const undoCommand = async ({
  options,
  config,
  confirm = confirmPrompt,
  env = process.env,
  fetchImpl,
  client: givenClient,
  file = tokenPath(env),
  out = process.stdout,
  pick = pickWithFzf
}) => {
  const { switches = {} } = options;
  let term = _.first(options.terms || []);
  const json = wantsJson(switches, 'undo --list');
  if (switches.fzf && (term || switches.list || json)) {
    throw new Error('--fzf picks the run: no run id, --list or --format with it');
  }
  const db = openLibrary(config);
  try {
    const runs = listHistory(db);
    if (switches.fzf) {
      const open = _.reject(runs, 'undoneBy');
      if (open.length === 0) {
        logger.info('No recorded changes to undo yet');
        return { runs };
      }
      // the plan of the run under the cursor in the preview: a dry run changes nothing
      [term] = pick(
        _.map(open, run => `${run.id}\t${runLine(run)}`),
        {
          multi: false,
          prompt: 'undo',
          header: 'Enter shows the plan and asks before undoing it',
          preview: previewCommand('undo', '--dry-run')
        }
      );
      if (!term) {
        logger.info('Nothing picked');
        return { runs };
      }
    }
    if (!term || switches.list) {
      if (json) {
        writeJson(runs, out);
        return { runs };
      }
      if (runs.length === 0) {
        logger.info('No recorded changes to undo yet');
      } else {
        logger.consoleLog(runs.map(runLine).join('\n'));
        logger.info(`musicman undo <run id | latest> undoes one, --dry-run shows what it would do`);
      }
      return { runs };
    }
    const run = findHistoryRun(runs, term);
    if (!run) {
      logger.error(`No run with recorded changes matches '${term}', see musicman undo --list`);
      process.exitCode = 1;
      return { runs, run: null };
    }
    if (run.undoneBy) {
      logger.error(`${run.id} was already undone by ${run.undoneBy}; undo that run to redo it`);
      process.exitCode = 1;
      return { run };
    }
    const plan = planUndo(db, run, {
      force: Boolean(switches.force),
      baseDirectory: path.resolve(config.mpd.baseDirectory)
    });
    logger.info(describePlan(config, plan));
    const restore =
      _.filter(plan.files, { status: 'restore' }).length +
      _.filter(plan.matches, { status: 'restore' }).length +
      _.filter(plan.moves, { status: 'restore' }).length;
    if (restore === 0 && plan.spotify.length === 0) {
      logger.info('Nothing to undo');
      return { plan };
    }
    if (switches.dryRun) {
      return { plan };
    }
    const client =
      plan.spotify.length > 0
        ? givenClient || spotifyClient({ config, env, fetchImpl, file })
        : null;
    if (plan.spotify.length > 0 && !client) {
      logger.error(
        'Undoing Spotify changes needs a Spotify login, run musicman sync --login first'
      );
      process.exitCode = 1;
      return { plan };
    }
    if (!(await confirm(`Undo ${run.id}?`))) {
      logger.info('Undo cancelled');
      return { plan };
    }
    const result = await applyUndo({ db, config, client, plan });
    [...result.moves.failed, ...result.tags.failed].forEach(({ file: failedFile, error }) =>
      logger.warn(`FAILED  ${shortPath(config, failedFile)}: ${error}`)
    );
    const { spotify } = result;
    logger.info(
      [
        result.moves.restored.length > 0
          ? `Moved ${result.moves.restored.length} files back, restored `
          : 'Restored ',
        `${result.tags.restored.length} files`,
        result.matches.length > 0 ? ` and ${result.matches.length} Spotify matches` : '',
        plan.spotify.length > 0
          ? `; on Spotify removed ${spotify.removed.length} and added back ${spotify.added.length} tracks` +
            `${spotify.skipped.length ? `, ${spotify.skipped.length} already as before` : ''}`
          : ''
      ].join('')
    );
    if (!result.complete) {
      logger.info(
        `Not all of it was undone: musicman undo ${run.id} tries the rest again (--force: also what changed since)`
      );
    }
    if (spotify.snapshot) {
      logger.info(
        `Saved Liked Songs and playlists as they were before the undo to ${spotify.snapshot}`
      );
    }
    if (spotify.removed.length > 0) {
      logger.info(
        dim(
          'Tracks still belong where the tags put them, so sync --push adds them again unless the tags change'
        )
      );
    }
    return { plan, result };
  } finally {
    db.close();
  }
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'undo',
  switches: ['list', 'dry-run', 'force', 'format', 'fzf'],
  completes: ['runs'],
  words: ['latest'],
  func: undoCommand,
  defaultTarget,
  targetArgs: false,
  // listing and previews change nothing; an undo is recorded, so it can be undone too
  archive: ({ list, dryRun }) => !list && !dryRun
};
