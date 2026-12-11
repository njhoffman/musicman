const { DatabaseSync } = require('node:sqlite');

const { pathLayouts } = require('../beets/layout.js');
const { albumArtists, albumSongs, findArtist, songsBy } = require('./library.js');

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
});
