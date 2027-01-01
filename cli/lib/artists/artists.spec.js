const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { lookUpArtist, resolveArtist, spotifyIdOf } = require('./fetch.js');
const { imageSize, kindOfSize } = require('./imageSize.js');
const { firstName, libraryArtists } = require('./library.js');
const {
  fanartKeys,
  fanartTv,
  musicBrainzBySpotify,
  ownFiles,
  spotifyPhoto,
  theAudioDb
} = require('./sources.js');
const {
  artistsToCheck,
  findArtist,
  mergeArtist,
  picturesOf,
  pruneFiles,
  saveArtist,
  savePicture,
  setBanned,
  setMbid
} = require('./store.js');

const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const coldplay = 'cc197bad-dc9c-440d-a5b5-d52ba2e14234';
const radioheadSpotify = '4Z8W4fKeB5YxbusRsdQVPb';
const coldplaySpotify = '4gzpq5DPGxSnKTe4SA8HAU';

// the smallest pictures each format allows the header of
const pngOf = (width, height) => {
  const data = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write('IHDR', 12, 'ascii');
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
};
const jpegOf = (width, height) => {
  // SOI, an APP0 segment of 16 bytes, then SOF0 with height and width
  const app0 = Buffer.alloc(18);
  app0.writeUInt16BE(0xffe0, 0);
  app0.writeUInt16BE(16, 2);
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
};
const webpOf = (width, height) => {
  const data = Buffer.alloc(30);
  data.write('RIFF', 0, 'ascii');
  data.write('WEBP', 8, 'ascii');
  data.write('VP8X', 12, 'ascii');
  data.writeUIntLE(width - 1, 24, 3);
  data.writeUIntLE(height - 1, 27, 3);
  return data;
};

