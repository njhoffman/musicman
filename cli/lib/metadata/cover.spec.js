const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { testImage } = require('../../test/images.js');

const {
  coverDownloader,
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
} = require('./cover.js');

describe('Covers', () => {
  let dir;
  let config;
  const placeholder = testImage('the default image');
  const image = (buffer, description = '') => ({
    mime: 'image/jpeg',
    description,
    imageBuffer: buffer
  });
  const response = (buffer, ok = true) => ({
    ok,
    status: ok ? 200 : 404,
    headers: { get: () => 'image/png; charset=binary' },
    arrayBuffer: async () => buffer
  });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-cover-'));
    fs.writeFileSync(path.join(dir, 'default.jpg'), placeholder);
    config = { library: { defaultCover: path.join(dir, 'default.jpg') } };
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('should read the default cover, and have none when it is not set or missing', () => {
    expect(defaultCover(config)).to.include({ mime: 'image/jpeg' });
    expect(defaultCover(config).buffer.equals(placeholder)).to.equal(true);
    expect(defaultCover({})).to.equal(null);
    expect(defaultCover({ library: { defaultCover: path.join(dir, 'gone.jpg') } })).to.equal(null);
    expect(defaultCoverFrame(config)).to.deep.include({
      mime: 'image/jpeg',
      type: { id: 3, name: 'front cover' }
    });
    expect(defaultCoverFrame({})).to.equal(null);
  });

  it('should read the default cover again when the file changes', () => {
    const other = testImage('a new default image, longer');
    fs.writeFileSync(config.library.defaultCover, other);
    fs.utimesSync(config.library.defaultCover, new Date(), new Date(Date.now() + 5000));
    expect(defaultCover(config).buffer.equals(other)).to.equal(true);
  });

  it('should tell no cover, the default image, a Spotify cover, and artwork of its own', () => {
    expect(coverState(null, config)).to.equal('none');
    expect(coverState(image(placeholder), config)).to.equal('default');
    expect(coverState(image(testImage('x'), spotifyCoverDescription), config)).to.equal('spotify');
    expect(coverState(image(testImage('x')), config)).to.equal('own');
    // without a default cover, the placeholder is just artwork
    expect(coverState(image(placeholder), {})).to.equal('own');
    expect(['none', 'default', 'spotify', 'own'].filter(replaceable)).to.deep.equal([
      'none',
      'default'
    ]);
  });

  it('should read the embedded cover of a file, null without one or for an unreadable file', () => {
    const readTags = () => ({ image: image(placeholder) });
    expect(embeddedCover('a.mp3', { readTags }).imageBuffer.equals(placeholder)).to.equal(true);
    expect(embeddedCover('a.mp3', { readTags: () => ({}) })).to.equal(null);
    expect(
      embeddedCover('a.mp3', {
        readTags: () => {
          throw new Error('unreadable');
        }
      })
    ).to.equal(null);
  });

  it('should download a cover marked as from Spotify, each URL once, failures as null', async () => {
    const jpeg = testImage('a', { type: 'jpeg', width: 300, height: 300 });
    let signal = null;
    // the type is the image's own, whatever the server calls it
    const cover = await downloadCover('https://i/1', async (url, options) => {
      ({ signal } = options);
      return response(jpeg);
    });
    expect(cover).to.deep.include({ mime: 'image/jpeg', description: spotifyCoverDescription });
    expect(signal).to.be.an.instanceof(AbortSignal);
    let error = null;
    await downloadCover('https://i/2', async () => response(null, false)).catch(err => {
      error = err;
    });
    expect(error.message).to.equal('cover https://i/2: HTTP 404');
    // an error page with a 200 is not embedded as a cover
    error = await downloadCover('https://i/3', async () =>
      response(Buffer.from('<html>rate limited</html>'))
    ).catch(err => err);
    expect(error.message).to.equal('cover https://i/3: not a PNG or JPEG image');

    const calls = [];
    const download = coverDownloader(async url => {
      calls.push(url);
      return response(testImage(url), url !== 'https://i/bad');
    });
    expect((await download('https://i/1')).imageBuffer.equals(testImage('https://i/1'))).to.equal(
      true
    );
    await download('https://i/1');
    expect(await download('https://i/bad')).to.equal(null);
    expect(calls).to.deep.equal(['https://i/1', 'https://i/bad']);
  });

  it('should read the type and size of a PNG or JPEG, and nothing else', () => {
    expect(imageInfo(testImage('a', { width: 640, height: 480 }))).to.deep.equal({
      type: 'png',
      width: 640,
      height: 480
    });
    expect(imageInfo(testImage('a', { type: 'jpeg', width: 500, height: 400 }))).to.deep.equal({
      type: 'jpeg',
      width: 500,
      height: 400
    });
    // the broken covers in the library: a JPEG without its first byte
    expect(imageInfo(testImage('a', { type: 'jpeg' }).subarray(1))).to.equal(null);
    expect(imageInfo(Buffer.from('not an image at all, long enough'))).to.equal(null);
    expect(imageInfo(null)).to.equal(null);
    // a JPEG whose data starts before any size
    const noFrame = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda]), Buffer.alloc(30)]);
    expect(imageInfo(noFrame)).to.equal(null);
  });

  it('should tell a broken cover, which the Spotify cover replaces', () => {
    const broken = image(testImage('x', { type: 'jpeg' }).subarray(1));
    expect(coverState(broken, config)).to.equal('broken');
    expect(replaceable('broken')).to.equal(true);
    expect(replaceable('own')).to.equal(false);
  });

  it('should read the cover from the tag alone', () => {
    const file = path.join(dir, 'song.mp3');
    fs.writeFileSync(file, Buffer.alloc(100));
    const NodeId3 = require('node-id3');
    NodeId3.write({ title: 'T', image: { ...image(testImage('own')), type: { id: 3 } } }, file);
    expect(embeddedCover(file).imageBuffer.equals(testImage('own'))).to.equal(true);
    expect(readFileTags(path.join(dir, 'default.jpg'), {})).to.deep.equal({});
  });

  describe('largerCover', () => {
    const folder = () => path.join(dir, 'cover.jpg');
    const download = buffer => async () =>
      buffer
        ? { mime: 'image/jpeg', imageBuffer: buffer, description: spotifyCoverDescription }
        : null;

    it('should take the Spotify image when it has more pixels, else the folder cover', async () => {
      fs.writeFileSync(folder(), testImage('folder', { type: 'jpeg', width: 500, height: 500 }));
      const big = testImage('spotify', { type: 'jpeg', width: 640, height: 640 });
      const larger = await largerCover({ folder: folder(), url: 'https://i/1' }, download(big));
      expect(larger.imageBuffer.equals(big)).to.equal(true);
      expect(larger.description).to.equal(spotifyCoverDescription);
      const same = testImage('spotify', { type: 'jpeg', width: 500, height: 500 });
      const kept = await largerCover({ folder: folder(), url: 'https://i/1' }, download(same));
      expect(kept).to.deep.include({ mime: 'image/jpeg', description: '' });
      expect(kept.imageBuffer.equals(fs.readFileSync(folder()))).to.equal(true);
    });

    it('should take one only when it has more pixels than the cover it replaces', async () => {
      fs.writeFileSync(folder(), testImage('folder', { width: 500, height: 500 }));
      const spotify = testImage('spotify', { type: 'jpeg', width: 640, height: 640 });
      const both = { folder: folder(), url: 'https://i/1' };
      expect(await largerCover({ ...both, than: 640 * 640 }, download(spotify))).to.equal(null);
      expect(
        (await largerCover({ ...both, than: 600 * 600 }, download(spotify))).imageBuffer
      ).to.equal(spotify);
      expect(
        (await largerCover({ folder: folder(), than: 200 * 200 }, download(null))).mime
      ).to.equal('image/png');
    });

    it('should take whichever one is there and readable, or none', async () => {
      const big = testImage('spotify', { type: 'jpeg', width: 640, height: 640 });
      expect((await largerCover({ url: 'https://i/1' }, download(big))).imageBuffer).to.equal(big);
      fs.writeFileSync(folder(), testImage('folder'));
      const failing = async () => {
        throw new Error('offline');
      };
      expect((await largerCover({ folder: folder(), url: 'https://i/1' }, failing)).mime).to.equal(
        'image/png'
      );
      fs.writeFileSync(folder(), 'not an image');
      expect(await largerCover({ folder: folder() }, download(null))).to.equal(null);
      expect(await largerCover({}, download(big))).to.equal(null);
    });
  });
});
