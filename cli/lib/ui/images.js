const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { folderCover, pruneCovers } = require('../menu/cover.js');
const { embeddedCover, imageInfo } = require('../metadata/cover.js');
const logger = require('../utils/logger.js');
const { sendFile } = require('./http.js');

/**
 * The covers and artist pictures of the page. The originals are 300 KB each, too much for a page of a
 * thousand albums, so the lists get small copies made by ImageMagick and kept in a cache of their own (the
 * menu's cover cache is nearly full by itself). Without ImageMagick the original is sent.
 */

const thumbDirectory = (env = process.env) =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'musicman', 'thumbs');

// the sizes the page asks for, in pixels; another is refused, so the cache cannot be filled with any
const thumbSizes = [96, 320];
const cacheBytes = 300 * 1024 * 1024;
const atOnce = 4;
const convertTimeoutMs = 15000;

const mimeTypes = { jpeg: 'image/jpeg', png: 'image/png' };
const extensionTypes = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

/**
 * Makes a JPEG covering size x size from an image buffer. The format is named, never guessed: a file
 * ImageMagick takes for one of its scripting formats could read other files.
 */
const magickResize = (buffer, format, size, { command = 'magick' } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      command,
      [
        `${format}:-[0]`,
        '-auto-orient',
        '-thumbnail',
        `${size}x${size}^>`,
        '-background',
        '#22262e',
        '-flatten',
        '-quality',
        '82',
        'jpeg:-'
      ],
      { stdio: ['pipe', 'pipe', 'ignore'], timeout: convertTimeoutMs }
    );
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.once('error', reject);
    // ImageMagick may close its input before it has read all of it
    child.stdin.on('error', _.noop);
    child.once('close', code => {
      const made = Buffer.concat(chunks);
      if (code === 0 && made.length > 0) {
        resolve(made);
      } else {
        reject(new Error(`magick exited with ${code}`));
      }
    });
    child.stdin.end(buffer);
  });

// runs at most limit tasks at a time, the others wait their turn
const limited = limit => {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running < limit && waiting.length > 0) {
      running += 1;
      const { task, resolve, reject } = waiting.shift();
      task()
        .then(resolve, reject)
        .finally(() => {
          running -= 1;
          next();
        });
    }
  };
  return task =>
    new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject });
      next();
    });
};

// keeps the small copies under maxBytes, those unused longest removed first
const pruneThumbs = (directory = thumbDirectory(), { maxBytes = cacheBytes } = {}) => {
  try {
    return pruneCovers(directory, { maxBytes });
  } catch (err) {
    logger.warn(`Could not prune ${directory}: ${err.message}`);
    return null;
  }
};

const notFound = message => Object.assign(new Error(message), { status: 404 });

const imageService = ({ directory = thumbDirectory(), resize = magickResize } = {}) => {
  const inTurn = limited(atOnce);
  const making = new Map();
  let warned = false;

  // the small copy of the image load() gives ({ buffer, format }), made once; null when it cannot be made
  const thumbnail = (key, size, load) => {
    const file = path.join(directory, `${key}-${size}.jpg`);
    if (fs.existsSync(file)) {
      const now = new Date();
      // the prune removes those unused longest
      fs.utimes(file, now, now, _.noop);
      return Promise.resolve(file);
    }
    if (!making.has(file)) {
      making.set(
        file,
        inTurn(async () => {
          const { buffer, format } = load();
          const made = await resize(buffer, format, size);
          fs.mkdirSync(directory, { recursive: true });
          const temporary = `${file}.${process.pid}.tmp`;
          fs.writeFileSync(temporary, made);
          fs.renameSync(temporary, file);
          return file;
        })
          .catch(err => {
            if (err.status) {
              throw err;
            }
            if (!warned) {
              warned = true;
              logger.warn(`Sending full size images, no small copies: ${err.message}`);
            }
            return null;
          })
          .finally(() => making.delete(file))
      );
    }
    return making.get(file);
  };

  /**
   * Answers with the image of source, a song (its embedded cover, else its folder's) or a picture file;
   * small with a size. Its tag names the source file's state, so a browser asking again gets 304 until
   * the file changes.
   */
  const send = async (req, res, source, size, load) => {
    let stat;
    try {
      stat = fs.statSync(source);
    } catch {
      throw notFound('The file of this image is gone');
    }
    const key = crypto
      .createHash('sha1')
      .update(`${source}:${stat.mtimeMs}:${stat.size}`)
      .digest('hex');
    const headers = { ETag: `"${key}-${size || 'full'}"`, 'Cache-Control': 'private, no-cache' };
    if (req.headers['if-none-match'] === headers.ETag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const small = size ? await thumbnail(key, size, load) : null;
    if (small) {
      await sendFile(res, small, 200, { ...headers, 'Content-Type': 'image/jpeg' });
      return;
    }
    const { buffer, type } = load();
    res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Length': buffer.length });
    res.end(buffer);
  };

  const loadFile = file => () => {
    const buffer = fs.readFileSync(file);
    const type = extensionTypes[path.extname(file).toLowerCase()];
    if (!type) {
      throw notFound('Not a picture');
    }
    return { buffer, type, format: type.slice('image/'.length) };
  };

  const loadCover = file => () => {
    const image = embeddedCover(file);
    const info = image && imageInfo(image.imageBuffer);
    if (info) {
      return { buffer: image.imageBuffer, type: mimeTypes[info.type], format: info.type };
    }
    const beside = folderCover(file);
    if (!beside) {
      throw notFound('This song has no cover');
    }
    return loadFile(beside)();
  };

  return {
    cover: (req, res, file, size) => send(req, res, file, size, loadCover(file)),
    picture: (req, res, file, size) => send(req, res, file, size, loadFile(file))
  };
};

module.exports = { imageService, limited, magickResize, pruneThumbs, thumbDirectory, thumbSizes };
