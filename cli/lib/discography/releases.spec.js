const { createMusicBrainz, missingReleases } = require('./releases.js');

describe('discography releases', () => {
  const group = (id, title, date, primary = 'Album', secondary = []) => ({
    id,
    title,
    'first-release-date': date,
    'primary-type': primary,
    'secondary-types': secondary
  });
  const groups = [
    group('b', 'The Bends', '1995-03-08'),
    group('a', 'Pablo Honey', '1993-02-22'),
    group('e', 'My Iron Lung', '1994', 'EP'),
    group('l', 'I Might Be Wrong', '2001', 'Album', ['Live']),
    group('le', 'Live au Forum', '1995-12-01', 'EP', ['Live']),
    group('c', 'The Best Of', '2008', 'Album', ['Compilation']),
    group('cl', 'Both', '2008', 'Album', ['Compilation', 'Live']),
    group('i', 'The Bends (Instrumentals)', '1996'),
    group('f', 'Future', '2030-01-01'),
    group('u', 'Undated', '')
  ];
  const ids = (own, options) =>
    missingReleases(groups, own, { today: '2026-12-10', ...options }).map(({ id }) => id);

  it('should list studio albums, oldest first, and EPs and live albums on request', () => {
    expect(ids([])).to.deep.equal(['a', 'b']);
    expect(ids([], { ep: true })).to.deep.equal(['a', 'e', 'b']);
    expect(ids([], { live: true })).to.deep.equal(['a', 'b', 'l']);
    expect(ids([], { ep: true, live: true })).to.deep.equal(['a', 'e', 'b', 'le', 'l']);
  });

  it('should leave out albums in the library, by id, else by title', () => {
    const song = { album: 'the bends (Deluxe)', groupId: 'b', inAlbum: true };
    expect(ids([song])).to.deep.equal(['a']);
    expect(ids([{ ...song, groupId: null }])).to.deep.equal(['a']);
    expect(ids([{ ...song, groupId: 'merged' }])).to.deep.equal(['a']);
    // an id of another release of the artist's tells two of one title apart
    expect(ids([{ ...song, groupId: 'e' }])).to.deep.equal(['a', 'b']);
  });

  it('should count songs of an album that are singles', () => {
    const own = [{ album: 'The Bends', groupId: null, inAlbum: false }];
    expect(missingReleases(groups, own).map(({ title, songs }) => [title, songs])).to.deep.equal([
      ['Pablo Honey', 0],
      ['The Bends', 1]
    ]);
  });

  describe('createMusicBrainz', () => {
    const { DatabaseSync } = require('node:sqlite');
    let db;
    beforeEach(() => {
      db = new DatabaseSync(':memory:');
      db.exec(
        "CREATE TABLE recommend_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT (datetime('now')))"
      );
    });
    afterEach(() => db.close());

    it('should read every page once', async () => {
      const json = sinon.spy(async url => {
        const offset = Number(new URL(url).searchParams.get('offset'));
        return {
          'release-group-count': 3,
          'release-groups': [{ id: 1 }, { id: 2 }, { id: 3 }].slice(offset, offset + 2)
        };
      });
      const client = createMusicBrainz({ db, json });
      expect(await client.groups('x')).to.have.length(3);
      expect(await client.groups('x')).to.have.length(3);
      expect(json.callCount).to.equal(2);
    });

    it('should take an artist of that name, or one MusicBrainz is sure of', async () => {
      const client = artists =>
        createMusicBrainz({ db, refresh: true, json: async () => ({ artists }) });
      const other = { id: 'o', name: 'On a Friday', score: 100 };
      expect(
        await client([other, { id: 'r', name: 'Radiohead', score: 80 }]).artist('radiohead')
      ).to.deep.equal({ id: 'r', name: 'Radiohead' });
      expect((await client([other]).artist('alias')).id).to.equal('o');
      expect(await client([{ ...other, score: 50 }]).artist('nobody')).to.equal(null);
    });

    it('should not keep an error', async () => {
      const client = createMusicBrainz({ db, json: async () => ({ error: 'busy' }) });
      const err = await client.groups('x').catch(failed => failed);
      expect(err.message).to.equal('MusicBrainz: busy');
      expect(db.prepare('SELECT * FROM recommend_cache').all()).to.deep.equal([]);
    });
  });
});
