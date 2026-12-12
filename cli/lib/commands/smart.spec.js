const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { run } = require('./smart.js');
const { readPresets } = require('../smart/presets.js');

describe('Smart command', () => {
  const config = {
    mpd: { baseDirectory: '/music' },
    library: { tags: [{ name: 'context' }, { name: 'mood' }, { name: 'artist' }] }
  };
  const songs = [
    ['/music/Rated/a.mp3', { artist: 'Band', title: 'A', rating: 4.5, sp_track_id: 'ta' }],
    ['/music/Rated/b.mp3', { artist: 'Band', title: 'B', rating: 5 }],
    ['/music/c.mp3', { title: 'C\tTab' }]
  ];
  let dir;
  let file;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-smart-'));
    file = path.join(dir, 'smart.yml');
    fs.writeFileSync(file, 'study: context:Study rating:4.5\nnone: mood:Nothing\n');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  let queued;
  let client;

  // runs smart with a fake search (mood:Nothing matches no song) and a recording player and stdout
  const runSmart = async (terms, switches = {}) => {
    const written = [];
    const played = [];
    const result = await run({
      options: { terms, switches },
      config,
      file,
      find: async ({ terms: searched }) => (searched.includes('mood:Nothing') ? [] : songs),
      client,
      player: async args => {
        played.push(args.options);
        queued = args.find;
        return { source: 'mpd', action: 'play' };
      },
      out: { write: text => written.push(text) }
    });
    return { result, out: written.join(''), played };
  };

  it('should list the presets with their song counts as tsv or json', async () => {
    const { out } = await runSmart([], { format: 'tsv' });
    expect(out).to.equal('study\tcontext:Study rating:4.5\t3\t1\nnone\tmood:Nothing\t0\t0\n');
    const json = await runSmart(['list'], { format: 'json' });
    expect(JSON.parse(json.out)[0]).to.deep.equal({
      name: 'study',
      terms: ['context:Study', 'rating:4.5'],
      text: 'context:Study rating:4.5',
      songs: 3,
      spotify: 1,
      description: 'context:Study rating:4.5',
      kept: false
    });
    // text stays the terms alone: programs search with it and save it
    const url = 'https://open.spotify.com/playlist/SmartPlaylist000000000';
    fs.writeFileSync(
      file,
      `best:\n  filter: rating:5\n  order: added\n  limit: 2\n  spotify: ${url}\n`
    );
    const best = await runSmart(['list'], { format: 'json' });
    expect(JSON.parse(best.out)[0]).to.deep.include({
      text: 'rating:5',
      description: 'rating:5, by added, first 2, kept on Spotify',
      order: 'added',
      limit: 2,
      spotify: 1,
      kept: true
    });
    expect((await runSmart([], { format: 'tsv' })).out).to.equal('best\trating:5\t2\t1\n');
    const listed = await runSmart(['show'], { list: true });
    expect(listed.result).to.have.length(1);
  });

  it('should build presets in a terminal only', async () => {
    const builder = (terms, answers, terminal = true) =>
      run({
        options: { terms, switches: {} },
        config,
        file,
        find: async () => songs,
        ui: {
          choose: async ({ options }) => {
            const answer = answers.shift();
            return answer ? options.findIndex(({ label }) => label.startsWith(answer)) : null;
          },
          ask: async () => answers.shift(),
          tell: async () => {}
        },
        terminal
      });
    const edited = await builder(['edit', 'study'], ['order', 'added', 'save', 'study']);
    expect(edited).to.deep.equal({ saved: 'study' });
    expect(readPresets(file)[0]).to.deep.include({ name: 'study', order: 'added' });
    expect(await builder(['new'], [null])).to.deep.equal({ saved: null });
    expect(await builder(['browse'], [null])).to.equal(undefined);
    for (const terms of [['new'], ['edit', 'study']]) {
      const err = await builder(terms, [], false).then(
        () => null,
        error => error
      );
      expect(err.message).to.equal(`smart ${terms[0]} needs a terminal`);
    }
  });

  it("should show a preset's songs, files under the music directory, up to --limit", async () => {
    const { out } = await runSmart(['show', 'study'], { format: 'tsv', limit: '3' });
    expect(out).to.equal('Band\tA\t4.5\tRated/a.mp3\nBand\tB\t5\tRated/b.mp3\n\tC Tab\t\tc.mp3\n');
    const { result } = await runSmart(['show', 'study'], { limit: '1' });
    expect(result).to.include({ name: 'study', songs: 3, spotify: 1 });
    expect(result.tracks).to.deep.equal([
      { artist: 'Band', title: 'A', rating: '4.5', file: 'Rated/a.mp3' }
    ]);
  });

  it('should save a new preset, replace one in place, and remove them', async () => {
    const saved = await runSmart(['save', 'mazzy', 'artist:Mazzy Star', 'mood:Sad']);
    expect(saved.result).to.deep.equal({
      name: 'mazzy',
      terms: ['artist:Mazzy Star', 'mood:Sad'],
      songs: 3,
      replaced: false
    });
    await runSmart(['save', 'study', 'context:Study']);
    expect(readPresets(file)).to.deep.equal([
      { name: 'study', terms: ['context:Study'] },
      { name: 'none', terms: ['mood:Nothing'] },
      { name: 'mazzy', terms: ['artist:Mazzy Star', 'mood:Sad'] }
    ]);
    await runSmart(['rm', 'none', 'study']);
    expect(readPresets(file)).to.deep.equal([
      { name: 'mazzy', terms: ['artist:Mazzy Star', 'mood:Sad'] }
    ]);
  });

  it('should change nothing with --dry-run on save and rm', async () => {
    const before = readPresets(file);
    const saved = await runSmart(['save', 'mazzy', 'artist:Mazzy Star'], { dryRun: true });
    expect(saved.result).to.include({ name: 'mazzy', songs: 3, dryRun: true });
    const removed = await runSmart(['rm', 'study'], { dryRun: true });
    expect(removed.result).to.deep.equal({ removed: [], wouldRemove: ['study'] });
    expect(readPresets(file)).to.deep.equal(before);
  });

  it('should refuse unknown fields, no terms, bad names, and unknown presets', async () => {
    const reject = async (terms, message, switches) =>
      runSmart(terms, switches).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(message)
      );
    await reject(['save', 'x', 'contxt:Study'], /^Filter unknown field 'contxt'/);
    await reject(['save', 'x'], /needs search terms/);
    await reject(['save', 'list', 'rating:5'], /is a smart action/);
    await reject(['rm', 'study', 'gone'], /No smart playlist 'gone'/);
    await reject(['rm'], /needs the names/);
    await reject(['show', 'gone'], /No smart playlist 'gone'/);
    await reject(['show', 'study'], /--limit takes a count/, { limit: 'x' });
    await reject(['study', 'extra'], /takes no more words/);
    await reject([], /smart prints default, tsv, json, not csv/, { format: 'csv' });
    expect(readPresets(file)).to.have.length(2);
  });

  it('should play a preset through player play, passing --shuffle and --main', async () => {
    const { played } = await runSmart(['study'], { shuffle: true, main: true, list: false });
    expect(played).to.deep.equal([
      {
        terms: ['play', 'context:Study', 'rating:4.5'],
        label: 'study',
        switches: { shuffle: true, main: true }
      }
    ]);
  });

  it('should keep an order and a limit, and find and play the songs by them', async () => {
    const save = ['save', 'best', 'context:Study|Drive'];
    const { result } = await runSmart(save, { order: 'rating', limit: '2' });
    expect(result).to.include({ order: 'rating', limit: 2, songs: 2 });
    expect(fs.readFileSync(file, 'utf8')).to.include('filter: context:Study|Drive');
    expect(readPresets(file)[2]).to.deep.equal({
      name: 'best',
      terms: ['context:Study|Drive'],
      order: 'rating',
      limit: 2
    });
    const { out } = await runSmart(['show', 'best'], { format: 'tsv' });
    expect(out).to.equal('Band\tB\t5\tRated/b.mp3\nBand\tA\t4.5\tRated/a.mp3\n');
    const { played } = await runSmart(['best']);
    expect(played[0].switches).to.deep.equal({ straight: true });
    expect((await queued()).map(([path_]) => path_)).to.deep.equal([
      '/music/Rated/b.mp3',
      '/music/Rated/a.mp3'
    ]);
    // saved again: the settings stay until they are taken away
    expect((await runSmart(save)).result).to.include({ order: 'rating', limit: 2 });
    await runSmart(save, { order: 'none', limit: '0' });
    expect(readPresets(file)[2]).to.deep.equal({ name: 'best', terms: ['context:Study|Drive'] });
  });

  it('should refuse a wrong order, limit, rating, or a field given twice', async () => {
    const reject = async (terms, switches, message) =>
      runSmart(['save', 'x', ...terms], switches).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(message)
      );
    await reject(['rating:5'], { order: 'best' }, /order is rating, added/);
    await reject(['rating:5'], { order: '-random' }, /order is/);
    await reject(['rating:5'], { limit: '-1' }, /limit is a count/);
    await reject(['rating:4|5'], {}, /a rating is a number/);
    await reject(['mood:Sad', 'mood:Calm'], {}, /mood is there twice: mood:a,b/);
    fs.writeFileSync(file, 'x:\n  filter: rating:5\n  sort: added\n');
    await reject(['rating:5'], {}, /unknown setting 'sort'/);
    fs.writeFileSync(file, 'x:\n  filter: rating:5\n  spotify: mine\n');
    await reject(['rating:5'], {}, /spotify is true or a playlist URL/);
  });

  describe('on Spotify', () => {
    const id = 'SmartPlaylist000000000';
    const url = `https://open.spotify.com/playlist/${id}`;
    let requests;
    let inPlaylist;
    let mine;
    beforeEach(() => {
      requests = [];
      inPlaylist = [];
      mine = [];
      client = () => ({
        get: async () => ({ id: 'me', name: 'study' }),
        paginate: async address =>
          address.startsWith('/me/playlists')
            ? mine
            : inPlaylist.map(track => ({ item: { id: track, name: track, artists: [] } })),
        request: async (method, address, body) => {
          requests.push([method, address, body]);
          return { id };
        }
      });
    });

    it('should make the playlist once, then keep it the songs found', async () => {
      await runSmart(['save', 'study', 'context:Study'], { spotify: true });
      const dry = await runSmart(['push'], { dryRun: true });
      expect(dry.result[0]).to.include({ action: 'create', skipped: 2 });
      expect(requests).to.be.empty;
      await runSmart(['push']);
      expect(requests.map(([method, address]) => `${method} ${address}`)).to.deep.equal([
        'POST /me/playlists',
        `PUT /playlists/${id}/items`
      ]);
      expect(requests[1][2]).to.deep.equal({ uris: ['spotify:track:ta'] });
      expect(readPresets(file)[0]).to.deep.include({ name: 'study', spotify: url });

      requests.length = 0;
      inPlaylist = ['other', 'ta'];
      expect((await runSmart(['push', 'study'])).result[0].action).to.equal('update');
      expect(requests).to.have.length(1);
      inPlaylist = ['ta'];
      expect((await runSmart(['push'])).result[0].action).to.equal('none');
      expect(requests).to.have.length(1);
      // replaced: the playlist stays its own
      await runSmart(['save', 'study', 'mood:Nothing']);
      expect(readPresets(file)[0].spotify).to.equal(url);
      // and is not emptied
      expect((await runSmart(['push'])).result[0].action).to.equal('empty');
      expect(requests).to.have.length(1);
      await runSmart(['unlink', 'study']);
      expect(readPresets(file)[0]).to.deep.equal({ name: 'study', terms: ['mood:Nothing'] });
      expect((await runSmart(['push'])).result).to.deep.equal([]);
    });

    it('should leave playlists that are not its own alone', async () => {
      await runSmart(['save', 'study', 'context:Study'], { spotify: true });
      mine = [{ id: 'x', name: 'Study', owner: { id: 'me' } }];
      const [taken] = (await runSmart(['push'])).result;
      expect(taken.error).to.match(/already has a playlist with that name/);
      config.sync = { playlists: [{ filter: 'context:Study', playlist: url }] };
      try {
        fs.writeFileSync(file, `study:\n  filter: context:Study\n  spotify: ${url}\n`);
        expect((await runSmart(['push'])).result[0].error).to.match(/one of sync.playlists/);
      } finally {
        delete config.sync;
      }
      expect(requests).to.be.empty;
      fs.writeFileSync(file, 'study: context:Study\n');
      await runSmart(['push', 'study']).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/not kept on Spotify/)
      );
    });
  });
});
