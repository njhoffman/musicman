const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { fetchLiked, refreshCache, toRow } = require('./cache.js');
const { recordKept, recordSynced, syncPlan, syncedTracks } = require('./plan.js');

describe('Sync Cache and Plan', () => {
  let db;
  const config = { mpd: { baseDirectory: '/music' } };
  const entry = (id, name = id) => ({
    added_at: 'x',
    is_local: false,
    item: {
      id,
      name,
      duration_ms: 1,
      artists: [{ name: 'A' }],
      album: { name: 'B' },
      external_ids: { isrc: `ISRC-${id}` }
    }
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  describe('fetchLiked', () => {
    const local = {
      added_at: 'x',
      is_local: true,
      track: { id: null, name: 'Local', duration_ms: 2000, artists: [{ name: 'A' }] }
    };
    const fake = ({ error = null } = {}) => ({
      get: sinon.stub().callsFake(async () => {
        if (error) {
          throw error;
        }
        return { snapshot_id: 'snap' };
      }),
      paginate: sinon
        .stub()
        .callsFake(async url =>
          url.startsWith('/me/tracks') ? [entry('catalog')] : [entry('catalog'), local]
        )
    });
    const withPlaylist = { sync: { likedPlaylistId: 'view1' } };

    it('should read /me/tracks without sync.likedPlaylistId', async () => {
      const client = fake();
      const { rows, snapshotId } = await fetchLiked(client, config);
      expect(client.get).to.not.have.been.called;
      expect(_.map(rows, 'track_id')).to.deep.equal(['catalog']);
      expect(snapshotId).to.equal(null);
    });

    it('should read the local files from the playlist with its snapshot', async () => {
      const client = fake();
      const { rows, snapshotId } = await fetchLiked(client, withPlaylist);
      expect(client.get).to.have.been.calledWith('/playlists/view1?fields=snapshot_id');
      expect(client.paginate.firstCall.args[0].startsWith('/playlists/view1/items?limit=100')).to.be
        .true;
      expect(_.map(rows, 'is_local')).to.deep.equal([0, 1]);
      expect(snapshotId).to.equal('snap');
    });

    it('should go back to /me/tracks when Spotify refuses the playlist', async () => {
      for (const status of [403, 404]) {
        const client = fake({ error: Object.assign(new Error('refused'), { status }) });
        const { rows, snapshotId } = await fetchLiked(client, withPlaylist);
        expect(_.map(rows, 'track_id')).to.deep.equal(['catalog']);
        expect(snapshotId).to.equal(null);
      }
    });

    it('should let other failures through instead of caching a partial answer', async () => {
      const client = fake({ error: Object.assign(new Error('down'), { status: 500 }) });
      let failure = null;
      await fetchLiked(client, withPlaylist).catch(err => {
        failure = err;
      });
      expect(failure).to.have.property('status', 500);
      expect(client.paginate).to.not.have.been.called;
    });

    it('should cache the local rows and snapshot of Liked Songs through refreshCache', async () => {
      await refreshCache(db, fake(), [], { config: withPlaylist });
      expect(
        db.prepare("SELECT snapshot_id FROM spotify_playlists WHERE id = 'liked'").get().snapshot_id
      ).to.equal('snap');
      expect(
        db
          .prepare(
            "SELECT name FROM spotify_playlist_tracks WHERE playlist_id = 'liked' AND is_local = 1"
          )
          .all()
      ).to.deep.equal([{ name: 'Local' }]);
    });
  });

  describe('refreshCache', () => {
    const client = snapshots => {
      const get = sinon.stub().callsFake(async url => {
        const id = url.match(/playlists\/(\w+)/)[1];
        return { name: `Playlist ${id}`, snapshot_id: snapshots[id] };
      });
      const paginate = sinon.stub().callsFake(async url => {
        if (url.startsWith('/me/tracks')) {
          return [{ added_at: 'x', track: { id: 'liked1', name: 'L', artists: [], album: {} } }];
        }
        return [entry('p1'), entry('p2')];
      });
      return { get, paginate };
    };
    const tracks = id =>
      db.prepare('SELECT track_id FROM spotify_playlist_tracks WHERE playlist_id = ?').all(id);

    it('should store Liked Songs and playlist tracks', async () => {
      const summary = await refreshCache(db, client({ aaa: 's1' }), ['aaa']);
      expect(summary.refreshed).to.deep.equal(['liked', 'aaa']);
      expect(tracks('liked').map(row => row.track_id)).to.deep.equal(['liked1']);
      expect(tracks('aaa').map(row => row.track_id)).to.deep.equal(['p1', 'p2']);
      expect(
        db
          .prepare("SELECT isrc FROM spotify_playlist_tracks WHERE playlist_id = 'aaa'")
          .all()
          .map(row => row.isrc)
      ).to.deep.equal(['ISRC-p1', 'ISRC-p2']);
      expect(
        db.prepare("SELECT name, snapshot_id FROM spotify_playlists WHERE id = 'aaa'").get()
      ).to.deep.include({
        name: 'Playlist aaa',
        snapshot_id: 's1'
      });
    });

    it('should report the playlists done and the tracks fetched of the one being fetched', async () => {
      const events = [];
      const paging = client({ aaa: 's1', bbb: 's2' });
      paging.paginate.callsFake(async (url, { onPage } = {}) => {
        const items = url.startsWith('/me/tracks')
          ? [{ added_at: 'x', track: { id: 'liked1', name: 'L', artists: [], album: {} } }]
          : [entry('p1'), entry('p2')];
        onPage(1, items.length);
        onPage(items.length, items.length);
        return items;
      });
      await refreshCache(db, paging, ['aaa', 'bbb'], {
        onProgress: event => events.push(_.values(event).join(' '))
      });
      expect(events).to.deep.equal([
        '0 3 Liked Songs 0 ',
        '0 3 Liked Songs 1 1',
        '0 3 Liked Songs 1 1',
        '1 3 Liked Songs 1 1',
        '1 3 Playlist aaa 1 2',
        '1 3 Playlist aaa 2 2',
        '2 3 Playlist aaa 2 2',
        '2 3 Playlist bbb 1 2',
        '2 3 Playlist bbb 2 2',
        '3 3 Playlist bbb 2 2'
      ]);
    });

    it('should not fetch playlist items again when the snapshot did not change', async () => {
      await refreshCache(db, client({ aaa: 's1' }), ['aaa']);
      const again = client({ aaa: 's1' });
      const summary = await refreshCache(db, again, ['aaa']);
      expect(summary.unchanged).to.deep.equal(['aaa']);
      expect(again.paginate).to.have.been.calledOnce;
    });

    it('should read tracks from item or track entries', () => {
      expect(
        toRow({ track: { id: 't', name: 'N', artists: [{ name: 'A' }, { name: 'B' }] } })
      ).to.include({
        track_id: 't',
        artists: 'A, B'
      });
      expect(toRow({ is_local: true, item: { id: null, name: 'Local' } })).to.include({
        track_id: null,
        is_local: 1,
        isrc: null
      });
    });
  });

  describe('syncPlan', () => {
    beforeEach(() => {
      const insertSong = db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)');
      const tag = db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', ?)"
      );
      [
        ['a.mp3', 'ta'],
        ['b.mp3', 'tb'],
        ['c.mp3', 'tc'],
        ['d.mp3', null],
        ['e.mp3', 'te']
      ].forEach(([file, trackId]) => {
        const { lastInsertRowid } = insertSong.run(file);
        if (trackId) {
          tag.run(lastInsertRowid, trackId);
        }
      });
      db.prepare("INSERT INTO spotify_playlists (id, name) VALUES ('liked', 'Liked Songs')").run();
      const remote = db.prepare(
        "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local) VALUES ('liked', ?, ?)"
      );
      remote.run('ta', 0);
      remote.run('tc', 0);
      remote.run('elsewhere', 0);
      remote.run(null, 1);
    });

    const songs = [
      { file: '/music/a.mp3', targets: ['liked'] },
      { file: '/music/b.mp3', targets: ['liked'] },
      { file: '/music/c.mp3', targets: [] },
      { file: '/music/d.mp3', targets: ['liked'] },
      { file: '/music/e.mp3', targets: ['liked'] }
    ];
    const synced = trackIds => {
      const insert = db.prepare(
        "INSERT INTO spotify_synced (playlist_id, track_id) VALUES ('liked', ?)"
      );
      trackIds.forEach(trackId => insert.run(trackId));
    };
    const ids = (list, key) => list.map(item => item[key]);

    it('should leave cached playlists that are not in sync.playlists out of the plan', () => {
      const mapped = 'MappedPlaylist00000000';
      const unmapped = 'UnmappedPlaylist000000';
      const playlist = db.prepare('INSERT INTO spotify_playlists (id, name) VALUES (?, ?)');
      const track = db.prepare(
        'INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local) VALUES (?, ?, 0)'
      );
      const wasSynced = db.prepare(
        'INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)'
      );
      [mapped, unmapped].forEach(id => {
        playlist.run(id, id);
        // a library song that was in sync (--prune would remove it), and one the library lacks
        ['tc', 'elsewhere'].forEach(trackId => track.run(id, trackId));
        wasSynced.run(id, 'tc');
      });
      const withMapped = {
        ...config,
        library: { tags: [] },
        sync: { playlists: [{ filter: 'rating:5', playlist: mapped }] }
      };
      const planned = list =>
        syncPlan(db, list, songs).map(({ id, prune, pull }) => [
          id,
          ids(prune, 'track_id'),
          ids(pull, 'track_id').includes('elsewhere')
        ]);
      expect(planned(withMapped).slice(1)).to.deep.equal([[mapped, ['tc'], true]]);
      expect(ids(syncPlan(db, config, songs), 'id')).to.deep.equal(['liked']);
    });

    it('should leave sync.ignorePlaylist out of the targets and its tracks out of pull', () => {
      const ignoreId = 'IgnorePlaylist00000000';
      db.prepare("INSERT INTO spotify_playlists (id, name) VALUES (?, 'Ignore')").run(ignoreId);
      db.prepare(
        "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local) VALUES (?, 'elsewhere', 0)"
      ).run(ignoreId);
      const plan = syncPlan(db, { ...config, sync: { ignorePlaylist: ignoreId } }, songs);
      expect(plan.map(target => target.id)).to.deep.equal(['liked']);
      expect(plan[0].pull).to.be.empty;
    });

    it('should report songs to add, without ids, and to pull', () => {
      const [liked] = syncPlan(db, config, songs);
      expect(liked).to.include({ name: 'Liked Songs', remote: 4, local: 4 });
      expect(liked.add.map(song => [song.file, song.trackId])).to.deep.equal([
        ['/music/b.mp3', 'tb'],
        ['/music/e.mp3', 'te']
      ]);
      expect(ids(liked.noId, 'file')).to.deep.equal(['/music/d.mp3']);
      expect(ids(liked.pull, 'track_id')).to.deep.equal(['elsewhere']);
      expect(liked.inSync).to.deep.equal(['ta']);
    });

    it('should tell the songs Spotify has no track for that are in the target as local tracks', () => {
      const id = db.prepare("SELECT id FROM songs WHERE path = 'd.mp3'").get().id;
      db.prepare('UPDATE songs SET duration = 200.4 WHERE id = ?').run(id);
      const frame = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      frame.run(id, 'TPE1', 'Artist');
      frame.run(id, 'TIT2', 'Title');
      db.prepare("INSERT INTO spotify_matches (song_id, status) VALUES (?, 'missing')").run(id);
      expect(
        syncPlan(db, config, songs)[0].localFiles.pending.map(song => song.file)
      ).to.deep.equal(['/music/d.mp3']);
      db.prepare(
        `INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local, name, artists, duration_ms)
         VALUES ('liked', NULL, 1, 'Title', 'Artist', 200000), ('liked', NULL, 1, 'Gone', 'Artist', 1000)`
      ).run();
      const [liked] = syncPlan(db, config, songs);
      expect(liked.noId[0].tags).to.deep.include({
        artist: 'Artist',
        title: 'Title',
        duration: 200.4
      });
      expect(liked.localFiles.added.map(song => song.file)).to.deep.equal(['/music/d.mp3']);
      expect(liked.localFiles.pending).to.be.empty;
      // the nameless local track of the fixture is none of the songs either
      expect(liked.localFiles.stray.map(track => track.name)).to.have.members([null, 'Gone']);
    });

    describe('songs confirmed in Liked Songs', () => {
      let directory;
      const confirmedConfig = () => ({
        ...config,
        sync: { uploadDirectory: directory }
      });
      const setSnapshot = snapshot =>
        db.prepare("UPDATE spotify_playlists SET snapshot_id = ? WHERE id = 'liked'").run(snapshot);

      beforeEach(() => {
        const id = db.prepare("SELECT id FROM songs WHERE path = 'd.mp3'").get().id;
        db.prepare("INSERT INTO spotify_matches (song_id, status) VALUES (?, 'missing')").run(id);
        const frame = db.prepare(
          'INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)'
        );
        frame.run(id, 'TPE1', 'Artist');
        frame.run(id, 'TIT2', 'Title');
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-plan-'));
        fs.writeFileSync(
          path.join(directory, 'export.json'),
          JSON.stringify({ confirmed: { liked: ['d.mp3'] } })
        );
      });

      afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

      it('should count them as added when the cache does not list local files', () => {
        setSnapshot(null);
        const [liked] = syncPlan(db, confirmedConfig(), songs);
        expect(liked.listsLocal).to.equal(false);
        expect(liked.localFiles.confirmed).to.equal(1);
        expect(_.map(liked.localFiles.added, 'file')).to.deep.equal(['/music/d.mp3']);
      });

      it('should go by the listing when the cache has it, so an unliked song is pending again', () => {
        setSnapshot('snap');
        const [liked] = syncPlan(db, confirmedConfig(), songs);
        expect(liked.listsLocal).to.equal(true);
        expect(liked.localFiles.confirmed).to.equal(0);
        expect(_.map(liked.localFiles.pending, 'file')).to.deep.equal(['/music/d.mp3']);
      });
    });

    it('should give each song without an id its match status, null when never looked up', () => {
      expect(syncPlan(db, config, songs)[0].noId.map(song => song.match)).to.deep.equal([null]);
      db.prepare(
        "INSERT INTO spotify_matches (song_id, status) SELECT id, 'missing' FROM songs WHERE path = 'd.mp3'"
      ).run();
      expect(syncPlan(db, config, songs)[0].noId.map(song => song.match)).to.deep.equal([
        'missing'
      ]);
    });

    it('should treat tracks only on Spotify as added there when they were never in sync', () => {
      const [liked] = syncPlan(db, config, songs);
      expect(liked.prune).to.be.empty;
      expect(liked.spotifyAdded.map(track => [track.track_id, track.file])).to.deep.equal([
        ['tc', '/music/c.mp3']
      ]);
    });

    it('should tell local changes from changes made on Spotify by the last synced state', () => {
      synced(['ta', 'tc', 'te']);
      const [liked] = syncPlan(db, config, songs);
      // c was in sync and its tags changed locally: prune; e was in sync and was removed on Spotify
      expect(ids(liked.prune, 'track_id')).to.deep.equal(['tc']);
      expect(liked.spotifyAdded).to.be.empty;
      expect(ids(liked.spotifyRemoved, 'trackId')).to.deep.equal(['te']);
      expect(ids(liked.add, 'trackId')).to.deep.equal(['tb']);
    });

    it('should leave songs outside sync.scope alone where they are on Spotify', () => {
      synced(['ta', 'tc']);
      const scoped = songs.map(song =>
        song.file === '/music/c.mp3' ? { ...song, outOfScope: true } : song
      );
      const [liked] = syncPlan(db, config, scoped);
      // c is on Spotify and was in sync, but outside the scope it is neither pruned nor pulled
      expect(liked.prune).to.be.empty;
      expect(liked.spotifyAdded).to.be.empty;
      expect(ids(liked.pull, 'track_id')).to.deep.equal(['elsewhere']);
    });

    it('should remove the track of a song taken out of the library instead of pulling it', () => {
      // 'elsewhere' was the track of a compilation copy dropped in favor of its album copy
      db.prepare(
        "INSERT INTO excluded_songs (path, track_id, kept) VALUES ('comp/e.mp3', 'elsewhere', 'a.mp3')"
      ).run();
      const [liked] = syncPlan(db, config, songs);
      expect(liked.reject.map(track => [track.track_id, track.file])).to.deep.equal([
        ['elsewhere', '/music/comp/e.mp3']
      ]);
      expect(liked.pull).to.be.empty;
    });

    it('should list tracks rejected in review for removal instead of as downloads', () => {
      // 'elsewhere' was pushed for e.mp3, rejected in review, and e.mp3 is unlinked
      const songId = db.prepare("SELECT id FROM songs WHERE path = 'e.mp3'").get().id;
      db.prepare(
        `INSERT INTO spotify_matches (song_id, status, rejected) VALUES (?, 'rejected', '["elsewhere"]')`
      ).run(songId);
      // added to Spotify by hand, it is neither removed nor pulled
      const byHand = syncPlan(db, config, songs)[0];
      expect(byHand.reject).to.be.empty;
      expect(byHand.pull).to.be.empty;
      db.prepare(
        "INSERT INTO spotify_synced (playlist_id, track_id) VALUES ('liked', 'elsewhere')"
      ).run();
      const [liked] = syncPlan(db, config, songs);
      expect(liked.reject.map(track => [track.track_id, track.file])).to.deep.equal([
        ['elsewhere', '/music/e.mp3']
      ]);
      expect(liked.pull).to.be.empty;
      // it stays known as musicman's until it is removed
      recordSynced(db, [liked]);
      expect(syncPlan(db, config, songs)[0].reject).to.have.length(1);
    });

    describe('with several files linked to one track', () => {
      // c2.mp3 is a second copy of c.mp3 (track tc), e.g. from a compilation
      beforeEach(() => {
        const { lastInsertRowid } = db
          .prepare("INSERT INTO songs (path, mtime, size) VALUES ('c2.mp3', 1, 1)")
          .run();
        db.prepare(
          "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'tc')"
        ).run(lastInsertRowid);
      });
      const copy = (targets, extra = {}) => [
        ...songs,
        { file: '/music/c2.mp3', targets, ...extra }
      ];

      it('should keep a track in sync when any copy belongs, even if another copy does not', () => {
        synced(['ta', 'tc']);
        const [liked] = syncPlan(db, config, copy(['liked']));
        expect(liked.prune).to.be.empty;
        expect(liked.spotifyAdded).to.be.empty;
        expect(liked.inSync).to.deep.equal(['ta', 'tc']);
      });

      it('should prune a track only when no copy belongs, listing every copy', () => {
        synced(['ta', 'tc']);
        const [liked] = syncPlan(db, config, copy([]));
        expect(liked.prune.map(track => [track.track_id, track.files])).to.deep.equal([
          ['tc', ['/music/c.mp3', '/music/c2.mp3']]
        ]);
      });

      it('should list every copy of a track added on Spotify', () => {
        const [liked] = syncPlan(db, config, copy([]));
        expect(liked.spotifyAdded.map(track => track.files)).to.deep.equal([
          ['/music/c.mp3', '/music/c2.mp3']
        ]);
      });

      describe('in playlists a song belongs in at most one of (rating, grouping)', () => {
        const r4 = '0000000000000000000004';
        const r5 = '0000000000000000000005';
        const study = '000000000000000000000s';
        const url = id => `https://open.spotify.com/playlist/${id}`;
        const exclusiveConfig = {
          ...config,
          library: { tags: [{ name: 'context', id: 'TXXX.Context', multi: true }] },
          sync: {
            playlists: [
              { filter: 'rating:4.0-4.0', playlist: url(r4) },
              { filter: 'rating:5.0-5.0', playlist: url(r5) },
              { filter: 'context:Study', playlist: url(study) }
            ]
          }
        };
        beforeEach(() => {
          const insert = db.prepare('INSERT INTO spotify_playlists (id, name) VALUES (?, ?)');
          insert.run(r4, 'Rating 4.0');
          insert.run(r5, 'Rating 5.0');
          insert.run(study, 'Study');
        });
        const plan = (c, c2) =>
          _.keyBy(
            syncPlan(db, exclusiveConfig, [
              ..._.reject(songs, { file: '/music/c.mp3' }),
              { file: '/music/c.mp3', targets: c },
              { file: '/music/c2.mp3', targets: c2 }
            ]),
            'name'
          );

        it('should add a track whose copies disagree to none of them, listed as conflict', () => {
          const targets = plan([r4, study], [r5, study]);
          ['Rating 4.0', 'Rating 5.0'].forEach(name => {
            expect(targets[name].add).to.be.empty;
            expect(targets[name].conflict.map(song => song.trackId)).to.deep.equal(['tc']);
          });
          // other playlists still get the track
          expect(_.uniq(targets.Study.add.map(song => song.trackId))).to.deep.equal(['tc']);
          expect(targets.Study.conflict).to.be.empty;
        });

        it('should add a track whose copies agree', () => {
          const targets = plan([r5], [r5]);
          expect(_.uniq(targets['Rating 5.0'].add.map(song => song.trackId))).to.deep.equal(['tc']);
          expect(targets['Rating 5.0'].conflict).to.be.empty;
        });

        it('should keep a disagreeing track where it is and not prune it', () => {
          db.prepare(
            "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local) VALUES (?, 'tc', 0)"
          ).run(r4);
          db.prepare("INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, 'tc')").run(r4);
          const targets = plan([r4], [r5]);
          expect(targets['Rating 4.0'].prune).to.be.empty;
          expect(targets['Rating 4.0'].inSync).to.deep.equal(['tc']);
          expect(targets['Rating 5.0'].add).to.be.empty;
          expect(targets['Rating 5.0'].conflict.map(song => song.trackId)).to.deep.equal(['tc']);
        });
      });

      it('should leave a track alone when any copy is outside sync.scope', () => {
        synced(['ta', 'tc']);
        const [liked] = syncPlan(db, config, copy([], { outOfScope: true }));
        expect(liked.prune).to.be.empty;
        expect(liked.spotifyAdded).to.be.empty;
      });
    });

    describe('with another release of a library song on Spotify', () => {
      // ta2 is another release (the single, say) of a.mp3's track ta: the same ISRC
      const other = 'p0000000000000000000o1';
      const isrc = (file, value, frame = 'TXXX.sp_isrc') =>
        db
          .prepare(
            `INSERT INTO song_tags (song_id, frame_id, value)
             SELECT id, ?, ? FROM songs WHERE path = ?`
          )
          .run(frame, value, file);
      const inOther = (...trackIds) => {
        const insert = db.prepare(
          'INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local, isrc) VALUES (?, ?, 0, ?)'
        );
        trackIds.forEach(trackId =>
          insert.run(other, trackId, trackId.startsWith('ta') ? 'US1' : null)
        );
      };
      const planFor = (aTargets, planConfig = config) =>
        _.keyBy(
          syncPlan(
            db,
            {
              ...planConfig,
              library: { tags: [] },
              sync: { playlists: [{ filter: 'rating:5', playlist: other }] }
            },
            songs.map(song =>
              song.file === '/music/a.mp3' ? { ...song, targets: aTargets } : song
            )
          ),
          'id'
        )[other];

      beforeEach(() => {
        db.prepare("INSERT INTO spotify_playlists (id, name) VALUES (?, 'Other')").run(other);
        isrc('a.mp3', 'US1');
      });

      it('should count it as the song: not pulled, and the song not added next to it', () => {
        inOther('ta2');
        const target = planFor(['liked', other]);
        expect(target.pull).to.be.empty;
        expect(target.add).to.be.empty;
        expect(target.inSync).to.deep.equal(['ta']);
      });

      it('should give the song the target as added on Spotify when its tags lack it', () => {
        inOther('ta2');
        const target = planFor(['liked']);
        expect(target.pull).to.be.empty;
        expect(
          target.spotifyAdded.map(track => [track.track_id, track.libraryId, track.file])
        ).to.deep.equal([['ta2', 'ta', '/music/a.mp3']]);
      });

      it('should count a recording several songs have as the copy that belongs in the target', () => {
        // a.mp3 (ta) and b.mp3 (tb) are one recording: an unrated compilation copy and the rated album
        // track; the target holds a third release of it, ta2, which stands for b, the one that belongs
        isrc('b.mp3', 'US1');
        inOther('ta2');
        db.prepare("INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, 'tb')").run(
          other
        );
        const target = _.keyBy(
          syncPlan(
            db,
            {
              ...config,
              library: { tags: [] },
              sync: { playlists: [{ filter: 'rating:5', playlist: other }] }
            },
            songs.map(song =>
              song.file === '/music/b.mp3' ? { ...song, targets: ['liked', other] } : song
            )
          ),
          'id'
        )[other];
        expect(target.inSync).to.deep.equal(['tb']);
        expect(target.spotifyRemoved).to.be.empty;
        expect(target.spotifyAdded).to.be.empty;
      });

      it('should count a release of a recording no copy belongs to as the copy within sync.scope', () => {
        // a.mp3 (ta) is outside sync.scope and has the lower id; b.mp3 (tb) is within it
        isrc('b.mp3', 'US1');
        inOther('ta2');
        const target = _.keyBy(
          syncPlan(
            db,
            {
              ...config,
              library: { tags: [] },
              sync: { playlists: [{ filter: 'rating:5', playlist: other }] }
            },
            songs.map(song =>
              song.file === '/music/a.mp3' ? { ...song, outOfScope: true, targets: [] } : song
            )
          ),
          'id'
        )[other];
        expect(target.spotifyAdded.map(track => [track.track_id, track.libraryId])).to.deep.equal([
          ['ta2', 'tb']
        ]);
      });

      it('should record the changes the library wins the other way round', () => {
        db.prepare("INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, 'tr')").run(
          other
        );
        recordKept(db, [
          { targetId: other, trackId: 'ta', change: 'added' },
          { targetId: other, trackId: 'tr', change: 'removed' },
          { targetId: other, trackId: null, change: 'added' }
        ]);
        expect(
          ids(
            db.prepare('SELECT track_id FROM spotify_synced WHERE playlist_id = ?').all(other),
            'track_id'
          )
        ).to.deep.equal(['ta']);
      });

      it('should add the target once when both releases are in it', () => {
        inOther('ta', 'ta2');
        expect(planFor(['liked']).spotifyAdded.map(track => track.libraryId)).to.deep.equal(['ta']);
      });

      it('should prune both releases by their own ids and record the library track as synced', () => {
        inOther('ta', 'ta2');
        db.prepare("INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, 'ta')").run(
          other
        );
        const target = planFor(['liked']);
        expect(ids(target.prune, 'track_id')).to.deep.equal(['ta', 'ta2']);
        recordSynced(db, [target]);
        expect(
          ids(
            db.prepare('SELECT track_id FROM spotify_synced WHERE playlist_id = ?').all(other),
            'track_id'
          )
        ).to.deep.equal(['ta']);
      });

      it('should pull a track without an ISRC or with one no song has', () => {
        inOther('tx');
        db.prepare(
          "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local, isrc) VALUES (?, 'ty', 0, 'US9')"
        ).run(other);
        expect(ids(planFor(['liked']).pull, 'track_id')).to.deep.equal(['tx', 'ty']);
      });

      it('should not pull another release with the artist, title and length of a library song', () => {
        isrc('a.mp3', 'Artist A', 'TPE1');
        isrc('a.mp3', "Freedom! '90 - Remastered", 'TIT2');
        db.prepare("UPDATE songs SET duration = 398 WHERE path = 'a.mp3'").run();
        const insert = db.prepare(
          `INSERT INTO spotify_playlist_tracks (playlist_id, track_id, is_local, name, artists, album, duration_ms, isrc)
           VALUES (?, ?, 0, ?, ?, ?, ?, 'US9')`
        );
        // another edit of it, 9 s shorter: the song
        insert.run(other, 'tedit', "Freedom! '90", 'Artist A, Guest', 'Hits', 389000);
        // a live album's, an acoustic one, and one a minute longer: other recordings
        insert.run(other, 'tlive', "Freedom! '90", 'Artist A', 'Live: At Home', 395000);
        insert.run(other, 'tacou', "Freedom! '90 (acoustic)", 'Artist A', 'Hits', 398000);
        insert.run(other, 'tlong', "Freedom! '90", 'Artist A', 'Hits', 460000);
        expect(ids(planFor(['liked']).pull, 'track_id')).to.deep.equal(['tlive', 'tacou', 'tlong']);
      });

      it('should not count a release rejected in review as the song', () => {
        inOther('ta2');
        const songId = db.prepare("SELECT id FROM songs WHERE path = 'e.mp3'").get().id;
        db.prepare(
          `INSERT INTO spotify_matches (song_id, status, rejected) VALUES (?, 'rejected', '["ta2"]')`
        ).run(songId);
        db.prepare('INSERT INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)').run(
          other,
          'ta2'
        );
        const target = planFor(['liked']);
        expect(target.spotifyAdded).to.be.empty;
        expect(ids(target.reject, 'track_id')).to.deep.equal(['ta2']);
      });

      it('should read the ISRC from the field spotify.fields names', () => {
        db.prepare("DELETE FROM song_tags WHERE frame_id = 'TXXX.sp_isrc'").run();
        isrc('a.mp3', 'US1', 'TXXX.my_isrc');
        inOther('ta2');
        const custom = {
          ...config,
          spotify: { fields: [{ path: 'track.external_ids.isrc', name: 'my_isrc' }] }
        };
        expect(planFor(['liked', other], custom).pull).to.be.empty;
        expect(ids(planFor(['liked', other]).pull, 'track_id')).to.deep.equal(['ta2']);
      });
    });

    it('should record the agreed tracks and keep unresolved changes as they were', () => {
      const stored = () =>
        ids(db.prepare('SELECT track_id FROM spotify_synced ORDER BY track_id').all(), 'track_id');
      recordSynced(db, syncPlan(db, config, songs));
      // only ta is agreed on; tb (add) and tc (added on Spotify) stay out until resolved
      expect(stored()).to.deep.equal(['ta']);

      synced(['tc', 'te']);
      recordSynced(db, syncPlan(db, config, songs));
      expect(stored()).to.deep.equal(['ta', 'tc', 'te']);
      expect(syncedTracks(db).liked).to.be.an.instanceOf(Set);
    });
  });
});
