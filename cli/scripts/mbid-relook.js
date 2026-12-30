#!/usr/bin/env node
/**
 * Asks MusicBrainz again for the MusicBrainz ids that check --fix runs removed (1.156.0 took a busy
 * MusicBrainz for "nothing linked"), and writes back the ids it links, into fields the files lack now.
 *
 *   node cli/scripts/mbid-relook.js RUN_ID ... [--write]
 *
 * Without --write it only lists what it would write. With it, the writes are an archived run like any
 * other: musicman undo RUN undoes them. Run it from the installed build, not a checkout: it opens the
 * library database.
 */
const _ = require('lodash');
const path = require('path');

const { loadConfig } = require('musicman-common/config');
const { openLibrary } = require('../lib/db/index.js');
const { updateDatabase } = require('../lib/db/update.js');
const { beginJournal, endJournal } = require('../lib/history/journal.js');
const NodeId3 = require('node-id3');
const { rewriteTags } = require('../lib/metadata/write.js');
const { spotifyLookup } = require('../lib/metadata/musicbrainzIds.js');
const { jsonFetcher } = require('../lib/recommend/sources.js');
const { relookFile, removedIds, withFound } = require('../lib/check/relook.js');
const { finishRun, startRun } = require('../lib/utils/runs.js');
const logger = require('../lib/utils/logger.js');
const fs = require('fs');

const readRaw = file => _.get(NodeId3.read(file), 'raw', {}) || {};

const main = async args => {
  const write = args.includes('--write');
  const runIds = _.reject(args, arg => arg.startsWith('--'));
  if (runIds.length === 0) {
    process.stderr.write('usage: mbid-relook.js RUN_ID ... [--write]\n');
    return 2;
  }
  const config = loadConfig();
  logger.configureLogFile(config.logger.file);
  const db = openLibrary(config);
  const removed = removedIds(db, runIds);
  db.close();
  logger.info(`${removed.length} files lost MusicBrainz fields in ${runIds.join(', ')}`);
  const lookup = spotifyLookup({ json: jsonFetcher({ spacing: 1100 }) });
  const found = [];
  const missing = [];
  const unasked = [];
  for (const [i, item] of removed.entries()) {
    if (!fs.existsSync(item.file)) {
      missing.push(item.file);
    } else {
      // a busy MusicBrainz (503) is waited out once; a file it still does not answer for is left for the next run
      let result = null;
      try {
        result = await relookFile(item, { readRaw, lookup }).catch(async err => {
          logger.warn(`${err.message}; asking again in a minute`);
          await new Promise(resolve => setTimeout(resolve, 60000));
          return relookFile(item, { readRaw, lookup });
        });
      } catch (err) {
        unasked.push(item.file);
        logger.warn(`not asked (${err.message}): ${item.file}`);
      }
      if (result) {
        found.push(result);
        logger.info(
          `${path.basename(item.file)}: ${_.map(result.TXXX, 'description')
            .concat(result.UFID.length ? ['UFID'] : [])
            .join(', ')}`
        );
      }
    }
    if (i % 25 === 24) {
      logger.info(`  ${i + 1} of ${removed.length} asked, ${found.length} with ids linked`);
    }
  }
  _.each(missing, file => logger.warn(`not found (moved since?): ${file}`));
  logger.info(`${found.length} of ${removed.length} files have MusicBrainz ids linked now`);
  if (unasked.length > 0) {
    logger.warn(
      `${unasked.length} files not asked: MusicBrainz was busy (run the script again for them)`
    );
  }
  if (!write || found.length === 0) {
    if (!write) {
      logger.info('Dry run: --write writes them');
    }
    return 0;
  }
  const run = startRun({ command: 'check', args: ['mbid-relook', ...runIds], config });
  beginJournal({ run, config });
  let failed = 0;
  try {
    for (const item of found) {
      const result = rewriteTags(item.file, withFound(item));
      if (result instanceof Error) {
        failed += 1;
        logger.warn(`failed ${item.file}: ${result.message}`);
      }
    }
    const library = openLibrary(config);
    try {
      await updateDatabase(library, { config, files: _.map(found, 'file') });
    } finally {
      library.close();
    }
  } finally {
    endJournal();
    finishRun(run, { config, exitCode: failed ? 1 : 0 });
  }
  logger.info(`Wrote ${found.length - failed} files (run ${run.id}: musicman undo ${run.id})`);
  return failed ? 1 : 0;
};

main(process.argv.slice(2)).then(
  code => {
    process.exitCode = code;
  },
  err => {
    process.stderr.write(`mbid-relook: ${err.stack || err.message}\n`);
    process.exitCode = 1;
  }
);
