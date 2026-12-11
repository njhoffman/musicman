const fs = require('fs');
const path = require('path');

let count = 0;

// hidden, and not an .mp3, so neither library scans nor MPD take it for a song
const tempName = file => {
  count += 1;
  return path.join(path.dirname(file), `.musicman-${process.pid}-${Date.now()}-${count}.tmp`);
};

const sameVersion = (a, b) => a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

const flush = file => {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
};

/**
 * Changes a file without ever leaving half of it: change(copy) writes a copy beside it, which then
 * replaces it in one step (a rename), so a kill, a full disk, or a power loss in between leaves the file
 * as it was. Returns what change returned, or the Error of a failed read or write; the file is untouched
 * after an Error, unless change marks it written, and when another program wrote the file meanwhile. A
 * symbolic link stays one; other hard links keep the old contents (sync --export links them again).
 */
const replaceFile = (file, change) => {
  const real = fs.realpathSync(file);
  const before = fs.statSync(real);
  let copy = null;
  try {
    // a rename would replace a read-only file
    fs.accessSync(real, fs.constants.W_OK);
    const name = tempName(real);
    copy = name;
    fs.copyFileSync(real, name, fs.constants.COPYFILE_EXCL);
    const result = change(name);
    if (result instanceof Error && !result.written) {
      return result;
    }
    flush(name);
    if (!sameVersion(before, fs.statSync(real))) {
      return new Error(`${file} was changed by another program meanwhile, nothing was written`);
    }
    fs.renameSync(name, real);
    copy = null;
    return result;
  } catch (err) {
    // failed system calls come back like node-id3's, anything else is a bug
    if (err.syscall) {
      return err;
    }
    throw err;
  } finally {
    if (copy) {
      fs.rmSync(copy, { force: true });
    }
  }
};

module.exports = { replaceFile };
