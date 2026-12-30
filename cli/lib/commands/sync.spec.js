const _ = require('lodash');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const { expect } = require('chai');

const { func: syncFunc, importConfirm, withoutIdsMessage } = require('./sync.js');
const { writeTokens } = require('../spotify/auth.js');
const { readSnapshot } = require('../sync/snapshot.js');

describe('Sync Command', () => {
  describe('withoutIdsMessage', () => {
    const target = noId => ({ noId });

    it('should count a song in several targets once, by its match status', () => {
      const plan = [
        target([
          { file: 'a', match: 'missing' },
          { file: 'b', match: 'review' }
        ]),
        target([
          { file: 'a', match: 'missing' },
          { file: 'c', match: 'missing' }
        ])
      ];
      expect(withoutIdsMessage(plan)).to.deep.equal({
        unchecked: 0,
        message:
          '3 songs in the targets have no Spotify id: 2 not found on Spotify, 1 in review (sync --review)'
      });
    });

    it('should warn about the manifest only for songs never looked up', () => {
      const result = withoutIdsMessage([target([{ file: 'a', match: null }])]);
      expect(result.unchecked).to.equal(1);
      expect(result.message).to.equal(
        '1 songs in the targets have no Spotify id: 1 not looked up yet (sync --match); ' +
          'the manifest may list the ones not looked up though you have them'
      );
    });

    it('should be null when every song has an id', () => {
      expect(withoutIdsMessage([target([])])).to.be.null;
    });
  });

  let directory;
  let file;
  const env = {
    SPOTIFY_CLIENT_ID: 'id',
    SPOTIFY_CLIENT_SECRET: 'secret',
    SPOTIFY_REDIRECT_URI: 'http://127.0.0.1:6659/callback'
  };
  const run = (switches, extra = {}) =>
    syncFunc({ options: { switches }, config: {}, env, file, ...extra });

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-sync-'));
    file = path.join(directory, 'token.json');
  });

  afterEach(() => {
    process.exitCode = undefined;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should stop with an error when credentials are missing', async () => {
    expect(await syncFunc({ options: { switches: {} }, config: {}, env: {}, file })).to.be.false;
    expect(process.exitCode).to.equal(1);
  });

  describe('--import', () => {
    // a manifest, a beets config, and runs in the test directory
    const importConfig = () => {
      const downloads = path.join(directory, 'download');
      fs.mkdirSync(downloads);
      fs.writeFileSync(path.join(downloads, 'manifest.json'), JSON.stringify({ tracks: [] }));
      const beetsConfig = path.join(directory, 'beets.yaml');
      fs.writeFileSync(
        beetsConfig,
        `directory: ${directory}/music\nlibrary: ${directory}/beets.db\n`
      );
      return {
        mpd: { baseDirectory: path.join(directory, 'music') },
        sync: { downloadDirectory: downloads, beetsConfig },
        logger: { archive: { directory: path.join(directory, 'runs') } }
      };
    };

    it('should refuse to import while a download runs, which writes the files it would take', async () => {
      const config = importConfig();
      fs.mkdirSync(path.join(directory, 'runs'));
      fs.writeFileSync(
        path.join(directory, 'runs', '20261103-000000-download.json'),
        JSON.stringify({ command: 'download', status: 'running', pid: process.pid })
      );
      const confirm = sinon.stub().resolves(true);
      expect(await run({ import: true }, { config, confirm })).to.be.false;
      expect(process.exitCode).to.equal(1);
      expect(confirm).to.not.have.been.called;
    });

    it('should ask before importing, and stop when the answer is no', async () => {
      const config = {
        ...importConfig(),
        db: {
          path: path.join(directory, 'musicman.sqlite'),
          backupDirectory: path.join(directory, 'b')
        },
        library: { tags: [] },
        tags: []
      };
      fs.mkdirSync(config.mpd.baseDirectory);
      require('../db/index.js').openLibrary(config).close();
      fs.writeFileSync(
        path.join(config.sync.downloadDirectory, 'X [AAAAAAAAAAAAAAAAAAAAAA].mp3'),
        ''
      );
      const confirm = sinon.stub().resolves(false);
      expect(await run({ import: true }, { config, confirm })).to.deep.equal({ import: null });
      expect(confirm).to.have.been.calledOnce;
    });

    it('should say what is missing: the manifest, the beets config, or downloads', async () => {
      const config = importConfig();
      fs.rmSync(path.join(config.sync.downloadDirectory, 'manifest.json'));
      expect(await run({ import: true }, { config })).to.be.false;
      fs.writeFileSync(path.join(config.sync.downloadDirectory, 'manifest.json'), '{"tracks":[]}');
      fs.rmSync(config.sync.beetsConfig);
      expect(await run({ import: true }, { config })).to.be.false;
      expect(process.exitCode).to.equal(1);
      fs.writeFileSync(config.sync.beetsConfig, `directory: ${directory}/music\n`);
      Object.assign(config, {
        db: { path: path.join(directory, 'musicman.sqlite') },
        library: { tags: [] },
        tags: []
      });
      require('../db/index.js').openLibrary(config).close();
      const confirm = sinon.stub().resolves(true);
      expect(await run({ import: true }, { config, confirm })).to.deep.equal({ import: null });
      expect(confirm).to.not.have.been.called;
    });

    it('should tag a download, have beets file it, mark it imported, and add it to the database', async () => {
      const trackId = 'AAAAAAAAAAAAAAAAAAAAAA';
      const config = {
        ...importConfig(),
        db: {
          path: path.join(directory, 'musicman.sqlite'),
          backupDirectory: path.join(directory, 'b')
        },
        rating: { tag: 'POPM', max: 5 },
        library: { tags: [{ id: 'TXXX.sp_track_id', name: 'spTrackId' }] },
        tags: []
      };
      fs.mkdirSync(config.mpd.baseDirectory);
      require('../db/index.js').openLibrary(config).close();
      const downloads = config.sync.downloadDirectory;
      fs.appendFileSync(
        config.sync.beetsConfig,
        "paths:\n  default: 'Unrated/_Singles/$artist - $title'\n"
      );
      fs.writeFileSync(
        path.join(downloads, 'manifest.json'),
        JSON.stringify({ tracks: [{ trackId, artists: 'Artist', name: 'Song', tags: {} }] })
      );
      const download = path.join(downloads, `Artist - Song [${trackId}].mp3`);
      fs.copyFileSync(path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'), download);
      const filed = path.join(directory, 'music', 'Unrated', '_Singles', 'Artist - Song.mp3');
      const runBeet = sinon.stub().callsFake(async args => {
        fs.mkdirSync(path.dirname(filed), { recursive: true });
        fs.renameSync(args[args.length - 1], filed);
      });
      // Spotify refuses the app: the download still gets its id, sync --match fills the fields later
      const refused = { error: 'invalid_client' };
      const fetchImpl = sinon.stub().resolves({
        ok: false,
        status: 400,
        headers: { get: () => null },
        json: async () => refused,
        text: async () => JSON.stringify(refused)
      });
      const result = await run(
        { import: true },
        { config, confirm: async () => true, runBeet, fetchImpl }
      );
      expect(runBeet).to.have.been.calledOnce;
      expect(runBeet.firstCall.args[0].slice(-7, -1)).to.deep.equal([
        'import',
        '-s',
        '-q',
        '-A',
        '-l',
        path.join(downloads, 'beets-import.log')
      ]);
      expect(result.import).to.include({ tagged: 1, imported: 1 });
      expect(result.import.detailsError).to.be.a('string');
      const manifest = JSON.parse(fs.readFileSync(path.join(downloads, 'manifest.json'), 'utf8'));
      expect(manifest.tracks[0].importedAt).to.be.a('string');
      const db = new DatabaseSync(config.db.path, { readOnly: true });
      try {
        expect(
          db
            .prepare(
              `SELECT s.path, t.value FROM songs s JOIN song_tags t ON t.song_id = s.id
               WHERE t.frame_id = 'TXXX.sp_track_id'`
            )
            .all()
            .map(row => ({ ...row }))
        ).to.deep.equal([{ path: 'Unrated/_Singles/Artist - Song.mp3', value: trackId }]);
      } finally {
        db.close();
      }
      // a second run finds nothing left to import
      expect(
        await run({ import: true }, { config, confirm: async () => true, runBeet })
      ).to.deep.equal({
        import: null
      });
      expect(runBeet).to.have.been.calledOnce;
    });

    it('should answer the question itself with --yes', async () => {
      const asked = sinon.stub().resolves(false);
      expect(await importConfirm({ yes: true }, asked)('Import?')).to.equal(true);
      expect(asked).to.not.have.been.called;
      expect(importConfirm({}, asked)).to.equal(asked);
    });
  });

  describe('--reject with songs', () => {
    const NodeId3 = require('node-id3');
    let config;
    let songFile;
    const trackId = 'BBBBBBBBBBBBBBBBBBBBBB';

    beforeEach(async () => {
      config = {
        mpd: { baseDirectory: path.join(directory, 'music') },
        db: {
          path: path.join(directory, 'musicman.sqlite'),
          backupDirectory: path.join(directory, 'b')
        },
        rating: { tag: 'POPM', max: 5 },
        library: { tags: [] },
        tags: [],
        sync: {},
        logger: { archive: { directory: path.join(directory, 'runs') } }
      };
      fs.mkdirSync(path.join(config.mpd.baseDirectory, 'Rock'), { recursive: true });
      songFile = path.join(config.mpd.baseDirectory, 'Rock', 'Aquarius.mp3');
      fs.copyFileSync(path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'), songFile);
      NodeId3.update(
        {
          userDefinedText: [
            { description: 'sp_track_id', value: trackId },
            { description: 'sp_title', value: 'Aquarius (Version 3)' },
            { description: 'sp_artist', value: 'Boards of Canada' },
            { description: 'sp_album', value: 'Balance 026' }
          ]
        },
        songFile
      );
      const { openLibrary } = require('../db/index.js');
      const { updateDatabase } = require('../db/update.js');
      const db = openLibrary(config);
      await updateDatabase(db, { config, target: config.mpd.baseDirectory });
      db.prepare(
        "INSERT INTO spotify_matches (song_id, status, track_id, source) SELECT id, 'match', ?, 'search' FROM songs"
      ).run(trackId);
      db.close();
    });

    const reject = (switches, terms, extra = {}) =>
      syncFunc({
        options: { switches: { reject: true, ...switches }, terms },
        config,
        env,
        file,
        find: async ({ target }) => [[target && target.endsWith('.mp3') ? target : songFile]],
        ...extra
      });

    it('should list the accepted matches it would reject in a dry run, and write nothing', async () => {
      const result = await reject({ dryRun: true }, [songFile]);
      expect(_.map(result.wouldReject, 'candidate')).to.deep.include({
        id: trackId,
        name: 'Aquarius (Version 3)',
        artists: 'Boards of Canada',
        album: 'Balance 026',
        durationMs: null
      });
      expect(NodeId3.read(songFile).userDefinedText).to.deep.include({
        description: 'sp_track_id',
        value: trackId
      });
    });

    it('should unlink the song and remember the track as rejected for it', async () => {
      const result = await reject({}, [songFile]);
      expect(_.map(result.rejected, 'path')).to.deep.equal(['Rock/Aquarius.mp3']);
      const frames = _.map(NodeId3.read(songFile).userDefinedText, 'description');
      expect(frames.filter(name => name.startsWith('sp_'))).to.be.empty;
      const db = new DatabaseSync(config.db.path, { readOnly: true });
      const row = db.prepare('SELECT status, rejected FROM spotify_matches').get();
      db.close();
      expect(row).to.deep.equal({ status: 'rejected', rejected: JSON.stringify([trackId]) });
    });

    it('should need songs, and say when none of them has a match', async () => {
      expect(await reject({}, [])).to.be.false;
      expect(process.exitCode).to.equal(1);
      process.exitCode = undefined;
      const result = await reject({}, ['genre:none'], { find: async () => [] });
      expect(result).to.deep.equal({ rejected: [] });
    });
  });

  it('should refuse --confirm without --export', async () => {
    expect(await run({ confirm: true })).to.be.false;
    expect(process.exitCode).to.equal(1);
  });

  it('should report when not logged in', async () => {
    expect(await run({})).to.deep.equal({ loggedIn: false });
  });

  it('should report the logged in user and refresh the sync plan', async () => {
    writeTokens(file, {
      access_token: 'a',
      refresh_token: 'r',
      expires_at: Date.now() + 3600 * 1000
    });
    const library = path.join(directory, 'music');
    fs.mkdirSync(library);
    const config = {
      mpd: { baseDirectory: library },
      db: {
        path: path.join(directory, 'musicman.sqlite'),
        backupDirectory: path.join(directory, 'backups')
      },
      library: { tags: [] },
      tags: [],
      sync: { likedRating: 4.5, playlists: [] }
    };
    require('../db/index.js').openLibrary(config).close();
    const bodies = {
      'https://api.spotify.com/v1/me': { id: 'user1', display_name: 'User One' },
      'https://api.spotify.com/v1/me/tracks?limit=50': { items: [], next: null }
    };
    const fetchImpl = sinon.stub().callsFake(async url => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(bodies[url])
    }));
    const result = await syncFunc({ options: { switches: {} }, config, env, file, fetchImpl });
    expect(result).to.include({ loggedIn: true, user: 'user1' });
    expect(result.plan.map(target => target.name)).to.deep.equal(['Liked Songs']);
  });

  it('should keep a successful login when the user lookup fails', async () => {
    const response = (status, body) => ({
      ok: status === 200,
      status,
      headers: { get: () => null },
      json: async () => body,
      text: async () => JSON.stringify(body)
    });
    const fetchImpl = sinon.stub();
    fetchImpl
      .withArgs('https://accounts.spotify.com/api/token')
      .resolves(response(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600 }));
    fetchImpl
      .withArgs('https://api.spotify.com/v1/me')
      .resolves(response(503, { message: 'no healthy upstream' }));
    const net = require('net');
    const port = await new Promise(resolve => {
      const server = net.createServer().listen(0, '127.0.0.1', () => {
        const { port: free } = server.address();
        server.close(() => resolve(free));
      });
    });
    const loginEnv = { ...env, SPOTIFY_REDIRECT_URI: `http://127.0.0.1:${port}/callback` };
    const result = await syncFunc({
      options: { switches: { login: true } },
      config: {},
      env: loginEnv,
      file,
      fetchImpl,
      open: url => {
        const state = new URL(url).searchParams.get('state');
        fetch(`http://127.0.0.1:${port}/callback?code=c&state=${state}`);
      }
    });
    expect(result).to.deep.equal({ user: null });
    expect(process.exitCode).to.not.equal(1);
    expect(fs.existsSync(file)).to.be.true;
  });

  describe('backup', () => {
    let config;
    let library;
    let backup;

    beforeEach(() => {
      library = path.join(directory, 'Sorted');
      backup = path.join(directory, 'backup');
      const songPath = 'Rated/song.mp3';
      const { appendFrames } = require('../check/frames.js');
      [library, backup].forEach(root => {
        fs.mkdirSync(path.join(root, 'Rated'), { recursive: true });
        fs.copyFileSync(
          path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'),
          path.join(root, songPath)
        );
      });
      // the backup copy has a frame the library copy lost, and the library copy is newer
      appendFrames(path.join(backup, songPath), [
        Buffer.concat([
          Buffer.from('TDAT'),
          Buffer.from([0, 0, 0, 5, 0, 0, 0]),
          Buffer.from('2403')
        ])
      ]);
      fs.utimesSync(path.join(library, songPath), new Date(), new Date());
      config = { mpd: { baseDirectory: library }, backup: { directory: backup, exclude: [] } };
    });

    const backupRun = switches =>
      syncFunc({
        options: { switches: { backup: true, ...switches } },
        config,
        env,
        file,
        confirm: async () => true
      });

    it('should hold back a file whose backup copy has frames the library copy lacks', async () => {
      const { backup: result } = await backupRun({});
      expect(result.plan.counts).to.include({ held: 1, update: 0 });
      expect(result.applied).to.be.null;
    });

    it('should take the library version of held files with --force', async () => {
      const { backup: result } = await backupRun({ force: true });
      expect(result.plan.counts).to.include({ held: 0, update: 1 });
      expect(result.applied).to.include({ updated: 1 });
      expect(
        fs
          .readFileSync(path.join(backup, 'Rated/song.mp3'))
          .equals(fs.readFileSync(path.join(library, 'Rated/song.mp3')))
      ).to.be.true;
    });
  });

  describe('push', () => {
    let config;
    let requests;
    let fetchImpl;

    beforeEach(() => {
      writeTokens(file, {
        access_token: 'a',
        refresh_token: 'r',
        expires_at: Date.now() + 3600 * 1000
      });
      const library = path.join(directory, 'music');
      fs.mkdirSync(library);
      config = {
        mpd: { baseDirectory: library },
        db: {
          path: path.join(directory, 'musicman.sqlite'),
          backupDirectory: path.join(directory, 'backups')
        },
        library: { tags: [] },
        tags: [],
        sync: { likedRating: 4.5, playlists: [] }
      };
      // one stored song rated 5 with a Spotify id that is not in Liked Songs yet
      const db = require('../db/index.js').openLibrary(config);
      fs.writeFileSync(path.join(library, 'a.mp3'), '');
      const stat = fs.statSync(path.join(library, 'a.mp3'));
      const { lastInsertRowid } = db
        .prepare('INSERT INTO songs (path, mtime, size, rating) VALUES (?, ?, ?, 5)')
        .run('a.mp3', Math.floor(stat.mtimeMs), stat.size);
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'POPM', '{\"rating\":255}')"
      ).run(lastInsertRowid);
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'track-a')"
      ).run(lastInsertRowid);
      db.close();
      config.rating = { tag: 'POPM', max: 5 };

      requests = [];
      fetchImpl = async (url, { method }) => {
        requests.push([method, url]);
        const bodies = {
          'https://api.spotify.com/v1/me': { id: 'user1' },
          'https://api.spotify.com/v1/me/tracks?limit=50': { items: [], next: null }
        };
        return {
          ok: true,
          status: method === 'PUT' ? 204 : 200,
          headers: { get: () => null },
          text: async () => (method === 'PUT' ? '' : JSON.stringify(bodies[url]))
        };
      };
    });

    const push = (switches, confirm, hostPull) =>
      syncFunc({
        options: { switches: { push: true, ...switches } },
        config,
        env,
        file,
        fetchImpl,
        confirm,
        ...(hostPull ? { hostPull } : {})
      });
    const writes = () => requests.filter(([method]) => method !== 'GET');

    it('should pull the other computers changes first, and refuse to push when that fails', async () => {
      const pulls = [];
      await push(
        { dryRun: true },
        async () => true,
        async args => pulls.push(args.dryRun)
      );
      expect(pulls).to.deep.equal([true]);
      const failing = async () => {
        throw new Error('the bucket did not answer');
      };
      const refused = await push({}, async () => true, failing);
      expect(refused).to.equal(false);
      expect(writes()).to.be.empty;
      process.exitCode = 0;
      const forced = await push({ force: true }, async () => true, failing);
      expect(forced.plan[0].add.map(song => song.trackId)).to.deep.equal(['track-a']);
      expect(writes()).to.deep.equal([['PUT', 'https://api.spotify.com/v1/me/tracks']]);
    });

    it('should save Liked Songs and playlists, then add songs to Liked Songs after confirming', async () => {
      const result = await push({}, async () => true);
      expect(result.plan[0].add.map(song => song.trackId)).to.deep.equal(['track-a']);
      expect(writes()).to.deep.equal([['PUT', 'https://api.spotify.com/v1/me/tracks']]);
      const snapshots = fs.readdirSync(path.join(directory, 'backups', 'spotify'));
      expect(snapshots).to.have.length(1);
      expect(snapshots[0]).to.match(/\.json\.gz$/);
      const saved = readSnapshot(path.join(directory, 'backups', 'spotify', snapshots[0]));
      expect(saved.targets.map(({ id, tracks }) => [id, tracks.length])).to.deep.equal([
        ['liked', 0]
      ]);
    });

    it('should push without asking with --yes, and push nothing when the answer is no', async () => {
      const asked = sinon.stub().resolves(false);
      await push({}, asked);
      expect(asked).to.have.been.calledOnce;
      expect(writes()).to.deep.equal([]);
      const unasked = sinon.stub().resolves(false);
      await push({ yes: true }, unasked);
      expect(unasked).to.not.have.been.called;
      expect(writes()).to.deep.equal([['PUT', 'https://api.spotify.com/v1/me/tracks']]);
    });

    it('should record what it pushed even when Spotify still answers with the playlists before it', async () => {
      config.sync.playlists = [
        {
          filter: 'rating:5',
          playlist: 'https://open.spotify.com/playlist/FivesPlaylist000000000'
        }
      ];
      // Spotify answers reads with the playlist and Liked Songs as they were before the writes
      const baseFetch = fetchImpl;
      fetchImpl = async (url, request) => {
        const answer = body => {
          requests.push([request.method, url]);
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () => JSON.stringify(body)
          };
        };
        if (url.startsWith('https://api.spotify.com/v1/playlists/FivesPlaylist000000000?')) {
          return answer({ name: 'Fives', snapshot_id: 's1' });
        }
        if (url.startsWith('https://api.spotify.com/v1/playlists/FivesPlaylist000000000/items')) {
          return request.method === 'POST'
            ? answer({ snapshot_id: 's2' })
            : answer({ items: [], next: null, total: 0 });
        }
        return baseFetch(url, request);
      };
      await push({}, async () => true);
      expect(writes()).to.deep.include([
        'POST',
        'https://api.spotify.com/v1/playlists/FivesPlaylist000000000/items'
      ]);
      const db = new DatabaseSync(config.db.path, { readOnly: true });
      try {
        const rows = sql => db.prepare(sql).all();
        // the cache holds what was pushed, with the snapshot Spotify gave the write
        expect(
          rows('SELECT playlist_id, track_id FROM spotify_playlist_tracks ORDER BY playlist_id')
        ).to.deep.equal([
          { playlist_id: 'FivesPlaylist000000000', track_id: 'track-a' },
          { playlist_id: 'liked', track_id: 'track-a' }
        ]);
        expect(
          rows("SELECT snapshot_id FROM spotify_playlists WHERE id = 'FivesPlaylist000000000'")
        ).to.deep.equal([{ snapshot_id: 's2' }]);
        // and the synced state has it, so a change to the song is a local change (prune), not +Spotify
        expect(
          rows('SELECT playlist_id, track_id FROM spotify_synced ORDER BY playlist_id')
        ).to.deep.equal([
          { playlist_id: 'FivesPlaylist000000000', track_id: 'track-a' },
          { playlist_id: 'liked', track_id: 'track-a' }
        ]);
      } finally {
        db.close();
      }
    });

    it('should write a download manifest of Liked Songs tracks that are not in the library', async () => {
      const liked = {
        items: [
          {
            added_at: 'x',
            track: {
              id: 'remote-only',
              name: 'Remote',
              artists: [{ name: 'Someone' }],
              album: { name: 'Album' }
            }
          }
        ],
        next: null
      };
      const baseFetch = fetchImpl;
      fetchImpl = async (url, request) =>
        url === 'https://api.spotify.com/v1/me/tracks?limit=50'
          ? {
              ok: true,
              status: 200,
              headers: { get: () => null },
              text: async () => JSON.stringify(liked)
            }
          : baseFetch(url, request);
      config.sync.downloadDirectory = path.join(directory, 'download');

      const dryRun = await syncFunc({
        options: { switches: { pull: true, dryRun: true } },
        config,
        env,
        file,
        fetchImpl
      });
      expect(dryRun.pulled.manifest.tracks.map(track => track.trackId)).to.deep.equal([
        'remote-only'
      ]);
      expect(fs.existsSync(path.join(directory, 'download', 'manifest.json'))).to.be.false;

      const result = await syncFunc({
        options: { switches: { pull: true } },
        config,
        env,
        file,
        fetchImpl
      });
      const written = JSON.parse(fs.readFileSync(result.pulled.file, 'utf8'));
      expect(written.tracks[0]).to.include({
        trackId: 'remote-only',
        url: 'https://open.spotify.com/track/remote-only'
      });
    });

    describe('last synced state', () => {
      const likedWith = trackIds => {
        const baseFetch = fetchImpl;
        fetchImpl = async (url, request) =>
          url === 'https://api.spotify.com/v1/me/tracks?limit=50'
            ? {
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () =>
                  JSON.stringify({
                    items: trackIds.map(id => ({
                      added_at: 'x',
                      track: { id, name: id, artists: [{ name: 'A' }], album: { name: 'B' } }
                    })),
                    next: null
                  })
              }
            : baseFetch(url, request);
      };
      const run = switches =>
        syncFunc({
          options: { switches },
          config,
          env,
          file,
          fetchImpl,
          confirm: async () => true
        });
      const stored = () => {
        const db = require('../db/index.js').openLibrary(config);
        try {
          return db.prepare('SELECT playlist_id, track_id FROM spotify_synced').all();
        } finally {
          db.close();
        }
      };

      it('should record what Spotify and the tags agree on, but not in a dry run', async () => {
        likedWith(['track-a']);
        await run({ dryRun: true });
        expect(stored()).to.be.empty;
        await run({});
        expect(stored()).to.deep.equal([{ playlist_id: 'liked', track_id: 'track-a' }]);
      });

      it('should not add back a song removed from Liked Songs on Spotify, and rate it 4.0', async () => {
        config.sync.downloadDirectory = path.join(directory, 'download');
        likedWith(['track-a']);
        await run({});
        likedWith([]);
        const result = await run({ push: true, pull: true });
        expect(result.plan[0].add).to.be.empty;
        expect(result.plan[0].spotifyRemoved.map(song => song.trackId)).to.deep.equal(['track-a']);
        expect(writes()).to.be.empty;
        expect(result.pulled.membership.decide).to.be.empty;
        expect(_.values(result.pulled.membership.assignments)).to.deep.equal([{ rating: '4.0' }]);
        expect(result.pulled.membership.tagged).to.equal(1);
        // rated 4.0 now, the song no longer belongs in Liked Songs: nothing left to remember
        expect(stored()).to.deep.equal([]);
      });
    });

    it('should not write to Spotify when the push is declined or a dry run', async () => {
      await push({}, async () => false);
      await push({ dryRun: true }, async () => true);
      expect(writes()).to.be.empty;
    });
  });
});
