const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const {
  coverFor,
  folderCover,
  localCover,
  pruneCovers,
  pruneCoversDaily,
  remoteCover
} = require('./cover.js');
const { testImage } = require('../../test/images.js');

describe('Menu covers', () => {
  let directory;
  let cache;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-cover-'));
    cache = path.join(directory, 'cache');
    fs.writeFileSync(path.join(directory, 'song.mp3'), 'mp3');
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const song = () => path.join(directory, 'song.mp3');

  it('should save the embedded picture once per file version', () => {
    let reads = 0;
    const readTags = () => {
      reads += 1;
      return { image: { mime: 'image/png', imageBuffer: testImage('png') } };
    };
    const first = localCover(song(), cache, { readTags });
    expect(path.extname(first)).to.equal('.png');
    expect(fs.readFileSync(first).equals(testImage('png'))).to.equal(true);
    expect(localCover(song(), cache, { readTags })).to.equal(first);
    expect(reads).to.equal(1);
  });

  it('should keep one copy of a picture however often its file changes', () => {
    const readTags = () => ({
      image: { mime: 'image/jpeg', imageBuffer: testImage('same', { type: 'jpeg' }) }
    });
    const first = localCover(song(), cache, { readTags });
    // a tag write: a new modification time
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(song(), later, later);
    expect(localCover(song(), cache, { readTags })).to.equal(first);
    const files = fs.readdirSync(cache);
    expect(files.filter(name => name.startsWith('img-'))).to.have.length(1);
    expect(files).to.have.length(3);
  });

  it('should prune the images used longest ago past the size, and their links', () => {
    fs.mkdirSync(cache, { recursive: true });
    const put = (name, bytes, ageDays) => {
      const file = path.join(cache, name);
      fs.writeFileSync(file, Buffer.alloc(bytes));
      const at = new Date(Date.now() - ageDays * 86400000);
      fs.utimesSync(file, at, at);
    };
    put('img-old.jpg', 600, 10);
    put('img-new.jpg', 600, 1);
    put('spotifyid.jpg', 300, 5);
    fs.symlinkSync('img-old.jpg', path.join(cache, 'k1.jpg'));
    fs.symlinkSync('img-new.jpg', path.join(cache, 'k2.jpg'));
    expect(pruneCovers(cache, { maxBytes: 1000 })).to.deep.equal({ removed: 1, freed: 600 });
    expect(fs.readdirSync(cache).sort()).to.deep.equal(['img-new.jpg', 'k2.jpg', 'spotifyid.jpg']);
    // once a day
    expect(pruneCoversDaily(cache, { maxBytes: 0 })).to.deep.equal({ removed: 2, freed: 900 });
    expect(pruneCoversDaily(cache, { maxBytes: 0 })).to.equal(null);
  });

  it('should pass over a broken embedded picture, also one saved before, for the folder cover', () => {
    fs.writeFileSync(path.join(directory, 'cover.jpg'), testImage('folder', { type: 'jpeg' }));
    // a JPEG that lost its first byte, labeled a PNG
    const broken = testImage('lost', { type: 'jpeg' }).subarray(1);
    const readTags = () => ({ image: { mime: 'image/png', imageBuffer: broken } });
    expect(localCover(song(), cache, { readTags })).to.equal(path.join(directory, 'cover.jpg'));
    expect(fs.existsSync(cache) ? fs.readdirSync(cache) : []).to.deep.equal([]);
    // saved by a version that did not check
    const key = require('crypto')
      .createHash('sha1')
      .update(`${song()}:${fs.statSync(song()).mtimeMs}`)
      .digest('hex');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, `${key}.png`), broken);
    expect(localCover(song(), cache, { readTags })).to.equal(path.join(directory, 'cover.jpg'));
    expect(fs.readdirSync(cache)).to.deep.equal([]);
  });

  it('should fall back to a cover image in the song folder, matched case-insensitively', () => {
    fs.writeFileSync(path.join(directory, 'Folder.JPG'), 'jpg');
    fs.writeFileSync(path.join(directory, 'cover.png'), 'png');
    expect(folderCover(song())).to.equal(path.join(directory, 'cover.png'));
    expect(localCover(song(), cache, { readTags: () => ({}) })).to.equal(
      path.join(directory, 'cover.png')
    );
    expect(localCover(path.join(directory, 'missing.mp3'), cache)).to.equal(null);
  });

  it('should download a Spotify cover once, and give up quietly when it cannot', async () => {
    const urls = [];
    const fetchImpl = async url => {
      urls.push(url);
      return { ok: true, arrayBuffer: async () => Buffer.from('jpg') };
    };
    const url = 'https://i.scdn.co/image/ab67616d0000b273';
    const file = await remoteCover(url, cache, { fetchImpl });
    expect(fs.readFileSync(file, 'utf8')).to.equal('jpg');
    expect(await remoteCover(url, cache, { fetchImpl })).to.equal(file);
    expect(urls).to.have.length(1);
    const failing = async () => {
      throw new Error('offline');
    };
    expect(
      await remoteCover('https://i.scdn.co/image/other', cache, { fetchImpl: failing })
    ).to.equal(null);
    expect(await remoteCover('https://example.com/x.jpg', cache, { fetchImpl })).to.equal(null);
  });

  it('should prefer the local file of a song over the Spotify cover', async () => {
    fs.writeFileSync(path.join(directory, 'cover.jpg'), 'jpg');
    const fetchImpl = async () => expect.fail('should not download');
    const track = { artUrl: 'https://i.scdn.co/image/abc' };
    expect(
      await coverFor(track, { file: song(), directory: cache, fetchImpl, readTags: () => ({}) })
    ).to.equal(path.join(directory, 'cover.jpg'));
    expect(await coverFor(null)).to.equal(null);
  });
});
