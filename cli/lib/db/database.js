const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const migrations = require('./migrations.js');
const logger = require('../utils/logger.js');

const schemaOf = db => db.prepare('PRAGMA user_version').get().user_version;

// a time for file names: 20261103-153127 (UTC)
const stamp = date => date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/**
 * Applies the migrations newer than the stored schema version, each in its own transaction. before(version,
 * target) runs first when any are pending. Each step takes the write lock and reads the version again, so
 * of two processes migrating at once, the second skips what the first applied while it waited.
 */
const migrate = (db, steps = migrations, { before = () => {} } = {}) => {
  const version = schemaOf(db);
  if (version > steps.length) {
    throw new Error(
      `Database schema version ${version} is newer than this musicman supports (${steps.length})`
    );
  }
  if (version < steps.length) {
    before(version, steps.length);
  }
  steps.slice(version).forEach((sql, i) => {
    const step = version + i;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (schemaOf(db) === step) {
        db.exec(sql);
        db.exec(`PRAGMA user_version = ${step + 1}`);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  });
  return steps.length;
};

/**
 * Copies a database about to be migrated to <directory>/musicman-before-schema-<target>.sqlite (kept, not
 * counted in db.backupCount), since the backups on db.backupInterval can skip right over a migration. A copy
 * of that name stays: the new one gets the time as well, as when a restored database is migrated again.
 * A new database has nothing to save. Throws when the copy cannot be written, so nothing is migrated without it.
 */
const copyBeforeMigrating = (db, { directory, version, target, now = new Date() }) => {
  if (version === 0) {
    return null;
  }
  const name = `musicman-before-schema-${target}`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    const plain = path.join(directory, `${name}.sqlite`);
    const file = fs.existsSync(plain)
      ? path.join(directory, `${name}-${stamp(now)}.sqlite`)
      : plain;
    db.prepare('VACUUM INTO ?').run(file);
    logger.info(`Migrating the database from schema ${version} to ${target}, saved it to ${file}`);
    return file;
  } catch (err) {
    throw new Error(
      `Database not migrated to schema ${target}: could not save a copy to ${directory} first (${err.message})`,
      { cause: err }
    );
  }
};

/**
 * Opens (creating if needed) the library database at dbPath and applies migrations, after saving a copy to
 * backupDirectory (db.backupDirectory; .musicman next to the database without it).
 * WAL mode lets the notify daemon and the cli use the database at the same time.
 */
// whether this code runs from a git checkout (the repo worked on) rather than a published build
const inCheckout = directory => {
  for (let dir = path.resolve(directory); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      return true;
    }
    if (path.dirname(dir) === dir) {
      return false;
    }
  }
};

const inTemporary = (file, temporary) => {
  const real = target => {
    try {
      return fs.realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  };
  return real(file).startsWith(`${real(temporary)}${path.sep}`);
};

/**
 * Throws instead of migrating a database that has data, outside the temporary folder, from a git checkout:
 * that is the live database, and the installed build stops working on a schema newer than it knows.
 * MUSICMAN_MIGRATE=1 allows it.
 */
const guardMigration = ({ dbPath, version, target, codeDirectory, temporary, env }) => {
  if (
    version > 0 &&
    env.MUSICMAN_MIGRATE !== '1' &&
    inCheckout(codeDirectory) &&
    !inTemporary(dbPath, temporary)
  ) {
    throw new Error(
      `Not migrating ${dbPath} from schema ${version} to ${target} with the code of a git checkout: ` +
        'the installed musicman would stop working on it. Use the installed build, or set MUSICMAN_MIGRATE=1'
    );
  }
};

const openDatabase = (
  dbPath,
  { backupDirectory, codeDirectory = __dirname, temporary = os.tmpdir(), env = process.env } = {}
) => {
  const inMemory = dbPath === ':memory:';
  if (!inMemory) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    // first, so switching to WAL waits for other processes too
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, migrations, {
      before: (version, target) => {
        if (inMemory) {
          return;
        }
        guardMigration({ dbPath, version, target, codeDirectory, temporary, env });
        copyBeforeMigrating(db, {
          directory: backupDirectory || path.join(path.dirname(dbPath), '.musicman'),
          version,
          target
        });
      }
    });
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
};

// runs fn inside a transaction, rolling back if it throws; it waits its turn to write before fn reads,
// since a transaction that reads first fails at once when another process wrote meanwhile
const transaction = (db, fn) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

const getMeta = (db, key) => {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : null;
};

const setMeta = (db, key, value) =>
  db
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
    )
    .run(key, JSON.stringify(value));

module.exports = { getMeta, migrate, openDatabase, setMeta, stamp, transaction };
