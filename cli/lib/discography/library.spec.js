const { DatabaseSync } = require('node:sqlite');

const { pathLayouts } = require('../beets/layout.js');
const {
  albumArtists,
  albumSongs,
  findArtist,
  leadArtist,
  singleArtists,
  songsBy
} = require('./library.js');

const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

describe('discography library', () => {
  let db;
  let songs;
  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    db.exec(
      'CREATE TABLE songs (id INTEGER, path TEXT); CREATE TABLE song_tags (song_id INTEGER, frame_id TEXT, value TEXT)'
    );
    const add = (id, path, tags) => {
      db.prepare('INSERT INTO songs VALUES (?, ?)').run(id, path);
      Object.entries(tags).forEach(([frame, value]) =>
        db.prepare('INSERT INTO song_tags VALUES (?, ?, ?)').run(id, frame, value)
      );
    };
    add(1, 'Rated/Rock/Artists/Radiohead/album/1997 - OK Computer/01 - Airbag.mp3', {
      TALB: 'OK Computer',
      TPE1: 'Radiohead feat. X',
      TPE2: 'Radiohead',
      'TXXX.MusicBrainz Album Artist Id': radiohead
    });
    add(2, 'Rated/Rock/Singles/Radiohead - Creep.mp3', { TALB: 'Pablo Honey', TPE1: 'radiohead' });
    add(3, 'Rated/Rock/Artists/Blur/ep/1999 - X/01 - Y.mp3', { TALB: 'X', TPE2: 'Blur' });
    add(4, 'Rated/Rock/Artists/Various Artists/album/1999 - Z/01 - Y.mp3', {
      TALB: 'Z',
      TPE2: 'Various Artists'
    });
    add(5, 'Rated/Rock/Artists/Billy Bragg & Wilco/album/1998 - M/01 - Y.mp3', {
      TALB: 'M',
      TPE2: 'Billy Bragg & Wilco',
      'TXXX.MusicBrainz Album Artist Id': `${radiohead}/${radiohead.replace('a', 'b')}`
    });
    songs = albumSongs(
      db,
      pathLayouts({
        'grouping:Rock.Artists':
          'Rated/Rock/Artists/$albumartist/$albumtype/$year - $album/$track - $title',
        'grouping:Rock.Singles': 'Rated/Rock/Singles/$artist - $title'
      })
    );
  });
  afterEach(() => db.close());

  it('should tell songs in album folders from singles', () => {
    expect(songs.map(({ inAlbum }) => inAlbum)).to.deep.equal([true, false, true, true, true]);
  });

  it('should list the artists with a directory of albums', () => {
    expect(albumArtists(songs)).to.deep.equal([{ name: 'Radiohead', id: radiohead }]);
  });

  it('should find an artist and the songs of their albums', () => {
    const artist = findArtist(songs, 'RADIOHEAD');
    expect(artist.id).to.equal(radiohead);
    expect(songsBy(songs, artist).map(({ album }) => album)).to.deep.equal([
      'OK Computer',
      'Pablo Honey'
    ]);
    expect(findArtist(songs, 'nobody')).to.equal(null);
  });

  describe('singleArtists', () => {
    const layouts = pathLayouts({
      'grouping:Rock.Artists':
        'Rated/Rock/Artists/$albumartist/$albumtype/$year - $album/$track - $title',
      'grouping:Rock.Singles': 'Rated/Rock/Singles/$artist - $title'
    });
    const single = (id, file, tags) => {
      db.prepare('INSERT INTO songs VALUES (?, ?)').run(id, `Rated/Rock/Singles/${file}.mp3`);
      Object.entries(tags).forEach(([frame, value]) =>
        db.prepare('INSERT INTO song_tags VALUES (?, ?, ?)').run(id, frame, value)
      );
    };

    it('should tell the lead artist of a credit', () => {
      expect(leadArtist('20syl feat. Oddisee')).to.equal('20syl');
      expect(leadArtist('Alex Cheatle featt. Star Slinger & Flume')).to.equal('Alex Cheatle');
      expect(leadArtist('Above & Beyond ft Zoë')).to.equal('Above & Beyond');
      expect(leadArtist('Above & Beyond')).to.equal('Above & Beyond');
      expect(leadArtist(null)).to.equal('');
    });

    it('should count the singles of each lead artist, most first, with the albums held', () => {
      const tycho = '11111111-1111-1111-1111-111111111111';
      // Radiohead: song 2 above plus two here, one a collaboration
      single(10, 'Radiohead - A', { TPE1: 'Radiohead' });
      single(11, 'Radiohead - B', { TPE1: 'Radiohead feat. Someone' });
      // Tycho: three, one untagged with an id, one credited under its other spelling but the same id
      single(20, 'Tycho - A', { TPE1: 'Tycho', 'TXXX.MusicBrainz Artist Id': tycho });
      single(21, 'Tycho - B', { TPE1: 'TYCHO' });
      single(22, 'Tycho - C', {
        TPE1: 'Tycho & Friends',
        'TXXX.MusicBrainz Artist Id': `${tycho}/${radiohead}`
      });
      // one single only, and a various artists single: left out
      single(30, 'Lone - A', { TPE1: 'Lone' });
      single(31, 'VA - A', { TPE1: 'Various Artists' });
      single(32, 'VA - B', { TPE1: 'Various Artists' });
      expect(singleArtists(db, layouts, songs)).to.deep.equal([
        { name: 'Radiohead', id: null, singles: 3, albums: 1 },
        { name: 'Tycho', id: tycho, singles: 3, albums: 0 }
      ]);
      expect(singleArtists(db, layouts, songs, { min: 1 }).map(({ name }) => name)).to.include(
        'Lone'
      );
    });
  });
});
