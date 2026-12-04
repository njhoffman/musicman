const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { syncTagDefinitions } = require('../db/tags.js');
const { updateDatabase } = require('../db/update.js');
const { testImage } = require('../../test/images.js');
const {
  acceptReview,
  matchSongs,
  recheckMatches,
  rejectReview,
  rejectedTracks,
  reviewItems,
  songFields
} = require('./match.js');

describe('Spotify Id Matching', () => {
  let db;
  let library;
  let config;
  const file = name => path.join(library, name);
  const songs = names => names.map(name => ({ file: file(name), meta: {}, targets: ['liked'] }));
  const customTag = (name, description) =>
    (NodeId3.read(file(name)).raw.TXXX || [])
      .filter(t => t.description === description)
      .map(t => t.value)[0];
  const spotifyId = name => customTag(name, 'sp_track_id');
  const track = (id, name, artist, seconds) => ({
    id,
    name,
    artists: [{ name: artist }],
    album: { name: 'Album' },
    duration_ms: seconds * 1000
  });

  // fake Web API client answering searches from a table of query -> tracks, and track, album, and
  // artist batches from a table of id -> object
  const fakeClient = (answers, objects = {}) => {
    const queries = [];
    return {
      queries,
      get: async url => {
        const batch = url.match(/^\/(tracks|albums|artists)\?ids=(.*)$/);
        if (batch) {
          queries.push(url);
          return { [batch[1]]: batch[2].split(',').map(id => objects[id] || null) };
        }
        const query = new URL(`https://x${url}`).searchParams.get('q');
        queries.push(query);
        return { tracks: { items: answers[query] || [] } };
      }
    };
  };

  beforeEach(async () => {
    library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-match-'));
    fs.cpSync(path.join(process.cwd(), 'test/data/source/dir1'), library, { recursive: true });
    NodeId3.update({ ISRC: 'ISRC0001' }, file('testFile02.mp3'));
    config = {
      mpd: { baseDirectory: library },
      rating: { tag: 'POPM', max: 5 },
      library: {
        tags: [
          { id: 'TPE1', name: 'artist' },
          { id: 'TIT2', name: 'title' }
        ]
      },
      tags: []
    };
    db = openDatabase(':memory:');
    syncTagDefinitions(db, config);
    await updateDatabase(db, { config, target: library });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(library, { recursive: true, force: true });
  });

  const meta = name => {
    const { raw } = NodeId3.read(file(name));
    return { artist: raw.TPE1, title: raw.TIT2 };
  };

  it('should write beets, ISRC, and search matches to files and the database', async () => {
    const searched = meta('testFile03.mp3');
    const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
    const client = fakeClient({
      'isrc:ISRC0001': [
        track(
          'isrc-id',
          meta('testFile02.mp3').title,
          'Anyone',
          db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile02.mp3').duration
        )
      ],
      [`track:"${searched.title}" artist:"${searched.artist}"`]: [
        track('search-id', searched.title, searched.artist, row.duration)
      ]
    });
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: songs(['testFile01.mp3', 'testFile02.mp3', 'testFile03.mp3']),
      beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']])
    });

    expect(summary).to.include({ targets: 3, match: 3, review: 0, missing: 0, failed: 0 });
    expect(summary.bySource).to.deep.equal({ beets: 1, isrc: 1, search: 1 });
    expect(spotifyId('testFile01.mp3')).to.equal('beets-id');
    expect(spotifyId('testFile02.mp3')).to.equal('isrc-id');
    expect(spotifyId('testFile03.mp3')).to.equal('search-id');
    const stored = db
      .prepare(
        `SELECT value FROM song_tags t JOIN songs s ON s.id = t.song_id
         WHERE s.path = ? AND t.frame_id = 'TXXX.sp_track_id'`
      )
      .get('testFile03.mp3');
    expect(stored.value).to.equal('search-id');
  });

  it('should match songs in no Spotify target, like unrated imports', async () => {
    const searched = meta('testFile03.mp3');
    const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
    const client = fakeClient({
      [`track:"${searched.title}" artist:"${searched.artist}"`]: [
        track('search-id', searched.title, searched.artist, row.duration)
      ]
    });
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: [{ file: file('testFile03.mp3'), meta: {}, targets: [] }]
    });
    expect(summary).to.include({ targets: 1, match: 1 });
    expect(spotifyId('testFile03.mp3')).to.equal('search-id');
  });

  describe('original albums (releases)', () => {
    const duration = () =>
      db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile02.mp3').duration;
    const onRelease = (id, seconds, album) => ({
      ...track(id, meta('testFile02.mp3').title, 'Anyone', seconds),
      album
    });
    const compilation = { id: 'hits', name: 'Hits', album_type: 'compilation' };

    beforeEach(async () => {
      NodeId3.update(
        {
          userDefinedText: [
            { description: 'sp_track_id', value: 'comp-id' },
            { description: 'sp_album', value: 'Hits' },
            { description: 'sp_album_type', value: 'compilation' },
            { description: 'sp_fetched_at', value: new Date().toISOString() }
          ]
        },
        file('testFile02.mp3')
      );
      await updateDatabase(db, { config, target: library });
    });

    it('should replace a compilation match with the same recording on its album', async () => {
      const results = [];
      const client = fakeClient({
        'isrc:ISRC0001': [
          onRelease('comp-id', duration(), compilation),
          onRelease('album-id', duration(), { id: 'own', name: 'Own', album_type: 'album' })
        ]
      });
      const summary = await matchSongs({
        db,
        config,
        client,
        releases: true,
        songs: songs(['testFile02.mp3']),
        onSong: (status, item, result) => results.push([status, result.replaces])
      });
      expect(summary).to.include({ match: 1 });
      expect(results).to.deep.equal([['match', 'comp-id']]);
      expect(spotifyId('testFile02.mp3')).to.equal('album-id');
    });

    it('should keep the match and report an album version that is only probable', async () => {
      const results = [];
      const comp = onRelease('comp-id', duration(), compilation);
      const client = fakeClient(
        {
          'isrc:ISRC0001': [
            onRelease('album-id', duration() + 20, { name: 'Own', album_type: 'album' })
          ]
        },
        { 'comp-id': comp }
      );
      await matchSongs({
        db,
        config,
        client,
        releases: true,
        songs: songs(['testFile02.mp3']),
        onSong: (status, item, result) => results.push([status, _.get(result, 'alternative.id')])
      });
      expect(results).to.deep.equal([['refresh', 'album-id']]);
      expect(spotifyId('testFile02.mp3')).to.equal('comp-id');
    });

    it('should leave compilation matches accepted in review and runs without releases', async () => {
      const songId = db.prepare('SELECT id FROM songs WHERE path = ?').get('testFile02.mp3').id;
      const client = fakeClient({});
      await matchSongs({ db, config, client, songs: songs(['testFile02.mp3']) });
      db.prepare(
        `INSERT INTO spotify_matches (song_id, status, track_id, source, checked_at, reviewed_at)
         VALUES (?, 'match', 'comp-id', 'search', datetime('now'), datetime('now'))`
      ).run(songId);
      await matchSongs({ db, config, client, releases: true, songs: songs(['testFile02.mp3']) });
      expect(client.queries).to.be.empty;
    });
  });

  it('should never match a song to a track in sync.ignorePlaylist', async () => {
    const ignoreId = 'IgnorePlaylist00000000';
    db.prepare("INSERT INTO spotify_playlists (id, name) VALUES (?, 'Ignore')").run(ignoreId);
    db.prepare(
      "INSERT INTO spotify_playlist_tracks (playlist_id, track_id) VALUES (?, 'beets-id')"
    ).run(ignoreId);
    const summary = await matchSongs({
      db,
      config: { ...config, sync: { ignorePlaylist: ignoreId } },
      client: fakeClient({}),
      songs: songs(['testFile01.mp3']),
      beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']])
    });
    expect(summary).to.include({ match: 0 });
    expect(spotifyId('testFile01.mp3')).to.equal(undefined);
  });

  it('should keep probable matches for review and remember misses', async () => {
    const reviewed = meta('testFile01.mp3');
    const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile01.mp3');
    const client = fakeClient({
      [`track:"${reviewed.title}" artist:"${reviewed.artist}"`]: [
        track('maybe', reviewed.title, reviewed.artist, row.duration + 20)
      ]
    });
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: songs(['testFile01.mp3', 'testFile03.mp3'])
    });
    expect(summary).to.include({ match: 0, review: 1, missing: 1 });
    expect(spotifyId('testFile01.mp3')).to.be.undefined;
    expect(reviewItems(db, config).map(item => [item.path, item.candidate.id])).to.deep.equal([
      ['testFile01.mp3', 'maybe']
    ]);

    // checked recently, so neither is looked up again
    const again = fakeClient({});
    expect(
      await matchSongs({
        db,
        config,
        client: again,
        songs: songs(['testFile01.mp3', 'testFile03.mp3'])
      })
    ).to.include({
      cached: 2
    });
    expect(again.queries).to.be.empty;
  });

  it('should skip songs that already have a Spotify id, and match songs outside sync.scope', async () => {
    NodeId3.update(
      {
        userDefinedText: [
          { description: 'sp_track_id', value: 'existing' },
          { description: 'sp_fetched_at', value: new Date().toISOString() }
        ]
      },
      file('testFile01.mp3')
    );
    await updateDatabase(db, { config, target: library });
    const client = fakeClient({});
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: [
        ...songs(['testFile01.mp3']),
        { file: file('testFile02.mp3'), meta: {}, targets: [], outOfScope: true }
      ]
    });
    expect(summary).to.include({ targets: 2, tagged: 1, missing: 1 });
    expect(client.queries).to.include('isrc:ISRC0001');
  });

  describe('Spotify fields', () => {
    const custom = name =>
      Object.fromEntries(
        (NodeId3.read(file(name)).raw.TXXX || []).map(t => [t.description, t.value])
      );
    const fullTrack = {
      id: 'beets-id',
      name: 'Spotify Title',
      popularity: 61,
      artists: [{ id: 'artist-1', name: 'Spotify Artist' }],
      album: { id: 'album-1', name: 'Spotify Album' },
      external_ids: { isrc: 'USABC0000001' }
    };
    const now = new Date('2026-10-20T10:00:00Z');

    beforeEach(async () => {
      config.tags = [{ id: 'TSRC', name: 'isrc_code' }];
      config.spotify = {
        fields: [
          { path: 'track.name', name: 'sp_title', fallback: 'title' },
          { path: 'track.popularity', name: 'sp_popularity' },
          { path: 'track.external_ids.isrc', name: 'sp_isrc', fallback: 'isrc_code' },
          { path: 'artist.genres[]', name: 'sp_genres', multi: true }
        ],
        ignore: ['album', 'artists', 'artist.id']
      };
    });

    it('should write mapped fields and fill only empty standard tags', async () => {
      const results = [];
      const before = meta('testFile01.mp3');
      const summary = await matchSongs({
        db,
        config,
        client: fakeClient(
          {},
          { 'beets-id': fullTrack, 'artist-1': { id: 'artist-1', genres: ['rock'], popularity: 3 } }
        ),
        songs: songs(['testFile01.mp3']),
        beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']]),
        now,
        onSong: (status, item, result) => results.push([status, result.writes])
      });
      expect(custom('testFile01.mp3')).to.include({
        sp_track_id: 'beets-id',
        sp_fetched_at: '2026-10-20T10:00:00.000Z',
        sp_title: 'Spotify Title',
        sp_popularity: '61',
        sp_isrc: 'USABC0000001',
        sp_genres: 'rock'
      });
      // the title is kept, the empty ISRC is filled
      expect(meta('testFile01.mp3').title).to.equal(before.title);
      expect(NodeId3.read(file('testFile01.mp3')).raw.TSRC).to.equal('USABC0000001');
      const [[status, writes]] = results;
      expect(status).to.equal('match');
      expect(_.map(writes.filled, 'name')).to.deep.equal(['isrc_code']);
      expect(_.map(writes.kept, 'name')).to.deep.equal(['title']);
      expect(summary.unassigned).to.deep.equal({ 'artist.popularity': 1 });
    });

    it('should save the first artist photo for offline use, except in a dry run', async () => {
      const imageDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-artists-'));
      const urls = [];
      const imageFetch = async url => {
        urls.push(url);
        return { ok: true, status: 200, arrayBuffer: async () => testImage('jpeg') };
      };
      const artist = { id: 'artist-1', genres: ['rock'], images: [{ url: 'https://i/big' }] };
      const run = dryRun =>
        matchSongs({
          db,
          config,
          client: fakeClient({}, { 'beets-id': fullTrack, 'artist-1': artist }),
          songs: songs(['testFile01.mp3']),
          beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']]),
          refresh: true,
          dryRun,
          imageDirectory,
          imageFetch
        });
      try {
        expect((await run(true)).artistImages.saved).to.be.empty;
        expect(urls).to.be.empty;
        const summary = await run(false);
        expect(summary.artistImages).to.deep.equal({ saved: ['artist-1'], failed: [] });
        expect(fs.readdirSync(imageDirectory)).to.deep.equal(['artist-1.jpg']);
        expect(urls).to.deep.equal(['https://i/big']);
      } finally {
        fs.rmSync(imageDirectory, { recursive: true, force: true });
      }
    });

    it('should refresh fields that were never fetched or are older than refreshDays', async () => {
      const tag = (name, fetchedAt) =>
        NodeId3.update(
          {
            userDefinedText: [
              { description: 'sp_track_id', value: 'beets-id' },
              ...(fetchedAt ? [{ description: 'sp_fetched_at', value: fetchedAt }] : [])
            ]
          },
          file(name)
        );
      tag('testFile01.mp3', null);
      tag('testFile02.mp3', '2026-09-01T00:00:00.000Z');
      tag('testFile03.mp3', '2026-10-15T00:00:00.000Z');
      await updateDatabase(db, { config, target: library });
      const run = refresh =>
        matchSongs({
          db,
          config,
          client: fakeClient({}, { 'beets-id': fullTrack }),
          songs: songs(['testFile01.mp3', 'testFile02.mp3', 'testFile03.mp3']),
          now,
          refresh,
          dryRun: true
        });
      expect(await run(false)).to.include({ refresh: 2, tagged: 1, match: 0 });
      expect(await run(true)).to.include({ refresh: 3, tagged: 0 });
    });

    describe('songs outside albums', () => {
      const { pathLayouts } = require('../beets/layout.js');
      const singles = pathLayouts({ default: 'test$title' });
      const albums = pathLayouts({ default: 'test$album' });
      const album = { id: 'album-1', label: 'Spotify Label' };

      beforeEach(async () => {
        config.tags = [{ id: 'TALB', name: 'album' }];
        config.spotify = {
          fields: [
            { path: 'track.name', name: 'sp_title' },
            {
              path: 'track.album.name',
              name: 'sp_album',
              fallback: 'album',
              fallbackScope: 'album'
            },
            { path: 'album.label', name: 'sp_label', scope: 'album' },
            { path: 'track.album.id', name: 'sp_total_tracks', scope: 'album' }
          ],
          ignore: ['album', 'artists', 'id']
        };
        NodeId3.removeTags(file('testFile01.mp3'));
        NodeId3.write(
          {
            title: 'Song',
            userDefinedText: [
              { description: 'sp_track_id', value: 'beets-id' },
              { description: 'sp_label', value: 'Compilation Label' },
              { description: 'sp_total_tracks', value: '18' },
              { description: 'own_field', value: 'kept' }
            ]
          },
          file('testFile01.mp3')
        );
        await updateDatabase(db, { config, target: library });
      });

      const run = (layouts, onSong = _.noop) =>
        matchSongs({
          db,
          config,
          client: fakeClient({}, { 'beets-id': fullTrack, 'album-1': album }),
          songs: songs(['testFile01.mp3']),
          layouts,
          refresh: true,
          now,
          onSong
        });

      it('should remove album fields from a single and not fill its album fallback', async () => {
        const results = [];
        const summary = await run(singles, (status, item, result) => results.push(result.writes));
        expect(summary).to.include({ refresh: 1, failed: 0 });
        const fields = custom('testFile01.mp3');
        expect(fields).to.include({
          sp_track_id: 'beets-id',
          sp_title: 'Spotify Title',
          sp_album: 'Spotify Album',
          own_field: 'kept'
        });
        expect(fields).to.not.have.any.keys('sp_label', 'sp_total_tracks');
        expect(NodeId3.read(file('testFile01.mp3')).raw.TALB).to.equal(undefined);
        expect(results[0].removed).to.deep.equal(['sp_label', 'sp_total_tracks']);
        // the database follows the file
        const frames = db
          .prepare(
            `SELECT frame_id FROM song_tags t JOIN songs s ON s.id = t.song_id WHERE s.path = ?`
          )
          .all('testFile01.mp3')
          .map(({ frame_id: frame }) => frame);
        expect(frames).to.include('TXXX.sp_album').and.not.include('TXXX.sp_label');
      });

      it('should write album fields and fallbacks to a song in an album', async () => {
        const results = [];
        await run(albums, (status, item, result) => results.push(result.writes));
        expect(custom('testFile01.mp3')).to.include({
          sp_label: 'Spotify Label',
          sp_total_tracks: 'album-1',
          own_field: 'kept'
        });
        expect(NodeId3.read(file('testFile01.mp3')).raw.TALB).to.equal('Spotify Album');
        expect(results[0].removed).to.deep.equal([]);
      });

      it('should accept a review match for a single without album fields', async () => {
        const items = [
          {
            songId: db.prepare('SELECT id FROM songs WHERE path = ?').get('testFile01.mp3').id,
            file: file('testFile01.mp3'),
            path: 'testFile01.mp3',
            song: { title: 'Song' },
            candidate: { id: 'beets-id', name: 'Spotify Title' },
            linked: false
          }
        ];
        const { failed } = await acceptReview({
          db,
          config,
          client: fakeClient({}, { 'beets-id': fullTrack, 'album-1': album }),
          items,
          layouts: singles
        });
        expect(failed).to.be.empty;
        expect(custom('testFile01.mp3')).to.include({ sp_album: 'Spotify Album' });
        expect(custom('testFile01.mp3')).to.not.have.any.keys('sp_label', 'sp_total_tracks');
      });

      describe('covers', () => {
        const { spotifyCoverDescription } = require('../metadata/cover.js');
        const placeholder = testImage('the default image of singles');
        const spotifyImage = testImage('the Spotify album cover');
        const withImage = { ...album, images: [{ url: 'https://i.scdn.co/image/album-1' }] };
        const client = () => fakeClient({}, { 'beets-id': fullTrack, 'album-1': withImage });
        const fetched = [];
        const imageFetch = async url => {
          fetched.push(url);
          return {
            ok: true,
            headers: { get: () => 'image/jpeg' },
            arrayBuffer: async () => spotifyImage
          };
        };
        const embed = (buffer, description = '') =>
          NodeId3.update(
            {
              image: { mime: 'image/jpeg', type: { id: 3 }, description, imageBuffer: buffer }
            },
            file('testFile01.mp3')
          );
        const cover = () => NodeId3.read(file('testFile01.mp3')).image;
        const match = layouts =>
          matchSongs({
            db,
            config,
            client: client(),
            songs: songs(['testFile01.mp3']),
            layouts,
            refresh: true,
            now,
            imageFetch
          });

        beforeEach(() => {
          fetched.length = 0;
          const defaultFile = path.join(library, 'default-cover.jpg');
          fs.writeFileSync(defaultFile, placeholder);
          config.library.defaultCover = defaultFile;
          config.spotify.fields.push({ path: 'album.images[0].url', name: 'sp_album_image' });
        });

        it('should replace the default image of a single with its Spotify album cover', async () => {
          embed(placeholder);
          await match(singles);
          expect(cover().imageBuffer.equals(spotifyImage)).to.equal(true);
          expect(cover().description).to.equal(spotifyCoverDescription);
          expect(fetched).to.deep.equal(['https://i.scdn.co/image/album-1']);
        });

        it('should give a single without a cover its Spotify album cover', async () => {
          expect(cover()).to.equal(undefined);
          await match(singles);
          expect(cover().imageBuffer.equals(spotifyImage)).to.equal(true);
        });

        it('should keep artwork a single came with, and the cover of a song in an album', async () => {
          const own = testImage('artwork the file came with');
          embed(own);
          await match(singles);
          expect(cover().imageBuffer.equals(own)).to.equal(true);
          embed(placeholder);
          await match(albums);
          expect(cover().imageBuffer.equals(placeholder)).to.equal(true);
          expect(fetched).to.be.empty;
        });

        it('should write no cover in a dry run, and the fields when the cover fails', async () => {
          embed(placeholder);
          await matchSongs({
            db,
            config,
            client: client(),
            songs: songs(['testFile01.mp3']),
            layouts: singles,
            refresh: true,
            dryRun: true,
            now,
            imageFetch
          });
          expect(fetched).to.be.empty;
          const summary = await matchSongs({
            db,
            config,
            client: client(),
            songs: songs(['testFile01.mp3']),
            layouts: singles,
            refresh: true,
            now,
            imageFetch: async () => ({ ok: false, status: 404 })
          });
          expect(summary).to.include({ refresh: 1, failed: 0 });
          expect(cover().imageBuffer.equals(placeholder)).to.equal(true);
        });

        it('should embed the cover when a review match of a single is accepted', async () => {
          embed(placeholder);
          const { failed } = await acceptReview({
            db,
            config,
            client: client(),
            items: [
              {
                songId: db.prepare('SELECT id FROM songs WHERE path = ?').get('testFile01.mp3').id,
                file: file('testFile01.mp3'),
                path: 'testFile01.mp3',
                song: { title: 'Song' },
                candidate: { id: 'beets-id', name: 'Spotify Title' },
                linked: false
              }
            ],
            layouts: singles,
            imageFetch
          });
          expect(failed).to.be.empty;
          expect(cover().imageBuffer.equals(spotifyImage)).to.equal(true);
        });

        it('should put the default image back when a linked single is rejected', async () => {
          embed(spotifyImage, spotifyCoverDescription);
          const item = {
            songId: db.prepare('SELECT id FROM songs WHERE path = ?').get('testFile01.mp3').id,
            file: file('testFile01.mp3'),
            path: 'testFile01.mp3',
            candidate: { id: 'beets-id', name: 'Spotify Title' },
            linked: true
          };
          db.prepare(
            `INSERT INTO spotify_matches (song_id, status, track_id, checked_at)
             VALUES (?, 'review', 'beets-id', datetime('now'))`
          ).run(item.songId);
          // in an album, or with artwork of its own, the cover stays
          await rejectReview({ db, config, items: [item], layouts: albums });
          expect(cover().imageBuffer.equals(spotifyImage)).to.equal(true);
          const { rejected } = await rejectReview({ db, config, items: [item], layouts: singles });
          expect(rejected).to.have.length(1);
          expect(cover().imageBuffer.equals(placeholder)).to.equal(true);
          expect(custom('testFile01.mp3')).to.not.have.any.keys('sp_track_id');
        });
      });
    });

    it('should write the id alone when the track details cannot be fetched', async () => {
      const results = [];
      const summary = await matchSongs({
        db,
        config,
        client: fakeClient({}, {}),
        songs: songs(['testFile01.mp3']),
        beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']]),
        onSong: (status, item, result) => results.push(result.error)
      });
      expect(summary).to.include({ match: 1 });
      expect(
        _.pickBy(custom('testFile01.mp3'), (value, key) => key.startsWith('sp_'))
      ).to.deep.equal({ sp_track_id: 'beets-id' });
      expect(results).to.deep.equal(['track beets-id not found on Spotify']);
    });
  });

  it('should cache lookups but not write files or song tags in a dry run', async () => {
    const before = fs.statSync(file('testFile01.mp3')).mtimeMs;
    const summary = await matchSongs({
      db,
      config,
      client: fakeClient({}),
      songs: songs(['testFile01.mp3']),
      beetsIds: new Map([[file('testFile01.mp3'), 'beets-id']]),
      dryRun: true
    });
    expect(summary).to.include({ match: 1, dryRun: true });
    expect(fs.statSync(file('testFile01.mp3')).mtimeMs).to.equal(before);
    expect(db.prepare('SELECT status, track_id, source FROM spotify_matches').all()).to.deep.equal([
      { status: 'match', track_id: 'beets-id', source: 'beets' }
    ]);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM song_tags WHERE frame_id = 'TXXX.sp_track_id'").get().n
    ).to.equal(0);
  });

  it('should write a match cached by a dry run without searching again', async () => {
    const searched = meta('testFile03.mp3');
    const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
    const answers = {
      [`track:"${searched.title}" artist:"${searched.artist}"`]: [
        track('search-id', searched.title, searched.artist, row.duration)
      ]
    };
    await matchSongs({
      db,
      config,
      client: fakeClient(answers),
      songs: songs(['testFile03.mp3']),
      dryRun: true
    });
    const client = fakeClient({}, { 'search-id': track('search-id', 'T', 'A', 1) });
    const summary = await matchSongs({ db, config, client, songs: songs(['testFile03.mp3']) });
    expect(summary).to.include({ match: 1, reused: 1 });
    expect(summary.bySource).to.include({ search: 1 });
    expect(client.queries).to.deep.equal(['/tracks?ids=search-id']);
    expect(spotifyId('testFile03.mp3')).to.equal('search-id');
  });

  it('should stop at a long rate limit and skip the songs not looked up yet', async () => {
    const limited = Object.assign(new Error('rate limited'), {
      rateLimited: true,
      retryAfter: 900
    });
    const songsSeen = [];
    const client = {
      get: async () => {
        throw limited;
      }
    };
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: songs(['testFile01.mp3', 'testFile02.mp3', 'testFile03.mp3']),
      onSong: status => songsSeen.push(status)
    });
    expect(summary).to.include({ failed: 0, skipped: 3 });
    expect(summary.rateLimited).to.deep.equal({ retryAfter: 900 });
    expect(songsSeen).to.be.empty;
  });

  it('should count lookup errors as failed and keep going', async () => {
    const client = {
      get: async () => {
        throw new Error('503');
      }
    };
    const summary = await matchSongs({
      db,
      config,
      client,
      songs: songs(['testFile01.mp3', 'testFile02.mp3'])
    });
    expect(summary).to.include({ failed: 2, match: 0 });
  });
  describe('review', () => {
    const tag = (name, fields) =>
      NodeId3.update(
        {
          userDefinedText: Object.entries(fields).map(([description, value]) => ({
            description,
            value
          }))
        },
        file(name)
      );
    const status = name =>
      db
        .prepare(
          `SELECT m.status, m.track_id, m.reviewed_at, m.rejected FROM spotify_matches m
           JOIN songs s ON s.id = m.song_id WHERE s.path = ?`
        )
        .get(name);

    beforeEach(async () => {
      // testFile01 is matched to another version, testFile02 to the same title
      tag('testFile01.mp3', {
        sp_track_id: 'wrong-id',
        sp_title: `${meta('testFile01.mp3').title} - Rough Mix`,
        sp_artist: 'Spotify Artist',
        sp_fetched_at: new Date().toISOString()
      });
      tag('testFile02.mp3', {
        sp_track_id: 'right-id',
        sp_title: meta('testFile02.mp3').title,
        sp_fetched_at: new Date().toISOString()
      });
      await updateDatabase(db, { config, target: library });
    });

    it('should move matches failing the title rule to review and keep them linked', () => {
      const before = fs.statSync(file('testFile01.mp3')).mtimeMs;
      const moved = recheckMatches({
        db,
        config,
        songs: songs(['testFile01.mp3', 'testFile02.mp3'])
      });
      expect(moved.map(item => item.candidate.id)).to.deep.equal(['wrong-id']);
      expect(status('testFile01.mp3')).to.include({ status: 'review', track_id: 'wrong-id' });
      expect(fs.statSync(file('testFile01.mp3')).mtimeMs).to.equal(before);
      const [item] = reviewItems(db, config);
      expect(item).to.include({ path: 'testFile01.mp3', linked: true });
    });

    it('should move a studio song linked to a live track to review, with the reason', async () => {
      tag('testFile02.mp3', { sp_album: 'In Concert (Live)' });
      await updateDatabase(db, { config, target: library });
      const moved = recheckMatches({
        db,
        config,
        songs: songs(['testFile01.mp3', 'testFile02.mp3'])
      });
      expect(moved.map(item => [item.candidate.id, item.reason])).to.deep.equal([
        ['wrong-id', 'title'],
        ['right-id', 'live']
      ]);
      expect(status('testFile02.mp3')).to.include({ status: 'review', track_id: 'right-id' });
    });

    it('should not move anything in a dry run or a match accepted in review', async () => {
      const all = songs(['testFile01.mp3']);
      expect(recheckMatches({ db, config, songs: all, dryRun: true })).to.have.length(1);
      expect(status('testFile01.mp3')).to.be.undefined;
      recheckMatches({ db, config, songs: all });
      await acceptReview({ db, config, client: fakeClient({}), items: reviewItems(db, config) });
      expect(status('testFile01.mp3')).to.include({ status: 'match' });
      expect(status('testFile01.mp3').reviewed_at).to.not.be.null;
      expect(recheckMatches({ db, config, songs: all })).to.be.empty;
    });

    it('should write the id and fields when accepting a match that is not linked yet', async () => {
      const searched = meta('testFile03.mp3');
      const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
      await matchSongs({
        db,
        config,
        client: fakeClient({
          [`track:"${searched.title}" artist:"${searched.artist}"`]: [
            track('maybe-id', searched.title, searched.artist, row.duration + 20)
          ]
        }),
        songs: songs(['testFile03.mp3'])
      });
      const items = reviewItems(db, config);
      expect(items.map(item => [item.path, item.linked])).to.deep.equal([
        ['testFile03.mp3', false]
      ]);
      const { accepted, failed } = await acceptReview({
        db,
        config,
        client: fakeClient(
          {},
          { 'maybe-id': track('maybe-id', searched.title, searched.artist, 1) }
        ),
        items
      });
      expect(failed).to.be.empty;
      expect(accepted).to.have.length(1);
      expect(spotifyId('testFile03.mp3')).to.equal('maybe-id');
      expect(status('testFile03.mp3')).to.include({ status: 'match', track_id: 'maybe-id' });
      // scored against the candidate shown in review, not the track fetched on accept
      expect(customTag('testFile03.mp3', 'sp_diff_percent')).to.equal('96');
      expect(customTag('testFile03.mp3', 'sp_diff_details')).to.equal('duration 20.0s -4');
    });

    it('should write the similarity when accepting a linked match', async () => {
      recheckMatches({ db, config, songs: songs(['testFile01.mp3']) });
      const { accepted } = await acceptReview({
        db,
        config,
        client: fakeClient({}),
        items: reviewItems(db, config)
      });
      expect(accepted).to.have.length(1);
      expect(spotifyId('testFile01.mp3')).to.equal('wrong-id');
      expect(customTag('testFile01.mp3', 'sp_diff_percent')).to.equal('90');
      expect(customTag('testFile01.mp3', 'sp_diff_details')).to.equal('suffix +rough -10');
    });

    it('should keep a candidate at least sync.autoAcceptPercent similar in review', async () => {
      const searched = meta('testFile03.mp3');
      const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
      const answers = {
        [`track:"${searched.title}" artist:"${searched.artist}"`]: [
          track('close-id', searched.title, searched.artist, row.duration + 10)
        ]
      };
      const summary = await matchSongs({
        db,
        config: _.merge({}, config, { sync: { autoAcceptPercent: 95 } }),
        client: fakeClient(answers, {
          'close-id': track('close-id', searched.title, searched.artist, row.duration + 10)
        }),
        songs: songs(['testFile03.mp3'])
      });
      expect(summary).to.include({ match: 0, review: 1 });
      expect(spotifyId('testFile03.mp3')).to.be.undefined;
      const [waiting] = reviewItems(db, config);
      expect(waiting.candidate.id).to.equal('close-id');
      expect(waiting.similarity.percent).to.equal(98);
    });

    it('should still write the id when accepting while track details cannot be fetched', async () => {
      const searched = meta('testFile03.mp3');
      const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile03.mp3');
      await matchSongs({
        db,
        config,
        client: fakeClient({
          [`track:"${searched.title}" artist:"${searched.artist}"`]: [
            track('maybe-id', searched.title, searched.artist, row.duration + 20)
          ]
        }),
        songs: songs(['testFile03.mp3'])
      });
      const offline = {
        get: async () => {
          throw new Error('Spotify token request failed: fetch failed (ECONNRESET)');
        }
      };
      const result = await acceptReview({
        db,
        config,
        client: offline,
        items: reviewItems(db, config)
      });
      expect(result.detailsError).to.equal(
        'Spotify token request failed: fetch failed (ECONNRESET)'
      );
      expect(result.accepted).to.have.length(1);
      expect(spotifyId('testFile03.mp3')).to.equal('maybe-id');
    });

    it('should unlink a rejected match, remember the track, and look the song up again without it', async () => {
      recheckMatches({ db, config, songs: songs(['testFile01.mp3']) });
      const { rejected } = await rejectReview({ db, config, items: reviewItems(db, config) });
      expect(rejected).to.have.length(1);
      expect(spotifyId('testFile01.mp3')).to.be.undefined;
      const tags = (NodeId3.read(file('testFile01.mp3')).raw.TXXX || []).map(t => t.description);
      expect(tags.filter(name => name.startsWith('sp_'))).to.be.empty;
      expect(status('testFile01.mp3')).to.include({ status: 'rejected', track_id: null });
      expect(JSON.parse(status('testFile01.mp3').rejected)).to.deep.equal(['wrong-id']);
      expect([...rejectedTracks(db, config)]).to.deep.equal([['wrong-id', file('testFile01.mp3')]]);

      // looked up again right away, and the rejected track is never matched again
      const { title, artist } = meta('testFile01.mp3');
      const row = db.prepare('SELECT duration FROM songs WHERE path = ?').get('testFile01.mp3');
      const client = fakeClient({
        [`track:"${title}" artist:"${artist}"`]: [track('wrong-id', title, artist, row.duration)]
      });
      const summary = await matchSongs({ db, config, client, songs: songs(['testFile01.mp3']) });
      expect(client.queries.length).to.be.above(0);
      expect(summary).to.include({ match: 0, missing: 1 });
      expect(JSON.parse(status('testFile01.mp3').rejected)).to.deep.equal(['wrong-id']);
    });
  });

  it('should match a song by its title with the version its recording field names', () => {
    const memory = openDatabase(':memory:');
    const add = (id, frames) => {
      memory
        .prepare('INSERT INTO songs (id, path, mtime, size, duration) VALUES (?, ?, 0, 0, 228)')
        .run(id, `Rated/A/ep/2000 - Acoustic/0${id} - Sparks.mp3`);
      _.each(frames, (value, frame) =>
        memory
          .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
          .run(id, frame, value)
      );
    };
    add(1, { TPE1: 'Coldplay', TIT2: 'Sparks', 'TXXX.recording': 'acoustic' });
    add(2, { TPE1: 'Coldplay', TIT2: 'Sparks' });
    expect(songFields(memory, { id: 1, path: 'x', duration: 228 }).title).to.equal(
      'Sparks (acoustic)'
    );
    expect(songFields(memory, { id: 2, path: 'x', duration: 228 }).title).to.equal('Sparks');
    memory.close();
  });
});
