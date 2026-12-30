const _ = require('lodash');

const { openDatabase } = require('../db/database.js');
const { serialize } = require('../history/journal.js');
const { relookFile, removedIds, withFound } = require('./relook.js');

describe('relook', () => {
  const album = '7yYvASPdhLuJ2onXJjsDx2';
  const artist = '3IqoFUpoJi1qvebL8Vi2aK';
  const track = '7J8ZDAO1aEDxuWSYVWDi4n';
  const release = '11111111-2222-3333-4444-555555555555';
  const artistMbid = 'aaaaaaaa-2222-3333-4444-555555555555';
  let db;
  const record = (runId, file, frame, before) =>
    db
      .prepare('INSERT INTO tag_changes (run_id, path, frame, before) VALUES (?, ?, ?, ?)')
      .run(runId, file, frame, serialize(before));

  beforeEach(() => {
    db = openDatabase(':memory:');
    ['r1', 'r2'].forEach(id =>
      db
        .prepare(
          "INSERT INTO history_runs (id, command, args, started_at) VALUES (?, 'check', '[]', 'now')"
        )
        .run(id)
    );
    record('r1', '/m/a.mp3', 'TXXX.MusicBrainz Album Id', [
      { description: 'MusicBrainz Album Id', value: album }
    ]);
    record('r1', '/m/a.mp3', 'TXXX.MusicBrainz Artist Id', [
      { description: 'MusicBrainz Artist Id', value: artist }
    ]);
    record('r1', '/m/a.mp3', 'UFID', [
      { ownerIdentifier: 'http://musicbrainz.org', identifier: Buffer.from(track) }
    ]);
    // another field: not asked about
    record('r2', '/m/a.mp3', 'TIT2', 'Title');
  });
  afterEach(() => db.close());

  it('should rebuild the removed MusicBrainz fields of each file', () => {
    const [{ file, raw }] = removedIds(db, ['r1', 'r2']);
    expect(file).to.equal('/m/a.mp3');
    expect(_.map(raw.TXXX, 'value')).to.deep.equal([album, artist]);
    expect(`${raw.UFID[0].identifier}`).to.equal(track);
  });

  it('should write back only the ids MusicBrainz links, into fields the file lacks', async () => {
    const [removed] = removedIds(db, ['r1']);
    // MusicBrainz links the album and the artist, not the track
    const lookup = async (kind, id) =>
      ({ [`release:${album}`]: release, [`artist:${artist}`]: artistMbid })[`${kind}:${id}`] ||
      null;
    let found = await relookFile(removed, { readRaw: () => ({}), lookup });
    expect(found.TXXX).to.deep.equal([
      { description: 'MusicBrainz Album Id', value: release },
      { description: 'MusicBrainz Artist Id', value: artistMbid }
    ]);
    expect(found.UFID).to.deep.equal([]);
    // a field the file has again is left as it is
    const now = { TXXX: [{ description: 'MusicBrainz Artist Id', value: 'kept' }] };
    found = await relookFile(removed, { readRaw: () => now, lookup });
    expect(_.map(found.TXXX, 'description')).to.deep.equal(['MusicBrainz Album Id']);
    expect(withFound(found)(now).TXXX).to.deep.equal([
      { description: 'MusicBrainz Artist Id', value: 'kept' },
      { description: 'MusicBrainz Album Id', value: release }
    ]);
    // nothing linked: nothing to write
    expect(await relookFile(removed, { readRaw: () => ({}), lookup: async () => null })).to.equal(
      null
    );
  });
});
