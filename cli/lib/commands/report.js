const _ = require('lodash');
const fs = require('fs');
const chalk = require('chalk').default;

const { reportErrors } = require('./common.js');
const { openLibrary } = require('../db/index.js');
const { parseSince } = require('../history/libraryChanges.js');
const { wantsJson, writeJson } = require('../output/formats.js');
const { digest } = require('../report/digest.js');
const { downloadedFiles, pendingTracks, readManifest } = require('../sync/download.js');

const defaultSince = '7d';
const dim = text => chalk.hex('#777788')(text);
const heading = text => chalk.bold(text);
const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

// the digest as text: a heading per part, the parts with nothing in them left out
const renderDigest = (report, { from }) => {
  const { rated, imported, tags, plays, spotify, waiting } = report;
  const lines = [heading(`Since ${from}`), ''];
  const part = (title, body) => {
    if (body.length > 0) {
      lines.push(heading(title), ...body.map(line => `  ${line}`), '');
    }
  };
  part(
    'Rated',
    rated.first + rated.again > 0
      ? [
          `${plural(rated.first, 'song')} rated, ${rated.again} rated again`,
          ..._.map(rated.top, ({ path, rating }) => `${rating.toFixed(1)}  ${path}`)
        ]
      : []
  );
  part(
    'Imported',
    imported.count > 0
      ? [
          plural(imported.count, 'song'),
          ..._.map(imported.paths, songPath => dim(songPath)),
          ...(imported.count > imported.paths.length
            ? [dim(`and ${imported.count - imported.paths.length} more`)]
            : [])
        ]
      : []
  );
  part(
    'Tags',
    _.map(tags, ({ field, changes }) => `${field.padEnd(16)} ${plural(changes, 'change')}`)
  );
  part(
    'Played',
    plays.count > 0
      ? [
          plural(plays.count, 'play'),
          ..._.map(
            plays.top,
            ({ artist, title, plays: count }) => `${`${count}`.padStart(3)}  ${artist} - ${title}`
          )
        ]
      : []
  );
  part(
    'Spotify',
    _.compact([
      spotify.added + spotify.removed > 0 &&
        `pushed: ${spotify.added} added, ${spotify.removed} removed` +
          (spotify.playlists.length
            ? dim(
                spotify.playlists.length > 8
                  ? ` (${spotify.playlists.length} playlists)`
                  : ` (${spotify.playlists.join(', ')})`
              )
            : ''),
      spotify.pulled > 0 && `pulled: ${plural(spotify.pulled, 'change')}`
    ])
  );
  part(
    'Waiting',
    _.compact([
      waiting.unrated > 0 && `${plural(waiting.unrated, 'song')} unrated (musicman triage)`,
      waiting.review > 0 &&
        `${plural(waiting.review, 'match', 'matches')} to review (sync --review)`,
      waiting.missing > 0 && `${plural(waiting.missing, 'song')} Spotify lacks`,
      waiting.manifest > 0 && `${plural(waiting.manifest, 'track')} to download (pnpm download)`,
      waiting.downloads > 0 && `${plural(waiting.downloads, 'download')} to import (sync --import)`
    ])
  );
  return lines.join('\n').trimEnd();
};

/**
 * report [--since PERIOD]: what changed in the library in a period (a week by default), and what waits
 * (report/digest.js); --format json prints the digest.
 */
const reportCommand = async ({
  options = {},
  config,
  open = openLibrary,
  write = text => process.stdout.write(text),
  now = () => new Date()
}) => {
  const switches = options.switches || {};
  const json = wantsJson(switches, 'report');
  const since = parseSince(switches.since || defaultSince, now());
  if (open === openLibrary && !fs.existsSync(config.db.path)) {
    throw new Error(`No library database at ${config.db.path}, run: musicman db --update`);
  }
  const syncConfig = config.sync || {};
  // the manifest and the downloads are files; without a download directory there are none
  const files = syncConfig.downloadDirectory ? downloadedFiles(config) : [];
  const manifest = syncConfig.downloadDirectory ? readManifest(config) : null;
  // the manifest's tracks not downloaded or imported yet
  const pending = manifest ? { tracks: pendingTracks(manifest, files) } : null;
  const downloads = files.length;
  const db = open(config);
  let report;
  try {
    report = digest(db, { since, manifest: pending, downloads });
  } finally {
    db.close();
  }
  if (json) {
    writeJson(report, { write });
    return { report };
  }
  const from = since.toLocaleString('sv-SE').slice(0, 16);
  write(`${renderDigest(report, { from })}\n`);
  return { report };
};

module.exports = {
  name: 'report',
  switches: ['since', 'format'],
  func: reportErrors(reportCommand),
  run: reportCommand,
  renderDigest,
  defaultTarget: baseDirectory => baseDirectory,
  targetArgs: false,
  terms: false
};
