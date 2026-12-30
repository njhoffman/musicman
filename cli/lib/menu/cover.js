const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { imageInfo, readFileTags } = require('../metadata/cover.js');

// covers shown by the menu default to $XDG_CACHE_HOME/musicman/covers
const coverDirectory = (env = process.env) =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'musicman', 'covers');

// image files next to a song that hold its album cover, best first
const folderCovers = ['cover', 'folder', 'front', 'album'];
const imageExtensions = ['.jpg', '.jpeg', '.png'];

const extensionOf = mime => (/png/i.test(mime || '') ? '.png' : '.jpg');

// the album cover in the song's folder, matched case-insensitively
const folderCover = file => {
  let names;
  try {
    names = fs.readdirSync(path.dirname(file));
  } catch {
    return null;
  }
  const images = _.filter(names, name =>
    imageExtensions.includes(path.extname(name).toLowerCase())
  );
  const best = _.minBy(
    _.filter(images, name =>
      folderCovers.includes(path.basename(name, path.extname(name)).toLowerCase())
    ),
    name => folderCovers.indexOf(path.basename(name, path.extname(name)).toLowerCase())
  );
  return best ? path.join(path.dirname(file), best) : null;
};

// whether a saved image starts like one (imageInfo reads its first 64 KiB: a JPEG's size may come late)
const readableImage = file => {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(65536);
      const read = fs.readSync(fd, head, 0, head.length, 0);
      return Boolean(imageInfo(head.subarray(0, read)));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
};

const sha1 = text => crypto.createHash('sha1').update(text).digest('hex');

// the image a cache entry names: a link's target (in the same directory), else the entry itself (saved
// before images were kept by their bytes)
const imageOf = entry => {
  try {
    return fs.lstatSync(entry).isSymbolicLink()
      ? path.join(path.dirname(entry), fs.readlinkSync(entry))
      : entry;
  } catch {
    return entry;
  }
};

// a cover used now: the prune keeps the images used last
const touch = file => {
  const now = new Date();
  try {
    fs.utimesSync(file, now, now);
  } catch {
    // a cache that cannot be touched is still read
  }
};

/**
 * The cover of a local song as an image file: its embedded picture (APIC), else an image in its folder
 * (cover.jpg, folder.jpg, ...), else null. An embedded picture is saved once by its bytes
 * (img-<sha1>.jpg), and a link named for the file and its modification time finds it without reading the
 * tags again: a tag write makes another link, not another copy. A broken embedded picture (not an image,
 * imageInfo) is passed over for the folder's, as is one saved before that was checked.
 */
const localCover = (file, directory, { readTags = readFileTags } = {}) => {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  const key = sha1(`${file}:${stat.mtimeMs}`);
  const cached = _.find(imageExtensions, ext =>
    fs.existsSync(path.join(directory, `${key}${ext}`))
  );
  if (cached) {
    const saved = imageOf(path.join(directory, `${key}${cached}`));
    if (readableImage(saved)) {
      touch(saved);
      return saved;
    }
    fs.rmSync(path.join(directory, `${key}${cached}`), { force: true });
    return folderCover(file);
  }
  let image;
  try {
    image = _.get(readTags(file, { include: ['APIC'] }), 'image');
  } catch {
    image = null;
  }
  if (image && image.imageBuffer && imageInfo(image.imageBuffer)) {
    fs.mkdirSync(directory, { recursive: true });
    const ext = extensionOf(image.mime);
    const name = `img-${sha1(image.imageBuffer)}${ext}`;
    const saved = path.join(directory, name);
    if (fs.existsSync(saved)) {
      touch(saved);
    } else {
      fs.writeFileSync(saved, image.imageBuffer);
    }
    const link = path.join(directory, `${key}${ext}`);
    fs.rmSync(link, { force: true });
    fs.symlinkSync(name, link);
    return saved;
  }
  return folderCover(file);
};

/**
 * The cover at a Spotify image URL (https://i.scdn.co/image/<id>), downloaded once to directory.
 * Resolves to null when it cannot be downloaded, a missing cover never stops the menu.
 */
const remoteCover = async (url, directory, { fetchImpl = fetch } = {}) => {
  const name = /\/image\/([A-Za-z0-9]+)$/.exec(url || '');
  if (!name) {
    return null;
  }
  const file = path.join(directory, `${name[1]}.jpg`);
  if (fs.existsSync(file)) {
    return file;
  }
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) {
      return null;
    }
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return file;
  } catch {
    return null;
  }
};

// the cover of a playing track: the local file's for MPD and linked Spotify tracks, Spotify's otherwise
const coverFor = async (
  track,
  { file, directory = coverDirectory(), fetchImpl, readTags } = {}
) => {
  if (!track) {
    return null;
  }
  const local = file || track.file;
  const fromFile = local ? localCover(local, directory, { readTags }) : null;
  return fromFile || (track.artUrl ? remoteCover(track.artUrl, directory, { fetchImpl }) : null);
};

const defaultCoverBytes = 300 * 1024 * 1024;
const pruneStamp = '.pruned';

/**
 * Keeps the cover cache under maxBytes: the images used longest ago (their modification time, which a use
 * moves) are removed until the rest fit, then the links whose image went. Resolves to { removed, freed }.
 */
const pruneCovers = (directory = coverDirectory(), { maxBytes = defaultCoverBytes } = {}) => {
  if (!fs.existsSync(directory)) {
    return { removed: 0, freed: 0 };
  }
  const entries = _.compact(
    _.map(fs.readdirSync(directory), name => {
      const file = path.join(directory, name);
      try {
        return { file, stat: fs.lstatSync(file) };
      } catch {
        return null;
      }
    })
  );
  const images = _.sortBy(
    _.filter(entries, ({ file, stat }) => stat.isFile() && path.basename(file) !== pruneStamp),
    ({ stat }) => stat.mtimeMs
  );
  let total = _.sumBy(images, ({ stat }) => stat.size);
  let removed = 0;
  let freed = 0;
  for (const { file, stat } of images) {
    if (total <= maxBytes) {
      break;
    }
    fs.rmSync(file, { force: true });
    total -= stat.size;
    freed += stat.size;
    removed += 1;
  }
  _.each(
    _.filter(entries, ({ stat }) => stat.isSymbolicLink()),
    ({ file }) => {
      if (!fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
      }
    }
  );
  return { removed, freed };
};

/** pruneCovers at most once a day (the notify daemon asks every hour): null when it was not due. */
const pruneCoversDaily = (directory = coverDirectory(), options = {}, now = Date.now()) => {
  const stamp = path.join(directory, pruneStamp);
  const last = fs.existsSync(stamp) ? fs.statSync(stamp).mtimeMs : 0;
  if (now - last < 24 * 60 * 60 * 1000) {
    return null;
  }
  const result = pruneCovers(directory, options);
  if (fs.existsSync(directory)) {
    fs.writeFileSync(stamp, '');
  }
  return result;
};

module.exports = {
  coverDirectory,
  coverFor,
  folderCover,
  localCover,
  pruneCovers,
  pruneCoversDaily,
  remoteCover
};
