/**
 * The width and height of a JPEG, PNG or WebP picture from its bytes, or null for anything else (or a
 * file cut short). Only the header is read: no image library is needed to tell a portrait from a background.
 */

const png = buffer =>
  buffer.length >= 24 && buffer.toString('ascii', 1, 4) === 'PNG'
    ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
    : null;

// the start-of-frame markers carry the size; the others (DHT C4, JPG C8, DAC CC) do not
const frameMarker = marker =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

const jpeg = buffer => {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return null;
  }
  let at = 2;
  while (at + 9 < buffer.length) {
    if (buffer[at] !== 0xff) {
      return null;
    }
    const marker = buffer[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (frameMarker(marker)) {
      return { width: buffer.readUInt16BE(at + 7), height: buffer.readUInt16BE(at + 5) };
    }
    at += 2 + buffer.readUInt16BE(at + 2);
  }
  return null;
};

const webp = buffer => {
  if (
    buffer.length < 30 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8 ') {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
};

const imageSize = buffer => {
  if (!Buffer.isBuffer(buffer)) {
    return null;
  }
  return png(buffer) || jpeg(buffer) || webp(buffer);
};

// a picture at least half again as wide as high is a background; anything squarer is a portrait
const kindOfSize = size => (size && size.width >= size.height * 1.5 ? 'background' : 'portrait');

module.exports = { imageSize, kindOfSize };
