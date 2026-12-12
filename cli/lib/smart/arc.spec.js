const _ = require('lodash');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { arcOrder, energyOf, libraryEnergies } = require('./arc.js');
const { checkOrder, sortSongs } = require('./songs.js');

describe('Energy arc', () => {
  it('should rise to the highest at two thirds and fall again, both sides evenly', () => {
    const values = _.range(1, 10);
    const order = arcOrder(_.shuffle(values), _.identity);
    const peak = order.indexOf(9);
    expect(peak).to.equal(Math.round((2 / 3) * 8));
    const rise = order.slice(0, peak + 1);
    const fall = order.slice(peak);
    expect(rise).to.deep.equal(_.sortBy(rise));
    expect(fall).to.deep.equal(_.sortBy(fall).reverse());
    // the calmest opens it, and the end is calm too
    expect(order[0]).to.equal(1);
    expect(_.last(order)).to.be.below(5);
  });

  it('should put the songs without an energy last, in the order they came, and cope with one or none', () => {
    const order = arcOrder(['x', 'a', 'y', 'b'], item => ({ a: 0.2, b: 0.8 })[item] ?? null);
    expect(order).to.deep.equal(['a', 'b', 'x', 'y']);
    expect(arcOrder(['only'], () => 0.5)).to.deep.equal(['only']);
    expect(arcOrder(['x'], () => null)).to.deep.equal(['x']);
    expect(arcOrder([], () => 1)).to.deep.equal([]);
  });

  it('should take the energy from danceability, the party, aggressive and relaxed moods, and a bpm', () => {
    expect(energyOf({})).to.be.null;
    expect(
      energyOf({
        es_danceability: '3',
        es_mood_party: '1',
        es_mood_aggressive: '1',
        es_mood_relaxed: '0'
      })
    ).to.equal(1);
    expect(energyOf({ es_mood_relaxed: '1', es_danceability: '0' })).to.equal(0);
    // a bpm of 0 is none
    expect(energyOf({ es_mood_party: '0.5', bpm: '0' })).to.equal(0.5);
    expect(energyOf({ es_mood_party: '0.5', bpm: '170' })).to.equal(0.75);
  });

  it('should order smart playlist songs by it, and refuse it turned around', () => {
    const songs = _.map([0.1, 0.9, 0.5], (party, i) => [`${i}.mp3`, { es_mood_party: party }]);
    // the calmest, the peak, then down
    expect(_.map(sortSongs(songs, 'arc'), 0)).to.deep.equal(['0.mp3', '1.mp3', '2.mp3']);
    expect(checkOrder('arc')).to.equal('arc');
    expect(() => checkOrder('-arc')).to.throw(/random and arc/);
  });

  it('should give the energy of library songs by Spotify id', () => {
    const db = openDatabase(':memory:');
    try {
      const song = db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)');
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      const a = song.run('a.mp3').lastInsertRowid;
      tag.run(a, 'TXXX.sp_track_id', 'ta');
      tag.run(a, 'TXXX.es_mood_party', '0.4');
      const b = song.run('b.mp3').lastInsertRowid;
      tag.run(b, 'TXXX.es_mood_party', '0.9');
      expect([...libraryEnergies(db)]).to.deep.equal([['ta', 0.4]]);
    } finally {
      db.close();
    }
  });
});
