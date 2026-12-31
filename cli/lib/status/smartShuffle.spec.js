const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { describeFrom, renderStatus } = require('../output/status.js');
const { buildNotification } = require('../notify/notification.js');
const { smartShuffleAdded, spotifyContextOf, withShuffleSource } = require('./context.js');
const { nowPlaying } = require('./nowPlaying.js');
const {
  forgetSmartShuffle,
  keptSmartShuffle,
  noteShuffleReading,
  noteSmartShuffle,
  smartShuffleKey
} = require('./smartShuffle.js');

// eslint-disable-next-line no-control-regex
const stripAnsi = text => text.replace(/\u001b\[[0-9;]*m/g, '');

describe('Smart Shuffle', () => {
  let db;
  beforeEach(() => {
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  describe('kept as on', () => {
    it('should keep it once seen, through readings without it, until forgotten', () => {
      expect(keptSmartShuffle(db)).to.equal(false);
      expect(noteSmartShuffle(db, false)).to.equal(false);
      expect(noteSmartShuffle(db, true, new Date('2026-12-12T08:00:00Z'))).to.equal(true);
      expect(noteSmartShuffle(db, false)).to.equal(true);
      const since = db.prepare('SELECT value FROM meta WHERE key = ?').get(smartShuffleKey).value;
      expect(JSON.parse(since)).to.deep.equal({ since: '2026-12-12T08:00:00.000Z' });
      // seen again, it keeps the first time
      noteSmartShuffle(db, true, new Date('2026-12-13T08:00:00Z'));
      expect(
        db.prepare('SELECT value FROM meta WHERE key = ?').get(smartShuffleKey).value
      ).to.equal(since);
      expect(forgetSmartShuffle(db)).to.equal(true);
      expect(keptSmartShuffle(db)).to.equal(false);
      expect(forgetSmartShuffle(db)).to.equal(false);
    });

    it('should end when Spotify reports plain shuffle on, and only then', () => {
      expect(noteShuffleReading(db, { smart: true, plain: false })).to.equal(true);
      expect(noteShuffleReading(db, { smart: false, plain: false })).to.equal(true);
      expect(noteShuffleReading(db, { smart: true, plain: true })).to.equal(true);
      expect(noteShuffleReading(db, { smart: false, plain: true })).to.equal(false);
      expect(keptSmartShuffle(db)).to.equal(false);
      expect(noteShuffleReading(db, { smart: false, plain: false })).to.equal(false);
    });

    it('should do nothing without a database', () => {
      expect(noteShuffleReading(null, { smart: false, plain: true })).to.equal(false);
      expect(noteSmartShuffle(null, true)).to.equal(false);
      expect(keptSmartShuffle(null)).to.equal(false);
    });
  });

  // GET /me/player reports Smart Shuffle as smart_shuffle with shuffle_state false (seen 2026-12-12)
  describe('the Spotify context', () => {
    const client = smart => () => ({
      get: async url =>
        url === '/me/player'
          ? {
              shuffle_state: false,
              smart_shuffle: smart,
              context: { type: 'playlist', uri: 'spotify:playlist:shuffle1' },
              item: { id: 't9' }
            }
          : { name: 'musicman shuffle' }
    });

    it('should tell onSmart what it saw, and mark the context by its answer', async () => {
      const seen = [];
      const note = answer => flag => {
        seen.push(flag);
        return answer;
      };
      const on = await spotifyContextOf(client(true), { onSmart: note(true) })({ trackId: 't9' });
      expect(on.smartShuffle).to.equal(true);
      // kept: shown on though this reading lacks it
      const kept = await spotifyContextOf(client(false), { onSmart: note(true) })({
        trackId: 't9'
      });
      expect(kept.smartShuffle).to.equal(true);
      const off = await spotifyContextOf(client(false), { onSmart: note(false) })({
        trackId: 't9'
      });
      expect(off).to.not.have.property('smartShuffle');
      expect(seen).to.deep.equal([true, false, false]);
    });

    it('should tell onSmart of plain shuffle, also when nothing names a context', async () => {
      const seen = [];
      const ask = playing =>
        spotifyContextOf(() => ({ get: async () => playing }), {
          onSmart: (...args) => seen.push(args) && false
        })({ trackId: 't9' });
      await ask({ shuffle_state: true, smart_shuffle: false });
      await ask({ shuffle_state: false, smart_shuffle: false });
      await ask({ shuffle_state: true, smart_shuffle: true });
      await ask(null);
      expect(seen).to.deep.equal([
        [false, true],
        [false, false],
        [true, false]
      ]);
    });

    const shuffled = {
      source: { terms: ['liked'], name: 'Liked Songs' },
      playlistId: 'shuffle1',
      order: ['t1', 't2']
    };
    const playlist = id => ({ type: 'playlist', name: 'Mix', uri: `spotify:playlist:${id}` });

    it('should mark a track of the shuffle playlist outside the order as added under Smart Shuffle', async () => {
      const contextOf = withShuffleSource(
        async () => playlist('shuffle1'),
        () => ({ ...shuffled, smart: true })
      );
      expect(await contextOf({ trackId: 'evalyn' })).to.deep.equal({
        type: 'shuffle',
        name: 'Liked Songs',
        uri: 'spotify:playlist:shuffle1',
        smartShuffle: true,
        added: true
      });
      expect(await contextOf({ trackId: 't1' })).to.not.have.property('added');
    });

    it('should not call a track added while the shuffle order is unknown', async () => {
      for (const order of [null, []]) {
        const contextOf = withShuffleSource(
          async () => playlist('shuffle1'),
          () => ({ ...shuffled, order, smart: true })
        );
        expect(await contextOf({ trackId: 't1' })).to.deep.equal({
          type: 'shuffle',
          name: 'Liked Songs',
          uri: 'spotify:playlist:shuffle1',
          smartShuffle: true
        });
      }
    });

    it('should not call a track added without Smart Shuffle, and mark other contexts kept on', async () => {
      const plain = withShuffleSource(
        async () => playlist('shuffle1'),
        () => shuffled
      );
      expect(await plain({ trackId: 'evalyn' })).to.deep.equal({
        type: 'shuffle',
        name: 'Liked Songs',
        uri: 'spotify:playlist:shuffle1'
      });
      const other = withShuffleSource(
        async () => playlist('p2'),
        () => ({ ...shuffled, smart: true })
      );
      expect(await other({ trackId: 'x' })).to.deep.equal({
        ...playlist('p2'),
        smartShuffle: true
      });
      const unknown = withShuffleSource(
        async () => playlist('p2'),
        () => ({ smart: true })
      );
      expect(await unknown({ trackId: 'x' })).to.deep.equal({
        ...playlist('p2'),
        smartShuffle: true
      });
    });

    it('should ask Spotify for a notification only while Smart Shuffle is kept', async () => {
      let asked = 0;
      const contextOf = async () => {
        asked += 1;
        return playlist('shuffle1');
      };
      const readShuffle = conn => ({ ...shuffled, smart: keptSmartShuffle(conn) });
      // a connection per notice, closed after it
      const openDb = () => {
        const conn = openDatabase(':memory:');
        if (smartOn) {
          noteSmartShuffle(conn, true);
        }
        return conn;
      };
      let smartOn = false;
      const added = smartShuffleAdded({ openDb, contextOf, readShuffle });
      const spotify = { source: 'spotify' };
      expect(await added({ player: spotify, track: { trackId: 'evalyn' } })).to.equal(null);
      expect(asked).to.equal(0);
      smartOn = true;
      expect(await added({ player: spotify, track: { trackId: 'evalyn' } })).to.deep.equal({
        smartShuffle: true,
        added: true
      });
      expect(await added({ player: spotify, track: { trackId: 't1' } })).to.deep.equal({
        smartShuffle: true,
        added: false
      });
      expect(await added({ player: { source: 'mpd' }, track: { trackId: 'x' } })).to.equal(null);
      expect(
        await smartShuffleAdded({ openDb: () => null, contextOf, readShuffle })({
          player: spotify,
          track: { trackId: 'x' }
        })
      ).to.equal(null);
      expect(asked).to.equal(2);
    });
  });

  it('should mark nothing in a notification once the answer ended Smart Shuffle', async () => {
    let smart = true;
    const added = smartShuffleAdded({
      openDb: () => ({ close: () => {} }),
      readShuffle: () => ({
        source: { name: 'Liked Songs' },
        playlistId: 'p',
        order: ['t1'],
        smart
      }),
      contextOf: async () => {
        smart = false;
        return { type: 'playlist', name: 'Mix', uri: 'spotify:playlist:p' };
      }
    });
    expect(await added({ player: { source: 'spotify' }, track: { trackId: 'x' } })).to.equal(null);
  });

  describe('what status shows', () => {
    const spotifyPlaying = shuffle => ({
      source: 'spotify',
      name: 'Spotify',
      state: async () => ({
        state: 'playing',
        shuffle,
        repeat: 'off',
        track: { title: 'Blue Honey', artist: 'Evalyn', album: 'A', trackId: 'evalyn' }
      })
    });
    const config = { mpd: { baseDirectory: '/music' }, stats: { multiFields: [] } };
    const now = (shuffle, from) =>
      nowPlaying({
        config,
        players: [spotifyPlaying(shuffle)],
        db: null,
        readSong: async () => null,
        contextOf: async () => from
      });

    it('should show shuffle smart, though Spotify reports shuffle off', async () => {
      const from = { type: 'shuffle', name: 'Liked Songs', smartShuffle: true, added: true };
      const status = await now(false, from);
      expect(status).to.include({ shuffle: true, shuffleMode: 'smart' });
      const screen = renderStatus(
        { ...status, song: { ...status.song, inLibrary: false } },
        {
          icons: false
        }
      ).map(stripAnsi);
      expect(screen[0]).to.include('shuffle smart');
      expect(screen.join('\n')).to.include('shuffle "Liked Songs", added by Smart Shuffle');
    });

    it("should warn that plain shuffle plays musicman's order in another one", async () => {
      const status = await now(true, { type: 'shuffle', name: 'Liked Songs' });
      expect(status).to.not.have.property('shuffleMode');
      expect(status.from.reordered).to.equal(true);
      expect(stripAnsi(describeFrom(status.from))).to.equal(
        `shuffle "Liked Songs", Spotify's shuffle on: not this order`
      );
      expect((await now(false, { type: 'shuffle', name: 'Liked Songs' })).from).to.deep.equal({
        type: 'shuffle',
        name: 'Liked Songs'
      });
    });
  });

  it('should say in a notification that Smart Shuffle added the song', () => {
    const notice = { title: 'Blue Honey', artist: 'Evalyn', inLibrary: true, meta: {} };
    const body = added =>
      buildNotification(
        { ...notice, addedBySmartShuffle: added },
        { bin: 'notify-send' }
      ).args.slice(-1)[0];
    expect(body(true)).to.include('added by Smart Shuffle');
    expect(body(false)).to.not.include('Smart Shuffle');
  });
});
