const _ = require('lodash');

const { hostName } = require('../history/changes.js');
const logger = require('../utils/logger.js');
const { bucketStore } = require('./store.js');
const { hostStatus, initHost, pushChanges } = require('./push.js');

const defaultBucket = 'musicman-sync';
const defaultProfile = 'musicman-sync';

// the bucket of hostSync (bucket, profile, region), as a store
const configuredStore = config => {
  const settings = _.get(config, 'hostSync') || {};
  return bucketStore({
    bucket: settings.bucket || defaultBucket,
    profile: settings.profile || defaultProfile,
    region: settings.region || null
  });
};

const count = (n, word, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;

const ago = (iso, now) => {
  if (!iso) {
    return 'never';
  }
  const minutes = Math.round((now - new Date(iso)) / 60000);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

// the lines of sync --hosts --status
const statusLines = (status, now) => {
  const lines = [
    `This computer: ${status.host}${
      status.init
        ? `, started ${status.init.at.slice(0, 10)}`
        : ', not started (sync --hosts --init)'
    }`,
    `  last push: ${
      status.lastPush
        ? `${ago(status.lastPush.at, now)}, ${count(status.lastPush.entries, 'change')}`
        : 'never'
    }; waiting to go: ${count(status.unpushed, 'change')}`
  ];
  if (status.hosts.length === 0) {
    return [...lines, 'The bucket has no hosts yet'];
  }
  return [
    ...lines,
    'In the bucket:',
    ..._.map(
      status.hosts,
      ({ host, build, lastPush, updatedAt, batches }) =>
        `  ${host}: ${count(batches, 'batch', 'batches')}, last push ${lastPush ? ago(lastPush.at, now) : 'never'}${
          build ? `, build ${build}` : ''
        }${updatedAt ? `, seen ${ago(updatedAt, now)}` : ''}`
    )
  ];
};

/**
 * musicman sync --hosts: pushes this computer's changes to the shared bucket (pulling and applying the
 * other hosts' comes next); --init starts this computer, --status shows where each host is, --dry-run
 * counts without sending. store and now are for tests. Resolves to what the step reports.
 */
const runHosts = async ({
  config,
  switches = {},
  openDb,
  version,
  store = configuredStore(config),
  now = new Date(),
  print = line => logger.info(line)
}) => {
  const host = hostName(config);
  const db = openDb(config);
  const dryRun = Boolean(switches.dryRun);
  try {
    if (switches.init) {
      const result = await initHost({ db, store, host, version, now, dryRun });
      print(
        `${dryRun ? 'Would start' : 'Started'} host sync as ${host}${
          result.copiedFrom ? ` (this database was ${result.copiedFrom}'s)` : ''
        }: ${count(result.skipped, 'earlier change')} ${dryRun ? 'would stay' : result.skipped === 1 ? 'stays' : 'stay'} here, not pushed`
      );
      return result;
    }
    if (switches.status) {
      const status = await hostStatus({ db, store, host });
      _.each(statusLines(status, now), line => print(line));
      return status;
    }
    const result = await pushChanges({ db, store, host, version, now, dryRun });
    print(
      result.entries === 0
        ? 'No changes to push'
        : `${dryRun ? 'Would push' : 'Pushed'} ${count(result.entries, 'change')} in ${count(result.batches, 'batch', 'batches')} to ${store.bucket}`
    );
    return result;
  } finally {
    db.close();
  }
};

module.exports = { configuredStore, runHosts, statusLines };
