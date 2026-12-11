const { expect } = require('chai');

const { run: musixmatch } = require('./musixmatch.js');
const { run: charts } = require('./charts.js');
const { openDatabase } = require('../db/database.js');
const { musixmatchClient } = require('../musixmatch/client.js');

const track = (id, name, extra = {}) => ({
  track: {
    track_id: id,
    track_name: name,
    artist_name: 'Low',
    track_rating: 50,
    explicit: 0,
    has_lyrics_analysis: 1,
    primary_genres: { music_genre_list: [{ music_genre: { music_genre_name: 'Alternative' } }] },
    ...extra
  }
});
const analysis = {
  analysis: {
    moods: { main_moods: ['Nostalgia', 'love', 'Love'] },
    themes: { main_themes: [{ theme: 'War, and peace' }, { theme: 'home' }] },
    rating: { audience: 'PG' },
    meaning: { explanation: 'It is about home.' }
  }
};

describe('Musixmatch', () => {
  const config = { mpd: { baseDirectory: '/music' }, musixmatch: { perDay: 10 } };
  let db;
  let calls;
  let answers;
  let written;
  let updated;

  const row = id => db.prepare('SELECT * FROM musixmatch WHERE song_id = ?').get(id);
  const fails = promise =>
    promise.then(
      () => null,
      err => err
    );

  // a client answering from answers by method and first value, logging the calls
  const client = {
    call: async (method, params, switches = {}) => {
      const value = Object.values({ ...params, ...switches })[0];
      calls.push(`${method} ${value}`);
      const answer = answers[`${method} ${value}`];
      if (answer instanceof Error) {
        throw answer;
      }
      return answer === undefined ? null : answer;
    }
  };

  const songs = [
    ['/music/a.mp3', { artist: 'Low', title: 'A', rating: '4.0' }],
    ['/music/b.mp3', { artist: 'Low', title: 'B', rating: '5.0', mx_moods: 'love' }]
  ];

  const runMusixmatch = (terms = [], switches = {}, extra = {}) =>
    musixmatch({
      options: { terms, switches },
      config,
      client,
      open: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      find: async () => songs,
      write: (tags, file) => {
        written[file] = Object.fromEntries(
          tags.userDefinedText.map(({ description, value }) => [description, value])
        );
        return true;
      },
      update: async (unused, { files }) => updated.push(...files),
      exists: () => true,
      ...extra
    });

  beforeEach(() => {
    db = openDatabase(':memory:');
    calls = [];
    written = {};
    updated = [];
    answers = {
      'track.get isrc:USAAA0000001': track(1, 'A'),
      'track.get isrc:USBBB0000002': track(2, 'B'),
      'track.lyrics.analysis.get 1': analysis,
      'track.lyrics.analysis.get 2': analysis
    };
    const song = db.prepare('INSERT INTO songs (path, mtime, size, rating) VALUES (?, 0, 0, ?)');
    const tag = db.prepare('INSERT INTO song_tags VALUES (?, ?, ?)');
    song.run('a.mp3', 4);
    song.run('b.mp3', 5);
    tag.run(1, 'TSRC', 'us-aaa-00-00001');
    tag.run(2, 'TXXX.sp_isrc', 'USBBB0000002');
    ['A', 'B'].forEach((title, i) => {
      tag.run(i + 1, 'TPE1', 'Low');
      tag.run(i + 1, 'TIT2', title);
    });
  });
  afterEach(() => {
    db.close();
    process.exitCode = 0;
  });

  it('should write what Musixmatch knows to the mx_ fields, the highest rated song first, once', async () => {
    const { musixmatch: result } = await runMusixmatch();
    expect(result).to.deep.equal({ analysis: 2, track: 0, none: 0, failed: 0, left: 0 });
    expect(calls).to.deep.equal([
      'track.get isrc:USBBB0000002',
      'track.lyrics.analysis.get 2',
      'track.get isrc:USAAA0000001',
      'track.lyrics.analysis.get 1'
    ]);
    expect(written['/music/a.mp3']).to.deep.equal({
      mx_moods: 'nostalgia,love',
      mx_themes: 'war / and peace,home',
      mx_audience: 'PG',
      mx_explicit: 'no',
      mx_genre: 'alternative',
      mx_popularity: '50'
    });
    expect(updated).to.have.members(['/music/a.mp3', '/music/b.mp3']);
    expect(row(1)).to.deep.include({ status: 'analysis', meaning: 'It is about home.', asked: 1 });
    await runMusixmatch();
    expect(calls).to.have.length(4);
    await runMusixmatch([], { refresh: true, limit: '1' });
    expect(calls).to.have.length(6);
  });

  it('should try the song by name when the release of its ISRC has no analysis, if it is the same song', async () => {
    answers['track.get isrc:USAAA0000001'] = track(1, 'A', { has_lyrics_analysis: 0 });
    answers['track.get isrc:USBBB0000002'] = null;
    answers['track.get Low'] = track(3, 'A (2011 Remaster)');
    answers['track.lyrics.analysis.get 3'] = analysis;
    const { musixmatch: result } = await runMusixmatch();
    expect(result).to.include({ analysis: 1, none: 1 });
    expect(row(1)).to.include({ track_id: 3, status: 'analysis' });
    expect(row(2)).to.include({ track_id: null, status: 'none', asked: 0 });
    expect(written).to.not.have.property('/music/b.mp3');
  });

  it('should write that a song is an instrumental, unless the file says whether it is', async () => {
    const silent = { instrumental: 1, has_lyrics_analysis: 0 };
    answers['track.get isrc:USAAA0000001'] = track(1, 'A', silent);
    answers['track.get isrc:USBBB0000002'] = track(2, 'B', silent);
    const given = [songs[0], [songs[1][0], { ...songs[1][1], instrumental: 'no' }]];
    await runMusixmatch([], {}, { find: async () => given });
    expect(written['/music/a.mp3']).to.include({ instrumental: 'yes' });
    expect(written['/music/b.mp3']).to.not.have.property('instrumental');
    expect(row(1)).to.include({ status: 'track' });
  });

  it('should take a 400 for an ISRC it does not know', async () => {
    answers['track.get isrc:USAAA0000001'] = Object.assign(new Error('400'), { status: 400 });
    answers['track.get Low'] = track(3, 'A');
    answers['track.lyrics.analysis.get 3'] = analysis;
    expect((await runMusixmatch()).musixmatch).to.include({ analysis: 2, failed: 0 });
    expect(row(1)).to.include({ track_id: 3 });
  });

  it('should try each ISRC of a song with several', async () => {
    const tag = db.prepare('UPDATE song_tags SET value = ? WHERE value = ?');
    tag.run('USAAA0000001USAAA0000009', 'us-aaa-00-00001');
    tag.run('USBBB0000008;USBBB0000002', 'USBBB0000002');
    expect((await runMusixmatch()).musixmatch).to.include({ analysis: 2, failed: 0 });
    expect(calls).to.deep.equal([
      'track.get isrc:USBBB0000008',
      'track.get isrc:USBBB0000002',
      'track.lyrics.analysis.get 2',
      'track.get isrc:USAAA0000001',
      'track.lyrics.analysis.get 1'
    ]);
  });

  it('should take an empty analysis for none, and keep the track', async () => {
    answers['track.lyrics.analysis.get 1'] = { analysis: { moods: null, themes: {} } };
    expect((await runMusixmatch()).musixmatch).to.include({ analysis: 1, track: 1 });
    expect(row(1)).to.include({ status: 'track', asked: 1 });
    expect(written['/music/a.mp3']).to.not.have.property('mx_moods');
  });

  it("should stop at the day's analyses and at a limit of Musixmatch, and go on from there", async () => {
    const perDay = { config: { ...config, musixmatch: { perDay: 1 } } };
    expect((await runMusixmatch([], {}, perDay)).musixmatch).to.include({ analysis: 1, left: 1 });
    // those asked for before count, those of yesterday do not
    expect((await runMusixmatch([], {}, perDay)).musixmatch).to.include({ analysis: 0, left: 1 });
    db.exec("UPDATE musixmatch SET looked_up_at = '2020-01-01 00:00:00'");
    answers['track.get isrc:USAAA0000001'] = Object.assign(new Error('limit'), { limit: true });
    expect((await runMusixmatch([], {}, perDay)).musixmatch).to.include({ failed: 0, left: 1 });
    expect(row(1)).to.equal(undefined);
  });

  it('should go on after a failure, and stop when asking cannot work', async () => {
    answers['track.get isrc:USBBB0000002'] = new Error('no answer');
    expect((await runMusixmatch()).musixmatch).to.include({ analysis: 1, failed: 1 });
    expect(row(2)).to.equal(undefined);
    answers['track.get isrc:USBBB0000002'] = Object.assign(new Error('no key'), { fatal: true });
    expect((await fails(runMusixmatch())).message).to.equal('no key');
    const gone = await runMusixmatch(
      [],
      { refresh: true, limit: '1' },
      {
        exists: () => false,
        find: async () => [songs[0]]
      }
    );
    expect(gone.musixmatch.failed).to.equal(1);
  });

  it('should ask nothing in a dry run or about songs, and check its words', async () => {
    expect((await runMusixmatch([], { dryRun: true })).musixmatch.left).to.equal(2);
    expect(calls).to.deep.equal([]);
    await runMusixmatch();
    expect(await runMusixmatch(['about', 'artist:Low'])).to.deep.equal({
      about: ['b.mp3', 'a.mp3']
    });
    expect((await fails(runMusixmatch(['about']))).message).to.match(/needs search terms/);
    expect((await fails(runMusixmatch([], { limit: 'x' }))).message).to.match(/takes a number/);
  });

  describe('client', () => {
    it('should run sleeve, and read its answer', async () => {
      const given = [];
      const { call } = musixmatchClient({
        run: async args => {
          given.push(args);
          return { code: 0, stdout: '{"track":1}\n' };
        }
      });
      expect(await call('track.get', { track_id: 5 }, { for: 'isrc:X' })).to.deep.equal({
        track: 1
      });
      expect(given).to.deep.equal([['track.get', 'track_id=5', '--for', 'isrc:X']]);
    });

    it('should say what a failure means', async () => {
      const failing = result =>
        fails(musixmatchClient({ run: async () => ({ stderr: '', ...result }) }).call('m'));
      const limit = await failing({
        code: 6,
        stderr: '{"error":"used up","until":"2026-12-11"}\n'
      });
      expect(limit).to.include({ limit: true, until: '2026-12-11', fatal: false });
      expect(limit.message).to.equal('Musixmatch: used up');
      expect(await failing({ code: 5, stderr: '{"error":"plan"}' })).to.include({ fatal: true });
      expect(await failing({ code: 1, stderr: '{"error":"bad","status":400}' })).to.include({
        status: 400,
        fatal: false
      });
      expect(await failing({ code: 'ENOENT' })).to.include({ fatal: true });
      expect((await failing({ code: 1, stderr: 'oops' })).message).to.equal('Musixmatch: oops');
      expect((await failing({ code: null, killed: true })).message).to.match(/in time/);
    });
  });

  describe('charts', () => {
    const spotifyIds = ['0Q7a3AbWpEr162RRDyz5u6', '77exqyiyvw4D2BBmFNMUur'];
    let requests;
    const spotify = () => ({
      get: async () => ({ id: 'me' }),
      paginate: async () => [],
      request: async (method, url, body) => {
        requests.push([method, url, body]);
        return { id: 'made' };
      }
    });
    const runCharts = (terms = [], switches = {}, extra = {}) =>
      charts({
        options: { terms, switches },
        config,
        client,
        spotify,
        open: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
        now: () => new Date('2026-12-10T12:00:00Z'),
        ...extra
      });
    beforeEach(() => {
      requests = [];
      answers['chart.tracks.get top'] = {
        track_list: [
          track(1, 'Other name', { commontrack_isrcs: [['USAAA0000001']] }),
          track(2, 'B (Remastered)', { track_spotify_id: spotifyIds[0] }),
          track(3, 'New', { artist_name: 'X', track_spotify_id: spotifyIds[0] }),
          track(4, 'Newer', { artist_name: 'X', track_spotify_id: spotifyIds[1] }),
          track(5, 'No id', { artist_name: 'X', track_spotify_id: '' })
        ]
      };
      answers['chart.artists.get gb'] = {
        artist_list: [{ artist: { artist_name: 'X' } }, { artist: { artist_name: 'Low' } }]
      };
    });

    it('should mark the tracks and artists the library has', async () => {
      const { tracks } = await runCharts();
      expect(tracks.map(({ song }) => song && song.path)).to.deep.equal([
        'a.mp3',
        'b.mp3',
        null,
        null,
        null
      ]);
      const { artists } = await runCharts(['artists', 'GB']);
      expect(artists.map(({ songs: count }) => count)).to.deep.equal([0, 2]);
      expect(requests).to.deep.equal([]);
    });

    it('should save the tracks it lacks to Spotify once confirmed', async () => {
      const no = await runCharts([], { spotify: true }, { confirm: async () => false });
      expect(no.saved).to.equal(null);
      expect(requests).to.deep.equal([]);
      const { saved } = await runCharts([], { spotify: true, yes: true });
      expect(saved).to.deep.equal({ id: 'made', name: 'Charts US 2026-12-10', count: 2 });
      expect(requests[requests.length - 1][2]).to.deep.equal({
        uris: spotifyIds.map(id => `spotify:track:${id}`)
      });
    });

    it('should refuse what is no country, limit or tracks', async () => {
      for (const [terms, switches] of [
        [['france'], {}],
        [['us', 'gb'], {}],
        [[], { limit: '101' }],
        [['artists'], { spotify: true }]
      ]) {
        expect(await fails(runCharts(terms, switches))).to.be.an('error');
      }
    });
  });
});
