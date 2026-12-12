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
    // the playlists hold what a test adds to them
    lists.recs = [];
    lists[spotifyId('mine')] = [];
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
      if (pathname === '/me/tracks/contains') {
        return _.map(searchParams.get('ids').split(','), () => false);
      }
      if (pathname === '/me/player/devices') {
        return { devices: [{ id: 'd', name: 'laptop', is_active: true }] };
      }
      if (pathname === '/me/player/queue') {
        return {
          queue: [track('Air', 'queued'), track('Air', 'queued'), { id: 'e', type: 'episode' }]
        };
      }
      const [, id] = /^\/playlists\/(\w+)$/.exec(pathname) || [];
      if (id && (owners[id] || lists[id])) {
        return {
          name: id,
          owner: { id: owners[id] },
          // a new snapshot with every change, as Spotify gives
          snapshot_id: `s${_.map(lists[id], 'id').join(',')}`
        };
      }
      throw Object.assign(new Error('not found'), { status: 404 });
    },
    paginate: async url =>
      url.startsWith('/me/playlists')
        ? [{ id: spotifyId('mine'), name: 'Mine', owner: { id: 'me' } }]
        : _.map(lists[/^\/playlists\/(\w+)/.exec(url)[1]], item => ({ track: item })),
    request: async (method, url, body = {}) => {
      writes.push([method, url, body.name || body.uris || _.map(body.items, 'uri')]);
      // songs added to a playlist are in it when it is read again, and those removed gone
      const [, added] = /^\/playlists\/(\w+)\/(?:items|tracks)/.exec(url) || [];
      if (method === 'DELETE' && added) {
        const gone = _.map(body.items, item => item.uri.split(':')[2]);
        lists[added] = _.reject(lists[added], item => gone.includes(item.id));
      }
      if (method === 'POST' && added) {
        lists[added] = [
          ...(lists[added] || []),
          ..._.map(body.uris, item => ({ ...track('X', item), id: item.split(':')[2] }))
        ];
      }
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

  describe('the sources of recommendations', () => {
    const destiny = `spotify:track:${spotifyId('Destiny')}`;
    const twoRuns = async () => {
      const first = await recommend(
        ['air'],
        { label: 'Chill songs for studying' },
        { songs: [song('Zero 7', 'Destiny')] }
      );
      const second = await recommend(['mood:Lift'], {}, { songs: [song('Moby', 'Extreme')] });
      return [first, second];
    };

    it('should keep what each run looked for, under its label or one made from the source', async () => {
      const [first, second] = await twoRuns();
      const sources = db
        .prepare('SELECT id, playlist_id, label, kind, value FROM recommend_sources ORDER BY id')
        .all()
        .map(row => ({ ...row }));
      expect(sources).to.deep.equal([
        {
          id: first.sourceId,
          playlist_id: 'recs',
          label: 'Chill songs for studying',
          kind: 'terms',
          value: '{"terms":["air"]}'
        },
        {
          id: second.sourceId,
          playlist_id: 'recs',
          label: 'mood:Lift',
          kind: 'terms',
          value: '{"terms":["mood:Lift"]}'
        }
      ]);
      const sourceOf = title =>
        db.prepare('SELECT source_id FROM recommendations WHERE title = ?').get(title).source_id;
      expect([sourceOf('Destiny'), sourceOf('Extreme')]).to.deep.equal([
        first.sourceId,
        second.sourceId
      ]);
      // list tells each label with its songs in the playlist
      const { sources: listed } = await recommend(['list']);
      expect(_.map(listed, ({ label, songs }) => [label, songs])).to.have.deep.members([
        ['Chill songs for studying', 1],
        ['mood:Lift', 1]
      ]);
    });

    it('should name the genre and the queue in the label it makes', async () => {
      const { sourceId } = await recommend(
        ['air'],
        { genre: 'trip hop' },
        { songs: [song('Zero 7', 'Destiny')] }
      );
      const row = db
        .prepare('SELECT label, kind, value FROM recommend_sources WHERE id = ?')
        .get(sourceId);
      expect({ ...row }).to.deep.equal({
        label: 'air + genre: trip hop',
        kind: 'terms',
        value: '{"terms":["air"],"genre":"trip hop"}'
      });
    });

    it('should keep nothing with --dry-run', async () => {
      await recommend(
        ['air'],
        { dryRun: true, label: 'x' },
        { songs: [song('Zero 7', 'Destiny')] }
      );
      expect(db.prepare('SELECT COUNT(*) AS n FROM recommend_sources').get().n).to.equal(0);
    });

    it('should play the songs of a label, matched in part and case ignored', async () => {
      await twoRuns();
      writes = [];
      const { played } = await recommend(['play', 'chill']);
      expect(played).to.deep.equal([spotifyId('Destiny')]);
      expect(
        _.find(writes, ([method, url]) => method === 'PUT' && url.startsWith('/me/player/play'))[2]
      ).to.deep.equal([destiny]);
      // several labels, given as words
      expect((await recommend(['play', 'Chill songs for studying', 'lift'])).played).to.deep.equal([
        spotifyId('Destiny'),
        spotifyId('Extreme')
      ]);
      const error = await recommend(['play', 'nothing']).catch(err => err.message);
      expect(error).to.match(/No recommendations are labeled 'nothing'/);
      expect(await recommend(['play']).catch(err => err.message)).to.match(/by their label/);
    });

    it('should take the songs of a label off its playlist and forget the label, the songs still known', async () => {
      await twoRuns();
      writes = [];
      // a part of a label is not enough to remove it
      expect(await recommend(['label', 'rm', 'chill']).catch(err => err.message)).to.equal(
        "No label 'chill': did you mean 'Chill songs for studying'?"
      );
      const dry = await recommend(['label', 'rm', 'Chill', 'songs', 'for', 'studying'], {
        dryRun: true
      });
      expect(dry.forgotten).to.be.null;
      expect(_.filter(writes, ([method]) => method === 'DELETE')).to.be.empty;
      const { forgotten, removed } = await recommend(['label', 'rm', 'chill songs for studying']);
      expect(forgotten).to.equal('Chill songs for studying');
      expect(removed).to.deep.equal([{ playlist: 'Recommended', count: 1 }]);
      expect(_.find(writes, ([method]) => method === 'DELETE')).to.deep.equal([
        'DELETE',
        '/playlists/recs/items',
        [destiny]
      ]);
      expect(_.map(lists.recs, 'id')).to.deep.equal([spotifyId('Extreme')]);
      expect(_.map((await recommend(['list'])).sources, 'label')).to.deep.equal(['mood:Lift']);
      // still recommended before, without a source
      const row = db.prepare("SELECT source_id FROM recommendations WHERE title = 'Destiny'").get();
      expect(row.source_id).to.be.null;
    });

    it('should rename a label, joining one that exists', async () => {
      await twoRuns();
      const { renamed } = await recommend([
        'label',
        'rename',
        'mood:Lift',
        'Chill songs for studying'
      ]);
      expect(renamed).to.include({ from: 'mood:Lift', merged: true });
      expect((await recommend(['play', 'chill songs for studying'])).played).to.have.length(2);
      expect(await recommend(['label', 'rename', 'x']).catch(err => err.message)).to.match(
        /takes OLD NEW/
      );
      expect(await recommend(['label', 'drop', 'x']).catch(err => err.message)).to.match(
        /takes rm LABEL or rename OLD NEW/
      );
    });

    it('should leave out a song decided on, no longer in its playlist', async () => {
      await twoRuns();
      lists.recs = _.reject(lists.recs, { id: spotifyId('Destiny') });
      await recommend(['check']);
      const error = await recommend(['play', 'chill']).catch(err => err.message);
      expect(error).to.equal(
        'No songs of Chill songs for studying are left in the playlists of recommendations'
      );
    });

    it('should copy the songs of a label into a playlist, once', async () => {
      await twoRuns();
      writes = [];
      const { saved, playlist } = await recommend(['save', 'chill'], { to: 'Mine' });
      expect(saved).to.deep.equal([spotifyId('Destiny')]);
      expect(playlist).to.equal(spotifyId('mine'));
      expect(writes).to.deep.equal([['POST', `/playlists/${spotifyId('mine')}/items`, [destiny]]]);
      expect((await recommend(['save', 'chill', 'lift'], { to: 'Mine' })).saved).to.deep.equal([
        spotifyId('Extreme')
      ]);
      expect(await recommend(['save', 'chill']).catch(err => err.message)).to.match(/needs --to/);
      // not into a playlist of recommendations
      expect(
        await recommend(['save', 'chill'], { to: 'Recommended' }).catch(err => err.message)
      ).to.match(/one of recommend's own playlists/);
    });

    it('should fill the playlist --to names, and refuse one with another purpose', async () => {
      const { playlist } = await recommend(
        ['air'],
        { to: 'Mine' },
        { songs: [song('Zero 7', 'Destiny')] }
      );
      expect(playlist).to.equal(spotifyId('mine'));
      expect(writes).to.deep.equal([['POST', `/playlists/${spotifyId('mine')}/items`, [destiny]]]);
      // both are filled and checked from now on
      await recommend(['moby'], {}, { songs: [song('Moby', 'Extreme')] });
      expect(_.map((await recommend(['list'])).playlists, 'name').sort()).to.deep.equal([
        'Mine',
        'Recommended'
      ]);
      savePlaylist(db, { id: 'recs', name: 'Recommended', kind: 'accepted' });
      const error = await recommend(
        ['air'],
        { to: 'Recommended' },
        { songs: [song('A', 'B')] }
      ).catch(err => err.message);
      expect(error).to.match(/playlist of accepted recommendations/);
    });
  });
});
