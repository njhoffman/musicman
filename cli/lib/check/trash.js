const _ = require('lodash');
const fs = require('fs');
const path = require('path');

/**
 * The trash: the copies check --fix took out of the library, in <db.backupDirectory>/trash/<run id>/ (the
 * library's .musicman folder without a backupDirectory). A run's folder can be restored with undo while
 * the run is in the history; once the history drops the run, nothing finds it again.
 */
const trashDirectory = config =>
  path.join(
    _.get(config, 'db.backupDirectory') ||
      path.join(path.resolve(_.get(config, 'mpd.baseDirectory', '.')), '.musicman'),
    'trash'
  );

// a run id: 20261229-202326-check
const isRunName = name => /^\d{8}-\d{6}-[\w-]+$/.test(name);

const sizeOf = file => {
  const stat = fs.lstatSync(file);
  return stat.isDirectory()
    ? _.sumBy(fs.readdirSync(file), name => sizeOf(path.join(file, name)))
    : stat.size;
};

/**
 * The folders in the trash: [{ name, path, bytes, gone }], gone when it is named for a run the history no
 * longer holds (and that is not running), so that undo cannot restore it.
 */
const trashFolders = (config, db, { running = [] } = {}) => {
  const directory = trashDirectory(config);
  if (!fs.existsSync(directory)) {
    return [];
  }
  const known = new Set(_.map(db.prepare('SELECT id FROM history_runs').all(), 'id'));
  return _.map(fs.readdirSync(directory).sort(), name => {
    const folder = path.join(directory, name);
    return {
      name,
      path: folder,
      bytes: sizeOf(folder),
      gone: isRunName(name) && !known.has(name) && !running.includes(name)
    };
  });
};

// removes the trash folders of runs: what the history prunes with them
const removeRunTrash = (directory, ids) =>
  _.filter(ids, id => {
    const folder = path.join(directory, id);
    if (!isRunName(id) || !fs.existsSync(folder)) {
      return false;
    }
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
  });

module.exports = { isRunName, removeRunTrash, trashDirectory, trashFolders };
