const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { singlesAlbums } = require('../beets/layout.js');
const { collectionName, singles } = require('./singles.js');
const { withScope } = require('./library.js');

describe('the singles check', () => {
  const beets = {
    directory: '/music',
    paths: {
      'grouping:Downbeat.Artists':
        'Rated/Electronica/Downbeat & Chillout/Artists/$albumartist/$year - $album/$track - $title',
      'grouping:Downbeat.Singles': 'Rated/Electronica/Downbeat & Chillout/Singles/$artist - $title',
      'grouping:IndieRock.Singles': 'Rated/Rock/Indie-Rock/Singles/$artist - $title',
      'grouping:Rap-R&B.Singles': 'Rated/Rap-R&B/Singles/$artist - $title',
      'album:Unsorted Singles': 'Unrated/_Singles/$artist - $title'
    }
  };
  const config = { library: { tags: [{ name: 'grouping', id: 'TIT1' }] } };
  let db;

  const add = (file, frames) => {
    const { lastInsertRowid: id } = db
      .prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)')
      .run(file);
    Object.entries(frames).forEach(([frame, value]) =>
      db
        .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
        .run(id, frame, value)
    );
  };
  const check = () => {
    const songs = db.prepare('SELECT id, path FROM songs ORDER BY path').all();
    return withScope(db, songs, () => singles({ db, config, songs, beets }));
  };

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => db.close());

  it('should name the album of each singles grouping after the genre folder of its path rule', () => {
    expect(singlesAlbums(beets)).to.deep.equal({
      'Downbeat.Singles': 'Downbeat & Chillout Singles',
      'IndieRock.Singles': 'Indie-Rock Singles',
      'Rap-R&B.Singles': 'Rap-R&B Singles'
    });
    expect(singlesAlbums(null)).to.deep.equal({});
  });

  it('should tell collection names from release titles', () => {
    const genres = new Set(['Indietronica & Trip-Hop']);
    [
      '',
      'Unsorted Singles',
      'Handpicked Indie Rock',
      'Indie Rock Singles',
      'Indietronica & Trip-Hop'
    ].forEach(album => expect(collectionName(album, genres), album).to.be.true);
    ['Born In The U.S.A.', 'Leucadia', 'Handpicked'].forEach(
      album => expect(collectionName(album, genres), album).to.be.false
    );
  });

  it('should report singles under a collection name off the scheme, with the album they get', () => {
    add('a.mp3', { TIT1: 'Downbeat.Singles', TALB: 'Handpicked Downbeat & Chillout' });
    add('b.mp3', { TIT1: 'IndieRock.Singles', TALB: 'Handpicked Indie Rock' });
    add('c.mp3', { TIT1: 'Downbeat.Singles', TALB: 'Unsorted Singles' });
    add('d.mp3', { TIT1: 'Rap-R&B.Singles' });
    add('e.mp3', { TIT1: 'Downbeat.Singles', TALB: 'Downbeat & Chillout Singles' });
    add('f.mp3', { TIT1: 'IndieRock.Singles', TALB: 'Born In The U.S.A.' });
    add('g.mp3', { TIT1: 'Downbeat.Artists', TALB: 'Unsorted Singles' });
    add('h.mp3', { TIT1: 'Downbeat.Singles', TALB: 'Downbeat & Chillout' });
    expect(check()).to.deep.equal([
      {
        file: 'a.mp3',
        detail: "album 'Handpicked Downbeat & Chillout', should be 'Downbeat & Chillout Singles'",
        album: 'Downbeat & Chillout Singles'
      },
      {
        file: 'b.mp3',
        detail: "album 'Handpicked Indie Rock', should be 'Indie-Rock Singles'",
        album: 'Indie-Rock Singles'
      },
      {
        file: 'c.mp3',
        detail: "album 'Unsorted Singles', should be 'Downbeat & Chillout Singles'",
        album: 'Downbeat & Chillout Singles'
      },
      {
        file: 'd.mp3',
        detail: "album missing, should be 'Rap-R&B Singles'",
        album: 'Rap-R&B Singles'
      },
      {
        file: 'h.mp3',
        detail: "album 'Downbeat & Chillout', should be 'Downbeat & Chillout Singles'",
        album: 'Downbeat & Chillout Singles'
      }
    ]);
  });

  it('should report nothing without a beets layout', () => {
    add('a.mp3', { TIT1: 'Downbeat.Singles', TALB: 'Unsorted Singles' });
    const songs = db.prepare('SELECT id, path FROM songs').all();
    expect(withScope(db, songs, () => singles({ db, config, songs, beets: null }))).to.deep.equal(
      []
    );
  });
});
