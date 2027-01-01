const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { saveArtist, savePicture } = require('../artists/store.js');
const { openDatabase } = require('../db/database.js');
const { syncTagDefinitions } = require('../db/tags.js');
const { updateDatabase } = require('../db/update.js');
const { beginJournal, endJournal, pruneHistory } = require('../history/journal.js');
const { listHistory } = require('../history/undo.js');
const { reviewActions } = require('./actions.js');
const { artistPictures } = require('./artistPictures.js');
const { assignmentsOf, editService, maxSongs } = require('./edit.js');
const { libraryService } = require('./library.js');
const { createHandler, startServer } = require('./server.js');
const { maxPushed, pushEdits } = require('./spotifyEdits.js');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('musicman ui edits', () => {
  let db;
  let directory;
  let config;
  let library;
  let actions;
  let edits;
  let sortCalls;

  const file = name => path.join(config.mpd.baseDirectory, name);
  const songId = name => db.prepare('SELECT id FROM songs WHERE path = ?').get(name).id;
  const custom = (name, description) =>
    _.get(_.find([].concat(NodeId3.read(file(name)).raw.TXXX || []), { description }), 'value');
  const one = 'testFile01.mp3';
  const two = 'testFile02.mp3';

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-edit-'));
    const music = path.join(directory, 'music');
    fs.cpSync(path.join(process.cwd(), 'test/data/source/dir1'), music, { recursive: true });
    config = {
      mpd: { baseDirectory: music },
      db: { backupDirectory: path.join(directory, 'backups') },
      rating: { tag: 'POPM', max: 5, email: 'Default' },
      library: {
        tags: [
          { id: 'TPE1', name: 'artist' },
          { id: 'TIT2', name: 'title' },
          { id: 'TIT1', name: 'grouping' },
          { id: 'TXXX.Mood', name: 'mood', multi: true },
          { id: 'TXXX.sp_title', name: 'sp_title' }
        ]
      },
      tags: [],
      sync: {},
      logger: { archive: { directory: path.join(directory, 'runs') } }
    };
    db = openDatabase(':memory:');
    syncTagDefinitions(db, config);
    [one, two].forEach(name =>
      NodeId3.update({ userDefinedText: [{ description: 'Mood', value: 'Calm,Warm' }] }, file(name))
    );
    await updateDatabase(db, { config, target: music });
    library = libraryService({ db, config });
    actions = reviewActions({ db, config, getClient: () => null });
    sortCalls = [];
    edits = editService({
      db,
      config,
      library,
      recorded: actions.recorded,
      sort: async ({ files }) => {
        sortCalls.push(files);
        return [];
      }
    });
  });

  afterEach(() => {
    endJournal();
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const refused = async (promise, status, message) => {
    let error;
    try {
      await promise;
    } catch (err) {
      error = err;
    }
    expect(error, 'an error').to.be.an('error');
    expect(error.status).to.equal(status);
    expect(error.message).to.match(message);
  };

  it('should make assignments as musicman edit does, quotes and signs kept', () => {
    expect(
      assignmentsOf(
        { rating: '4.5', title: ' "Heroes" ', mood: { add: ['-ish'], remove: ['Calm'] } },
        config
      )
    ).to.deep.equal({ rating: '4.5', title: '"Heroes"', mood: ['+-ish', '-Calm'] });
  });

  it('should refuse what it cannot write', () => {
    [
      [{}, /Nothing to change/],
      [{ rating: '4.3' }, /Not a rating/],
      [{ rating: '' }, /not taken away/],
      [{ sp_title: 'x' }, /not a field/],
      [{ path: 'x' }, /not a field/],
      [{ title: 'a\nb' }, /one line/],
      [{ title: 3 }, /one line/],
      [{ mood: 'Calm' }, /Nothing to change in mood/],
      [{ mood: { add: ['a,b'] } }, /comma/],
      [{ mood: { add: ['Calm'], remove: ['calm'] } }, /both/]
    ].forEach(([changes, message]) =>
      expect(() => assignmentsOf(changes, config), JSON.stringify(changes)).to.throw(message)
    );
  });

  it('should rate and tag a song, and have it in the library and history at once', async () => {
    const id = songId(one);
    const result = await edits.edit({
      ids: [id],
      changes: { rating: 4.5, mood: { add: ['Dark'], remove: ['calm'] } }
    });
    expect(result).to.include({ changed: 1, unchanged: 0 });
    expect(result.failed).to.deep.equal([]);
    expect(custom(one, 'Mood')).to.equal('Dark,Warm');
    expect(library.song(id)).to.include({ rating: 4.5 });
    expect(sortCalls).to.deep.equal([[file(one)]]);

    const { changes } = edits.songHistory(id);
    expect(_.map(changes, 'text')).to.include.members(['mood +Dark', 'mood -Calm']);
    const [run] = edits.runs().runs;
    expect(run).to.include({ id: result.runId, command: 'ui-edit', files: 1, blocked: null });
    expect(run.args).to.deep.equal(['edit', one, 'rating=4.5', 'mood=+Dark,-calm']);
    expect(edits.run(run.id).changes).to.deep.include({ path: one, text: 'mood +Dark' });
  });

  it('should show what an edit of many changes, writing nothing, then change only those', async () => {
    const ids = [songId(one), songId(two)];
    await edits.edit({ ids: [ids[0]], changes: { mood: { add: ['Dark'] } } });
    const change = { ids, changes: { mood: { add: ['Dark'] } } };
    const preview = await edits.preview(change);
    expect(preview.unchanged).to.equal(1);
    expect(preview.songs).to.have.lengthOf(1);
    expect(preview.songs[0]).to.include({ id: ids[1] });
    expect(preview.songs[0].changes).to.deep.equal([
      { field: 'mood', before: 'Calm, Warm', after: 'Dark, Calm, Warm' }
    ]);
    expect(custom(two, 'Mood')).to.equal('Calm,Warm');

    const before = fs.statSync(file(one)).mtimeMs;
    expect(await edits.edit(change)).to.include({ changed: 1, unchanged: 1 });
    expect(custom(two, 'Mood')).to.equal('Dark,Calm,Warm');
    expect(fs.statSync(file(one)).mtimeMs).to.equal(before);
  });

  it('should keep what changed in the file since the database read it', async () => {
    NodeId3.update({ userDefinedText: [{ description: 'Mood', value: 'New' }] }, file(one));
    const change = { ids: [songId(one)], changes: { mood: { add: ['Dark'] } } };
    expect((await edits.preview(change)).songs[0].changes[0].after).to.equal('Dark, New');
    await edits.edit(change);
    expect(custom(one, 'Mood')).to.equal('Dark,New');
  });

  it('should leave no run when nothing changes', async () => {
    const result = await edits.edit({ ids: [songId(one)], changes: { mood: { add: ['Calm'] } } });
    expect(result).to.include({ runId: null, changed: 0, unchanged: 1 });
    expect(listHistory(db)).to.deep.equal([]);
    expect(fs.readdirSync(path.join(directory, 'runs'))).to.deep.equal([]);
  });

  it('should tell of a song whose file is gone and change the others', async () => {
    fs.rmSync(file(one));
    const ids = [songId(one), songId(two)];
    const result = await edits.edit({ ids, changes: { title: 'Changed' } });
    expect(result).to.include({ changed: 1 });
    expect(result.failed).to.have.lengthOf(1);
    expect(result.failed[0]).to.include({ id: ids[0] });
    expect(NodeId3.read(file(two)).title).to.equal('Changed');
  });

  it('should undo an edit, and undo the undo', async () => {
    const { runId } = await edits.edit({ ids: [songId(one)], changes: { title: 'Changed' } });
    const original = edits.run(runId).changes[0].text.match(/^title (.*) -> /)[1];
    expect(await actions.undo(runId)).to.include({ complete: true });
    expect(library.song(songId(one)).title).to.equal(original);
    const undo = _.find(edits.runs().runs, { undoes: runId });
    expect(undo.command).to.equal('ui-edit');
    await actions.undo(undo.id);
    expect(library.song(songId(one)).title).to.equal('Changed');
  });

  it('should undo a run of another command, not one that is still going', async () => {
    const { runId } = await edits.edit({ ids: [songId(one)], changes: { title: 'Changed' } });
    db.prepare("UPDATE history_runs SET command = 'menu' WHERE id = ?").run(runId);
    const report = path.join(directory, 'runs', `${runId}.json`);
    const finished = fs.readFileSync(report);
    fs.writeFileSync(
      report,
      JSON.stringify({ ...JSON.parse(finished), status: 'running', pid: process.pid })
    );
    expect(() => actions.undo(runId)).to.throw(/still going/);
    fs.writeFileSync(report, finished);
    expect(await actions.undo(runId)).to.include({ complete: true });
  });

  it('should put a change back, but not a first rating', async () => {
    const id = songId(one);
    await edits.edit({ ids: [id], changes: { mood: { remove: ['Calm'] } } });
    const removed = edits.songHistory(id).changes[0];
    expect(removed).to.include({ text: 'mood -Calm', canPutBack: true });
    await edits.putBack(id, removed.id);
    expect(custom(one, 'Mood')).to.equal('Calm,Warm');
    await refused(edits.putBack(id, 9999), 404, /not one of this song/);

    db.prepare(
      "INSERT INTO changes (at, host, song_path, kind, field, value) VALUES ('2027', 'h', ?, 'set', 'rating', '4.0')"
    ).run(one);
    const first = _.find(edits.songHistory(id).changes, { text: 'rating (none) -> 4.0' });
    expect(first.canPutBack).to.equal(false);
    await refused(edits.putBack(id, first.id), 409, /first rating/);
  });

  it('should refuse ids that are no songs, and too many', async () => {
    const changes = { title: 'x' };
    await refused(edits.edit({ ids: [], changes }), 400, /ids/);
    await refused(edits.edit({ ids: ['1'], changes }), 400, /ids/);
    await refused(edits.edit({ ids: [99999], changes }), 404, /not in the library/);
    await refused(edits.preview({ ids: _.range(1, maxSongs + 2), changes }), 400, /At most/);
  });

  it('should offer the fields with their values, filled-in ones left out', () => {
    const { fields, ratingMax } = edits.fields();
    expect(ratingMax).to.equal(5);
    expect(_.map(fields, 'name')).to.deep.equal(['artist', 'title', 'grouping', 'mood']);
    const mood = _.find(fields, { name: 'mood' });
    expect(mood.multi).to.equal(true);
    expect(_.take(mood.values, 2)).to.deep.equal(['Calm', 'Warm']);
  });

  it('should prune its runs apart from those of other commands', () => {
    const begin = (command, n) => {
      const startedAt = new Date(Date.UTC(2026, 1, 1, 0, 0, n));
      db.prepare(
        'INSERT INTO history_runs (id, command, args, started_at) VALUES (?, ?, ?, ?)'
      ).run(`${command}-${n}`, command, '[]', startedAt.toISOString());
    };
    begin('ui', 0);
    _.times(4, n => begin('ui-edit', n + 1));
    pruneHistory(db, 2);
    expect(_.map(listHistory(db), 'id')).to.deep.equal(['ui-edit-4', 'ui-edit-3', 'ui-0']);
    beginJournal({ run: { id: 'x', command: 'x', args: [], startedAt: new Date() }, config, db });
  });

  describe('on Spotify', () => {
    const playlist = 'DarkPlaylist0000000000';
    const offered = 'Recommended00000000000';
    const accepted = 'Accepted00000000000000';
    const trackId = '0Q7a3AbWpEr162RRDyz5u6';
    let spotify;
    let requests;
    let refuse;
    let client;

    beforeEach(async () => {
      config.sync = { likedRating: 4.5, playlists: [{ filter: 'mood:Dark', playlist }] };
      NodeId3.update(
        {
          userDefinedText: [{ description: 'sp_track_id', value: trackId }],
          // 3.0 of 5
          popularimeter: { email: 'Default', rating: 153, counter: 0 }
        },
        file(one)
      );
      await updateDatabase(db, { config, target: config.mpd.baseDirectory });
      spotify = { liked: [], [playlist]: [], [offered]: [], [accepted]: [] };
      requests = [];
      refuse = () => false;
      client = {
        get: async url => {
          requests.push(['GET', url]);
          const id = url.split(/[/?]/)[2];
          return { name: id, snapshot_id: `${id}:${spotify[id].join()}` };
        },
        paginate: async url => {
          const [list, key] = url.startsWith('/me/tracks')
            ? ['liked', 'track']
            : [url.split('/')[2], 'item'];
          return spotify[list].map(id => ({ [key]: { id }, added_at: null }));
        },
        request: async (method, url, body) => {
          if (refuse(method, url)) {
            throw new Error('Spotify is away');
          }
          requests.push([method, url]);
          const list = url === '/me/tracks' ? 'liked' : url.split('/')[2];
          const ids =
            body.ids || _.map(body.items || body.uris, item => (item.uri || item).split(':')[2]);
          spotify[list] =
            method === 'DELETE' ? _.difference(spotify[list], ids) : _.union(spotify[list], ids);
          return { snapshot_id: `${list}:${spotify[list].join()}` };
        }
      };
      const getUserClient = () => client;
      actions = reviewActions({ db, config, getClient: () => null, getUserClient });
      edits = editService({
        db,
        config,
        library,
        recorded: actions.recorded,
        getUserClient,
        sort: async () => []
      });
    });

    const edit = (changes = { rating: '5.0', mood: { add: ['Dark'] } }) =>
      edits.edit({ ids: [songId(one)], changes });

    it('should add a song where its tags put it, take that back with undo, and redo it', async () => {
      const result = await edit();
      expect(result.spotify).to.include({ later: false, error: null });
      expect(_.map(result.spotify.changes, 'action')).to.deep.equal(['add', 'add']);
      expect(spotify).to.deep.include({ liked: [trackId], [playlist]: [trackId] });
      expect(edits.run(result.runId)).to.include({ spotify: 2, blocked: null });

      requests = [];
      const undone = await actions.undo(result.runId);
      expect(undone.complete).to.equal(true);
      expect(undone.spotify.removed).to.have.lengthOf(2);
      expect(spotify).to.deep.include({ liked: [], [playlist]: [] });
      expect(custom(one, 'Mood')).to.equal('Calm,Warm');
      // only the playlist of the run is looked at before, not every one of sync
      expect(_.filter(requests, { 0: 'GET' })).to.have.lengthOf(1);

      await actions.undo(_.find(edits.runs().runs, { undoes: result.runId }).id);
      expect(spotify).to.deep.include({ liked: [trackId], [playlist]: [trackId] });
    });

    it('should take a song out again when a change is put back', async () => {
      await edit({ mood: { add: ['Dark'] } });
      const id = songId(one);
      const result = await edits.putBack(id, edits.songHistory(id).changes[0].id);
      expect(_.map(result.spotify.changes, 'action')).to.deep.equal(['remove']);
      expect(spotify[playlist]).to.deep.equal([]);
    });

    it('should keep the edit when Spotify fails, and say so', async () => {
      refuse = () => true;
      const result = await edit();
      expect(result).to.include({ changed: 1 });
      expect(result.failed).to.deep.equal([]);
      expect(result.spotify.error).to.equal('Spotify is away');
      expect(custom(one, 'Mood')).to.equal('Dark,Calm,Warm');
    });

    it('should finish an undo that Spotify broke off the next time', async () => {
      const { runId } = await edit();
      refuse = (method, url) => url !== '/me/tracks';
      await refused(actions.undo(runId), 502, /undo it again for the rest: Spotify is away/);
      expect(edits.run(runId)).to.include({ undoneBy: null });
      refuse = () => false;
      expect(await actions.undo(runId)).to.include({ complete: true });
      expect(spotify).to.deep.include({ liked: [], [playlist]: [] });
    });

    it('should accept a recommended song that is rated', async () => {
      const add = db.prepare('INSERT INTO recommend_playlists (id, name, kind) VALUES (?, ?, ?)');
      add.run(offered, 'Recommended', 'recommended');
      add.run(accepted, 'Accepted', 'accepted');
      spotify[offered] = [trackId];
      db.prepare("INSERT INTO spotify_playlists (id, name) VALUES (?, 'Recommended')").run(offered);
      db.prepare('INSERT INTO spotify_playlist_tracks (playlist_id, track_id) VALUES (?, ?)').run(
        offered,
        trackId
      );
      await edit({ mood: { add: ['Dark'] } });
      expect(spotify[offered]).to.deep.equal([trackId]);
      await edit({ rating: '4.0' });
      expect(spotify).to.deep.include({ [offered]: [], [accepted]: [trackId], liked: [] });
    });

    it('should leave many songs to the next sync', async () => {
      const songs = _.times(maxPushed + 1, () => ({ file: file(one), before: {} }));
      expect(await pushEdits({ db, config, client, songs, rated: true })).to.deep.equal({
        changes: [],
        later: true,
        error: null
      });
      expect(requests).to.deep.equal([]);
    });

    it('should do without Spotify when not logged in, and not undo there', async () => {
      const { runId } = await edit();
      client = null;
      expect(edits.run(runId).blocked).to.match(/sync --login/);
      expect(() => actions.undo(runId)).to.throw(/sync --login/);
      expect((await edit({ title: 'x' })).spotify).to.equal(null);
    });
  });

  describe('server', () => {
    let server;
    let base;
    let commands;

    beforeEach(async () => {
      commands = [];
      const pictures = artistPictures({
        db,
        config,
        command: async ({ options }) => {
          const { terms } = options;
          commands.push([...terms.slice(0, 2), terms[2] && fs.readFileSync(terms[2]).equals(png)]);
          return { artist: { status: 'failed', error: 'theaudiodb: 500' }, pictures: [] };
        }
      });
      const handler = createHandler({
        db,
        config,
        library,
        actions,
        edits,
        artistPictures: pictures,
        running: () => []
      });
      server = await startServer(handler, { port: 0 });
      base = `http://127.0.0.1:${server.address().port}`;
    });

    afterEach(() => {
      server.closeAllConnections();
      server.close();
    });

    const post = async (url, body = {}, headers = {}) => {
      const answer = await fetch(`${base}${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
      });
      return { status: answer.status, body: await answer.json() };
    };
    const get = async url => (await fetch(`${base}${url}`)).json();

    it('should edit, list the run and undo it', async () => {
      const id = songId(one);
      const change = { ids: [id], changes: { title: 'Änderung' } };
      expect((await post('/api/library/preview', change)).body.songs).to.have.lengthOf(1);
      const { body } = await post('/api/library/edit', change);
      expect((await get(`/api/library/songs/${id}`)).title).to.equal('Änderung');
      expect((await get(`/api/library/songs/${id}/history`)).changes).to.have.lengthOf(1);
      expect((await get('/api/library/runs')).runs[0].id).to.equal(body.runId);
      expect((await get(`/api/library/runs/${body.runId}`)).changes).to.have.lengthOf(1);
      expect((await post(`/api/history/${body.runId}/undo`)).body).to.include({
        complete: true,
        files: 1
      });
      expect((await get(`/api/library/songs/${id}`)).title).not.to.equal('Änderung');
    });

    it('should refuse an edit from another site', async () => {
      const change = { ids: [songId(one)], changes: { title: 'x' } };
      const { status } = await post('/api/library/edit', change, { Origin: 'http://evil.example' });
      expect(status).to.equal(403);
      expect(listHistory(db)).to.deep.equal([]);
    });

    it('should ban, unban, look up and add pictures of an artist', async () => {
      const [artist] = library.artists();
      const { id } = saveArtist(db, { ...library.artistIds(artist.key), inLibrary: true });
      const picture = path.join(directory, 'low.png');
      fs.writeFileSync(picture, png);
      savePicture(db, id, { kind: 'portrait', source: 'manual', origin: 'x', file: picture });
      const shown = async () => {
        const { pictures, banned } = await get(`/api/library/artists/${artist.key}`);
        return [pictures.length, banned.length];
      };
      expect(await shown()).to.deep.equal([1, 0]);
      await post('/api/pictures/1/ban');
      expect(await shown()).to.deep.equal([0, 1]);
      expect((await fetch(`${base}/api/pictures/1`)).status).to.equal(404);
      expect((await fetch(`${base}/api/pictures/1?banned=1`)).status).to.equal(200);
      await post('/api/pictures/1/unban');
      expect(await shown()).to.deep.equal([1, 0]);
      expect((await post('/api/pictures/9/ban')).status).to.equal(404);

      const url = `/api/library/artists/${artist.key}`;
      expect((await post(`${url}/look-up`)).body).to.deep.equal({
        pictures: 0,
        error: 'theaudiodb: 500'
      });
      const data = png.toString('base64');
      expect((await post(`${url}/pictures`, { name: 'Face.PNG', data })).status).to.equal(200);
      const query = commands[0][1];
      expect(commands).to.deep.equal([
        ['pictures', query, undefined],
        ['add', query, true]
      ]);
      expect((await post(`${url}/pictures`, { name: 'x.sh', data })).status).to.equal(400);
      expect((await post(`${url}/pictures`, { name: 'x.png', data: 'aGk=' })).status).to.equal(400);
    });
  });
});
