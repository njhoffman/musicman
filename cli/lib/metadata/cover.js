const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const NodeId3 = require('node-id3');

const { readTagBuffer } = require('./tagBuffer.js');

/**
 * Embedded covers (APIC front cover frames) of songs: the default image singles carry until they are
 * identified on Spotify (library.defaultCover), and the Spotify album cover they get once they are.
 * A cover musicman embedded from Spotify is marked by its description, so taking a match back can put
 * the default image back without touching artwork the file came with.
 */

// the description of a cover embedded from Spotify
const spotifyCoverDescription = 'Spotify album cover';

const sha1 = buffer => crypto.createHash('sha1').update(buffer).digest('hex');

const mimeOf = file => (/\.png$/i.test(file) ? 'image/png' : 'image/jpeg');

// JPEG start of frame markers (baseline, progressive, ...), which hold the image size
const startOfFrame = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
]);

/**
 * What an image buffer is: { type: 'jpeg' | 'png', width, height }, from its signature and its size
 * (a PNG's IHDR, a JPEG's start of frame); null when it is neither, or its size cannot be found, as for
 * an embedded cover that lost its first byte.
 */
const imageInfo = buffer => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) {
    return null;
  }
  if (buffer.readUInt32BE(0) === 0x89504e47 && buffer.toString('latin1', 12, 16) === 'IHDR') {
    return { type: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return null;
  }
  let at = 2;
  while (at + 9 <= buffer.length) {
    if (buffer[at] !== 0xff) {
      return null;
    }
    const marker = buffer[at + 1];
    if (marker === 0xff) {
      at += 1;
    } else if (startOfFrame.has(marker)) {
      return {
        type: 'jpeg',
        width: buffer.readUInt16BE(at + 7),
        height: buffer.readUInt16BE(at + 5)
      };
    } else if (marker === 0xd9 || marker === 0xda) {
      return null;
    } else {
      at += 2 + buffer.readUInt16BE(at + 2);
    }
  }
  return null;
};

// the default image, read again only when the file changes
let cached = null;

/**
 * The default cover of library.defaultCover: { file, mime, buffer, hash }, or null when it is not set
 * or the file is missing.
 */
const defaultCover = config => {
  const file = _.get(config, 'library.defaultCover');
  if (!file) {
    return null;
  }
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (!cached || cached.file !== file || cached.mtimeMs !== stat.mtimeMs) {
    const buffer = fs.readFileSync(file);
    cached = { file, mtimeMs: stat.mtimeMs, mime: mimeOf(file), buffer, hash: sha1(buffer) };
  }
  return _.omit(cached, 'mtimeMs');
};

// an APIC front cover frame, as node-id3 reads and writes it
const coverFrame = ({ mime, buffer, description = '' }) => ({
  mime,
  type: { id: 3, name: 'front cover' },
  description,
  imageBuffer: buffer
});

// the default cover as an APIC frame, null without one
const defaultCoverFrame = config => {
  const cover = defaultCover(config);
  return cover ? coverFrame(cover) : null;
};

// node-id3's tags of a file read from its ID3 tag alone (readTagBuffer), not the whole mp3
const readFileTags = (file, options) => {
  const tag = readTagBuffer(file);
  return tag ? NodeId3.read(tag, options) : {};
};

// the embedded cover of a file (node-id3's image), null when it has none or cannot be read
const embeddedCover = (file, { readTags = readFileTags } = {}) => {
  try {
    const image = _.get(readTags(file, { include: ['APIC'] }), 'image');
    return image && image.imageBuffer && image.imageBuffer.length ? image : null;
  } catch {
    return null;
  }
};

/**
 * What a cover (node-id3's image, or null) is: none, broken (not an image any program shows, imageInfo),
 * default (the image of library.defaultCover), spotify (embedded from Spotify by musicman), or own
 * (artwork the file came with).
 */
const coverState = (image, config) => {
  if (!image) {
    return 'none';
  }
  if (!imageInfo(image.imageBuffer)) {
    return 'broken';
  }
  const cover = defaultCover(config);
  if (cover && sha1(image.imageBuffer) === cover.hash) {
    return 'default';
  }
  return image.description === spotifyCoverDescription ? 'spotify' : 'own';
};

// whether a cover is only a placeholder (or a broken image) that the Spotify album cover replaces
const replaceable = state => state === 'none' || state === 'default' || state === 'broken';

// a cover server that does not answer gives up the download, not the run
const coverTimeoutMs = 30000;

/**
 * Downloads an image URL as an APIC front cover frame marked as embedded from Spotify. Throws on an
 * HTTP error, a server that does not answer within timeoutMs, and a body that is not a PNG or JPEG
 * (imageInfo): an error page saved as a cover is what check reports as broken.
 */
const downloadCover = async (url, fetchImpl = fetch, { timeoutMs = coverTimeoutMs } = {}) => {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    throw new Error(`cover ${url}: HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const info = imageInfo(buffer);
  if (!info) {
    throw new Error(`cover ${url}: not a PNG or JPEG image`);
  }
  return coverFrame({ mime: `image/${info.type}`, buffer, description: spotifyCoverDescription });
};

// downloads each URL once, failures resolve to null so a missing cover never stops a run
const coverDownloader = (fetchImpl = fetch) => {
  const images = new Map();
  return url => {
    if (!images.has(url)) {
      images.set(
        url,
        downloadCover(url, fetchImpl).catch(() => null)
      );
    }
    return images.get(url);
  };
};

/**
 * The cover that replaces a broken one: the folder's cover image (folder, a path) or the Spotify album
 * image (url, downloaded with download(url) to an APIC frame), whichever has more pixels, the folder's
 * when they are the same size or the download fails. Resolves to an APIC frame, or null when neither is
 * a readable image, or neither has more pixels than than (the area of the cover it would replace).
 */
const largerCover = async ({ folder = null, url = null, than = 0 }, download) => {
  let local = null;
  if (folder) {
    try {
      const buffer = fs.readFileSync(folder);
      const info = imageInfo(buffer);
      local = info ? { info, frame: coverFrame({ mime: `image/${info.type}`, buffer }) } : null;
    } catch {
      local = null;
    }
  }
  let remote = null;
  if (url) {
    const frame = await Promise.resolve()
      .then(() => download(url))
      .catch(() => null);
    const info = frame ? imageInfo(frame.imageBuffer) : null;
    remote = info ? { info, frame } : null;
  }
  const area = cover => (cover ? cover.info.width * cover.info.height : 0);
  const best = area(remote) > area(local) ? remote : local;
  return best && area(best) > than ? best.frame : null;
};

module.exports = {
  coverDownloader,
  coverFrame,
  coverState,
  defaultCover,
  defaultCoverFrame,
  downloadCover,
  embeddedCover,
  imageInfo,
  largerCover,
  readFileTags,
  replaceable,
  spotifyCoverDescription
};