describe('artist pictures', () => {
  let db;
  let dir;
  beforeEach(() => {
    db = openDatabase(':memory:');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-artists-'));
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let songId = 0;
  const addSong = (file, tags) => {
    songId += 1;
    db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(songId, file);
    Object.entries(tags).forEach(([frame, value]) =>
      db
        .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
        .run(songId, frame, value)
    );
  };

  describe('imageSize', () => {
    it('should read the size of a PNG, a JPEG and a WebP picture', () => {
      expect(imageSize(pngOf(1920, 1080))).to.deep.equal({ width: 1920, height: 1080 });
      expect(imageSize(jpegOf(700, 700))).to.deep.equal({ width: 700, height: 700 });
      expect(imageSize(webpOf(1280, 720))).to.deep.equal({ width: 1280, height: 720 });
    });

    it('should give null for anything else, or a picture cut short', () => {
      expect(imageSize(Buffer.from('<html>'))).to.equal(null);
      expect(imageSize(jpegOf(700, 700).subarray(0, 12))).to.equal(null);
      expect(imageSize('not a buffer')).to.equal(null);
    });

    it('should call a picture half again as wide as high a background', () => {
      expect(kindOfSize({ width: 1280, height: 720 })).to.equal('background');
      expect(kindOfSize({ width: 800, height: 600 })).to.equal('portrait');
      expect(kindOfSize(null)).to.equal('portrait');
    });
  });

  describe('libraryArtists', () => {
    it('should group songs by any id they share, and count the main artist of a collaboration', () => {
      addSong('Rated/Rock/Artists/Radiohead/album/1997 - OK Computer/01.mp3', {
        TPE1: 'Radiohead',
        'TXXX.MusicBrainz Artist Id': radiohead
      });
      addSong('Rated/Rock/Singles/Radiohead - Creep.mp3', {
        TPE1: 'Radiohead feat. Someone',
        'TXXX.MusicBrainz Artist Id': radiohead,
        'TXXX.sp_artist_id': `${radioheadSpotify}/05RZIdfz59ZW2FvFuwnmNK`
      });
      addSong('Rated/Rock/Singles/Radiohead - Nude.mp3', {
        TPE1: 'Radiohead',
        'TXXX.sp_artist_id': radioheadSpotify
      });
      addSong('Unrated/_Singles/Earth, Wind & Fire - September.mp3', {
        TPE1: 'Earth, Wind & Fire'
      });
      addSong('Unrated/_Singles/untitled.mp3', { 'TXXX.sp_artist': 'Air, Beck' });
      expect(libraryArtists(db)).to.deep.equal([
        { name: 'Air', mbid: null, spotifyId: null, songs: 1, folders: [] },
        { name: 'Earth, Wind & Fire', mbid: null, spotifyId: null, songs: 1, folders: [] },
        {
          name: 'Radiohead',
          mbid: radiohead,
          spotifyId: radioheadSpotify,
          songs: 3,
          folders: ['Rated/Rock/Artists/Radiohead']
        }
      ]);
    });

    it('should keep the first artist of a name, not split on commas or "&"', () => {
      expect(firstName('20syl feat. Oddisee')).to.equal('20syl');
      expect(firstName('Simon & Garfunkel')).to.equal('Simon & Garfunkel');
      expect(firstName('AC/DC / Someone')).to.equal('AC');
    });
  });

  describe('store', () => {
    it('should find an artist by its ids, else by a name no other id contradicts', () => {
      const row = saveArtist(db, { name: 'Radiohead', mbid: radiohead, inLibrary: true });
      expect(findArtist(db, { mbid: radiohead }).id).to.equal(row.id);
      expect(findArtist(db, { name: 'radiohead!' }).id).to.equal(row.id);
      expect(findArtist(db, { name: 'Radiohead', mbid: coldplay })).to.equal(null);
      expect(findArtist(db, { name: 'Blur' })).to.equal(null);
    });

    it('should write nothing for an artist saved before with nothing new', () => {
      const first = saveArtist(db, { name: 'Air', mbid: 'm-air', inLibrary: true });
      const changes = () => db.prepare('SELECT total_changes() AS n').get().n;
      const before = changes();
      expect(saveArtist(db, { name: 'Air', mbid: 'm-air', inLibrary: true })).to.deep.equal(first);
      expect(saveArtist(db, { name: 'Air', mbid: 'm-air' })).to.deep.equal(first);
      expect(changes()).to.equal(before);
      expect(saveArtist(db, { name: 'Air', mbid: 'm-air', spotifyId: 's-air' }).spotifyId).to.equal(
        's-air'
      );
      expect(changes()).to.equal(before + 1);
    });

    it('should add an id learned later to the same row, and keep it on the row that has it', () => {
      const first = saveArtist(db, { name: 'Radiohead', mbid: radiohead });
      const again = saveArtist(db, {
        name: 'Radiohead',
        mbid: radiohead,
        spotifyId: radioheadSpotify
      });
      expect(again).to.include({ id: first.id, spotifyId: radioheadSpotify });
      const other = saveArtist(db, { name: 'Coldplay', spotifyId: coldplaySpotify });
      // Coldplay's row has that Spotify id: Radiohead's row does not take it
      saveArtist(db, { name: 'Radiohead', mbid: radiohead, spotifyId: coldplaySpotify });
      expect(findArtist(db, { spotifyId: coldplaySpotify }).id).to.equal(other.id);
    });

    it('should merge an artist met on Spotify into the library row with its MusicBrainz id', () => {
      const library = saveArtist(db, { name: 'Coldplay', mbid: coldplay, inLibrary: true });
      // a name of its own: by name alone it would be the library's row already
      const met = saveArtist(db, { name: 'Coldplay UK', spotifyId: coldplaySpotify });
      savePicture(db, met.id, { kind: 'portrait', source: 'spotify', origin: 'a', file: '/a.jpg' });
      savePicture(db, library.id, {
        kind: 'portrait',
        source: 'spotify',
        origin: 'a',
        file: '/b.jpg'
      });
      savePicture(db, met.id, {
        kind: 'background',
        source: 'theaudiodb',
        origin: 'b',
        file: '/c.jpg'
      });
      const merged = setMbid(db, met.id, coldplay);
      expect(merged).to.include({ id: library.id, spotifyId: coldplaySpotify, inLibrary: 1 });
      expect(picturesOf(db, library.id).map(p => p.file)).to.deep.equal(['/b.jpg', '/c.jpg']);
      expect(findArtist(db, { spotifyId: coldplaySpotify }).id).to.equal(library.id);
      expect(mergeArtist).to.be.a('function');
    });

    it('should keep a banned picture out of the list and out of the view, but not lose it', () => {
      const artist = saveArtist(db, { name: 'Air' });
      savePicture(db, artist.id, { kind: 'portrait', source: 'file', origin: '/x', file: '/x' });
      const [{ id }] = picturesOf(db, artist.id);
      expect(setBanned(db, [id, 999], true)).to.deep.equal([id]);
      expect(picturesOf(db, artist.id)).to.have.length(0);
      expect(picturesOf(db, artist.id, { all: true })).to.have.length(1);
      expect(db.prepare('SELECT COUNT(*) AS n FROM artist_picture_files').get().n).to.equal(0);
      // the same origin is not kept twice
      expect(
        savePicture(db, artist.id, { kind: 'portrait', source: 'file', origin: '/x', file: '/x' })
      ).to.equal(false);
    });

    it('should list library artists not looked up, or failed, for a fetch', () => {
      const a = saveArtist(db, { name: 'A', inLibrary: true });
      saveArtist(db, { name: 'B', inLibrary: true });
      const c = saveArtist(db, { name: 'C', inLibrary: true });
      saveArtist(db, { name: 'D' });
      db.prepare(`UPDATE artists SET checked_at = 'x', status = 'found' WHERE id = ?`).run(a.id);
      db.prepare(
        `UPDATE artists SET checked_at = '2026-12-01T10:00:00.000Z', status = 'failed' WHERE id = ?`
      ).run(c.id);
      expect(artistsToCheck(db).map(row => row.name)).to.deep.equal(['B', 'C']);
      // a failure is asked again a day after, not on every fetch
      expect(
        artistsToCheck(db, { now: new Date('2026-12-01T20:00:00.000Z') }).map(row => row.name)
      ).to.deep.equal(['B']);
      expect(artistsToCheck(db, { refresh: true }).map(row => row.name)).to.deep.equal([
        'A',
        'B',
        'C'
      ]);
    });
  });

  describe('sources', () => {
    it('should read TheAudioDB thumb as a portrait and its fanart as backgrounds', async () => {
      const asked = [];
      const json = async url => {
        asked.push(url);
        return {
          artists: [
            {
              strArtistThumb: 'https://r2/thumb.jpg',
              strArtistFanart: 'https://r2/f1.jpg',
              strArtistFanart2: null,
              strArtistFanart3: '',
              strArtistWideThumb: 'https://r2/wide.jpg',
              strArtistLogo: 'https://r2/logo.png'
            }
          ]
        };
      };
      const found = await theAudioDb({ key: '123', json })({ mbid: radiohead });
      expect(asked).to.deep.equal([
        `https://www.theaudiodb.com/api/v1/json/123/artist-mb.php?i=${radiohead}`
      ]);
      expect(found.map(({ kind, url }) => [kind, url])).to.deep.equal([
        ['portrait', 'https://r2/thumb.jpg'],
        ['background', 'https://r2/f1.jpg'],
        ['background', 'https://r2/wide.jpg']
      ]);
      expect(
        await theAudioDb({ json: async () => ({ artists: null }) })({ mbid: radiohead })
      ).to.deep.equal([]);
      expect(await theAudioDb({ json })({ mbid: null })).to.deep.equal([]);
    });

    it('should take the most liked fanart.tv thumbs and backgrounds, up to the limit of each', async () => {
      const asked = [];
      const image = (url, likes) => ({ id: url, url, likes: `${likes}` });
      const json = async url => {
        asked.push(url);
        return {
          name: 'Radiohead',
          artistthumb: [image('https://f/t1.jpg', 1), image('https://f/t2.jpg', 9)],
          artistbackground: [
            image('https://f/b1.jpg', 2),
            image('https://f/b2.jpg', 7),
            image('https://f/b3.jpg', 5),
            { url: 'not an address' }
          ],
          hdmusiclogo: [image('https://f/logo.png', 99)]
        };
      };
      const found = await fanartTv({ apiKey: 'project', clientKey: 'mine', limit: 2, json })({
        mbid: radiohead
      });
      expect(asked).to.deep.equal([
        `https://webservice.fanart.tv/v3/music/${radiohead}?api_key=project&client_key=mine`
      ]);
      expect(found.map(({ kind, source, url }) => [kind, source, url])).to.deep.equal([
        ['portrait', 'fanarttv', 'https://f/t2.jpg'],
        ['portrait', 'fanarttv', 'https://f/t1.jpg'],
        ['background', 'fanarttv', 'https://f/b2.jpg'],
        ['background', 'fanarttv', 'https://f/b3.jpg']
      ]);
      expect(await fanartTv({ apiKey: 'k', json })({ mbid: null })).to.deep.equal([]);
    });

    it('should take an artist fanart.tv does not know as none, and fail on other errors', async () => {
      const failing = message => async () => {
        throw new Error(message);
      };
      expect(
        await fanartTv({ apiKey: 'k', json: failing('fanart.tv answered 404') })({
          mbid: radiohead
        })
      ).to.deep.equal([]);
      await fanartTv({ apiKey: 'k', json: failing('fanart.tv answered 401') })({
        mbid: radiohead
      }).then(
        () => expect.fail('should fail'),
        err => expect(err.message).to.equal('fanart.tv answered 401')
      );
    });

    it('should read the fanart.tv keys from the environment, else fanart.env', () => {
      const file = "# fanart.tv\nexport FANART_API_KEY='project'\nFANART_CLIENT_KEY=mine\n";
      const read = () => file;
      expect(fanartKeys({ XDG_CONFIG_HOME: '/c' }, read)).to.deep.equal({
        apiKey: 'project',
        clientKey: 'mine'
      });
      expect(fanartKeys({ FANART_API_KEY: 'env' }, read)).to.deep.equal({
        apiKey: 'env',
        clientKey: 'mine'
      });
      const none = () => {
        throw new Error('ENOENT');
      };
      expect(fanartKeys({}, none)).to.deep.equal({ apiKey: null, clientKey: null });
    });

    it('should take a MusicBrainz id only when the Spotify page is linked to one artist', async () => {
      const answers = {
        one: { relations: [{ artist: { id: coldplay } }] },
        two: { relations: [{ artist: { id: coldplay } }, { artist: { id: radiohead } }] },
        none: { error: 'Not Found' }
      };
      let answer;
      const lookup = musicBrainzBySpotify({ json: async () => answers[answer] });
      answer = 'one';
      expect(await lookup(coldplaySpotify)).to.equal(coldplay);
      answer = 'two';
      expect(await lookup(coldplaySpotify)).to.equal(null);
      answer = 'none';
      expect(await lookup(coldplaySpotify)).to.equal(null);
    });

    it("should use Spotify's saved photo before asking the Web API", async () => {
      fs.writeFileSync(path.join(dir, `${radioheadSpotify}.jpg`), jpegOf(640, 640));
      const asked = [];
      const client = () => ({
        get: async url => {
          asked.push(url);
          return { name: 'Coldplay', images: [{ url: 'https://i.scdn.co/big' }] };
        }
      });
      const photos = spotifyPhoto({ client, imageDirectory: dir });
      expect(await photos({ spotifyId: radioheadSpotify })).to.deep.equal([
        {
          kind: 'portrait',
          source: 'spotify',
          origin: `spotify:artist:${radioheadSpotify}`,
          copy: path.join(dir, `${radioheadSpotify}.jpg`)
        }
      ]);
      expect((await photos({ spotifyId: coldplaySpotify }))[0].url).to.equal(
        'https://i.scdn.co/big'
      );
      expect(asked).to.deep.equal([`/artists/${coldplaySpotify}`]);
      expect(await spotifyPhoto()({ spotifyId: coldplaySpotify })).to.deep.equal([]);
    });

    it("should find the pictures of the artist's own folders, Kodi's layout", () => {
      const folder = path.join(dir, 'Artists', 'Air');
      fs.mkdirSync(path.join(folder, 'extrafanart'), { recursive: true });
      ['artist.jpg', 'fanart.png', 'cover.jpg', 'notes.txt'].forEach(name =>
        fs.writeFileSync(path.join(folder, name), '')
      );
      fs.writeFileSync(path.join(folder, 'extrafanart', 'one.jpg'), '');
      expect(
        ownFiles([folder, path.join(dir, 'missing')]).map(({ kind, file }) => [
          kind,
          path.relative(folder, file)
        ])
      ).to.deep.equal([
        ['portrait', 'artist.jpg'],
        ['background', 'fanart.png'],
        ['background', 'extrafanart/one.jpg']
      ]);
    });
  });

  describe('lookUpArtist', () => {
    // fetch answering each address with a picture of that size
    const fetchOf = sizes => async url => {
      if (!sizes[url]) {
        return { ok: false, status: 404 };
      }
      const data = jpegOf(...sizes[url]);
      return {
        ok: true,
        headers: { get: () => 'image/jpeg' },
        arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.length)
      };
    };

    it('should keep the pictures of every source, find a MusicBrainz id, and not fetch one twice', async () => {
      const folder = path.join(dir, 'Artists', 'Coldplay');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'fanart.jpg'), jpegOf(1920, 1080));
      const artist = saveArtist(db, {
        name: 'Coldplay',
        spotifyId: coldplaySpotify,
        inLibrary: true
      });
      const sources = {
        musicBrainz: async () => coldplay,
        theAudioDb: async ({ mbid }) =>
          mbid === coldplay
            ? [
                {
                  kind: 'portrait',
                  source: 'theaudiodb',
                  origin: 'https://r2/t',
                  url: 'https://r2/t'
                }
              ]
            : [],
        fanartTv: async ({ mbid }) =>
          mbid === coldplay
            ? [
                {
                  kind: 'background',
                  source: 'fanarttv',
                  origin: 'https://f/b',
                  url: 'https://f/b'
                }
              ]
            : [],
        spotify: async () => [
          { kind: 'portrait', source: 'spotify', origin: 'spotify:artist:x', url: 'https://i/x' }
        ]
      };
      const fetchImpl = fetchOf({
        'https://r2/t': [700, 700],
        'https://f/b': [1920, 1080],
        'https://i/x': [640, 640]
      });
      const run = () =>
        lookUpArtist({
          db,
          artist: findArtist(db, { spotifyId: coldplaySpotify }),
          folders: [folder],
          sources,
          ownFiles,
          directory: path.join(dir, 'pictures'),
          fetchImpl,
          now: () => new Date('2026-12-12T12:00:00Z')
        });
      const result = await run();
      expect(result.added).to.equal(4);
      expect(result.failures).to.deep.equal([]);
      expect(result.artist).to.include({
        id: artist.id,
        mbid: coldplay,
        status: 'found',
        checkedAt: '2026-12-12T12:00:00.000Z'
      });
      const pictures = picturesOf(db, artist.id);
      expect(pictures.map(({ kind, source, width }) => [kind, source, width])).to.deep.equal([
        ['portrait', 'theaudiodb', 700],
        ['portrait', 'spotify', 640],
        ['background', 'file', 1920],
        ['background', 'fanarttv', 1920]
      ]);
      // its own file stays where it is; the others are in the artist's folder of pictures
      expect(pictures[2].file).to.equal(path.join(folder, 'fanart.jpg'));
      expect(path.dirname(pictures[0].file)).to.equal(path.join(dir, 'pictures', `${artist.id}`));
      expect(fs.existsSync(pictures[0].file)).to.equal(true);
      expect((await run()).added).to.equal(0);
    });

    it('should go on past a failing source and mark the artist failed, to be asked again', async () => {
      const artist = saveArtist(db, { name: 'Air', mbid: radiohead, inLibrary: true });
      const result = await lookUpArtist({
        db,
        artist,
        sources: {
          theAudioDb: async () => {
            throw new Error('TheAudioDB did not answer: TimeoutError');
          },
          spotify: async () => []
        },
        ownFiles,
        directory: dir,
        fetchImpl: fetchOf({})
      });
      expect(result.failures).to.deep.equal([
        'TheAudioDB: TheAudioDB did not answer: TimeoutError'
      ]);
      expect(result.artist.status).to.equal('failed');
      expect(artistsToCheck(db)).to.deep.equal([]);
      const tomorrow = new Date(Date.now() + 25 * 60 * 60 * 1000);
      expect(artistsToCheck(db, { now: tomorrow }).map(row => row.name)).to.deep.equal(['Air']);
    });

    it('should pass over a picture whose address is gone, not fail the artist', async () => {
      const artist = saveArtist(db, {
        name: 'Gone',
        inLibrary: true,
        mbid: '11111111-2222-3333-4444-555555555555'
      });
      const result = await lookUpArtist({
        db,
        artist,
        sources: {
          theAudioDb: async () => [
            { source: 'theaudiodb', origin: 'https://x/gone.jpg', url: 'https://x/gone.jpg' }
          ]
        },
        ownFiles,
        directory: dir,
        fetchImpl: async () => ({ ok: false, status: 404 })
      });
      expect(result.failures).to.deep.equal([]);
      expect(result.artist.status).to.equal('none');
    });

    it('should remove the saved files no picture names, never a banned one', () => {
      const artist = saveArtist(db, { name: 'Kept', inLibrary: true });
      const folder = path.join(dir, `${artist.id}`);
      fs.mkdirSync(folder, { recursive: true });
      const kept = path.join(folder, 'theaudiodb-1.jpg');
      const banned = path.join(folder, 'theaudiodb-2.jpg');
      const stale = path.join(folder, 'theaudiodb-3.jpg');
      [kept, banned, stale].forEach(file => fs.writeFileSync(file, 'x'));
      savePicture(db, artist.id, {
        kind: 'portrait',
        source: 'theaudiodb',
        origin: 'a',
        file: kept
      });
      savePicture(db, artist.id, {
        kind: 'portrait',
        source: 'theaudiodb',
        origin: 'b',
        file: banned
      });
      setBanned(db, [picturesOf(db, artist.id)[1].id], true);
      expect(pruneFiles(db, dir)).to.deep.equal([stale]);
      expect(fs.readdirSync(folder).sort()).to.deep.equal(['theaudiodb-1.jpg', 'theaudiodb-2.jpg']);
    });

    it('should mark an artist with no pictures anywhere as none', async () => {
      const artist = saveArtist(db, { name: 'Unknown', inLibrary: true });
      const result = await lookUpArtist({ db, artist, sources: {}, ownFiles, directory: dir });
      expect(result.artist.status).to.equal('none');
      expect(artistsToCheck(db)).to.deep.equal([]);
    });
  });

  describe('resolveArtist', () => {
    it("should read a Spotify artist's id from its uri, address or the bare id", () => {
      expect(spotifyIdOf(`spotify:artist:${coldplaySpotify}`)).to.equal(coldplaySpotify);
      expect(
        spotifyIdOf(`https://open.spotify.com/intl-de/artist/${coldplaySpotify}?si=1`)
      ).to.equal(coldplaySpotify);
      expect(spotifyIdOf(coldplaySpotify)).to.equal(coldplaySpotify);
      expect(spotifyIdOf('Coldplay')).to.equal(null);
    });

    it('should find the artist of an id, a name the library has, or one Spotify finds', async () => {
      const library = saveArtist(db, { name: 'Radiohead', mbid: radiohead, inLibrary: true });
      expect((await resolveArtist({ db, query: radiohead.toUpperCase() })).id).to.equal(library.id);
      expect((await resolveArtist({ db, query: 'radiohead' })).id).to.equal(library.id);
      const spotify = {
        available: true,
        artistInfo: async () => ({ name: 'Coldplay' })
      };
      const met = await resolveArtist({ db, query: `spotify:artist:${coldplaySpotify}`, spotify });
      expect(met).to.include({ name: 'Coldplay', spotifyId: coldplaySpotify, inLibrary: 0 });
      const searched = [];
      const search = async name => {
        searched.push(name);
        return name === 'Blur' ? { id: '7MhMgCo0Bl0Kukl93PZbYS', name: 'Blur' } : null;
      };
      expect(await resolveArtist({ db, query: 'Blur', search })).to.include({
        name: 'Blur',
        spotifyId: '7MhMgCo0Bl0Kukl93PZbYS'
      });
      expect(await resolveArtist({ db, query: 'Nobody', search })).to.equal(null);
      expect(searched).to.deep.equal(['Blur', 'Nobody']);
    });
  });
});
