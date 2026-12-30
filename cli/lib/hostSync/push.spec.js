const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { getMeta, openDatabase, setMeta } = require('../db/database.js');
const { memoryStore } = require('./store.js');
const { entryOf, hostStatus, initHost, initKey, lastPushKey, pushChanges } = require('./push.js');

describe('Host sync push', () => {
  let db;
  const now = new Date('2026-12-12T12:00:00Z');
  const later = new Date('2026-12-12T13:00:00Z');
  const change = (fields = {}) =>
    db
      .prepare(
        `INSERT INTO changes (at, host, song_hash, song_mbid, song_spotify, song_path, kind, field, value, previous, origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        fields.at || '2026-12-12T11:00:00.000Z',
        'charon',
        fields.hash === undefined ? 'h1' : fields.hash,
        fields.mbid || null,
        fields.spotify || null,
        fields.path || 'a.mp3',
        fields.kind || 'set',
        fields.field || 'rating',
        fields.value === undefined ? '4.5' : fields.value,
        fields.previous === undefined ? '4' : fields.previous,
        fields.origin || null
      );
  const pushed = () =>
    db
      .prepare('SELECT id FROM changes WHERE pushed_at IS NOT NULL ORDER BY id')
      .all()
      .map(r => r.id);
  const lines = text =>
    text
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));

  beforeEach(() => {
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  it('should name the song by its hash with its ids as hints, and leave paths out', () => {
    change({ spotify: 'sp1', mbid: null });
    const row = db.prepare('SELECT * FROM changes').get();
    expect(entryOf(row, 'charon')).to.deep.equal({
      id: `charon-${String(row.id).padStart(9, '0')}`,
      host: 'charon',
      at: '2026-12-12T11:00:00.000Z',
      song: { hash: 'h1', spotify: 'sp1' },
      kind: 'set',
      field: 'rating',
      value: '4.5',
      previous: '4'
    });
  });

  it('should send a MusicBrainz id hint only when it is one, not a Spotify id beets left', () => {
    const mbid = 'dddfe41c-2cc1-478d-85da-b88bec2d858a';
    change({ mbid });
    change({ mbid: '7J8ZDAO1aEDxuWSYVWDi4n' });
    const [real, spotify] = db.prepare('SELECT * FROM changes ORDER BY id').all();
    expect(entryOf(real, 'charon').song).to.deep.equal({ hash: 'h1', mbid });
    expect(entryOf(spotify, 'charon').song).to.deep.equal({ hash: 'h1' });
  });

  describe('--init', () => {
    it('should mark the changes so far pushed without sending them, and write hosts/<host>.json', async () => {
      change();
      change({ field: 'mood', kind: 'add', value: 'Calm', previous: null });
      const store = memoryStore();
      const result = await initHost({ db, store, host: 'charon', version: '1.154.0', now });
      expect(result).to.deep.equal({ host: 'charon', skipped: 2, copiedFrom: null });
      expect(pushed()).to.have.length(2);
      expect(Object.keys(store.objects)).to.deep.equal(['hosts/charon.json']);
      const record = JSON.parse(store.objects['hosts/charon.json']);
      expect(record).to.include({ host: 'charon', build: '1.154.0', lastPush: null });
      expect(record.init).to.include({ host: 'charon', skipped: 2 });
      // the next push sends only what came after
      change({ value: '5', previous: '4.5' });
      const sent = await pushChanges({ db, store, host: 'charon', now: later });
      expect(sent.entries).to.equal(1);
    });

    it('should refuse a second start, and a name another computer already pushes under', async () => {
      const store = memoryStore({ 'log/minerva/000000001.jsonl': '{}\n' });
      await initHost({ db, store, host: 'charon', now });
      await initHost({ db, store, host: 'charon', now }).then(
        () => expect.fail('should refuse'),
        err => expect(err.message).to.match(/started host sync as charon/)
      );
      const other = openDatabase(':memory:');
      try {
        await initHost({ db: other, store, host: 'minerva', now }).then(
          () => expect.fail('should refuse'),
          err => expect(err.message).to.match(/hostSync.name/)
        );
      } finally {
        other.close();
      }
    });

    it("should start again under its own name on a copy of another host's database", async () => {
      const store = memoryStore();
      await initHost({ db, store, host: 'charon', now });
      change();
      await pushChanges({ db, store, host: 'charon', now });
      // the copy says charon: minerva cannot push under it, and starts as itself
      await pushChanges({ db, store, host: 'minerva', now: later }).then(
        () => expect.fail('should refuse'),
        err => expect(err.message).to.match(/as charon, not minerva/)
      );
      change({ value: '3' });
      db.prepare(
        "INSERT INTO host_sync_pending (entry_id, host, at, entry, reason, added_at) VALUES ('minerva-000000001', 'minerva', 'x', '{}', 'unknown-song', 'x')"
      ).run();
      setMeta(db, 'hostSync.lastPull', { at: 'x', applied: 1 });
      const result = await initHost({ db, store, host: 'minerva', now: later });
      // charon's waiting entries and last pull are not minerva's
      expect(db.prepare('SELECT count(*) AS n FROM host_sync_pending').get().n).to.equal(0);
      expect(getMeta(db, 'hostSync.lastPull')).to.equal(null);
      expect(result).to.include({ copiedFrom: 'charon', skipped: 1 });
      expect(getMeta(db, initKey)).to.include({ host: 'minerva' });
      expect(getMeta(db, lastPushKey)).to.equal(null);
    });

    it('should change nothing in a dry run', async () => {
      change();
      const store = memoryStore();
      expect(await initHost({ db, store, host: 'charon', now, dryRun: true })).to.include({
        skipped: 1,
        dryRun: true
      });
      expect(pushed()).to.deep.equal([]);
      expect(store.objects).to.deep.equal({});
      expect(getMeta(db, initKey)).to.equal(null);
    });
  });

  describe('push', () => {
    it('should refuse before --init', async () => {
      await pushChanges({ db, store: memoryStore(), host: 'charon', now }).then(
        () => expect.fail('should refuse'),
        err => expect(err.message).to.match(/--hosts --init/)
      );
    });

    it("should send this host's changes in batches, not the ones applied from another host", async () => {
      const store = memoryStore();
      await initHost({ db, store, host: 'charon', now });
      const ids = [];
      for (let i = 0; i < 5; i += 1) {
        ids.push(Number(change({ value: `${i}` }).lastInsertRowid));
      }
      change({ origin: 'minerva-000000007' });
      const result = await pushChanges({ db, store, host: 'charon', now: later, batchSize: 2 });
      expect(result.entries).to.equal(5);
      expect(result.batches).to.equal(3);
      const pad = id => String(id).padStart(9, '0');
      expect(result.keys).to.deep.equal([
        `log/charon/${pad(ids[0])}.jsonl`,
        `log/charon/${pad(ids[2])}.jsonl`,
        `log/charon/${pad(ids[4])}.jsonl`
      ]);
      expect(lines(store.objects[result.keys[0]]).map(e => e.value)).to.deep.equal(['0', '1']);
      expect(lines(store.objects[result.keys[2]]).map(e => e.value)).to.deep.equal(['4']);
      expect(getMeta(db, lastPushKey)).to.include({
        at: later.toISOString(),
        entries: 5,
        batches: 3
      });
      expect(JSON.parse(store.objects['hosts/charon.json']).lastPush).to.include({ entries: 5 });
      // nothing left: an empty push sends no batch and keeps the last push
      const again = await pushChanges({ db, store, host: 'charon', now: later });
      expect(again).to.deep.equal({ entries: 0, songs: 0, batches: 0, keys: [] });
      expect(getMeta(db, lastPushKey)).to.include({ entries: 5 });
    });

    it('should leave out the fields each host fills in for itself', async () => {
      const store = memoryStore();
      await initHost({ db, store, host: 'charon', now });
      change({ field: 'es_bpm', value: '120' });
      change({ field: 'sp_popularity', value: '50' });
      change({ field: 'video_url', value: 'https://youtu.be/x' });
      change({ kind: 'match', field: null, value: '{}' });
      change({ field: 'rating', value: '5' });
      expect(
        (await pushChanges({ db, store, host: 'charon', now, dryRun: true })).entries
      ).to.equal(2);
      const result = await pushChanges({ db, store, host: 'charon', now: later });
      expect(lines(store.objects[result.keys[0]]).map(e => [e.kind, e.value])).to.deep.equal([
        ['match', '{}'],
        ['set', '5']
      ]);
      expect((await hostStatus({ db, store, host: 'charon' })).unpushed).to.equal(0);
    });

    it('should name a song recorded before it had a hash by what the database knows now, else by its path', async () => {
      const store = memoryStore();
      await initHost({ db, store, host: 'charon', now });
      db.prepare(
        "INSERT INTO songs (path, mtime, size, audio_hash) VALUES ('Unrated/new.mp3', 0, 0, 'h9')"
      ).run();
      change({ hash: null, path: 'Unrated/new.mp3' });
      change({ hash: null, path: 'Unrated/fresh.mp3' });
      const result = await pushChanges({ db, store, host: 'charon', now: later });
      expect(lines(store.objects[result.keys[0]]).map(e => e.song)).to.deep.equal([
        { hash: 'h9' },
        { path: 'Unrated/fresh.mp3' }
      ]);
    });

    it('should leave the rest for the next push when a batch fails, and resend it to the same key', async () => {
      const objects = {};
      const store = memoryStore(objects);
      await initHost({ db, store, host: 'charon', now });
      change({ value: '1' });
      change({ value: '2' });
      let fail = true;
      const failing = {
        ...store,
        put: async (key, text) => {
          if (key.startsWith('log/') && fail) {
            throw new Error('offline');
          }
          return store.put(key, text);
        }
      };
      await pushChanges({ db, store: failing, host: 'charon', now }).then(
        () => expect.fail('should fail'),
        err => expect(err.message).to.equal('offline')
      );
      expect(pushed()).to.have.length(0);
      fail = false;
      const result = await pushChanges({ db, store: failing, host: 'charon', now: later });
      expect(result.entries).to.equal(2);
      expect(pushed()).to.have.length(2);
    });

    it('should send a new song’s audio before its entry, once, and leave out one gone since', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-push-audio-'));
      try {
        const store = memoryStore();
        await initHost({ db, store, host: 'charon', version: '1.167.0', now });
        fs.mkdirSync(path.join(dir, 'Unrated'));
        fs.writeFileSync(path.join(dir, 'Unrated', 'new.mp3'), 'audio');
        db.prepare(
          "INSERT INTO songs (path, mtime, size, audio_hash) VALUES ('Unrated/new.mp3', 1, 5, 'abcdef')"
        ).run();
        change({ hash: 'abcdef', kind: 'add-song', field: null, value: null, previous: null });
        change({ hash: 'gone99', kind: 'add-song', field: null, value: null, previous: null });
        const result = await pushChanges({
          db,
          store,
          host: 'charon',
          version: '1.167.0',
          now: later,
          baseDirectory: dir
        });
        expect(result).to.include({ entries: 1, songs: 1 });
        expect(store.objects['audio/ab/abcdef.mp3'].toString()).to.equal('audio');
        const [entry] = lines(store.objects[result.keys[0]]);
        expect(entry).to.include({ kind: 'add-song', object: 'audio/ab/abcdef.mp3' });
        expect(entry).to.not.have.property('value');
        expect(pushed()).to.have.length(2);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('should count what it would send in a dry run', async () => {
      const store = memoryStore();
      await initHost({ db, store, host: 'charon', now });
      change();
      change();
      const result = await pushChanges({
        db,
        store,
        host: 'charon',
        now,
        dryRun: true,
        batchSize: 1
      });
      expect(result).to.deep.equal({ entries: 2, songs: 0, batches: 2, keys: [], dryRun: true });
      expect(pushed()).to.deep.equal([]);
    });
  });

  it('should report this host and every host in the bucket', async () => {
    const store = memoryStore({
      'hosts/minerva.json': JSON.stringify({ host: 'minerva', build: '1.153.0', lastPush: null }),
      'log/minerva/000000001.jsonl': '{}\n',
      'log/minerva/000001001.jsonl': '{}\n'
    });
    await initHost({ db, store, host: 'charon', version: '1.154.0', now });
    change();
    const status = await hostStatus({ db, store, host: 'charon' });
    expect(status).to.include({ host: 'charon', unpushed: 1, lastPush: null });
    expect(status.init).to.include({ host: 'charon' });
    expect(status.hosts).to.deep.equal([
      {
        host: 'charon',
        build: '1.154.0',
        lastPush: null,
        updatedAt: now.toISOString(),
        batches: 0
      },
      { host: 'minerva', build: '1.153.0', lastPush: null, batches: 2 }
    ]);
  });
});
