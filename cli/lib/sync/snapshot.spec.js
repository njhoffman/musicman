const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const sinon = require('sinon');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { refreshCache } = require('./cache.js');
const { readSnapshot, saveSnapshot } = require('./snapshot.js');

describe('Spotify snapshots', () => {
  const PL = 'PlayList00000000000000';
  let db;
  let directory;
  let config;
  const entry = id => ({
    added_at: `at-${id}`,
    is_local: false,
    item: { id, name: id, duration_ms: 1, artists: [{ name: 'A' }], album: { name: 'B' } }
  });
  // a Spotify with Liked Songs (through its playlist view) and one playlist, each at a snapshot id
  const fake = snapshots => ({
    get: sinon.stub().callsFake(async url => {
      const id = url.match(/playlists\/(\w+)/)[1];
      return { name: `Playlist ${id}`, snapshot_id: snapshots[id] };
    }),
    paginate: sinon
      .stub()
      .callsFake(async url => (url.includes('view1') ? [entry('l1'), entry('l2')] : [entry('p1')]))
  });
  const fetched = client => client.paginate.getCalls().map(call => call.args[0].split('/')[2]);

  beforeEach(() => {
    db = openDatabase(':memory:');
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-snapshot-'));
    config = {
      mpd: { baseDirectory: directory },
      rating: { tag: 'POPM', max: 5 },
      library: { tags: [] },
      tags: [],
      sync: { likedPlaylistId: 'view1', playlists: [{ filter: 'rating:5', playlist: PL }] }
    };
  });

  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should not fetch Liked Songs again in a sync when its snapshot did not change', async () => {
    await refreshCache(db, fake({ view1: 's1', [PL]: 'p' }), [PL], { config });
    const client = fake({ view1: 's1', [PL]: 'p' });
    const summary = await refreshCache(db, client, [PL], { config });
    expect(summary.unchanged).to.deep.equal(['liked', PL]);
    expect(client.paginate).to.not.have.been.called;
    const changed = fake({ view1: 's2', [PL]: 'p' });
    expect((await refreshCache(db, changed, [PL], { config })).refreshed).to.deep.equal(['liked']);
    expect(fetched(changed)).to.deep.equal(['view1']);
  });

  it('should take the targets the cache has as they are from it, compressed', async () => {
    await refreshCache(db, fake({ view1: 's1', [PL]: 'p' }), [PL], { config });
    const client = fake({ view1: 's1', [PL]: 'p2' });
    const saved = await saveSnapshot(client, config, { db, now: new Date('2026-12-11T10:00:00Z') });
    expect(fetched(client)).to.deep.equal([PL]);
    expect(saved.file).to.equal(path.join(directory, 'spotify', '20261211-100000.json.gz'));
    const { targets } = JSON.parse(zlib.gunzipSync(fs.readFileSync(saved.file)).toString());
    expect(_.map(targets, target => [target.id, _.map(target.tracks, 'track_id')])).to.deep.equal([
      ['liked', ['l1', 'l2']],
      [PL, ['p1']]
    ]);
    expect(targets[0].tracks[1]).to.include({ added_at: 'at-l2', artists: 'A', album: 'B' });
  });

  it('should fetch every target without a database', async () => {
    const client = fake({ view1: 's1', [PL]: 'p' });
    await saveSnapshot(client, config);
    expect(fetched(client)).to.deep.equal(['view1', PL]);
  });

  it('should compress the plain snapshots of older versions and still read them by their old name', async () => {
    const spotify = path.join(directory, 'spotify');
    fs.mkdirSync(spotify);
    const old = path.join(spotify, '20261021-215823.json');
    fs.writeFileSync(old, JSON.stringify({ targets: [{ id: 'liked', tracks: [] }] }));
    const saved = await saveSnapshot(fake({ view1: 's1', [PL]: 'p' }), config);
    expect(fs.existsSync(old)).to.equal(false);
    expect(readSnapshot(old).targets[0].id).to.equal('liked');
    expect(readSnapshot(saved.file).targets).to.have.length(2);
    expect(readSnapshot(path.join(spotify, 'gone.json'))).to.equal(null);
    expect(readSnapshot(null)).to.equal(null);
  });
});
