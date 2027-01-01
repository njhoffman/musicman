const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { JSDOM } = require('jsdom');
const { expect } = require('chai');

const { saveArtist, savePicture, setBanned } = require('../artists/store.js');
const { openDatabase } = require('../db/database.js');
const { imageService, magickResize } = require('./images.js');
const { libraryService, splitTerms } = require('./library.js');
const { createHandler, startServer } = require('./server.js');

const publicDirectory = path.join(__dirname, 'public');
const mbid = '11111111-2222-3333-4444-555555555555';
// a PNG of one pixel
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('musicman ui library', () => {
  let directory;
  let config;
  let db;
  let library;
  let ids;

  const addSong = (file, { rating = null, duration = 100, ...frames }) => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO songs (path, mtime, size, duration, rating) VALUES (?, 1, 1, ?, ?)')
      .run(file, duration, rating);
    const id = Number(lastInsertRowid);
    Object.entries(frames).forEach(([frame, values]) =>
      []
        .concat(values)
        .forEach(value =>
          db
            .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
            .run(id, frame, value)
        )
    );
    return id;
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-library-'));
    const beetsConfig = path.join(directory, 'beets.yaml');
    fs.writeFileSync(
      beetsConfig,
      'paths:\n  "grouping:Rock.Artists": Artists/$albumartist/$year - $album/$track - $title\n  singleton: Singles/$artist - $title\n'
    );
    config = {
      mpd: { baseDirectory: directory },
      rating: { tag: 'POPM', max: 5 },
      sync: { beetsConfig },
      menu: { tagFields: ['mood'] },
      library: {
        tags: [
          { id: 'TPE1', name: 'artist' },
          { id: 'TIT2', name: 'title' },
          { id: 'TALB', name: 'album' },
          { id: 'TPE2', name: 'album_artist' },
          { id: 'TYER', name: 'year' },
          { id: 'TCON', name: 'genre' },
          { id: 'TXXX.Mood', name: 'mood', multi: true }
        ]
      }
    };
    db = openDatabase(':memory:');
    const album = {
      TPE1: 'Low',
      TPE2: 'Low',
      TALB: 'Secret Name',
      TYER: '1999',
      'TXXX.MusicBrainz Artist Id': mbid
    };
    ids = {
      second: addSong('Artists/Low/1999 - Secret Name/2 - Soon.mp3', {
        ...album,
        TIT2: 'Soon',
        TRCK: '2/12',
        rating: 4.5,
        'TXXX.Mood': ['Calm', 'Deep Focus']
      }),
      tenth: addSong('Artists/Low/1999 - Secret Name/10 - Home.mp3', {
        ...album,
        TIT2: 'Home',
        TRCK: '10/12',
        'TXXX.Mood': 'Calm'
      }),
      single: addSong('Singles/Beck - Loser.mp3', {
        TPE1: 'Beck',
        TIT2: 'Loser',
        TALB: 'Mellow Gold',
        TCON: 'Rock',
        rating: 3
      })
    };
    library = libraryService({ db, config });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const titles = query => library.songs(query).map(({ title }) => title);

  describe('service', () => {
    it('should split a query as the shell does', () => {
      expect(splitTerms('mood:"Deep Focus"  rating:4 two words')).to.deep.equal([
        'mood:Deep Focus',
        'rating:4',
        'two',
        'words'
      ]);
      expect(splitTerms('')).to.deep.equal([]);
      expect(splitTerms('mood:"Deep Fo')).to.deep.equal(['mood:Deep Fo']);
    });

    it('should find songs with the filters and words of musicman search', () => {
      expect(titles('')).to.have.members(['Soon', 'Home', 'Loser']);
      expect(titles('mood:"deep focus"')).to.deep.equal(['Soon']);
      expect(titles('mood:Calm ~rating:4')).to.deep.equal(['Home']);
      expect(titles('beck los')).to.deep.equal(['Loser']);
      expect(titles('nothing')).to.deep.equal([]);
    });

    it('should count values with terms that find as many songs', () => {
      const { rating, mood } = library.facets('');
      expect(mood).to.deep.equal([
        { value: 'Calm', count: 2, term: 'mood:Calm' },
        { value: 'Deep Focus', count: 1, term: 'mood:"Deep Focus"' }
      ]);
      expect(rating.map(({ value }) => value)).to.deep.equal(['4.5', '3.0', 'Unrated']);
      [...rating, ...mood].forEach(({ term, count }) =>
        expect(library.songs(term), term).to.have.lengthOf(count)
      );
    });

    it('should count every rating beside the one picked, and the tags within it', () => {
      const { rating, mood } = library.facets('rating:4.5-4.5');
      expect(rating).to.have.lengthOf(3);
      expect(mood.map(({ count }) => count)).to.deep.equal([1, 1]);
    });

    it('should group albums, in track order, and tell singles from them', () => {
      const albums = library.albums();
      expect(albums.map(({ name, single }) => [name, single])).to.have.deep.members([
        ['Secret Name', false],
        ['Mellow Gold', true]
      ]);
      const { key } = albums.find(({ single }) => !single);
      const album = library.album(key);
      expect(album).to.include({ artist: 'Low', year: '1999', rating: 4.5, songs: 2 });
      expect(album.ratings).to.deep.equal([4.5, null]);
      expect(album.tracks.map(({ title, number }) => [title, number])).to.deep.equal([
        ['Soon', 2],
        ['Home', 10]
      ]);
      expect(library.artist(album.artistKey).name).to.equal('Low');
      expect(() => library.album('0000000000000000')).to.throw(/not in the library/);
    });

    it('should give an artist its pictures, banned ones left out', () => {
      const { id } = saveArtist(db, { name: 'Low', mbid, inLibrary: true });
      ['a', 'b'].forEach(origin =>
        savePicture(db, id, { kind: 'portrait', source: 'manual', origin, file: origin })
      );
      const artist = library.artists().find(({ name }) => name === 'Low');
      expect(artist).to.include({ songs: 2, albums: 1, picture: 1 });
      setBanned(db, [1], true);
      expect(library.artist(artist.key).pictures.map(picture => picture.id)).to.deep.equal([2]);
    });

    it('should tell everything of a song, and refuse one that is gone', () => {
      const song = library.song(ids.second);
      expect(song.fields).to.deep.include({ name: 'mood', multi: true, value: 'Calm,Deep Focus' });
      expect(song.path).to.equal('Artists/Low/1999 - Secret Name/2 - Soon.mp3');
      expect(() => library.song(999)).to.throw(/No song 999/);
    });

    it('should see changed, added, removed and excluded songs, and keep its version otherwise', () => {
      const before = library.version();
      db.exec("INSERT INTO meta (key, value) VALUES ('other', '1')");
      expect(library.version()).to.equal(before);

      db.prepare("UPDATE song_tags SET value = 'Later' WHERE value = 'Soon'").run();
      db.prepare('UPDATE songs SET mtime = 2 WHERE id = ?').run(ids.second);
      expect(titles('')).to.have.members(['Later', 'Home', 'Loser']);
      expect(library.version()).not.to.equal(before);

      addSong('Singles/New.mp3', { TPE1: 'New', TIT2: 'Added' });
      db.prepare('DELETE FROM songs WHERE id = ?').run(ids.tenth);
      expect(titles('')).to.have.members(['Later', 'Added', 'Loser']);

      db.prepare('INSERT INTO excluded_songs (path) VALUES (?)').run('Singles/New.mp3');
      expect(titles('')).to.have.members(['Later', 'Loser']);
    });
  });

  describe('images', () => {
    let server;
    let base;
    let resized;
    let thumbs;

    const start = async resize => {
      thumbs = path.join(directory, 'thumbs');
      resized = [];
      const handler = createHandler({
        db,
        config,
        library,
        images: imageService({
          directory: thumbs,
          resize: async (buffer, format, size) => {
            resized.push([format, size]);
            return resize();
          }
        })
      });
      server = await startServer(handler, { port: 0 });
      base = `http://127.0.0.1:${server.address().port}`;
    };

    beforeEach(() => {
      const folder = path.join(directory, 'Singles');
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, 'Beck - Loser.mp3'), '');
      fs.writeFileSync(path.join(folder, 'cover.png'), png);
    });

    afterEach(() => {
      server.closeAllConnections();
      server.close();
    });

    it('should make a small copy once, and answer 304 while the file is the same', async () => {
      await start(async () => Buffer.from('small'));
      const url = `${base}/api/songs/${ids.single}/cover?size=320`;
      const answers = await Promise.all([fetch(url), fetch(url)]);
      expect(await answers[0].text()).to.equal('small');
      expect(answers[1].headers.get('content-type')).to.equal('image/jpeg');
      expect(resized).to.deep.equal([['png', 320]]);
      const etag = answers[0].headers.get('etag');
      const again = await fetch(url, { headers: { 'If-None-Match': etag } });
      expect(again.status).to.equal(304);
    });

    it('should send the original without a size, or when no small copy can be made', async () => {
      await start(async () => {
        throw new Error('no magick');
      });
      for (const query of ['', '?size=96']) {
        const answer = await fetch(`${base}/api/songs/${ids.single}/cover${query}`);
        expect(answer.headers.get('content-type')).to.equal('image/png');
        expect(Buffer.from(await answer.arrayBuffer()).equals(png)).to.equal(true);
      }
    });

    it('should send pictures that are not banned, and refuse other sizes and songs', async () => {
      await start(async () => Buffer.from('small'));
      const { id } = saveArtist(db, { name: 'Low', mbid });
      const file = path.join(directory, 'low.png');
      fs.writeFileSync(file, png);
      savePicture(db, id, { kind: 'portrait', source: 'manual', origin: 'x', file });
      const status = async url => (await fetch(`${base}${url}`)).status;
      expect(await status('/api/pictures/1')).to.equal(200);
      expect(await status('/api/pictures/1?size=5000')).to.equal(400);
      setBanned(db, [1], true);
      expect(await status('/api/pictures/1')).to.equal(404);
      expect(await status('/api/songs/999/cover')).to.equal(404);
      // its file is not there
      expect(await status(`/api/songs/${ids.tenth}/cover?size=96`)).to.equal(404);
      expect(await status('/library/main.js')).to.equal(200);
      expect(await status('/api/library/songs/999')).to.equal(404);
    });

    it('should make a JPEG with ImageMagick', async function () {
      await start(async () => Buffer.from(''));
      let made;
      try {
        made = await magickResize(png, 'png', 96);
      } catch (err) {
        if (err.code === 'ENOENT') {
          this.skip();
        }
        throw err;
      }
      expect(made.readUInt16BE(0)).to.equal(0xffd8);
    });
  });

  describe('page', () => {
    const names = [
      'window',
      'document',
      'Node',
      'fetch',
      'requestAnimationFrame',
      'cancelAnimationFrame'
    ];
    let before;
    let dom;
    let page;
    let loaded = 0;
    let posts;
    let posted;
    let playing;
    let queue;

    const until = async (test, what) => {
      for (let i = 0; i < 200; i += 1) {
        const found = test();
        if (found) {
          return found;
        }
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      throw new Error(`Never saw ${what}`);
    };
    const $ = selector => dom.window.document.querySelector(selector);
    const all = selector => [...dom.window.document.querySelectorAll(selector)];
    const go = hash => {
      dom.window.location.hash = hash;
    };

    beforeEach(async () => {
      before = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
      dom = new JSDOM(fs.readFileSync(path.join(publicDirectory, 'index.html'), 'utf8'), {
        url: 'http://127.0.0.1:6660/',
        pretendToBeVisual: true
      });
      dom.window.scrollTo = () => {};
      const answer = url => {
        const { pathname, searchParams } = new URL(url, 'http://127.0.0.1');
        if (pathname === '/api/player') {
          return playing;
        }
        if (pathname === '/api/player/queue') {
          return queue;
        }
        const [list, key] = pathname.replace('/api/library/', '').split('/');
        const query = searchParams.get('q') || '';
        return {
          version: () => ({ version: library.version() }),
          songs: () =>
            key
              ? library.song(Number(key))
              : { songs: library.songs(query), facets: library.facets(query) },
          albums: () => (key ? library.album(key) : { albums: library.albums() }),
          artists: () => (key ? library.artist(key) : { artists: library.artists() }),
          fields: () => ({
            ratingMax: 5,
            fields: [
              { name: 'genre', multi: false, values: ['Rock'] },
              { name: 'mood', multi: true, values: ['Calm'] }
            ]
          }),
          runs: () => ({
            runs: [
              {
                id: 'run-1',
                command: 'ui-edit',
                args: ['edit', '2 songs', 'mood=+Dark'],
                startedAt: '2027-01-01T10:00:00Z',
                files: 2,
                undoneBy: null,
                blocked: null
              },
              {
                id: 'run-0',
                command: 'sync',
                args: ['sync'],
                startedAt: '2027-01-01T09:00:00Z',
                files: 1,
                spotify: 3,
                undoneBy: null,
                blocked: 'It changed Spotify playlists'
              }
            ]
          })
        }[list]();
      };
      const values = {
        window: dom.window,
        document: dom.window.document,
        Node: dom.window.Node,
        requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
        cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
        fetch: async (url, { method, body: sent } = {}) => {
          try {
            if (method === 'POST') {
              posts.push([url, JSON.parse(sent)]);
            }
            const body = method === 'POST' ? posted(url) : answer(url);
            return { ok: true, status: 200, json: async () => body };
          } catch (err) {
            return { ok: false, status: 404, json: async () => ({ error: err.message }) };
          }
        }
      };
      Object.entries(values).forEach(([name, value]) =>
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
      );
      posts = [];
      const shared = {
        name: 'MPD',
        remote: false,
        volume: 40,
        shuffle: 'off',
        repeat: 'off',
        shuffleModes: ['off', 'on'],
        repeatModes: ['off', 'playlist', 'back']
      };
      playing = {
        active: 'mpd',
        players: [
          {
            ...shared,
            source: 'mpd',
            state: 'playing',
            queue: { position: 1, length: 3 },
            track: { title: 'Soon', artist: 'Low', position: 61, duration: 200, songId: ids.second }
          },
          {
            ...shared,
            source: 'spotify',
            name: 'Spotify',
            state: 'paused',
            shuffle: 'smart',
            track: { title: 'Elsewhere', artist: 'X', position: 5, duration: 90, songId: null }
          }
        ],
        back: null
      };
      queue = {
        source: 'mpd',
        length: 3,
        current: 1,
        tracks: [
          { id: 7, position: 2, title: 'Home', artist: 'Low', duration: 100, songId: ids.tenth }
        ]
      };
      posted = () => ({ runId: 'run-9', changed: 1, unchanged: 0, failed: [], sorted: [] });
      loaded += 1;
      const url = pathToFileURL(path.join(publicDirectory, 'library', 'main.js')).href;
      page = await import(`${url}?test=${loaded}`);
      await until(() => $('.card'), 'an album');
    });

    afterEach(async () => {
      page.unmount();
      await new Promise(resolve => setTimeout(resolve, 40));
      dom.window.close();
      before.forEach(([name, descriptor]) => {
        delete globalThis[name];
        if (descriptor) {
          Object.defineProperty(globalThis, name, descriptor);
        }
      });
    });

    it('should open on the albums, singles left out until asked for', async () => {
      expect(all('.card strong').map(el => el.textContent)).to.deep.equal(['Secret Name']);
      go('#/albums?singles=1');
      await until(() => all('.card').length === 2, 'the single');
    });

    it('should open an album and a song of it, which links to its artist', async () => {
      $('.card').click();
      await until(() => $('.tracks .title'), 'the tracks');
      expect($('h1 ~ .by').textContent.trim()).to.equal('Low');
      $('.tracks .title').click();
      await until(() => $('.panel h2'), 'the song');
      expect($('.panel h2').textContent).to.equal('Soon');
      await until(() => $('.panel .chips'), 'its tags');
      expect($('.panel .chips').textContent).to.match(/Calm.*Deep Focus/s);
      $('.panel a').click();
      await until(() => $('.artist-page'), 'the artist');
      expect($('.panel')).to.equal(null);
    });

    it('should filter the songs by a value, and take the filter out again', async () => {
      go('#/songs');
      await until(() => all('.row').length === 3, 'the songs');
      const calm = () => all('.facets button').find(el => el.textContent.startsWith('Calm'));
      calm().click();
      await until(() => all('.row').length === 2, 'the calm songs');
      expect($('#search').value).to.equal('mood:Calm');
      expect(dom.window.location.hash).to.equal('#/songs?q=mood%3ACalm');
      await until(() => calm().getAttribute('aria-pressed') === 'true', 'the filter pressed');
      calm().click();
      await until(() => all('.row').length === 3, 'all songs again');
    });

    const type = (field, value) => {
      field.value = value;
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };
    const button = (text, within = '#app') =>
      all(`${within} button`).find(el => el.textContent.trim() === text);

    it('should rate and tag a song from its panel, and undo it', async () => {
      go('#/songs?q=Soon');
      await until(() => $('.row'), 'the song');
      $('.row').click();
      await until(() => $('.panel .chips'), 'its tags');
      posted = () => ({
        runId: 'run-9',
        changed: 1,
        unchanged: 0,
        failed: [],
        sorted: [],
        spotify: { changes: [{ name: 'Liked Songs', action: 'add' }], later: false, error: null }
      });
      $('[aria-label="Rate 5.0"]').click();
      await until(
        () => /1 song changed. Added to Liked Songs on Spotify/.test($('.message').textContent),
        'the message'
      );
      expect(posts).to.deep.equal([
        ['/api/library/edit', { ids: [ids.second], changes: { rating: '5.0' } }]
      ]);
      await until(() => !$('[aria-label="Remove Calm"]').disabled, 'the panel ready again');
      $('[aria-label="Remove Calm"]').click();
      await until(() => posts.length === 2, 'the tag');
      expect(posts[1][1].changes).to.deep.equal({ mood: { remove: ['Calm'] } });
      await until(() => !button('Undo', '.message').disabled, 'undo');
      posted = () => ({ complete: true, files: 1, spotify: 2 });
      button('Undo', '.message').click();
      await until(
        () => /Undone, 1 song.*2 changes taken back/s.test($('.message').textContent),
        'undone'
      );
      expect(posts[2][0]).to.equal('/api/history/run-9/undo');
    });

    it('should save only the fields that changed, and keep the form when it fails', async () => {
      go('#/songs?q=Loser');
      await until(() => $('.row'), 'the song');
      $('.row').click();
      await until(() => button('Edit fields'), 'the button');
      button('Edit fields').click();
      await until(() => $('[name=genre]'), 'the form');
      expect($('[name=genre]').value).to.equal('Rock');
      expect(button('Save').disabled).to.equal(true);
      type($('[name=genre]'), 'Folk');
      await until(() => !button('Save').disabled, 'save');
      posted = () => {
        throw new Error('disk full');
      };
      button('Save').click();
      await until(() => /disk full/.test($('.message').textContent), 'the error');
      expect(posts[0][1].changes).to.deep.equal({ genre: 'Folk' });
      expect($('[name=genre]').value).to.equal('Folk');
    });

    it('should change the songs picked only after showing before and after', async () => {
      go('#/songs');
      await until(() => all('.row').length === 3, 'the songs');
      all('.line .pick')[0].click();
      await until(() => $('.panel.picked'), 'the panel');
      all('.line .pick')[2].dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true, shiftKey: true })
      );
      await until(() => /3 songs picked/.test($('.panel h2').textContent), 'all three');
      expect(button('Preview').disabled).to.equal(true);
      type($('[name=values-mood-add]'), 'Dark');
      await until(() => !button('Add', '.panel').disabled, 'add');
      button('Add', '.panel').click();
      await until(() => !button('Preview').disabled, 'the preview button');
      posted = () => ({
        songs: [
          {
            id: 1,
            title: 'Soon',
            changes: [{ field: 'mood', before: 'Calm', after: 'Dark, Calm' }]
          }
        ],
        unchanged: 2,
        missing: []
      });
      button('Preview').click();
      await until(() => $('.preview ins'), 'the preview');
      expect($('.preview').textContent).to.include('Dark, Calm');
      expect(button('Change 1 song')).to.not.equal(undefined);

      // another change needs another look
      $('[aria-label="Rate 4.0"]').click();
      await until(() => button('Preview') && !$('.preview'), 'the preview gone');
      button('Preview').click();
      await until(() => button('Change 1 song'), 'the preview again');
      posted = () => ({ runId: 'r', changed: 1, unchanged: 2, failed: [], sorted: [] });
      button('Change 1 song').click();
      await until(() => /1 song changed/.test($('.message').textContent), 'the message');
      const [url, { ids: sent, changes }] = posts[posts.length - 1];
      expect(url).to.equal('/api/library/edit');
      expect(sent).to.have.members(Object.values(ids));
      expect(changes).to.deep.equal({ mood: { add: ['Dark'], remove: [] }, rating: '4.0' });
    });

    it('should list the runs, with undo for those the page can undo', async () => {
      go('#/history');
      await until(() => all('.run').length === 2, 'the runs');
      expect($('.run').textContent).to.include('edit 2 songs mood=+Dark');
      expect(all('.run')[1].textContent).to.include('changed Spotify playlists');
      expect(all('.run .action')).to.have.lengthOf(1);
    });

    it('should show what plays and control the player shown', async () => {
      await until(() => $('.now .title'), 'the song');
      expect($('.now .title').textContent).to.contain('Soon');
      expect($('.time').textContent).to.match(/1:0\d.*3:20/s);
      posted = () => ({ ...playing, players: [{ ...playing.players[0], state: 'paused' }] });
      $('[aria-label="Pause"]').click();
      await until(() => $('.transport [aria-label="Play"]'), 'the play button');
      const control = { source: 'mpd', remote: false };
      expect(posts).to.deep.equal([['/api/player/control', { ...control, action: 'toggle' }]]);

      posted = () => playing;
      const time = $('[aria-label="Position in the song"]');
      time.value = '90';
      time.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      await until(() => /1:30/.test($('.time').textContent), 'the time moved to');
      expect(posts).to.have.lengthOf(1);
      time.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await until(() => posts.length === 2 && all('.choice button')[1], 'both players');
      expect(posts[1][1]).to.deep.equal({ ...control, action: 'seek', value: 90 });

      all('.choice button')[1].click();
      await until(() => /Elsewhere/.test($('.now').textContent), 'the other player');
      expect($('.settings select').value).to.equal('smart');
      $('[aria-label="Next song"]').click();
      await until(() => posts.length === 3, 'the command');
      expect(posts[2][1]).to.deep.equal({ source: 'spotify', remote: false, action: 'next' });
    });

    it('should play and add an album, the songs found, and the picked ones', async () => {
      posted = () => ({ ...playing, done: { source: 'mpd', count: 2 } });
      const press = async text => {
        const button = await until(
          () =>
            all('main .play button, .panel .play button').find(
              el => el.textContent.trim() === text && !el.disabled
            ),
          text
        );
        const sent = posts.length;
        button.click();
        await until(() => posts.length > sent && $('.message p'), 'the message');
        return posts.at(-1);
      };
      const album = [ids.second, ids.tenth];
      go(`#/albums/${library.albums().find(({ name }) => name === 'Secret Name').key}`);
      await until(() => $('.album .play'), 'the album');
      expect(await press('Play')).to.deep.equal([
        '/api/player/play',
        { ids: album, label: 'Secret Name', shuffle: false }
      ]);
      await until(() => /Playing 2 songs in MPD/.test($('.message').textContent), 'what plays');
      expect((await press('Shuffle'))[1]).to.include({ shuffle: true });
      go('#/songs?q=mood:Calm&sort=title');
      await until(() => $('.songs .row'), 'the songs');
      expect(await press('Add to queue')).to.deep.equal([
        '/api/player/add',
        { ids: [ids.tenth, ids.second] }
      ]);
      await until(
        () => /Added 2 songs to the MPD queue/.test($('.message').textContent),
        'the add'
      );
      posted = () => {
        throw new Error('MPD is not running');
      };
      await press('Play');
      await until(
        () => $('.message .error') && /MPD is not running/.test($('.message .error').textContent),
        'the error'
      );
    });

    it('should list the queue, play and remove its songs, and go back', async () => {
      playing.back = { source: 'spotify', artist: 'X', title: 'Before' };
      // asks again, as when the tab is shown
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
      const button = text => all('.player button').find(el => el.textContent.trim() === text);
      (await until(() => button('Go back') && button('Queue'), 'the bar')).click();
      await until(() => $('.queue li'), 'the queue');
      expect($('.queue').textContent).to.match(
        /Before this: X - Before, in Spotify.*Home.*And 1 more song/s
      );
      posted = () => playing;
      queue = { ...queue, length: 2, tracks: [] };
      $('[aria-label="Remove Home from the queue"]').click();
      await until(() => /Nothing. Add songs/.test($('.queue').textContent), 'the empty queue');
      button('Go back').click();
      await until(() => posts.length === 2, 'both commands');
      expect(posts.map(([url]) => url)).to.deep.equal([
        '/api/player/queue/7/remove',
        '/api/player/back'
      ]);
    });

    it('should say so when nothing matches, or an album is gone', async () => {
      go('#/songs?q=zzz');
      await until(() => /No songs match/.test($('main').textContent), 'the empty list');
      go('#/albums/0000000000000000');
      await until(() => $('[role=alert]'), 'the error');
      expect($('[role=alert]').textContent).to.include('not in the library');
    });
  });

  describe('texts of the page', () => {
    let format;
    before(async () => {
      format = await import(pathToFileURL(path.join(publicDirectory, 'library', 'format.js')).href);
    });

    it('should add and remove terms, with one rating at most', () => {
      const { toggleTerm } = format;
      expect(toggleTerm('low', 'mood:"Deep Focus"')).to.equal('low mood:"Deep Focus"');
      expect(toggleTerm('low mood:"Deep Focus"', 'mood:"Deep Focus"')).to.equal('low');
      expect(toggleTerm('rating:4 low', 'rating:5.0-5.0')).to.equal('low rating:5.0-5.0');
    });

    it('should sort without case, accents and The, rows without a value last', () => {
      const rows = ['Zero 7', 'The Beatles', null, 'Árstíðir'].map(name => ({ name }));
      const sorted = descending => format.sortBy(rows, 'name', descending).map(row => row.name);
      expect(sorted(false)).to.deep.equal(['Árstíðir', 'The Beatles', 'Zero 7', null]);
      expect(sorted(true)).to.deep.equal(['Zero 7', 'The Beatles', 'Árstíðir', null]);
      const rated = [{ r: null }, { r: 3 }, { r: 5 }];
      expect(format.sortBy(rated, 'r', true).map(({ r }) => r)).to.deep.equal([5, 3, null]);
    });
  });
});
