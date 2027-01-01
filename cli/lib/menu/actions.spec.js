const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { mergeAssignments } = require('../metadata/write.js');
const {
  extraTags,
  groupingTargets,
  libraryTagValues,
  menuButtons,
  songActions,
  songDetails,
  songInfo,
  stars,
  tagFields,
  tagList
} = require('./actions.js');
const { tones } = require('./menu.js');

describe('Menu song actions', () => {
  const study = 'StudyPlaylist000000000';
  const hot = 'HotPlaylist00000000000';
  const rated4 = 'Rated4Playlist00000000';
  const rated45 = 'Rated45Playlist0000000';
  const ignore = 'IgnorePlaylist00000000';
  const ambient = 'AmbientPlaylist0000000';
  const rock = 'RockPlaylist0000000000';
  const config = {
    mpd: { baseDirectory: '/music' },
    library: {
      tags: [
        { name: 'context', id: 'TXXX.context', multi: true },
        { name: 'picks', id: 'TXXX.picks', multi: true },
        { name: 'grouping', id: 'TIT1' }
      ]
    },
    sync: {
      likedRating: 4.5,
      ignorePlaylist: ignore,
      playlists: [
        { filter: 'context:Study', playlist: study },
        { filter: 'picks:Hot', playlist: hot },
        { filter: 'rating:4.0-4.0', playlist: rated4 },
        { filter: 'rating:4.5-4.5', playlist: rated45 },
        { filter: 'grouping:Ambient.Artists', playlist: ambient },
        { filter: 'grouping:Rock.Singles', playlist: rock },
        { filter: 'grouping:Jazz rating:4.5', playlist: hot }
      ]
    },
    menu: {
      buttons: [
        { label: 'Study', filter: 'context:Study', key: 'a' },
        { label: 'Hot', filter: 'picks:hot' },
        { label: "Nick's Picks", filter: 'picks:Nick' }
      ],
      ratings: [4, 4.5, 5],
      tagFields: ['picks', 'context'],
      tagMinSongs: 2,
      extraTags: ['context:Cook']
    }
  };

  describe('menuButtons', () => {
    it('should map buttons and ratings to the sync.playlists target of the same filter', () => {
      const { tags, ratings } = menuButtons(config);
      expect(
        tags.map(({ label, field, value, key, playlistId }) => [
          label,
          field,
          value,
          key,
          playlistId
        ])
      ).to.deep.equal([
        ['Study', 'context', 'Study', 'a', study],
        ['Hot', 'picks', 'hot', 's', hot],
        ["Nick's Picks", 'picks', 'Nick', 'd', null]
      ]);
      expect(ratings.map(({ value, key, playlistId }) => [value, key, playlistId])).to.deep.equal([
        ['4.0', '1', rated4],
        ['4.5', '2', rated45],
        ['5.0', '3', null]
      ]);
    });

    it('should hand out keys rofi leaves free with Alt, then none', () => {
      const { rofiAltKeys } = require('musicman-common/config/rofiKeys.js');
      const buttons = Array.from({ length: 12 }, () => ({ filter: 'context:Study' }));
      const keys = menuButtons({ ...config, menu: { buttons } }).tags.map(({ key }) => key);
      expect(new Set(keys.slice(0, 9)).size).to.equal(9);
      // nor the letters that move between buttons
      keys
        .slice(0, 9)
        .forEach(key => expect([...rofiAltKeys, 'h', 'j', 'k', 'l']).to.not.include(key));
      expect(keys[9]).to.equal(undefined);
    });

    it('should reject a button whose filter is not one value of a multi value field', () => {
      const bad = { ...config, menu: { buttons: [{ label: 'Rock', filter: 'grouping:Rock' }] } };
      expect(() => menuButtons(bad)).to.throw(
        "menu.buttons[0].filter 'grouping:Rock' must be one value"
      );
    });
  });

  describe('tags submenu config', () => {
    it('should take the configured tag fields, or the default ones the library has', () => {
      expect(tagFields(config)).to.deep.equal([
        { name: 'picks', id: 'TXXX.picks' },
        { name: 'context', id: 'TXXX.context' }
      ]);
      // mood is a default field, but this library has none
      expect(tagFields({ ...config, menu: {} })).to.deep.equal([
        { name: 'picks', id: 'TXXX.picks' },
        { name: 'context', id: 'TXXX.context' }
      ]);
      expect(() => tagFields({ ...config, menu: { tagFields: ['grouping'] } })).to.throw(
        "menu.tagFields: 'grouping' is not a multi value field"
      );
    });

    it('should reject an extra tag that is not one value of a tag field', () => {
      const fields = tagFields(config);
      expect(extraTags(config, fields)).to.deep.equal([{ field: 'context', value: 'Cook' }]);
      expect(() =>
        extraTags({ ...config, menu: { extraTags: ['grouping:Rock'] } }, fields)
      ).to.throw("menu.extraTags[0] 'grouping:Rock' must be one value of a menu.tagFields field");
    });

    it('should list pinned tags first, then per field the values used enough, the song own and extras', () => {
      const listed = tagList({
        pinned: [{ field: 'context', value: 'Study', label: 'Study', key: 'a' }],
        fields: [{ name: 'picks' }, { name: 'context' }],
        values: [
          { field: 'context', value: 'study', count: 9 },
          { field: 'context', value: 'Run', count: 4 },
          { field: 'picks', value: 'Hot', count: 2 },
          { field: 'context', value: 'Rare', count: 1 },
          { field: 'picks', value: 'Once', count: 1 }
        ],
        extras: [
          { field: 'context', value: 'Cook' },
          { field: 'context', value: 'run' }
        ],
        songTags: [{ field: 'picks', value: 'Once' }],
        minSongs: 2
      });
      expect(
        listed.map(({ field, value, pinned }) => [field, value, Boolean(pinned)])
      ).to.deep.equal([
        ['context', 'Study', true],
        ['picks', 'Hot', false],
        ['picks', 'Once', false],
        ['context', 'Run', false],
        ['context', 'Cook', false]
      ]);
    });
  });

  describe('songActions', () => {
    let db;
    let writes;
    let runs;
    let copies;
    let requests;

    const cache = (playlistId, trackIds) => {
      db.prepare(
        'INSERT OR IGNORE INTO spotify_playlists (id, name, snapshot_id) VALUES (?, ?, ?)'
      ).run(playlistId, playlistId, 's1');
      trackIds.forEach(trackId =>
        db
          .prepare('INSERT INTO spotify_playlist_tracks (playlist_id, track_id) VALUES (?, ?)')
          .run(playlistId, trackId)
      );
    };
    const tracksIn = playlistId =>
      db
        .prepare('SELECT track_id FROM spotify_playlist_tracks WHERE playlist_id = ?')
        .all(playlistId)
        .map(row => row.track_id);

    // tracks Spotify has in Liked Songs; null makes the live check fail, leaving the cache
    let likedOnSpotify = null;
    const client = {
      get: async url => {
        if (url.startsWith('/me/tracks/contains')) {
          if (!likedOnSpotify) {
            throw new Error('Spotify unavailable');
          }
          return [likedOnSpotify.has(decodeURIComponent(url.split('ids=')[1]))];
        }
        return { name: 'x', snapshot_id: 's1' };
      },
      paginate: async () => [],
      request: async (method, url, body) => {
        requests.push([method, url, body]);
        return null;
      }
    };
    const metas = {
      '/music/a.mp3': {
        rating: '4.0',
        context: 'Run,Study',
        picks: '',
        grouping: 'Ambient.Artists'
      }
    };
    const actions = () =>
      songActions({
        config,
        // the database stays open across the test, the menu closes what it opens
        openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
        client: () => client,
        readSongs: async files => files.map(file => [file, metas[file] || {}]),
        writeSong: async (file, assignments) => {
          writes.push([file, assignments]);
          const after = mergeAssignments(metas[file], assignments);
          return { ...after, context: [].concat(after.context).join(',') };
        },
        withRun: async (label, action) => {
          runs.push(label);
          return action();
        },
        copy: async text => {
          copies.push(text);
        }
      });
    const press = async (context, key, menu = actions()) => {
      const song = await menu.song(context);
      const entries = await menu.entries({ ...context, song });
      const entry = entries.find(candidate => candidate.key === key);
      return { entry, run: () => entry.run(), entries };
    };
    // a tag of the tags submenu (e), by its caption
    const tagChoice = async (context, label, menu = actions()) => {
      const { entry } = await press(context, 'e', menu);
      const choices = await entry.choices();
      const choice = choices.find(candidate => candidate.label === label);
      return { entry: choice, run: () => choice.run(), choices, tags: entry };
    };

    beforeEach(() => {
      db = openDatabase(':memory:');
      writes = [];
      runs = [];
      copies = [];
      requests = [];
      const { lastInsertRowid } = db
        .prepare("INSERT INTO songs (path, mtime, size) VALUES ('a.mp3', 1, 1)")
        .run();
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'ta')"
      ).run(lastInsertRowid);
      cache('liked', []);
      [study, hot, rated4, rated45, ignore, ambient, rock].forEach(id => cache(id, []));
      // groupings in the library: Rock.Singles twice, Ambient.Artists (song a) and Jazz once
      const grouping = db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TIT1', ?)"
      );
      grouping.run(lastInsertRowid, 'Ambient.Artists');
      ['r1.mp3', 'r2.mp3', 'j.mp3'].forEach((file, i) => {
        const { lastInsertRowid: id } = db
          .prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)')
          .run(file);
        grouping.run(id, i < 2 ? 'Rock.Singles' : 'Jazz');
      });
      // context: Study on 3 songs (one spelled study), Run on 1; picks: Hot on 2
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      [
        [1, 'TXXX.context', 'Study'],
        [2, 'TXXX.context', 'Study'],
        [3, 'TXXX.context', 'study'],
        [1, 'TXXX.context', 'Run'],
        [2, 'TXXX.picks', 'Hot'],
        [3, 'TXXX.picks', 'Hot']
      ].forEach(row => tag.run(...row));
      likedOnSpotify = null;
    });

    afterEach(() => {
      db.close();
    });

    const mpd = {
      player: { source: 'mpd' },
      track: { file: '/music/a.mp3', title: 'A', artist: 'X' }
    };
    const linked = {
      player: { source: 'spotify' },
      track: { trackId: 'ta', title: 'A', artist: 'X' }
    };
    const remote = {
      player: { source: 'spotify' },
      track: { trackId: 'tz', title: 'Z', artist: 'Y' }
    };

    it('should queue a press, draw it at once, and write it when the queue runs it', async () => {
      const jobs = [];
      const queue = { add: job => jobs.push(job), pending: () => jobs };
      const queued = songActions({
        config,
        openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
        client: () => client,
        // a file that is gone is not read, as readSongs does
        readSongs: async files =>
          files.filter(file => metas[file]).map(file => [file, metas[file]]),
        writeSong: async (file, assignments) => {
          writes.push([file, assignments]);
          return mergeAssignments(metas[file], assignments);
        },
        withRun: async (label, action) => {
          runs.push(label);
          return action();
        },
        queue
      });
      const { run } = await tagChoice(mpd, 'Study', queued);
      expect(await run()).to.deep.equal({ queued: true });
      expect(writes).to.deep.equal([]);
      expect(jobs).to.deep.equal([
        {
          file: '/music/a.mp3',
          source: 'mpd',
          track: { file: '/music/a.mp3', title: 'A', artist: 'X' },
          assignments: { context: ['-Study'] }
        }
      ]);
      // drawn with the press applied, though the file still has the tag
      expect((await queued.song(mpd)).meta.context).to.equal('Run');
      // a rating pressed next goes over it
      jobs.push({ ...jobs[0], assignments: { rating: '5.0' } });
      expect((await queued.song(mpd)).meta).to.include({ context: 'Run', rating: '5.0' });
      // the queue writes each with the song as it is then, one run per press
      await queued.applyLocal(jobs[0]);
      expect(writes).to.deep.equal([['/music/a.mp3', { context: ['-Study'] }]]);
      expect(runs).to.deep.equal(['context=-Study X - A']);
      await queued.applyLocal({ ...jobs[0], file: '/music/gone.mp3' }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/is gone/)
      );
    });

    // a Spotify local file made from b.mp3 (no Spotify id), and one with no library song
    const localFile = {
      player: { source: 'spotify' },
      track: { trackId: null, local: true, title: 'bee', artist: 'Y', album: 'B', duration: 200 }
    };
    const strayLocal = {
      player: { source: 'spotify' },
      track: { trackId: null, local: true, title: 'Nowhere', artist: 'Y', duration: 200 }
    };
    const addLocalSong = () => {
      const { lastInsertRowid: id } = db
        .prepare("INSERT INTO songs (path, mtime, size, duration) VALUES ('b.mp3', 1, 1, 200.5)")
        .run();
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      tag.run(id, 'TIT2', 'Bee');
      tag.run(id, 'TPE1', 'Y');
      metas['/music/b.mp3'] = { title: 'Bee', artist: 'Y', rating: '', context: '', picks: '' };
    };
    afterEach(() => {
      delete metas['/music/b.mp3'];
    });

    it('should treat a Spotify local file as its library song: local tag changes, nothing pushed', async () => {
      addLocalSong();
      const song = await actions().song(localFile);
      expect(song).to.include({ file: '/music/b.mp3' });
      expect(song.status).to.deep.equal(['in library']);
      await (await tagChoice(localFile, 'Study')).run();
      expect(writes).to.deep.equal([['/music/b.mp3', { context: ['+Study'] }]]);
      expect(requests).to.be.empty;
      const { entry } = await press(localFile, 'i');
      const rows = (await entry.choices()).map(({ label }) => label.replace(/\s+/, ' '));
      expect(rows).to.include('spotify local file (no Spotify track)');
      expect(rows.some(row => row.startsWith('uri '))).to.equal(false);
    });

    describe('like button of another release of a library song', () => {
      const other = {
        player: { source: 'spotify' },
        track: { trackId: 'tb', title: 'A', artist: 'X' }
      };
      const likeOf = async () => (await press(other, 'y')).entry;

      beforeEach(() => {
        metas['/music/a.mp3'].sp_track_id = 'ta';
        db.prepare(
          "INSERT INTO song_tags (song_id, frame_id, value) VALUES (1, 'TXXX.sp_isrc', 'US1')"
        ).run();
        db.prepare("INSERT INTO spotify_track_isrcs (track_id, isrc) VALUES ('tb', 'US1')").run();
      });

      afterEach(() => {
        delete metas['/music/a.mp3'].sp_track_id;
      });

      it('should dim the heart when only the linked release is liked', async () => {
        likedOnSpotify = new Set(['ta']);
        expect(await likeOf()).to.include({
          active: false,
          disabled: true,
          iconTone: tones.likeDim
        });
      });

      it('should show a full heart when this release is liked, and none when neither is', async () => {
        likedOnSpotify = new Set(['ta', 'tb']);
        expect(await likeOf()).to.include({ active: true, iconTone: tones.like });
        likedOnSpotify = new Set();
        const none = await likeOf();
        expect(none.active).to.equal(false);
        expect(none).to.not.have.property('iconTone');
      });

      it('should go by the cache when Spotify cannot be asked', async () => {
        cache('liked', ['ta']);
        expect(await likeOf()).to.include({ active: false, iconTone: tones.likeDim });
      });

      it('should list the playlists of the linked release apart in the details', async () => {
        cache(study, ['ta']);
        cache(hot, ['ta', 'tb']);
        const { entry } = await press(other, 'i');
        const rows = Object.fromEntries(
          (await entry.choices()).map(({ field, value }) => [field, value])
        );
        expect(rows).to.include({ playlists: hot, 'other release in': study });
      });
    });

    describe('like button of a library song without a Spotify id', () => {
      const likeOf = async () => (await press(localFile, 'y')).entry;
      const lists = snapshot =>
        db.prepare("UPDATE spotify_playlists SET snapshot_id = ? WHERE id = 'liked'").run(snapshot);
      const addLocalLike = () =>
        db
          .prepare(
            `INSERT INTO spotify_playlist_tracks (playlist_id, is_local, name, artists, duration_ms)
             VALUES ('liked', 1, 'bee', 'Y', 200000)`
          )
          .run();

      it('should go by its rating while the cache does not list local files', async () => {
        addLocalSong();
        metas['/music/b.mp3'].rating = '5.0';
        lists(null);
        expect((await likeOf()).active).to.equal(true);
      });

      it('should go by the listing when the cache has it, whatever the rating', async () => {
        addLocalSong();
        metas['/music/b.mp3'].rating = '5.0';
        lists('snap');
        expect((await likeOf()).active).to.equal(false);
        addLocalLike();
        expect((await likeOf()).active).to.equal(true);
      });
    });

    it('should show a Spotify local file without a library song as not in the library, acting on nothing', async () => {
      addLocalSong();
      const { entries } = await press(strayLocal, 'y');
      expect((await actions().song(strayLocal)).status).to.deep.equal(['not in library']);
      const like = entries.find(candidate => candidate.key === 'y');
      const ignoreEntry = entries.find(candidate => candidate.key === 'x');
      expect(like.disabled).to.equal(true);
      expect(ignoreEntry.hidden).to.equal(true);
      expect(requests).to.be.empty;
    });

    it('should show the local tags of an MPD song and toggle them with + and -', async () => {
      const study1 = await tagChoice(mpd, 'Study');
      expect(study1.entry.active).to.equal(true);
      await study1.run();
      const hot1 = await tagChoice(mpd, 'Hot');
      expect(hot1.entry.active).to.equal(false);
      await hot1.run();
      expect(writes).to.deep.equal([
        ['/music/a.mp3', { context: ['-Study'] }],
        ['/music/a.mp3', { picks: ['+hot'] }]
      ]);
      expect(runs).to.deep.equal(['context=-Study X - A', 'picks=+hot X - A']);
      expect(requests).to.be.empty;
    });

    it('should set a rating but never clear the current one, and leave like and ignore to Spotify songs', async () => {
      const { entries } = await press(mpd, '1');
      const byKey = key => entries.find(entry => entry.key === key);
      expect(byKey('1')).to.include({ active: true, disabled: true });
      expect(byKey('y')).to.include({ active: false, disabled: true });
      expect(byKey('x')).to.include({ hidden: true });
      await byKey('2').run();
      expect(writes).to.deep.equal([['/music/a.mp3', { rating: '4.5' }]]);
    });

    it('should tag a Spotify song in the library locally and push the change right away', async () => {
      cache(study, ['ta']);
      db.prepare('INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)').run(
        study,
        'ta'
      );
      const { entry, run } = await tagChoice(linked, 'Study');
      expect(entry.active).to.equal(true);
      const result = await run();
      expect(writes).to.deep.equal([['/music/a.mp3', { context: ['-Study'] }]]);
      expect(requests).to.deep.equal([
        ['DELETE', `/playlists/${study}/items`, { items: [{ uri: 'spotify:track:ta' }] }]
      ]);
      expect(result.pushed).to.deep.equal([{ id: study, name: study, action: 'remove' }]);
      expect(tracksIn(study)).to.be.empty;
    });

    it('should not move a Spotify song to a rating playlist another copy disagrees on, and say so', async () => {
      const { lastInsertRowid } = db
        .prepare("INSERT INTO songs (path, mtime, size) VALUES ('copy.mp3', 1, 1)")
        .run();
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'ta')"
      ).run(lastInsertRowid);
      metas['/music/copy.mp3'] = { rating: '4.0' };
      cache(rated4, ['ta']);
      try {
        const { run } = await press(linked, '2');
        const result = await run();
        expect(writes).to.deep.equal([['/music/a.mp3', { rating: '4.5' }]]);
        expect(requests.filter(([, url]) => url.includes(rated45))).to.be.empty;
        expect(tracksIn(rated4)).to.deep.equal(['ta']);
        expect(result.pushed).to.deep.include({ id: rated45, name: rated45, action: 'skip' });
        expect(result.notice).to.equal(
          `Not added to ${rated45} on Spotify: copies of this song belong in different playlists there (musicman check --only=exclusive)`
        );
      } finally {
        delete metas['/music/copy.mp3'];
      }
    });

    it('should push from where beets moved a song the write made ready', async () => {
      const menu = songActions({
        config,
        openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
        client: () => client,
        readSongs: async files => files.map(file => [file, metas['/music/a.mp3'] || {}]),
        writeSong: async (file, assignments) => {
          writes.push([file, assignments]);
          // the write made the song ready, and beets filed it under Rated
          db.prepare("UPDATE songs SET path = 'Rated/a.mp3' WHERE path = 'a.mp3'").run();
          return mergeAssignments(metas[file], assignments);
        },
        withRun: async (label, action) => action(),
        currentFile: file => (file === '/music/a.mp3' ? '/music/Rated/a.mp3' : file)
      });
      const song = await menu.song(linked);
      const entries = await menu.entries({ ...linked, song });
      await entries.find(entry => entry.key === '2').run();
      expect(requests).to.deep.include([
        'POST',
        `/playlists/${rated45}/items`,
        { uris: ['spotify:track:ta'] }
      ]);
    });

    it('should add a Spotify song not in the library to the playlist of a button, and remove it again', async () => {
      const add = await tagChoice(remote, 'Hot');
      expect(add.entry).to.include({ active: false, disabled: false });
      await add.run();
      expect(requests).to.deep.equal([
        ['POST', `/playlists/${hot}/items`, { uris: ['spotify:track:tz'] }]
      ]);
      expect(tracksIn(hot)).to.deep.equal(['tz']);
      const synced = db.prepare('SELECT * FROM spotify_synced').all();
      expect(synced).to.be.empty;
      const remove = await tagChoice(remote, 'Hot');
      expect(remove.entry.active).to.equal(true);
      await remove.run();
      expect(requests[1]).to.deep.equal([
        'DELETE',
        `/playlists/${hot}/items`,
        { items: [{ uri: 'spotify:track:tz' }] }
      ]);
      expect(writes).to.be.empty;
    });

    it('should keep a Spotify song not in the library in one rating playlist at a time', async () => {
      cache(rated4, ['tz']);
      const { entries } = await press(remote, '2');
      expect(entries.find(entry => entry.key === '1')).to.include({ active: true, disabled: true });
      expect(entries.find(entry => entry.key === '3')).to.include({ disabled: true });
      await entries.find(entry => entry.key === '2').run();
      expect(requests.map(([method, url]) => [method, url])).to.deep.equal([
        ['DELETE', `/playlists/${rated4}/items`],
        ['POST', `/playlists/${rated45}/items`]
      ]);
    });

    it('should like and ignore Spotify songs not in the library, and disable buttons without a playlist', async () => {
      const { entries } = await press(remote, 'y');
      const byKey = key => entries.find(entry => entry.key === key);
      const nick = await tagChoice(remote, "Nick's Picks");
      expect(nick.entry).to.include({ disabled: true });
      await byKey('y').run();
      await byKey('x').run();
      expect(requests).to.deep.equal([
        ['PUT', '/me/tracks', { ids: ['tz'] }],
        ['POST', `/playlists/${ignore}/items`, { uris: ['spotify:track:tz'] }]
      ]);
      expect(tracksIn('liked')).to.deep.equal(['tz']);
      const again = await press(remote, 'y');
      expect(again.entry).to.include({ label: 'unlike', active: true });
    });

    describe('of a recommended song', () => {
      const weekly = 'weekly0000000000000000';
      const add = (id, kind, trackIds) => {
        db.prepare(
          'INSERT INTO recommend_playlists (id, name, kind, owned) VALUES (?, ?, ?, 1)'
        ).run(id, id, kind);
        cache(id, trackIds);
      };
      const did = () =>
        requests.map(([method, url]) => `${method} ${url.replace('/playlists/', '')}`);
      beforeEach(() => {
        add(weekly, 'added', ['tz', 'ta']);
        add('accepted', 'accepted', []);
        likedOnSpotify = new Set();
      });

      it('should accept it when it is liked or rated: liked, and in the accepted playlist', async () => {
        const liked = await press(remote, 'y');
        likedOnSpotify = new Set();
        const result = await liked.run();
        expect(did()).to.include.members(['PUT /me/tracks', 'POST accepted/items']);
        expect(result.notice).to.equal('Accepted: in Liked Songs and accepted');
        requests = [];
        db.prepare("DELETE FROM spotify_playlist_tracks WHERE playlist_id = 'accepted'").run();
        const rating = await press(remote, '2');
        await rating.run();
        expect(did()).to.deep.equal([
          `POST ${rated45}/items`,
          'PUT /me/tracks',
          'POST accepted/items'
        ]);
      });

      it('should take it out when it is ignored', async () => {
        const result = await (await press(remote, 'x')).run();
        expect(did()).to.deep.equal([`POST ${ignore}/items`, `DELETE ${weekly}/items`]);
        expect(tracksIn(weekly)).to.deep.equal(['ta']);
        expect(result.notice).to.equal(`Ignored: removed from ${weekly}`);
      });

      it('should accept a library song that is rated, leaving Liked Songs to its rating', async () => {
        await (await press(linked, '2')).run();
        expect(did()).to.include('POST accepted/items');
        expect(writes).to.deep.equal([['/music/a.mp3', { rating: '4.5' }]]);
      });

      it('should decide nothing when a like or an ignore is taken back', async () => {
        likedOnSpotify = new Set(['tz']);
        await (await press(remote, 'y')).run();
        expect(did()).to.deep.equal(['DELETE /me/tracks']);
      });
    });

    it('should show Liked Songs as Spotify has it now and correct the cache', async () => {
      likedOnSpotify = new Set(['tz']);
      const liked = await press(remote, 'y');
      expect(liked.entry).to.include({ label: 'unlike', active: true });
      expect(tracksIn('liked')).to.deep.equal(['tz']);
      // pressing it removes the track, it never adds it a second time
      await liked.run();
      expect(requests).to.deep.equal([['DELETE', '/me/tracks', { ids: ['tz'] }]]);

      likedOnSpotify = new Set();
      cache('liked', ['tz']);
      const unliked = await press(remote, 'y');
      expect(unliked.entry).to.include({ label: 'like', active: false });
      expect(tracksIn('liked')).to.be.empty;
    });

    it('should not record a like that Spotify already has', async () => {
      const { entry } = await press(remote, 'y');
      expect(entry.active).to.equal(false);
      // liked in the app after the menu was drawn
      likedOnSpotify = new Set(['tz']);
      const result = await entry.run();
      expect(result).to.deep.equal({ unchanged: 'liked' });
      expect(requests).to.be.empty;
    });

    it('should pick the grouping of a library song from the groupings in use, alphabetical', async () => {
      const { entry } = await press(mpd, 'g');
      expect(entry).to.include({
        label: 'genre',
        caption: 'Ambient.Artists',
        active: true,
        disabled: false
      });
      const choices = await entry.choices();
      expect(choices.map(({ label, active, disabled }) => [label, active, disabled])).to.deep.equal(
        [
          ['Ambient.Artists', true, true],
          ['Jazz', false, false],
          ['Rock.Singles', false, false]
        ]
      );
      await choices[2].run();
      expect(writes).to.deep.equal([['/music/a.mp3', { grouping: 'Rock.Singles' }]]);
      expect(runs).to.deep.equal(['grouping=Rock.Singles X - A']);
    });

    it('should tell onRated of a rating, and of a genre only for a song rated already', async () => {
      const heard = [];
      const rated = () =>
        songActions({
          config,
          openDb: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
          client: () => client,
          readSongs: async files => files.map(file => [file, metas[file] || {}]),
          writeSong: async (file, assignments) => mergeAssignments(metas[file], assignments),
          withRun: async (label, action) => action(),
          onRated: async context => {
            heard.push(context.track.file);
            return { notice: 'next' };
          }
        });
      expect(await (await press(mpd, '3', rated())).run()).to.include({ notice: 'next' });
      const genre = async () => {
        const { entry } = await press(mpd, 'g', rated());
        return (await entry.choices()).find(choice => choice.label === 'Jazz').run();
      };
      await genre();
      expect(heard).to.have.length(2);
      const { rating } = metas['/music/a.mp3'];
      metas['/music/a.mp3'].rating = '';
      try {
        await genre();
      } finally {
        metas['/music/a.mp3'].rating = rating;
      }
      expect(heard).to.have.length(2);
    });

    it('should move a Spotify song not in the library between grouping playlists', async () => {
      cache(ambient, ['tz']);
      const { entry } = await press(remote, 'g');
      expect(entry).to.include({ caption: 'Ambient.Artists', active: true });
      const choices = await entry.choices();
      // Jazz has no playlist of its own (its only entry also filters on rating)
      expect(choices.find(choice => choice.label === 'Jazz').disabled).to.equal(true);
      await choices.find(choice => choice.label === 'Rock.Singles').run();
      expect(requests.map(([method, url]) => [method, url])).to.deep.equal([
        ['DELETE', `/playlists/${ambient}/items`],
        ['POST', `/playlists/${rock}/items`]
      ]);
      expect(tracksIn(rock)).to.deep.equal(['tz']);
      expect(writes).to.be.empty;
    });

    it('should map only single grouping filters to grouping playlists', () => {
      expect(groupingTargets(config)).to.deep.equal([
        { value: 'Ambient.Artists', id: ambient },
        { value: 'Rock.Singles', id: rock }
      ]);
    });

    it('should describe songs in and out of the library', async () => {
      const menu = actions();
      const [rating, chips] = (await menu.song(linked)).details;
      expect(rating).to.match(
        /^<span foreground="#f5c542">★★★★<\/span> {2}4\.0 .*Ambient\.Artists/
      );
      expect(chips).to.include(' Run </span>').and.include(' Study </span>');
      expect((await menu.song(remote)).status).to.deep.equal(['not in library']);
      expect(stars('4.5')).to.equal('★★★★½');
      expect(songDetails({}, ['context'])).to.deep.equal(['<span alpha="50%">unrated</span>']);
    });

    it('should show the moods suggested for the song under its tags, but not the ones it has', () => {
      const details = songDetails(
        { mood: 'Mellow', context: 'Study', es_mood_suggested: 'Mellow,Upbeat' },
        ['context', 'mood'],
        { moodField: 'mood' }
      );
      expect(details).to.have.length(3);
      expect(details[1]).to.include('Study').and.include('Mellow');
      expect(details[2]).to.match(
        /^<span alpha="65%">suggested<\/span> {2}<span foreground="#dda0f0"/
      );
      expect(details[2]).to.include('Upbeat').and.not.include('Mellow');
      // every suggestion already on the song: no line
      expect(
        songDetails({ mood: 'Mellow', es_mood_suggested: 'mellow' }, ['mood'], {
          moodField: 'mood'
        })
      ).to.have.length(2);
    });

    it('should show the new moods after the suggested ones, captioned new', () => {
      const both = songDetails({ es_mood_suggested: 'Upbeat' }, ['mood'], {
        moodField: 'mood',
        newMoods: ['Melancholic', 'Epic'].map(value => ({ field: 'mood', value }))
      });
      expect(both).to.have.length(2);
      expect(both[1]).to.match(/^<span alpha="65%">suggested<\/span> {2}<span/);
      expect(both[1]).to.match(/Upbeat.*<span alpha="65%">new<\/span>.*Melancholic.*Epic/);
      const only = songDetails({}, ['mood'], {
        moodField: 'mood',
        newMoods: [{ field: 'mood', value: 'Epic' }]
      });
      expect(only[1]).to.match(/^<span alpha="65%">new<\/span> {2}<span foreground="#dda0f0"/);
    });

    it("should suggest new moods from the song's mood and theme labels, and list them in the tags submenu", async () => {
      // the mood field is context here; the library has 4 songs with scores, a.mp3 far above on
      // melancholic and study (a value the library uses), film a theme
      config.analyze = { moods: { field: 'context' }, moodthemes: { minSongs: 3, minZ: 1 } };
      const insert = db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.es_moodtheme_scores', ?)"
      );
      [0.01, 0.012, 0.011].forEach((low, i) => {
        const { lastInsertRowid } = db
          .prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)')
          .run(`other${i}.mp3`);
        insert.run(lastInsertRowid, `melancholic=${low}; study=${low}; film=${low}; love=0.1`);
      });
      const own = 'melancholic=0.09; study=0.09; film=0.09; love=0.1';
      insert.run(1, own);
      metas['/music/a.mp3'].es_moodtheme_scores = own;
      try {
        const menu = actions();
        const song = await menu.song(mpd);
        expect(song.newMoods).to.deep.equal([{ field: 'context', value: 'Melancholic' }]);
        expect(song.details.join('\n')).to.match(/new<\/span>.*Melancholic/);
        const { choices } = await tagChoice(mpd, 'Melancholic');
        const choice = choices.find(({ label }) => label === 'Melancholic');
        expect(choice).to.include({ field: 'context', active: false, fresh: true });
        expect(choice.hint).to.match(/no song has this context yet/);
        expect(choices.find(({ label }) => label === 'Study').fresh).to.equal(undefined);
        // by another name it is a tag the library has, not suggested to a song that has it
        config.analyze.moodthemes.synonyms = { Melancholic: 'hot' };
        const named = await actions().song(mpd);
        expect(named.newMoods).to.deep.equal([{ field: 'picks', value: 'Hot', known: true }]);
        expect(named.details.join('\n')).to.match(/suggested<\/span>.*Hot/);
        config.analyze.moodthemes.synonyms = { Melancholic: 'study' };
        expect((await actions().song(mpd)).newMoods).to.deep.equal([]);
        delete config.analyze.moodthemes.synonyms;
        await choice.run();
        expect(writes[0]).to.deep.equal(['/music/a.mp3', { context: ['+Melancholic'] }]);
      } finally {
        delete config.analyze;
        delete metas['/music/a.mp3'].es_moodtheme_scores;
      }
    });

    it("should suggest the moods of the song's lyrics too, the rarest first", async () => {
      const insert = db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (1, 'TXXX.mx_moods', ?)"
      );
      ['reflection', 'reflection', 'reflection', 'angst', 'angst', 'hope'].forEach(mood =>
        insert.run(mood)
      );
      config.analyze = { moods: { field: 'context' } };
      const newMoods = async moods => {
        metas['/music/a.mp3'].mx_moods = moods;
        return (await actions().song(mpd)).newMoods;
      };
      try {
        expect(await newMoods('reflection,angst,hope')).to.deep.equal([
          { field: 'context', value: 'Hope' },
          { field: 'context', value: 'Angst' }
        ]);
        // one the library has as a tag is suggested as that, unless the song has it
        expect(await newMoods('hot,study')).to.deep.equal([
          { field: 'picks', value: 'Hot', known: true }
        ]);
      } finally {
        delete config.analyze;
        delete metas['/music/a.mp3'].mx_moods;
      }
    });

    it('should keep each tag chip on one line, breaking only between chips', () => {
      const [, chips] = songDetails({ context: 'Study', picks: 'Fix Ending' }, [
        'context',
        'picks'
      ]);
      const spans = chips.match(/<span [^>]*>[^<]*<\/span>/g);
      expect(spans).to.have.length(2);
      spans.forEach(span => expect(span.replace(/^<span [^>]*>/, '')).not.to.include(' '));
      expect(spans[1]).to.include('Fix Ending');
      expect(chips).to.include('</span>  <span');
    });

    it('should put details, genre, tags, ratings, like and ignore on the main menu, without tag buttons', async () => {
      const { entries } = await press(mpd, 'e');
      expect(entries.map(({ key, label }) => [key, label])).to.deep.equal([
        ['i', 'details'],
        ['g', 'genre'],
        ['e', 'tags'],
        ['1', 'rating 4.0'],
        ['2', 'rating 4.5'],
        ['3', 'rating 5.0'],
        ['y', 'like'],
        ['x', 'ignore']
      ]);
    });

    it('should list the tags submenu with pinned tags on Alt keys, and stay open after a pick', async () => {
      const { choices, tags } = await tagChoice(mpd, 'Study');
      expect(tags).to.include({ caption: '2 tags', active: true, stay: true, columns: 6 });
      expect(choices.map(({ label, key, active }) => [label, key, active])).to.deep.equal([
        ['Study', 'Alt+a', true],
        ['Hot', 'Alt+s', false],
        ["Nick's Picks", 'Alt+d', false],
        // Cook is an extra tag; Run is on one song only, listed since the song has it
        ['Cook', undefined, false],
        ['Run', undefined, true]
      ]);
    });

    it('should keep a tag just taken off in the open tags menu', async () => {
      const menu = actions();
      const tagsOf = async () => {
        const choices = await (await press(mpd, 'e', menu)).entry.choices();
        return choices.map(({ label, active }) => [label, active]);
      };
      const before = await tagsOf();
      const { context } = metas['/music/a.mp3'];
      metas['/music/a.mp3'].context = 'Study';
      const after = await tagsOf();
      metas['/music/a.mp3'].context = context;
      expect(before).to.deep.include(['Run', true]);
      expect(after).to.deep.include(['Run', false]);
    });

    it('should apply several tags of a library song as one change', async () => {
      const { choices, tags } = await tagChoice(mpd, 'Study');
      const named = label => choices.find(choice => choice.label === label);
      await tags.apply([named('Study'), named('Cook'), named('Hot')]);
      expect(writes).to.deep.equal([
        ['/music/a.mp3', { context: ['-Study', '+Cook'], picks: ['+hot'] }]
      ]);
    });

    it('should leave the main menu room for its keys with every button', async () => {
      const { entries } = await press(mpd, 'e');
      const { maxKeys } = require('./rofi.js');
      // the playback and mode buttons (9) and q come with them
      expect(entries.length + 10).to.be.at.most(maxKeys);
    });

    it('should not list the moods suggested for the song in the tags submenu', async () => {
      config.analyze = { moods: { field: 'context' } };
      metas['/music/a.mp3'].es_mood_suggested = 'Chill';
      try {
        const { choices } = await tagChoice(mpd, 'Cook');
        expect(choices.map(({ label }) => label)).to.not.include('Chill');
        expect(choices.filter(({ caption }) => caption)).to.be.empty;
      } finally {
        delete config.analyze;
        delete metas['/music/a.mp3'].es_mood_suggested;
      }
    });

    it('should count tag values in the library case-insensitively, most used first', () => {
      expect(
        libraryTagValues(db, [
          { name: 'context', id: 'TXXX.context' },
          { name: 'picks', id: 'TXXX.picks' }
        ])
      ).to.deep.equal([
        { field: 'context', value: 'Study', count: 3 },
        { field: 'picks', value: 'Hot', count: 2 },
        { field: 'context', value: 'Run', count: 1 }
      ]);
      expect(libraryTagValues(db, [])).to.deep.equal([]);
    });

    it('should show the details of a library song: file, every tag, Spotify link and playlists', async () => {
      cache(study, ['ta']);
      const { entry } = await press(linked, 'i');
      expect(entry).to.include({ columns: 1, align: 'left' });
      const rows = (await entry.choices()).map(({ label }) => label.replace(/\s+/, ' '));
      expect(rows).to.deep.equal([
        'file /music/a.mp3',
        'size file not found',
        'rating 4.0',
        'context Run, Study',
        'grouping Ambient.Artists',
        'spotify https://open.spotify.com/track/ta',
        'uri spotify:track:ta',
        `playlists ${study}`
      ]);
    });

    it('should edit the tags of a library song from the details', async () => {
      const { entry } = await press(linked, 'i');
      expect(entry.editKey).to.equal('e');
      const rows = await entry.choices();
      const edit = name => rows.find(({ field }) => field === name).edit;
      expect(['file', 'size', 'spotify', 'uri'].map(edit)).to.deep.equal(Array(4).fill(null));
      expect(edit('context').value).to.equal('Run,Study');
      await edit('context').save('Run, Cook');
      await edit('rating').save('4.5');
      await edit('grouping').save('Jazz, Rock');
      await edit('grouping').save('');
      expect(['grouping', 'rating'].map(name => edit(name).clears)).to.deep.equal([true, false]);
      expect(writes).to.deep.equal([
        ['/music/a.mp3', { context: ['Run', 'Cook'] }],
        ['/music/a.mp3', { rating: '4.5' }],
        // not a multi value field
        ['/music/a.mp3', { grouping: 'Jazz, Rock' }],
        ['/music/a.mp3', { grouping: '' }]
      ]);
      await edit('rating')
        .save('great')
        .then(
          () => expect.fail('should reject'),
          err => expect(err.message).to.match(/number from 0 to 5/)
        );
      const { entry: outside } = await press(remote, 'i');
      expect((await outside.choices()).every(({ edit: none }) => none === null)).to.equal(true);
    });

    it('should copy the value of a details line, not its field name, and go back', async () => {
      const { entry } = await press(linked, 'i');
      expect(entry.stay).to.not.equal(true);
      const rows = await entry.choices();
      const link = rows.find(({ field }) => field === 'spotify');
      expect(await link.run()).to.deep.equal({
        notice: 'copied spotify: https://open.spotify.com/track/ta'
      });
      await rows.find(({ field }) => field === 'context').run();
      expect(copies).to.deep.equal(['https://open.spotify.com/track/ta', 'Run, Study']);
      expect(writes).to.deep.equal([]);
    });
  });

  describe('songInfo', () => {
    it('should show size and modified time of the file', () => {
      const rows = songInfo({
        track: {},
        file: '/m/a.mp3',
        meta: { title: 'A', picks: ',' },
        playlists: [],
        unset: ['title', 'instrumental'],
        stat: () => ({ size: 3145728, mtime: new Date('2026-01-02T03:04:00Z') })
      }).map(({ label }) => label.replace(/\s+/, ' '));
      expect(rows).to.deep.equal([
        'file /m/a.mp3',
        'size 3.0 MB',
        'modified 2026-01-02 03:04',
        'title A',
        'instrumental not set'
      ]);
    });

    it('should describe a Spotify track not in the library', () => {
      const rows = songInfo({
        track: { trackId: 'tz', title: 'Z', artist: 'Y', duration: 125 },
        file: null,
        meta: null,
        playlists: ['Liked Songs']
      }).map(({ label }) => label.replace(/\s+/, ' '));
      expect(rows).to.deep.equal([
        'title Z',
        'artist Y',
        'length 2:05',
        'library not in the library',
        'spotify https://open.spotify.com/track/tz',
        'uri spotify:track:tz',
        'playlists Liked Songs'
      ]);
    });
  });
});
