const _ = require('lodash');

const { hostName } = require('../history/changes.js');
const logger = require('../utils/logger.js');
const { bucketStore } = require('./store.js');
const { hostStatus, initHost, initKey, pushChanges, requireInit } = require('./push.js');
const { countPending, forgetPending, listPending, pullChanges, pulledKey } = require('./pull.js');
const { getMeta } = require('../db/database.js');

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

/**
 * musicman edit's write of one song, synchronous: the assignments (field: value, or +value / -value
 * items of a multi value field) merged into the file's fields as it is now, only those written.
 * Returns the Error of a failed write, else null.
 */
const editWrite = config => (file, assignments) => {
  // required here: the edit path loads the metadata modules, which a status does not need
  const NodeId3 = require('node-id3');
  const { readTagBuffer } = require('../check/frames.js');
  const { parseMetadata } = require('../metadata/read.js');
  const { assignedFields, saveMetadata } = require('../commands/common.js');
  const raw = _.get(NodeId3.read(readTagBuffer(file) || file), 'raw', {});
  const [failed] = saveMetadata(
    [assignedFields(assignments)([file, parseMetadata(raw, config)])],
    config
  );
  return failed ? failed.error : null;
};

// after the writes of a pull: the database brought up to date for those files, then beets files away
// the songs a rating and a grouping made ready to leave Unrated, as after musicman edit
const afterEdit = config => async files => {
  const { sortEditedFiles, updateLibraryFiles } = require('../commands/common.js');
  await updateLibraryFiles({ files, options: {}, config });
  await sortEditedFiles({ files, options: {}, config });
};

const songName = (song, entry) => (song && song.path) || _.get(entry, 'song.hash') || entry.id;

const changeText = entry =>
  entry.kind === 'match'
    ? 'Spotify match'
    : entry.kind === 'set'
      ? `${entry.field}=${_.isNil(entry.value) ? '' : entry.value}`
      : `${entry.field}=${entry.kind === 'add' ? '+' : '-'}${entry.value}`;

// the lines of a pull: a summary, and each change lost to a newer one made here
const pullLines = (result, dryRun) => {
  const { plan } = result;
  const waiting = _.countBy(plan.pending, 'reason');
  const toApply = plan.apply.length;
  if (
    result.read === 0 &&
    toApply === 0 &&
    plan.lost.length === 0 &&
    !_.get(result, 'songs.received.length') &&
    !_.get(result, 'songs.failed.length')
  ) {
    return [
      `Nothing new from the other hosts${
        plan.pending.length ? `; ${count(plan.pending.length, 'change')} still waiting` : ''
      }`
    ];
  }
  const hosts = _.uniq(
    _.map(
      [
        ..._.map(plan.apply, 'entry'),
        ..._.map(plan.lost, 'entry'),
        ..._.map(plan.pending, 'entry')
      ],
      'host'
    )
  );
  const parts = _.compact([
    dryRun
      ? `${toApply} to apply`
      : `${result.applied} applied${
          result.failed.length
            ? `, ${count(result.failed.length, 'write')} failed (tried again at the next pull)`
            : ''
        }`,
    plan.lost.length ? `${plan.lost.length} lost to newer changes here` : null,
    waiting['unknown-song'] ? `${waiting['unknown-song']} waiting for songs not here` : null,
    waiting.unsupported ? `${waiting.unsupported} of fields not written here` : null,
    plan.skewed ? `${plan.skewed} dated in the future (a clock is off)` : null
  ]);
  const songs = result.songs || { received: [], failed: [], fetch: 0 };
  const songLines = dryRun
    ? songs.fetch
      ? [`Would fetch ${count(songs.fetch, 'new song')} from the bucket`]
      : []
    : [
        ...(songs.received.length ? [`Received ${count(songs.received.length, 'new song')}`] : []),
        ..._.map(songs.received, ({ entry, path: where }) => `  new: ${where} from ${entry.host}`),
        ..._.map(
          songs.failed,
          ({ entry, error }) => `  not received: ${entry.object} from ${entry.host}: ${error}`
        )
      ];
  return [
    `${dryRun ? 'Would pull' : 'Pulled'} ${count(result.read, 'change')}${
      hosts.length ? ` from ${hosts.join(', ')}` : ''
    }: ${parts.join(', ')}`,
    ..._.map(
      plan.lost,
      ({ entry, song, newer }) =>
        `  lost: ${songName(song, entry)} ${changeText(entry)} from ${entry.host} (changed here ${newer})`
    ),
    ..._.map(result.failed || [], ({ file, error }) => `  failed: ${file}: ${error}`),
    ...songLines
  ];
};

// a waiting change, for --status --verbose: when, from where, what, for which song, why it waits
const waitingSong = (song = {}) =>
  song.path ||
  (song.spotify && `spotify:${song.spotify}`) ||
  song.mbid ||
  (song.hash && `audio ${song.hash.slice(0, 10)}`) ||
  '?';
