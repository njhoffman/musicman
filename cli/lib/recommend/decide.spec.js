const { expect } = require('chai');
const _ = require('lodash');

const { openDatabase } = require('../db/database.js');
const { checkPlaylists, decide } = require('./decide.js');
const { recommendationPlaylists, savePlaylist, songStatus } = require('./store.js');

const ignoredId = 'IgnorePlaylist00000000';
const ratedId = 'Rated4Playlist00000000';
const config = {
  library: { tags: [] },
  sync: { ignorePlaylist: ignoredId, playlists: [{ filter: 'rating:4.0-4.0', playlist: ratedId }] }
};

// a Spotify with playlists ({ id: { name, tracks: [[id, added_at]] } }) and liked songs, recording writes
let spotifies = 0;
const fakeSpotify = ({ playlists, liked = [] }) => {
  const writes = [];
  spotifies += 1;
  const snapshot = spotifies;
  const item = ([id, at]) => ({ added_at: at, track: { id, name: `song ${id}`, artists: [] } });
  const get = async url => {
    const [, id] = /^\/playlists\/(\w+)\?/.exec(url) || [];
    if (id) {
      if (!playlists[id]) {
        throw Object.assign(new Error('not found'), { status: 404 });
      }
      return { name: playlists[id].name, snapshot_id: `${id}-${snapshot}-${writes.length}` };
    }
    if (url.startsWith('/me/tracks/contains')) {
      return _.map(url.split('ids=')[1].split(','), track =>
        _.some(liked, ([one]) => one === track)
      );
    }
    if (url.startsWith('/me/tracks')) {
      return { items: _.map(liked, item), next: null };
    }
    if (url === '/me') {
      return { id: 'me' };
    }
    throw new Error(`unexpected ${url}`);
  };
  return {
    writes,
    get,
    paginate: async url => {
      if (url.startsWith('/me/playlists')) {
        return _.map(playlists, ({ name }, id) => ({ id, name, owner: { id: 'me' } }));
      }
      return _.map(playlists[/^\/playlists\/(\w+)/.exec(url)[1]].tracks, item);
    },
    request: async (method, url, body) => {
      if (url === '/me/playlists') {
        playlists.acceptedlist = { name: body.name, tracks: [] };
        writes.push(['create', body.name]);
        return { id: 'acceptedlist' };
      }
      const ids = body.ids || _.map(body.uris || _.map(body.items, 'uri'), one => one.slice(14));
      writes.push([method, url.replace('/items', ''), ...ids]);
      return { snapshot_id: `w${writes.length}` };
    }
  };
};

