const { expect } = require('chai');
const _ = require('lodash');

const { openDatabase } = require('../db/database.js');
const { savePlaylist, songStatus } = require('../recommend/store.js');
const { archive, run } = require('./recommend.js');

const spotifyId = name => `${name}${'0'.repeat(22)}`.slice(0, 22);

describe('recommend command', () => {
  const config = { mpd: { baseDirectory: '/music' }, library: { tags: [] }, sync: {} };
  let db;
  let writes;
  let close;

  beforeEach(() => {
    db = openDatabase(':memory:');
    close = db.close.bind(db);
    db.close = () => {};
    writes = [];
    const song = db.prepare('INSERT INTO songs (path, mtime, size, rating) VALUES (?, 1, 1, ?)');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    _.each(
      [
        ['a.mp3', 'Air', 'Sexy Boy', 'trip hop'],
        ['b.mp3', 'Moby', 'Porcelain', 'downtempo']
      ],
      ([path, artist, title, genre]) => {
        const { lastInsertRowid: id } = song.run(path, 4.5);
        tag.run(id, 'TPE1', artist);
        tag.run(id, 'TIT2', title);
        tag.run(id, 'TXXX.sp_genres', genre);
      }
    );
  });
  afterEach(() => close());

  const track = (artist, title, { id = spotifyId(title), isrc = null, popularity = 40 } = {}) => ({
    id,
    type: 'track',
    name: title,
    artists: [{ name: artist }],
    album: { name: 'An album', album_type: 'album' },
    external_ids: { isrc },
    popularity
  });
  const lists = { [spotifyId('genre')]: [], [spotifyId('mine')]: [] };
  const owners = { [spotifyId('mine')]: 'me', [spotifyId('theirs')]: 'them' };
  // every song searched for is on Spotify, as its title, unless it is named missing
  const client = () => ({
    get: async url => {
      const { pathname, searchParams } = new URL(url, 'https://spotify');
      if (pathname === '/search' && searchParams.get('type') === 'playlist') {
        const name = searchParams.get('q');
        return {
          playlists: {
            items: [
              null,
              { id: 'fake', name, owner: { id: 'someone' } },
              { id: spotifyId('genre'), name, owner: { id: 'thesoundsofspotify' } }
            ]
          }
        };
      }
      if (pathname === '/search') {
        const [, title, artist] = /track:"(.*?)" artist:"(.*?)"/.exec(searchParams.get('q'));
        return { tracks: { items: /missing/.test(title) ? [] : [track(artist, title)] } };
      }
      if (pathname === '/me') {
        return { id: 'me' };
      }
      if (pathname === '/me/player/queue') {
        return {
          queue: [track('Air', 'queued'), track('Air', 'queued'), { id: 'e', type: 'episode' }]
        };
      }
      const [, id] = /^\/playlists\/(\w+)$/.exec(pathname) || [];
      if (id && (owners[id] || lists[id])) {
        return { name: id, owner: { id: owners[id] }, snapshot_id: 's' };
      }
      throw Object.assign(new Error('not found'), { status: 404 });
    },
    paginate: async url =>
      url.startsWith('/me/playlists')
        ? [{ id: spotifyId('mine'), name: 'Mine', owner: { id: 'me' } }]
        : _.map(lists[/^\/playlists\/(\w+)/.exec(url)[1]], item => ({ track: item })),
    request: async (method, url, body) => {
      writes.push([method, url, body.name || body.uris]);
      return url === '/me/playlists' ? { id: 'recs' } : { snapshot_id: 'x' };
    }
  });
  owners.recs = 'me';
  lists.recs = [];

  const recommend = (
    terms,
    switches = {},
    { songs = [], files = ['/music/a.mp3'], ...rest } = {}
  ) =>
    run({
      options: { terms, switches },
      config,
      client,
      open: () => db,
      find: async () => _.map(files, file => [file, {}]),
      sources: () => ({
        names: ['Last.fm'],
        similarTo: async seeds =>
          seeds.length ? [{ source: 'Last.fm', weight: 1, seed: seeds[0], songs }] : []
      }),
      random: () => 0.5,
      ...rest
    });
  const song = (artist, title, score = 0.5) => ({ artist, title, score });
  const titles = ({ songs }) => _.map(songs, 'title');

  it('should look for songs like the files on stdin', async () => {
    const result = await recommend(
      [],
      { files: true },
      {
        songs: [song('Zero 7', 'Destiny')],
        files: [],
        readInput: async () => '/music/b.mp3\na.mp3\ngone.mp3\n',
        exists: file => !file.endsWith('gone.mp3')
      }
    );
    expect(titles(result)).to.deep.equal(['Destiny']);
    expect(result.songs[0].reason).to.match(/^like (Air - Sexy Boy|Moby - Porcelain) /);
    const nothing = recommend([], { files: true }, { readInput: async () => '' });
    await nothing.then(
      () => expect.fail('it should refuse'),
      error =>
        expect(error.message).to.equal('--files reads paths on stdin, one per line, and got none')
    );
  });

  it('should add the best songs to Recommended, and never the same again', async () => {
    const songs = [song('Zero 7', 'Destiny', 0.9), song('Moby', 'Extreme', 0.4)];
    const result = await recommend(['air'], {}, { songs });
    expect(titles(result)).to.deep.equal(['Destiny', 'Extreme']);
    expect(result.songs[0].reason).to.equal('like Air - Sexy Boy (Last.fm)');
    expect(writes).to.deep.equal([
      ['POST', '/me/playlists', 'Recommended'],
      [
        'POST',
        '/playlists/recs/items',
        [`spotify:track:${spotifyId('Destiny')}`, `spotify:track:${spotifyId('Extreme')}`]
      ]
    ]);
    expect(songStatus(db, spotifyId('Destiny'))).to.equal('recommended');
    expect(titles(await recommend(['air'], {}, { songs }))).to.be.empty;
  });

  it('should leave out songs of the library, of the ignored playlist under another id, and those Spotify lacks', async () => {
    db.prepare("INSERT INTO spotify_playlists (id, name) VALUES ('ig', 'Ignored')").run();
    db.prepare(
      "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, name, artists) VALUES ('ig', 'x', 'Roads (Remastered)', 'Portishead')"
    ).run();
    const result = await recommend(
      ['air'],
      {},
      {
        songs: [
          song('Moby', 'Porcelain'),
          song('Portishead', 'Roads'),
          song('Portishead', 'missing one'),
          song('Portishead', 'Numb (Live at Roseland)'),
          song('Portishead', 'Numb')
        ]
      }
    );
    expect(titles(result)).to.deep.equal(['Numb']);
  });

  it('should keep to artists the library lacks with --new-artists', async () => {
    const songs = [song('Moby', 'Extreme', 1), song('Zero 7', 'Destiny', 0.2)];
    expect(titles(await recommend(['air'], { newArtists: true }, { songs }))).to.deep.equal([
      'Destiny'
    ]);
  });

  it('should change nothing with --dry-run, and then not be archived', async () => {
    const result = await recommend(
      ['air'],
      { dryRun: true },
      { songs: [song('Zero 7', 'Destiny')] }
    );
    expect(titles(result)).to.deep.equal(['Destiny']);
    expect(writes).to.be.empty;
    expect(songStatus(db, spotifyId('Destiny'))).to.equal(null);
    expect([archive({ dryRun: true }), archive({})]).to.deep.equal([false, true]);
  });

  it("should take a genre's songs from its The Sound of playlist, and the queue's", async () => {
    lists[spotifyId('genre')] = [track('Kid Loco', 'typical'), track('Moby', 'Porcelain')];
    expect(titles(await recommend([], { genre: 'trip hop' }))).to.deep.equal(['typical']);
    lists[spotifyId('genre')] = [];
    expect(titles(await recommend([], { queue: true }))).to.deep.equal(['queued']);
  });

  it('should look for songs like the one playing without any terms', async () => {
    const asked = [];
    const players = playing => () => [
      {
        source: 'spotify',
        state: async () => ({ state: playing ? 'playing' : 'stopped', track: playing })
      }
    ];
    await recommend(
      [],
      {},
      {
        players: players({ artist: 'Tosca, Someone', title: 'Chocolate Elvis', trackId: 't' }),
        sources: () => ({
          names: [],
          similarTo: async seeds => {
            asked.push(...seeds);
            return [];
          }
        })
      }
    );
    expect(asked).to.deep.equal([{ artist: 'Tosca', title: 'Chocolate Elvis', trackId: 't' }]);
    let error;
    await recommend([], {}, { players: players(null) }).catch(err => {
      error = err;
    });
    expect(error.message).to.match(/^Nothing is playing/);
  });

  it('should add, list, and take out playlists of recommendations', async () => {
    const { added } = await recommend(['add', 'Mine']);
    expect(added).to.include({ id: spotifyId('mine'), owned: true });
    expect((await recommend(['list'])).playlists).to.have.length(1);
    expect(writes).to.be.empty;
    let error;
    const failing = terms =>
      recommend(terms).catch(err => {
        error = err.message;
      });
    await failing(['add', 'Mine']);
    expect(error).to.match(/already is one/);
    await failing(['add', `https://open.spotify.com/playlist/${spotifyId('37i9weekly')}`]);
    expect(error).to.match(/copy its songs into one of yours/);
    await recommend(['rm', spotifyId('mine')]);
    expect((await recommend(['list'])).playlists).to.be.empty;
    await failing(['rm', 'Mine']);
    expect(error).to.match(/none of the playlists added/);
  });

  it('should refuse a playlist that sync keeps', async () => {
    let error;
    await recommend(
      ['add', 'Mine'],
      {},
      {
        config: { ...config, sync: { ignorePlaylist: spotifyId('mine') } }
      }
    ).catch(err => {
      error = err.message;
    });
    expect(error).to.match(/kept by sync/);
  });

  it('should check the playlists before recommending', async () => {
    savePlaylist(db, { id: spotifyId('mine'), name: 'Mine', kind: 'added' });
    const { decided } = await recommend(['check']);
    expect(decided).to.deep.equal({ accepted: [], ignored: [] });
  });
});