const pendingLines = rows =>
  rows.length === 0
    ? ['No changes waiting']
    : [
        'Waiting changes:',
        ..._.map(
          rows,
          ({ entry, reason, addedAt }) =>
            `  ${`${entry.at}`.slice(0, 10)} ${entry.host}: ${entry.field || entry.kind} ${
              _.isNil(entry.value) ? '' : `= ${_.truncate(`${entry.value}`, { length: 40 })} `
            }(${waitingSong(entry.song)}) ${reason}, waiting since ${`${addedAt}`.slice(0, 10)}`
        )
      ];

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
    }; waiting to go: ${count(status.unpushed, 'change')}`,
    ..._.map(
      _.toPairs(status.pulled || {}),
      ([host, { through }]) => `  read from ${host}: up to change ${through}`
    ),
    ..._.compact([
      status.pending && _.sum(_.values(status.pending))
        ? `  waiting to apply: ${_.compact([
            status.pending['unknown-song']
              ? `${status.pending['unknown-song']} for songs not here`
              : null,
            status.pending.unsupported
              ? `${status.pending.unsupported} of fields not written here`
              : null,
            status.pending.failed ? `${status.pending.failed} whose write failed` : null,
            status.pending['given-up']
              ? `${status.pending['given-up']} given up (--status --verbose lists them, --forget drops them)`
              : null
          ]).join(', ')}`
        : null
    ])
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
 * musicman sync --hosts: pulls the other computers' changes and applies them here, then pushes this
 * computer's changes to the shared bucket; --init starts this computer, --status shows where each host
 * is, --dry-run shows what a pull would apply and counts what a push would send, changing nothing.
 * store, now, writeSong (the synchronous write of one song's assignments) and afterWrite (run with the
 * files a pull wrote) are for tests. Resolves to what the steps report.
 */
// one host sync at a time across processes (the daemon's, one run by hand, sync --push's pull): two
// would push the same batch, the later holding fewer entries, and write the same files
const hostsLock = () => {
  const { lockFile, takeLock } = require('../analyze/idle.js');
  return takeLock(lockFile(process.env, 'host-sync.lock'), 'sync --hosts');
};

const runHosts = async ({
  config,
  switches = {},
  openDb,
  version,
  store = configuredStore(config),
  now = new Date(),
  print = line => logger.info(line),
  writeSong = editWrite(config),
  afterWrite = afterEdit(config),
  importSongs,
  lock = hostsLock
}) => {
  const host = hostName(config);
  const dryRun = Boolean(switches.dryRun);
  // a status and a dry run read only
  const release = switches.status || dryRun ? _.noop : lock();
  let db;
  try {
    db = openDb(config);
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
      const status = {
        ...(await hostStatus({ db, store, host })),
        pulled: getMeta(db, pulledKey) || {},
        pending: countPending(db)
      };
      _.each(statusLines(status, now), line => print(line));
      if (switches.verbose) {
        _.each(pendingLines(listPending(db)), line => print(line));
      }
      return status;
    }
    if (switches.forget) {
      const forgotten = dryRun ? 0 : forgetPending(db, { all: Boolean(switches.all) });
      print(
        dryRun
          ? 'Dry run: --forget would drop the given up changes waiting here'
          : `Dropped ${count(forgotten, 'waiting change')}${switches.all ? '' : ' given up'}`
      );
      return { forgotten };
    }
    requireInit(db, host);
    const pulled = await pullChanges({
      db,
      store,
      config,
      host,
      writeSong,
      now,
      dryRun,
      ...(importSongs ? { importSongs } : {})
    });
    _.each(pullLines(pulled, dryRun), line => print(line));
    if (pulled.files.length > 0) {
      await afterWrite(pulled.files);
    }
    const result = await pushChanges({
      db,
      store,
      host,
      version,
      now,
      dryRun,
      baseDirectory: _.get(config, 'mpd.baseDirectory', '/')
    });
    print(
      result.entries === 0
        ? 'No changes to push'
        : `${dryRun ? 'Would push' : 'Pushed'} ${count(result.entries, 'change')} in ${count(result.batches, 'batch', 'batches')}${
            result.songs ? `, with ${count(result.songs, 'new song')}` : ''
          } to ${store.bucket}`
    );
    return { ...result, pulled };
  } finally {
    if (db) {
      db.close();
    }
    release();
  }
};

// whether a sync --hosts run did anything worth its report: pulled or pushed something, or failed to
const hostsDidSomething = result =>
  Boolean(
    result &&
    (result.entries > 0 ||
      _.get(result, 'pulled.read') > 0 ||
      _.get(result, 'pulled.applied') > 0 ||
      _.size(_.get(result, 'pulled.failed')) > 0 ||
      _.size(_.get(result, 'pulled.songs.received')) > 0 ||
      _.size(_.get(result, 'pulled.songs.failed')) > 0 ||
      _.size(_.get(result, 'pulled.plan.lost')) > 0)
  );

/**
 * The host pull before a Spotify push (sync --push), so a computer never writes Liked Songs and playlists
 * without the other computers' ratings: on a computer started for host sync it pulls and applies (only
 * shows, with dryRun) and resolves to the pull; on one not started it does nothing and resolves to null.
 * A failure rejects: sync --push then refuses unless --force.
 */
const pullFirst = async ({
  config,
  openDb,
  dryRun = false,
  store = null,
  now = new Date(),
  print = line => logger.info(line),
  writeSong = editWrite(config),
  afterWrite = afterEdit(config),
  lock = hostsLock
}) => {
  const host = hostName(config);
  const db = openDb(config);
  let pulled;
  let release = _.noop;
  try {
    if (!getMeta(db, initKey)) {
      return null;
    }
    if (!dryRun) {
      release = lock();
    }
    requireInit(db, host);
    pulled = await pullChanges({
      db,
      store: store || configuredStore(config),
      config,
      host,
      writeSong,
      now,
      dryRun
    });
    _.each(pullLines(pulled, dryRun), line => print(line));
    if (pulled.files.length > 0) {
      await afterWrite(pulled.files);
    }
    return pulled;
  } finally {
    db.close();
    release();
  }
};

module.exports = {
  configuredStore,
  editWrite,
  hostsDidSomething,
  pullFirst,
  pullLines,
  runHosts,
  statusLines
};