describe('Recommend decisions', () => {
  let db;
  beforeEach(() => {
    db = openDatabase(':memory:');
    savePlaylist(db, { id: 'recs', name: 'Recommended', kind: 'recommended' });
    savePlaylist(db, { id: 'weekly', name: 'Weekly', kind: 'added' });
    savePlaylist(db, { id: 'radio', name: 'Radio', kind: 'added', owned: false });
  });
  afterEach(() => db.close());

  const playlists = tracks => ({
    recs: { name: 'Recommended', tracks: [] },
    weekly: { name: 'Weekly', tracks: [] },
    radio: { name: 'Radio', tracks: [] },
    [ignoredId]: { name: 'Ignored', tracks: [] },
    [ratedId]: { name: '4.0', tracks: [] },
    ..._.mapValues(tracks, (list, id) => ({ name: id, tracks: list }))
  });
  const day = n => `2026-12-${`${n}`.padStart(2, '0')}T00:00:00Z`;
  const track = { trackId: 't1', artist: 'Air', title: 'Alpha' };

  describe('decide', () => {
    it('should like an accepted song, keep it in the accepted playlist, and take it from Recommended only', async () => {
      const client = fakeSpotify({
        playlists: playlists({ recs: [['t1', day(1)]], weekly: [['t1', day(1)]] })
      });
      const { notice } = await decide({ db, client, config, track, decision: 'accept' });
      expect(client.writes).to.deep.equal([
        ['PUT', '/me/tracks', 't1'],
        ['create', 'Accepted Recommendations'],
        ['POST', '/playlists/acceptedlist', 't1'],
        ['DELETE', '/playlists/recs', 't1']
      ]);
      expect(notice).to.equal('Accepted: in Liked Songs and Accepted Recommendations');
      expect(songStatus(db, 't1')).to.equal('accepted');
      // the accepted playlist holds no recommendations itself
      expect(_.map(recommendationPlaylists(db), 'id')).to.not.include('acceptedlist');
    });

    it('should not like a song again, nor a library song', async () => {
      const client = fakeSpotify({
        playlists: playlists({ weekly: [['t1', day(1)]] }),
        liked: [['t1', day(2)]]
      });
      await decide({ db, client, config, track, decision: 'accept' });
      expect(_.map(client.writes, 0)).to.deep.equal(['create', 'POST']);
      const other = fakeSpotify({ playlists: playlists({ weekly: [['t2', day(1)]] }) });
      await decide({
        db,
        client: other,
        config,
        track: { ...track, trackId: 't2' },
        decision: 'accept',
        like: false
      });
      expect(_.map(other.writes, 1)).to.deep.equal(['/playlists/acceptedlist']);
    });

    it('should take an ignored song out of every playlist of the user, and say where it stays', async () => {
      const client = fakeSpotify({
        playlists: playlists({
          recs: [['t1', day(1)]],
          weekly: [['t1', day(1)]],
          radio: [['t1', day(1)]]
        })
      });
      const { notice } = await decide({ db, client, config, track, decision: 'ignore' });
      expect(_.sortBy(client.writes, 1)).to.deep.equal([
        ['DELETE', '/playlists/recs', 't1'],
        ['DELETE', '/playlists/weekly', 't1']
      ]);
      expect(notice).to.match(/removed from .*; still in Radio, which is not yours/);
      expect(songStatus(db, 't1')).to.equal('ignored');
    });

    it('should do nothing for a song that is no recommendation', async () => {
      const client = fakeSpotify({ playlists: playlists({}) });
      expect(await decide({ db, client, config, track, decision: 'ignore' })).to.equal(null);
      expect(client.writes).to.be.empty;
    });

    it('should go on without a playlist Spotify no longer gives', async () => {
      const all = playlists({ weekly: [['t1', day(1)]] });
      delete all.recs;
      const client = fakeSpotify({ playlists: all });
      await decide({ db, client, config, track, decision: 'ignore' });
      expect(client.writes).to.deep.equal([['DELETE', '/playlists/weekly', 't1']]);
    });
  });

  describe('checkPlaylists', () => {
    const spotify = () =>
      fakeSpotify({
        playlists: playlists({
          weekly: [
            ['likedsince', day(3)],
            ['likedbefore', day(3)],
            ['rated', day(3)],
            ['ignored', day(3)],
            ['open', day(3)]
          ],
          [ignoredId]: [['ignored', day(4)]],
          [ratedId]: [['rated', day(4)]]
        }),
        liked: [
          ['likedsince', day(5)],
          ['likedbefore', day(1)]
        ]
      });

    it('should accept what was liked or rated since it came in, and take the ignored out', async () => {
      const client = spotify();
      const { accepted, ignored } = await checkPlaylists({ db, client, config });
      expect(_.map(accepted, 'trackId')).to.have.members(['likedsince', 'rated']);
      expect(_.map(ignored, 'trackId')).to.deep.equal(['ignored']);
      expect(client.writes).to.deep.include(['DELETE', '/playlists/weekly', 'ignored']);
      expect(client.writes).to.deep.include(['PUT', '/me/tracks', 'rated']);
      expect(client.writes).to.deep.include(['POST', '/playlists/acceptedlist', 'likedsince']);
      expect(_.flatten(client.writes)).to.not.include.members(['likedbefore']);
      expect(_.flatten(client.writes)).to.not.include.members(['open']);
    });

    it('should not like a library song, which is liked by its rating', async () => {
      const { lastInsertRowid } = db
        .prepare("INSERT INTO songs (path, mtime, size) VALUES ('a.mp3', 1, 1)")
        .run();
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'rated')"
      ).run(lastInsertRowid);
      const client = spotify();
      await checkPlaylists({ db, client, config });
      expect(client.writes).to.not.deep.include(['PUT', '/me/tracks', 'rated']);
      expect(client.writes).to.deep.include(['POST', '/playlists/acceptedlist', 'rated']);
    });

    it('should change nothing with dryRun', async () => {
      const client = spotify();
      const { accepted } = await checkPlaylists({ db, client, config, dryRun: true });
      expect(accepted).to.have.length(2);
      expect(client.writes).to.be.empty;
    });

    it('should carry a decision out once', async () => {
      await checkPlaylists({ db, client: spotify(), config });
      const { accepted } = await checkPlaylists({ db, client: spotify(), config });
      expect(accepted).to.be.empty;
    });
  });
});
