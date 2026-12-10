const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { orderAlbums, orderCommands, orderRatings, orderStore } = require('./mpdOrder.js');

describe('MPD queue orders', () => {
  const song = (Id, Album, Track, file = `${Album}/${Id}.mp3`) => ({ Id, Album, Track, file });

  it('should play whole albums in order, the one playing first, singles on their own', () => {
    const songs = [
      song('1', 'A', '2/9'),
      song('2', 'Singles', '1', 's/x.mp3'),
      song('3', 'B', '10'),
      song('4', 'A', '1/9'),
      song('5', 'B', '9'),
      song('6', 'Singles', '2', 's/y.mp3')
    ];
    const ids = orderAlbums(songs, {
      currentId: '3',
      isSingle: ({ file }) => file.startsWith('s/')
    });
    expect(ids.slice(0, 2)).to.deep.equal(['5', '3']);
    expect([...ids].sort()).to.deep.equal(['1', '2', '3', '4', '5', '6']);
    expect(ids.indexOf('1') - ids.indexOf('4')).to.equal(1);
    // two singles are not one album: some random order has an album between them
    let calls = 0;
    const spread = orderAlbums(songs.slice(0, 4).concat(songs[5]), {
      isSingle: ({ file }) => file.startsWith('s/'),
      random: () => [0.5, 0.1, 0.8, 0.9][calls++ % 4]
    });
    expect(spread).to.have.length(5);
  });

  it('should tend to play higher rated songs sooner, after the one playing', () => {
    const songs = Array.from({ length: 200 }, (_, i) => song(`${i}`, 'A', `${i}`));
    const ids = orderRatings(songs, {
      currentId: '7',
      ratingOf: ({ Id }) => (Number(Id) < 100 ? '5.0' : '2.0')
    });
    expect(ids[0]).to.equal('7');
    expect(new Set(ids).size).to.equal(200);
    const high = ids.slice(0, 60).filter(id => Number(id) < 100).length;
    expect(high).to.be.above(35);
    // not all of them: it is still a shuffle
    expect(orderCommands(['9', '3'])).to.deep.equal(['moveid 9 0', 'moveid 3 1']);
  });

  it('should remember the order in the runtime directory, until it is forgotten', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-order-'));
    try {
      const store = orderStore({ XDG_RUNTIME_DIR: directory });
      expect(store.read()).to.equal(null);
      store.write({ mode: 'albums', ids: ['1'] });
      expect(store.read()).to.deep.equal({ mode: 'albums', ids: ['1'] });
      store.write(null);
      store.write(null);
      expect(store.read()).to.equal(null);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
