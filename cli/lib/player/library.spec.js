const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { spotifyIdFrame } = require('../sync/match.js');
const {
  cachedLocalLiked,
  cachedLocalPlaylists,
  cachedPlaylists,
  libraryFileForLocalTrack,
  libraryFileForPlaying,
  libraryFileForTrack,
  trackForLibraryFile
} = require('./library.js');

describe('Player library lookups', () => {
  const config = { mpd: { baseDirectory: '/music' } };
  let db;

  beforeEach(() => {
    db = openDatabase(':memory:');
    const song = db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    song.run(1, 'Rated/b copy.mp3');
    song.run(2, 'Rated/a.mp3');
    song.run(3, 'Rated/other.mp3');
    tag.run(1, spotifyIdFrame, 'track1');
    tag.run(2, spotifyIdFrame, 'track1');
    tag.run(3, 'TIT2', 'track1');
    const playlist = db.prepare('INSERT INTO spotify_playlists (id, name) VALUES (?, ?)');
    const item = db.prepare(
      'INSERT INTO spotify_playlist_tracks (playlist_id, track_id) VALUES (?, ?)'
    );
    playlist.run('p2', 'study');
    playlist.run('p1', 'Nick’s Picks');
    playlist.run('liked', 'Liked Songs');
    playlist.run('p3', 'Unrelated');
    item.run('p2', 'track1');
    item.run('p1', 'track1');
    item.run('p1', 'track1');
    item.run('liked', 'track1');
    item.run('p3', 'track2');
  });

  it('should find the library file of a Spotify track, the first by path for copies', () => {
    expect(libraryFileForTrack(db, config, 'track1')).to.equal('/music/Rated/a.mp3');
    expect(libraryFileForTrack(db, config, 'missing')).to.equal(null);
    expect(libraryFileForTrack(db, config, null)).to.equal(null);
  });

  it('should find the library file of another release of a song by its cached ISRC', () => {
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (2, 'TXXX.sp_isrc', 'US1')"
    ).run();
    db.prepare(
      "INSERT INTO spotify_playlist_tracks (playlist_id, track_id, isrc) VALUES ('p3', 'best-of', 'US1')"
    ).run();
    expect(libraryFileForTrack(db, config, 'best-of')).to.equal('/music/Rated/a.mp3');
    expect(
      libraryFileForPlaying(db, config, { source: 'spotify' }, { trackId: 'best-of' })
    ).to.equal('/music/Rated/a.mp3');
    expect(libraryFileForTrack(db, config, 'track2')).to.equal(null);
  });

  it('should match an ISRC Spotify gives in lower case to the library one', () => {
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (2, 'TXXX.sp_isrc', 'USCGJ0575620')"
    ).run();
    db.prepare(
      "INSERT INTO spotify_track_isrcs (track_id, isrc) VALUES ('relinked', 'uscgj0575620')"
    ).run();
    expect(libraryFileForTrack(db, config, 'relinked')).to.equal('/music/Rated/a.mp3');
  });

  it('should find the copy kept for the track of a duplicate taken out of the library', () => {
    db.prepare(
      `INSERT INTO excluded_songs (path, track_id, kept, reason)
       VALUES ('Unrated/_Singles/a.mp3', 'trashed', 'Rated/other.mp3', 'Unrated import of a Rated song')`
    ).run();
    expect(libraryFileForTrack(db, config, 'trashed')).to.equal('/music/Rated/other.mp3');
    // a kept copy no longer in the library leads nowhere
    db.prepare(
      `INSERT INTO excluded_songs (path, track_id, kept) VALUES ('x.mp3', 'gone', 'Rated/gone.mp3')`
    ).run();
    expect(libraryFileForTrack(db, config, 'gone')).to.equal(null);
  });

  it('should find the song of a Spotify track known by neither id nor ISRC by its tags', () => {
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    db.prepare('UPDATE songs SET duration = 204.2 WHERE id = 2').run();
    tag.run(2, 'TIT2', 'Ooh La La');
    tag.run(2, 'TPE1', 'Goldfrapp');
    const playing = {
      trackId: 'supernature',
      title: 'Ooh La La',
      artist: 'Goldfrapp',
      album: 'Supernature',
      duration: 204.4
    };
    const spotify = { source: 'spotify' };
    expect(libraryFileForPlaying(db, config, spotify, playing)).to.equal('/music/Rated/a.mp3');
    expect(libraryFileForPlaying(db, config, spotify, { ...playing, duration: 260 })).to.equal(
      null
    );
    db.prepare(
      `INSERT INTO spotify_matches (song_id, status, track_id, source, rejected)
       VALUES (2, 'match', 'track1', 'isrc', '["supernature"]')`
    ).run();
    expect(libraryFileForPlaying(db, config, spotify, playing)).to.equal(null);
  });

  it('should find the Spotify track of a library file, only by its Spotify id frame', () => {
    expect(trackForLibraryFile(db, config, '/music/Rated/a.mp3')).to.equal('track1');
    expect(trackForLibraryFile(db, config, '/music/Rated/other.mp3')).to.equal(null);
  });

  it('should list the cached playlists of a track once each, Liked Songs first', () => {
    expect(cachedPlaylists(db, 'track1')).to.deep.equal([
      { id: 'liked', name: 'Liked Songs' },
      { id: 'p1', name: 'Nick’s Picks' },
      { id: 'p2', name: 'study' }
    ]);
    expect(cachedPlaylists(db, null)).to.deep.equal([]);
  });
  describe('Spotify local files', () => {
    // songs with title, artist, album and length, as the database update stores them
    const addSong = (id, songPath, title, artist, album, duration) => {
      db.prepare('INSERT INTO songs (id, path, mtime, size, duration) VALUES (?, ?, 0, 0, ?)').run(
        id,
        songPath,
        duration
      );
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      tag.run(id, 'TIT2', title);
      tag.run(id, 'TPE1', artist);
      if (album) {
        tag.run(id, 'TALB', album);
      }
    };
    const local = {
      local: true,
      trackId: null,
      title: 'macquarie ridge',
      artist: 'Boards of Canada',
      album: 'The Campfire Headphase',
      duration: 297
    };

    beforeEach(() => {
      addSong(
        10,
        'Rated/BoC/Singles/Macquarie Ridge.mp3',
        'Macquarie Ridge',
        'Boards Of Canada',
        'Single',
        296.4
      );
      addSong(
        11,
        'Rated/BoC/Campfire/04 Macquarie Ridge.mp3',
        'Macquarie Ridge',
        'Boards of Canada',
        'The Campfire Headphase',
        297.2
      );
      addSong(12, 'Rated/Other/Macquarie Ridge.mp3', 'Macquarie Ridge', 'Someone Else', null, 297);
      addSong(
        13,
        'Rated/BoC/Live/Macquarie Ridge.mp3',
        'Macquarie Ridge',
        'Boards of Canada',
        'Live',
        340
      );
    });

    it('should find the song of a local file by title, artist and length, the same album first', () => {
      expect(libraryFileForLocalTrack(db, config, local)).to.equal(
        '/music/Rated/BoC/Campfire/04 Macquarie Ridge.mp3'
      );
      expect(libraryFileForLocalTrack(db, config, { ...local, album: 'Elsewhere' })).to.equal(
        '/music/Rated/BoC/Campfire/04 Macquarie Ridge.mp3'
      );
      expect(libraryFileForLocalTrack(db, config, { ...local, duration: 400 })).to.equal(null);
      expect(libraryFileForLocalTrack(db, config, { ...local, title: 'Dayvan Cowboy' })).to.equal(
        null
      );
    });

    it('should look up the playing track by player: MPD file, Spotify id, or local file', () => {
      expect(
        libraryFileForPlaying(db, config, { source: 'mpd' }, { file: '/music/x.mp3' })
      ).to.equal('/music/x.mp3');
      expect(
        libraryFileForPlaying(db, config, { source: 'spotify' }, { trackId: 'track1' })
      ).to.equal('/music/Rated/a.mp3');
      expect(libraryFileForPlaying(db, config, { source: 'spotify' }, local)).to.equal(
        '/music/Rated/BoC/Campfire/04 Macquarie Ridge.mp3'
      );
      expect(libraryFileForPlaying(null, config, { source: 'spotify' }, local)).to.equal(null);
      expect(libraryFileForPlaying(db, config, { source: 'spotify' }, null)).to.equal(null);
    });
  });

  describe('local files in cached playlists', () => {
    const staxx = { title: 'STAXX', artist: 'Kelsey Bulkin', duration: 245 };
    const addLocal = playlistId =>
      db
        .prepare(
          `INSERT INTO spotify_playlist_tracks (playlist_id, is_local, name, artists, duration_ms)
           VALUES (?, 1, 'staxx', 'kelsey bulkin', 245000)`
        )
        .run(playlistId);
    const addPlaylist = (id, name, snapshot = null) =>
      db
        .prepare(
          'INSERT OR REPLACE INTO spotify_playlists (id, name, snapshot_id) VALUES (?, ?, ?)'
        )
        .run(id, name, snapshot);

    it('should find the playlists holding the file, Liked Songs first, each once', () => {
      addPlaylist('zzz', 'Another');
      addPlaylist('liked', 'Liked Songs', 'snap');
      ['zzz', 'zzz', 'liked'].forEach(addLocal);
      expect(cachedLocalPlaylists(db, staxx)).to.deep.equal([
        { id: 'liked', name: 'Liked Songs' },
        { id: 'zzz', name: 'Another' }
      ]);
    });

    it('should not match another length, or a track without a title', () => {
      addPlaylist('liked', 'Liked Songs', 'snap');
      addLocal('liked');
      expect(cachedLocalPlaylists(db, { ...staxx, duration: 300 })).to.deep.equal([]);
      expect(cachedLocalPlaylists(db, {})).to.deep.equal([]);
    });

    it('should say whether Liked Songs holds it only when the cache lists local files', () => {
      addPlaylist('liked', 'Liked Songs');
      expect(cachedLocalLiked(db, staxx)).to.equal(null);
      addPlaylist('liked', 'Liked Songs', 'snap');
      expect(cachedLocalLiked(db, staxx)).to.equal(false);
      addLocal('liked');
      expect(cachedLocalLiked(db, staxx)).to.equal(true);
    });
  });
});
