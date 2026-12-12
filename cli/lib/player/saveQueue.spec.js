const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { run: save } = require('../commands/save.js');
const { saveQueue } = require('./saveQueue.js');

describe('Saving the queue', () => {
  let db;
  let requests;
  const config = { mpd: { baseDirectory: '/music' } };
  const playlists = [{ id: 'old', name: 'Taken', owner: { id: 'me' } }];

  beforeEach(() => {
    db = openDatabase(':memory:');
    requests = [];
    const columns = db.prepare('PRAGMA table_info(songs)').all();
    ['a.mp3', 'b.mp3'].forEach((file, i) => {
      const values = columns
        .filter(({ name, notnull, pk }) => notnull || pk || name === 'path')
        .map(({ name, type }) => [
          name,
          { id: i + 1, path: file }[name] || (type === 'TEXT' ? file : i)
        ]);
      db.prepare(
        `INSERT INTO songs (${values.map(([name]) => name).join(', ')}) VALUES (${values
          .map(() => '?')
          .join(', ')})`
      ).run(...values.map(([, value]) => value));
    });
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (1, 'TXXX.sp_track_id', 'ta')"
    ).run();
  });
  afterEach(() => db.close());

  const client = () => ({
    get: async () => ({ id: 'me' }),
    paginate: async () => playlists,
    request: async (method, url, body) => {
      requests.push([method, url, body]);
      return { id: 'new' };
    }
  });
  const mpdWith = (files = ['a.mp3', 'b.mp3'], error = null) => {
    const saved = [];
    return {
      saved,
      snapshot: async () => ({ files }),
      save: async name => {
        if (error) {
          throw new Error(error);
        }
        saved.push(name);
      }
    };
  };
  const openDb = () => ({ prepare: sql => db.prepare(sql), close: () => {} });
  const run = options =>
    saveQueue({ name: 'Mix', mpd: mpdWith(), client, openDb, config, ...options });
  const fails = async (options, message) =>
    run(options).then(
      () => expect.fail('should reject'),
      err => expect(err.message).to.match(message)
    );

  it('should save the songs Spotify has there, and all of them in MPD', async () => {
    const mpd = mpdWith();
    expect(await run({ to: ['spotify', 'mpd'], mpd })).to.deep.equal([
      "Saved 1 song to the Spotify playlist 'Mix' (1 not on Spotify left out)",
      "Saved 2 songs to the MPD playlist 'Mix'"
    ]);
    expect(mpd.saved).to.deep.equal(['Mix']);
    expect(requests[0][0]).to.equal('POST');
    expect(requests[0][2]).to.include({ name: 'Mix', public: false });
    expect(requests[1]).to.deep.equal([
      'PUT',
      '/playlists/new/items',
      { uris: ['spotify:track:ta'] }
    ]);
  });

  it('should say what it would save with dryRun, and save nothing', async () => {
    const mpd = mpdWith();
    expect(await run({ to: ['spotify', 'mpd'], mpd, dryRun: true })).to.deep.equal([
      "Would save 1 song to the Spotify playlist 'Mix' (1 not on Spotify left out)",
      "Would save 2 songs to the MPD playlist 'Mix'"
    ]);
    expect(mpd.saved).to.be.empty;
    expect(requests).to.be.empty;
  });

  it('should never change a playlist that exists', async () => {
    await fails({ to: ['spotify'], name: 'taken' }, /Spotify already has/);
    expect(requests).to.be.empty;
    await fails({ to: ['mpd'], mpd: mpdWith(['a.mp3'], 'Playlist already exists') }, /MPD already/);
    await fails(
      { to: ['spotify', 'mpd'], mpd: mpdWith(['a.mp3'], 'Playlist already exists') },
      /^Saved 1 song to the Spotify .* but not to MPD/
    );
  });

  it('should refuse an empty queue, a name MPD cannot have, and songs not on Spotify', async () => {
    await fails({ to: ['mpd'], mpd: mpdWith([]) }, /queue is empty/);
    await fails({ to: ['mpd'], name: 'a/b' }, /has no \//);
    await fails({ to: ['mpd'], name: ' ' }, /needs a name/);
    await fails({ to: ['spotify'], mpd: mpdWith(['b.mp3']) }, /None of the songs/);
  });

  it('should ask where to save without --spotify or --mpd, on a terminal', async () => {
    const mpd = mpdWith();
    const command = (switches, extra = {}) =>
      save({
        options: { terms: ['Rainy', 'day'], switches },
        config,
        mpd,
        client,
        openDb,
        input: { isTTY: false },
        ...extra
      });
    await command({ mpd: true });
    await command({}, { input: { isTTY: true }, ask: async () => ['mpd'] });
    expect(mpd.saved).to.deep.equal(['Rainy day', 'Rainy day']);
    const none = await command({}, { input: { isTTY: true }, ask: async () => [] });
    expect(none.lines).to.deep.equal([]);
    await command({}).then(
      () => expect.fail('should reject'),
      err => expect(err.message).to.match(/--spotify, --mpd/)
    );
  });
});
