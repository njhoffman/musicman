const { expect } = require('chai');

const { smartSongs, sortSongs } = require('./songs.js');

describe('Smart playlist songs', () => {
  const songs = [
    ['/a', { title: 'b', rating: '4.5', year: '1999' }],
    ['/b', { title: 'A', rating: '5.0' }],
    ['/c', { title: 'c', year: '2003', sp_popularity: '9' }],
    ['/d', { rating: '4.5', year: '1999', sp_popularity: '10' }]
  ];
  const names = (order, options) => sortSongs(songs, order, options).map(([file]) => file.slice(1));

  it('should sort by a field, songs without it last', () => {
    expect(names(null)).to.deep.equal(['a', 'b', 'c', 'd']);
    expect(names('rating')).to.deep.equal(['b', 'a', 'd', 'c']);
    expect(names('-rating')).to.deep.equal(['a', 'd', 'b', 'c']);
    expect(names('title')).to.deep.equal(['b', 'a', 'c', 'd']);
    expect(names('year')).to.deep.equal(['c', 'a', 'd', 'b']);
    expect(names('popularity')).to.deep.equal(['d', 'c', 'a', 'b']);
    const added = new Map([
      ['/a', '2026-10-01 10:00:00'],
      ['/c', '2026-12-01 10:00:00']
    ]);
    expect(names('added', { added })).to.deep.equal(['c', 'a', 'b', 'd']);
    expect([...names('random')].sort()).to.deep.equal(['a', 'b', 'c', 'd']);
  });

  it('should keep to playlist.scope, before the limit', async () => {
    const config = {
      playlist: { scope: 'rating:4.5-5' },
      rating: { tag: 'POPM', max: 5 },
      library: { tags: [] },
      tags: []
    };
    const result = await smartSongs({ terms: [], limit: 5 }, { config, find: async () => songs });
    expect(result.songs.map(([file]) => file)).to.deep.equal(['/a', '/b', '/d']);
    expect(result.found).to.equal(3);
    const all = await smartSongs({ terms: [] }, { config: {}, find: async () => songs });
    expect(all.songs).to.have.length(4);
  });

  it('should take the first ones up to the limit, reading the dates only for added', async () => {
    let read = 0;
    const deps = {
      config: {},
      find: async () => songs,
      dates: () => {
        read += 1;
        return new Map([['/d', '2026-12-01 10:00:00']]);
      }
    };
    const result = await smartSongs({ terms: [], order: 'rating', limit: 2 }, deps);
    expect(result).to.deep.equal({ songs: [songs[1], songs[0]], found: 4 });
    expect(read).to.equal(0);
    const newest = await smartSongs({ terms: [], order: 'added', limit: 1 }, deps);
    expect(newest.songs).to.deep.equal([songs[3]]);
  });
});
