const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { spotifyIdFrame } = require('./match.js');
const {
  fetchIsrc,
  isrcFrame,
  isrcTrackLists,
  isrcTracks,
  learnIsrc,
  needsIsrc,
  releaseTrack,
  trackIsrc
} = require('./releases.js');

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

  it("should know a song by each ISRC in its TSRC, as beets lists the recording's", () => {
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (2, 'TSRC', 'USGA1;USRE2')"
    ).run();
    expect(isrcTracks(db, config).get('USRE2')).to.equal('album');
    expect(isrcTrackLists(db, config).get('USRE2')).to.deep.equal(['album']);
    expect(isrcTrackLists(db, config).get('USGA1')).to.deep.equal(['album', 'deluxe']);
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

  describe('ISRCs fetched for tracks no playlist holds', () => {
    const openDb = () => ({ prepare: sql => db.prepare(sql), close: () => {} });
    const stored = () =>
      db.prepare('SELECT track_id, isrc FROM spotify_track_isrcs ORDER BY track_id').all();

    it('should find the library track of a track by its fetched ISRC', () => {
      db.prepare(
        "INSERT INTO spotify_track_isrcs (track_id, isrc) VALUES ('remaster', 'USGA1'), ('none', '')"
      ).run();
      expect(trackIsrc(db, 'remaster')).to.equal('USGA1');
      expect(trackIsrc(db, 'compilation')).to.equal('USGA1');
      expect(trackIsrc(db, 'none')).to.equal(null);
      expect(releaseTrack(db, config, 'remaster')).to.equal('album');
      expect(releaseTrack(db, config, 'none')).to.equal(null);
    });

    it('should want the ISRC only of a track no song is linked to and not known yet', () => {
      db.prepare("INSERT INTO spotify_track_isrcs (track_id, isrc) VALUES ('none', '')").run();
      expect(needsIsrc(db, 'remaster')).to.equal(true);
      expect(needsIsrc(db, 'album')).to.equal(false);
      expect(needsIsrc(db, 'compilation')).to.equal(false);
      expect(needsIsrc(db, 'none')).to.equal(false);
    });

    it('should fetch and keep an ISRC once, also a missing one', async () => {
      const fetch = sinon.stub();
      fetch.withArgs('remaster').resolves('USGA1');
      fetch.withArgs('bare').resolves('');
      expect(await learnIsrc({ openDb, fetch }, 'remaster')).to.equal(true);
      expect(await learnIsrc({ openDb, fetch }, 'bare')).to.equal(false);
      expect(await learnIsrc({ openDb, fetch }, 'remaster')).to.equal(false);
      expect(await learnIsrc({ openDb, fetch }, 'bare')).to.equal(false);
      expect(await learnIsrc({ openDb, fetch }, 'album')).to.equal(false);
      expect(await learnIsrc({ openDb, fetch }, null)).to.equal(false);
      expect(fetch.args).to.deep.equal([['remaster'], ['bare']]);
      expect(stored()).to.deep.equal([
        { track_id: 'bare', isrc: '' },
        { track_id: 'remaster', isrc: 'USGA1' }
      ]);
    });

    it('should keep nothing when the request fails, or without a database', async () => {
      const failing = async () => {
        throw new Error('offline');
      };
      let error = null;
      await learnIsrc({ openDb, fetch: failing }, 'remaster').catch(err => {
        error = err;
      });
      expect(error.message).to.equal('offline');
      expect(stored()).to.deep.equal([]);
      const fetch = sinon.stub().resolves('USGA1');
      expect(await learnIsrc({ openDb: () => null, fetch }, 'remaster')).to.equal(false);
      expect(fetch.called).to.equal(false);
    });

    it('should read the ISRC from the Spotify track, empty when it has none', async () => {
      const get = sinon.stub();
      get.withArgs('/tracks/a').resolves({ external_ids: { isrc: ' USGA1 ' } });
      get.withArgs('/tracks/b').resolves({ external_ids: {} });
      const client = () => ({ get });
      expect(await fetchIsrc(client)('a')).to.equal('USGA1');
      expect(await fetchIsrc(client)('b')).to.equal('');
    });
  });
});
