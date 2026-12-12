const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { run: artistCommand } = require('./artists.js');

const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

// a JPEG header of that size (imageSize reads no further)
const jpegOf = (width, height) => {
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof]);
};

describe('artists command', () => {
  let dir;
  let file;
  let config;
  let asked;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-artist-'));
    file = path.join(dir, 'library.sqlite');
    config = {
      mpd: { baseDirectory: path.join(dir, 'music') },
      db: { path: file },
      artistPictures: { directory: path.join(dir, 'pictures') }
    };
    const db = openDatabase(file);
    let id = 0;
    const add = (song, tags) => {
      id += 1;
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(id, song);
      Object.entries(tags).forEach(([frame, value]) =>
        db
          .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
          .run(id, frame, value)
      );
    };
    add('Rated/Rock/Artists/Radiohead/album/1997 - OK Computer/01.mp3', {
      TPE1: 'Radiohead',
      'TXXX.MusicBrainz Artist Id': radiohead
    });
    add('Rated/Rock/Singles/Air - Playground Love.mp3', { TPE1: 'Air' });
    db.close();
    asked = [];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const sources = {
    theAudioDb: async ({ name }) => {
      asked.push(name);
      return [
        {
          kind: 'portrait',
          source: 'theaudiodb',
          origin: `https://r2/${name}`,
          url: `https://r2/${name}`
        }
      ];
    }
  };
  const fetchImpl = async () => {
    const data = jpegOf(700, 700);
    return {
      ok: true,
      headers: { get: () => 'image/jpeg' },
      arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.length)
    };
  };
  const output = () => {
    const written = [];
    return { written, write: text => written.push(text) };
  };
  const run = (terms, switches = {}, more = {}) =>
    artistCommand({
      options: { terms, switches },
      config,
      env: {},
      open: () => openDatabase(file),
      client: null,
      sources,
      search: async () => null,
      fetchImpl,
      now: () => new Date('2026-12-12T12:00:00Z'),
      ...more
    });

  it('should say how many library artists were looked up, without a word', async () => {
    expect(await run([])).to.deep.equal({ artists: 2, checked: 0, pictures: 0 });
  });

  it("should look an artist's pictures up once, then answer from what is kept", async () => {
    const out = output();
    await run(['pictures', 'radiohead'], { format: 'json' }, { out });
    await run(['pictures', 'Radiohead'], { format: 'json' }, { out });
    expect(asked).to.deep.equal(['Radiohead']);
    const answer = JSON.parse(out.written[1]);
    expect(answer.artist).to.include({ name: 'Radiohead', mbid: radiohead, status: 'found' });
    expect(answer.pictures).to.have.length(1);
    expect(answer.pictures[0]).to.include({ kind: 'portrait', source: 'theaudiodb', width: 700 });
    expect(fs.existsSync(answer.pictures[0].file)).to.equal(true);
    await run(['pictures', 'Radiohead'], { refresh: true }, { out: output() });
    expect(asked).to.deep.equal(['Radiohead', 'Radiohead']);
  });

  it('should refuse an artist neither the library nor Spotify knows', async () => {
    let error;
    await run(['pictures', 'Nobody']).catch(err => {
      error = err;
    });
    expect(error.message).to.equal("No artist 'Nobody' in the library or on Spotify");
  });

  it('should fetch the library artists not looked up yet, as many as --limit says', async () => {
    expect(await run(['fetch'], { dryRun: true })).to.deep.equal({ todo: 2 });
    expect(asked).to.deep.equal([]);
    // by name: Air first, which has no MusicBrainz id, so TheAudioDB is not asked, and no folder of its own
    expect(await run(['fetch'], { limit: '1' })).to.include({ none: 1, left: 1 });
    expect(await run(['fetch'])).to.include({ found: 1, left: 0 });
    expect(asked).to.deep.equal(['Radiohead']);
    expect(await run(['fetch'], { dryRun: true })).to.deep.equal({ todo: 0 });
  });

  it('should ban and unban pictures by number, and refuse what is not one', async () => {
    await run(['pictures', 'Radiohead'], {}, { out: output() });
    expect(await run(['ban', '1'])).to.deep.equal({ done: [1] });
    const out = output();
    await run(['pictures', 'Radiohead'], { format: 'json' }, { out });
    expect(JSON.parse(out.written[0]).pictures).to.deep.equal([]);
    expect(await run(['unban', '1'])).to.deep.equal({ done: [1] });
    const errors = [];
    await run(['ban', 'one']).catch(err => errors.push(err.message));
    await run(['ban', '7']).catch(err => errors.push(err.message));
    expect(errors).to.deep.equal([
      "takes the numbers of pictures (musicman artists pictures ARTIST), not 'one'",
      'No picture 7'
    ]);
  });

  it('should add files of your own, a background by their shape or by --kind', async () => {
    const wide = path.join(dir, 'wide.jpg');
    const square = path.join(dir, 'square.jpg');
    fs.writeFileSync(wide, jpegOf(1920, 1080));
    fs.writeFileSync(square, jpegOf(500, 500));
    expect((await run(['add', 'Air', wide], { dryRun: true })).added).to.have.length(1);
    expect(fs.existsSync(config.artistPictures.directory)).to.equal(false);
    await run(['add', 'Air', wide]);
    await run(['add', 'Air', square], { kind: 'background' });
    const out = output();
    await run(['pictures', 'Air'], { format: 'json' }, { out });
    const { pictures } = JSON.parse(out.written[0]);
    expect(pictures.map(({ kind, source, width }) => [kind, source, width])).to.deep.equal([
      ['background', 'manual', 1920],
      ['background', 'manual', 500]
    ]);
  });

  it('should refuse an unknown word, a --kind it does not know, and a file that is no picture', async () => {
    const notes = path.join(dir, 'notes.txt');
    fs.writeFileSync(notes, 'hello');
    const errors = [];
    await run(['photos']).catch(err => errors.push(err.message));
    await run(['add', 'Air', notes], { kind: 'banner' }).catch(err => errors.push(err.message));
    await run(['add', 'Air', notes]).catch(err => errors.push(err.message));
    expect(errors).to.deep.equal([
      "musicman artists takes pictures, fetch, ban, unban, add, not 'photos'",
      "--kind takes portrait or background, not 'banner'",
      `${notes} is not a JPEG, PNG or WebP picture`
    ]);
  });
});
