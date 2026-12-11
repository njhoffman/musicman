const { expect } = require('chai');
const _ = require('lodash');

const { combine, pickSongs, reasonOf } = require('./rank.js');

describe('Recommend ranking', () => {
  const a = { artist: 'Seed A', title: 'One', rating: 5 };
  const b = { artist: 'Seed B', title: 'Two', rating: 5 };
  const said = (seed, songs, source = 'Last.fm', weight = 1) => ({ source, weight, seed, songs });
  const song = (artist, title, score) => ({ artist, title, score });
  const names = songs => _.map(songs, ({ artist, title }) => `${artist} - ${title}`);

  it('should add up what sources and seeds say of one song, however they write it', () => {
    const songs = combine([
      said(a, [song('Air', 'La Femme d’Argent', 0.5), song('Air', "La femme d'argent", 0.2)]),
      said(b, [song('Air', "La Femme d'Argent", 0.5)]),
      said(a, [song('AIR', "La Femme d'Argent", 1)], 'Deezer', 0.6)
    ]);
    expect(songs).to.have.length(1);
    expect(songs[0].sources).to.deep.equal(['Last.fm', 'Deezer']);
    expect(_.map(songs[0].support, 'seed')).to.deep.equal([a, b]);
    expect(songs[0].support[0].score).to.be.closeTo(1.1, 0.001);
  });

  it('should weigh seeds by their rating and leave out songs nothing speaks for', () => {
    const songs = combine([
      said({ ...a, rating: 2.5 }, [song('X', 'low', 0.8)]),
      said(b, [song('Y', 'high', 0.8), song('Z', 'none', 0)])
    ]);
    expect(names(pickSongs(songs, 5))).to.deep.equal(['Y - high', 'X - low']);
  });

  it('should take at most two songs of an artist', () => {
    const songs = combine([
      said(
        a,
        _.times(5, i => song('Air', `song ${_.repeat('x', i + 1)}`, 1))
      )
    ]);
    expect(pickSongs(songs, 5)).to.have.length(2);
    expect(pickSongs(songs, 5, { most: 4 })).to.have.length(4);
  });

  it('should mark very popular songs down', () => {
    const songs = _.map(
      combine([said(a, [song('Hit', 'x', 1), song('Gem', 'y', 0.8)])]),
      found => ({
        ...found,
        popularity: found.artist === 'Hit' ? 95 : 30
      })
    );
    expect(names(pickSongs(songs, 1))).to.deep.equal(['Gem - y']);
  });

  it('should give each seed a share', () => {
    const songs = combine([
      said(
        a,
        _.times(6, i => song(`A${i}`, 'x', 0.9))
      ),
      said(
        b,
        _.times(6, i => song(`B${i}`, 'x', 0.7))
      )
    ]);
    const picked = names(pickSongs(songs, 6));
    expect(picked.filter(name => name.startsWith('B')).length).to.be.at.least(2);
  });

  it('should say why, by the seed that speaks most for it', () => {
    const [found] = combine([
      said(a, [song('Air', 'x', 0.2)]),
      said(b, [song('Air', 'x', 0.9)], 'Deezer', 1)
    ]);
    expect(reasonOf(found)).to.equal('like Seed B - Two and 1 more (Last.fm and Deezer)');
    const [typical] = combine([
      said({ genre: 'trip hop' }, [song('Air', 'x', 1)], 'The Sound of Trip Hop')
    ]);
    expect(reasonOf(typical)).to.equal('The Sound of Trip Hop');
  });
});
