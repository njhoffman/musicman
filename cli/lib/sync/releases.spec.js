const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { spotifyIdFrame } = require('./match.js');
const { isrcFrame, isrcTracks, releaseTrack } = require('./releases.js');

describe('Other releases of library songs', () => {
  const config = { mpd: { baseDirectory: '/music' } };
  let db;
  let cache;

  beforeEach(() => {
    db = openDatabase(':memory:');
    const song = db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    song.run(1, 'Rated/album/05 April.mp3');
    song.run(2, 'Rated/single/01 April.mp3');
    song.run(3, 'Rated/other.mp3');
    tag.run(1, spotifyIdFrame, 'deluxe');
    tag.run(1, 'TXXX.sp_isrc', 'USGA1');
    tag.run(2, spotifyIdFrame, 'album');
    tag.run(2, 'TXXX.sp_isrc', 'USGA1');
    tag.run(3, spotifyIdFrame, 'other');
    tag.run(3, 'TXXX.sp_isrc', '');
    db.prepare("INSERT INTO spotify_playlists (id, name) VALUES ('p1', 'Study')").run();
    cache = db.prepare(
      "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, isrc) VALUES ('p1', ?, ?)"
    );
    cache.run('compilation', 'USGA1');
    cache.run('unknown', 'USXX9');
    cache.run('noisrc', null);
  });

  it('should read the ISRC frame from spotify.fields, sp_isrc by default', () => {
    expect(isrcFrame(config)).to.equal('TXXX.sp_isrc');
    expect(
      isrcFrame({ spotify: { fields: [{ path: 'track.external_ids.isrc', name: 'isrc' }] } })
    ).to.equal('TXXX.isrc');
  });

  it('should map each library ISRC to the lowest track id of its songs, skipping empty ones', () => {
    expect([...isrcTracks(db, config)]).to.deep.equal([['USGA1', 'album']]);
  });

  it('should find the library track a cached track of the same recording stands for', () => {
    expect(releaseTrack(db, config, 'compilation')).to.equal('album');
  });

  it('should find none for an uncached track, an unknown ISRC, or a track without one', () => {
    expect(releaseTrack(db, config, 'notcached')).to.equal(null);
    expect(releaseTrack(db, config, 'unknown')).to.equal(null);
    expect(releaseTrack(db, config, 'noisrc')).to.equal(null);
    expect(releaseTrack(db, config, null)).to.equal(null);
  });

  it('should not count rejected, excluded, or ignored tracks as another release', () => {
    db.prepare(
      `INSERT INTO spotify_matches (song_id, status, track_id, source, rejected)
       VALUES (3, 'match', 'other', 'isrc', '["compilation"]')`
    ).run();
    expect(releaseTrack(db, config, 'compilation')).to.equal(null);
    db.prepare('DELETE FROM spotify_matches').run();
    db.prepare(
      "INSERT INTO excluded_songs (path, track_id) VALUES ('Rated/dupe.mp3', 'compilation')"
    ).run();
    expect(releaseTrack(db, config, 'compilation')).to.equal(null);
    db.prepare('DELETE FROM excluded_songs').run();
    db.prepare(
      "INSERT INTO spotify_playlists (id, name) VALUES ('IgnorePlaylist00000000', 'Ignore')"
    ).run();
    cache.run('compilation', 'USGA1');
    db.prepare("UPDATE spotify_playlist_tracks SET playlist_id = 'IgnorePlaylist00000000'").run();
    expect(
      releaseTrack(
        db,
        {
          ...config,
          sync: { ignorePlaylist: 'https://open.spotify.com/playlist/IgnorePlaylist00000000' }
        },
        'compilation'
      )
    ).to.equal(null);
  });
});
