const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { openDatabase, setMeta } = require('../db/database.js');
const { syncTagDefinitions } = require('../db/tags.js');
const { updateDatabase } = require('../db/update.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { parseMetadata } = require('../metadata/read.js');
const { takeLock } = require('../analyze/idle.js');
const { pullFirst, runHosts } = require('./command.js');
const {
  applyPull,
  expirePending,
  fieldsHash,
  forgetPending,
  listPending,
  pendingEntries,
  planPull,
  pulledKey,
  readEntries,
  receiveSongs,
  songAssignments
} = require('./pull.js');
const { announceSong } = require('../history/changes.js');
const { memoryStore } = require('./store.js');
const { initHost } = require('./push.js');

const mbid = 'dddfe41c-2cc1-478d-85da-b88bec2d858a';
const config = {
  hostSync: { name: 'charon' },
  rating: { tag: 'POPM', email: 'Default', max: 5 },
  library: {
    tags: [
      { id: 'TXXX.Context', name: 'context', multi: true },
      { id: 'TIT1', name: 'grouping' }
    ]
  },
  tags: []
};

let counter = 0;
// an entry of minerva's log
const entry = (fields = {}) => {
  counter += 1;
  return {
    id: `minerva-${String(fields.counter || counter).padStart(9, '0')}`,
    host: 'minerva',
    at: fields.at || '2026-12-20T10:00:00.000Z',
    song: fields.song || { hash: 'h1' },
    kind: fields.kind || 'set',
    field: fields.field === undefined ? 'rating' : fields.field,
    value: fields.value === undefined ? '4.5' : fields.value,
    previous: fields.previous === undefined ? null : fields.previous
  };
};
const batch = entries => `${_.map(entries, e => JSON.stringify(e)).join('\n')}\n`;

describe('Host sync pull', () => {
  let db;
  const song = (songPath, fields = {}) =>
    db
      .prepare(
        'INSERT INTO songs (path, mtime, size, audio_hash, mb_track_id) VALUES (?, 0, 0, ?, ?)'
      )
      .run(songPath, fields.hash || null, fields.mbid || null).lastInsertRowid;
  // a change made on this computer
  const localChange = fields =>
    db
      .prepare(
        `INSERT INTO changes (at, host, song_hash, song_path, kind, field, value, origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        fields.at,
        fields.host || 'charon',
        fields.hash || 'h1',
        fields.path || 'a.mp3',
        fields.kind || 'set',
        fields.field || 'rating',
        fields.value || '3',
        fields.origin || null
      );

  beforeEach(() => {
    counter = 0;
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  describe('receiveSongs', () => {
    let staging;
    const addSong = (hash, fields = {}) => ({
      ...entry(),
      kind: 'add-song',
      field: undefined,
      value: undefined,
      song: { hash },
      object: `audio/${hash.slice(0, 2)}/${hash}.mp3`,
      ...fields
    });
    const addedRows = () =>
      db.prepare("SELECT song_hash, origin FROM changes WHERE kind = 'add-song' ORDER BY id").all();
    const pendingRows = () =>
      db.prepare('SELECT entry_id, reason FROM host_sync_pending ORDER BY entry_id').all();
    const songConfig = () => ({ ...config, sync: { downloadDirectory: staging } });
    beforeEach(() => {
      staging = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-receive-'));
    });
    afterEach(() => fs.rmSync(staging, { recursive: true, force: true }));

    it('should fetch and import a song this computer lacks, once, and not send it back', async () => {
      const add = addSong('aa1111');
      const store = memoryStore({ [add.object]: Buffer.from('audio') });
      const imported = [];
      const importSongs = async ({ files }) => {
        imported.push(..._.map(files, file => fs.readFileSync(file, 'utf8')));
        song('Unrated/Artist/new.mp3', { hash: 'aa1111' });
        return {};
      };
      const result = await receiveSongs({
        db,
        store,
        config: songConfig(),
        entries: [add],
        importSongs
      });
      expect(imported).to.deep.equal(['audio']);
      expect(result.received).to.deep.equal([{ entry: add, path: 'Unrated/Artist/new.mp3' }]);
      expect(addedRows()).to.deep.equal([{ song_hash: 'aa1111', origin: add.id }]);
      expect(fs.readdirSync(path.join(staging, 'host-sync'))).to.deep.equal([]);
      // received already: nothing fetched again
      const again = await receiveSongs({
        db,
        store,
        config: songConfig(),
        entries: [add],
        importSongs
      });
      expect(again).to.include({ fetch: 0 });
      expect(imported).to.have.length(1);
    });

    it('should only log a song whose audio is here, and count in a dry run', async () => {
      song('Rated/here.mp3', { hash: 'bb2222' });
      const here = addSong('bb2222');
      const away = addSong('cc3333');
      const store = memoryStore();
      const dry = await receiveSongs({
        db,
        store,
        config: songConfig(),
        entries: [here, away],
        dryRun: true
      });
      expect(dry.fetch).to.equal(1);
      expect(addedRows()).to.deep.equal([]);
      await receiveSongs({ db, store, config: songConfig(), entries: [here] });
      expect(addedRows()).to.deep.equal([{ song_hash: 'bb2222', origin: here.id }]);
    });

    it('should keep waiting a song the bucket lacks or the import fails, and give up a beets duplicate', async () => {
      const missing = addSong('dd4444');
      const broken = addSong('ee5555');
      const duplicate = addSong('ff6666');
      const store = memoryStore({
        [broken.object]: Buffer.from('x'),
        [duplicate.object]: Buffer.from('y')
      });
      const importSongs = async ({ files }) => ({
        skip: [{ file: _.find(files, file => file.includes('ff6666')) }]
      });
      const result = await receiveSongs({
        db,
        store,
        config: songConfig(),
        entries: [missing, broken, duplicate],
        importSongs
      });
      expect(_.map(result.failed, 'error')).to.deep.equal([
        'audio/dd/dd4444.mp3 is not in the bucket',
        'beets did not import it',
        'beets skipped it as a duplicate'
      ]);
      expect(pendingRows()).to.deep.equal(
        _.sortBy(
          [
            { entry_id: missing.id, reason: 'failed' },
            { entry_id: broken.id, reason: 'failed' },
            { entry_id: duplicate.id, reason: 'given-up' }
          ],
          'entry_id'
        )
      );
      expect(addedRows()).to.deep.equal([]);
    });

    it('should log a song added here once, only on a computer started for host sync', () => {
      const id = song('Unrated/mine.mp3', { hash: '991234' });
      expect(announceSong(db, { config, songId: id })).to.equal(false);
      setMeta(db, 'hostSync.init', { host: 'charon' });
      expect(announceSong(db, { config, songId: id })).to.equal(true);
      expect(announceSong(db, { config, songId: id })).to.equal(false);
      expect(addedRows()).to.deep.equal([{ song_hash: '991234', origin: null }]);
    });
  });

  describe('readEntries', () => {
    it("should read only the other hosts' logs, from where it stopped", async () => {
      const first = [entry(), entry()];
      const store = memoryStore({
        'log/charon/000000001.jsonl': batch([
          { ...entry(), host: 'charon', id: 'charon-000000001' }
        ]),
        'log/minerva/000000001.jsonl': batch(first),
        'hosts/minerva.json': '{}'
      });
      const read = await readEntries({ db, store, host: 'charon' });
      expect(_.map(read.entries, 'id')).to.deep.equal(_.map(first, 'id'));
      expect(read.positions).to.deep.equal({
        minerva: { key: 'log/minerva/000000001.jsonl', through: 2 }
      });
      setMeta(db, pulledKey, read.positions);
      // a push that failed before marking sends the same batch again, with more in it
      const more = [...first, entry({ counter: 3 })];
      store.objects['log/minerva/000000001.jsonl'] = batch(more);
      store.objects['log/minerva/000000004.jsonl'] = batch([entry({ counter: 4 })]);
      const again = await readEntries({ db, store, host: 'charon' });
      expect(_.map(again.entries, 'id')).to.deep.equal(['minerva-000000003', 'minerva-000000004']);
      expect(again.positions.minerva).to.deep.equal({
        key: 'log/minerva/000000004.jsonl',
        through: 4
      });
    });
  });

  describe('planPull', () => {
    it('should find songs by hash, else by a MusicBrainz or Spotify id one song has', () => {
      const byHash = song('a.mp3', { hash: 'h1' });
      const byMbid = song('b.mp3', { mbid });
      const bySpotify = song('c.mp3');
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', 'sp1')"
      ).run(bySpotify);
      const plan = planPull({
        db,
        config,
        entries: [
          entry({ song: { hash: 'h1' } }),
          entry({ song: { hash: 'gone', mbid } }),
          entry({ song: { hash: 'gone', spotify: 'sp1' } }),
          entry({ song: { hash: 'gone', mbid: '7J8ZDAO1aEDxuWSYVWDi4n' } })
        ]
      });
      expect(_.map(plan.apply, ({ song: found }) => found.id)).to.deep.equal([
        byHash,
        byMbid,
        bySpotify
      ]);
      expect(plan.pending).to.deep.equal([
        { entry: plan.pending[0].entry, reason: 'unknown-song' }
      ]);
    });

    it('should let a change made here later win, and apply over an older one', () => {
      song('a.mp3', { hash: 'h1' });
      localChange({ at: '2026-12-20T11:00:00.000Z', field: 'rating' });
      localChange({ at: '2026-12-20T09:00:00.000Z', field: 'grouping' });
      localChange({
        at: '2026-12-20T11:00:00.000Z',
        kind: 'add',
        field: 'context',
        value: 'study'
      });
      // what this computer applied from another one is not a change of its own
      localChange({
        at: '2026-12-20T11:00:00.000Z',
        field: 'grouping',
        origin: 'minerva-000000099'
      });
      const plan = planPull({
        db,
        config,
        entries: [
          entry({ field: 'rating', value: '5' }),
          entry({ field: 'grouping', value: 'Downbeat.Artists' }),
          entry({ kind: 'remove', field: 'context', value: 'Study' }),
          entry({ kind: 'add', field: 'context', value: 'Lounge' })
        ]
      });
      expect(_.map(plan.lost, ({ entry: e, newer }) => [e.field, e.value, newer])).to.deep.equal([
        ['rating', '5', '2026-12-20T11:00:00.000Z'],
        ['context', 'Study', '2026-12-20T11:00:00.000Z']
      ]);
      expect(_.map(plan.apply, ({ entry: e }) => [e.field, e.value])).to.deep.equal([
        ['grouping', 'Downbeat.Artists'],
        ['context', 'Lounge']
      ]);
    });

    it('should find a song the other host knew by its path alone', () => {
      const id = song('Unrated/new.mp3');
      const plan = planPull({
        db,
        config,
        entries: [entry({ song: { path: 'Unrated/new.mp3' } }), entry({ song: { path: 'x.mp3' } })]
      });
      expect(_.map(plan.apply, 'song.id')).to.deep.equal([id]);
      expect(_.map(plan.pending, 'reason')).to.deep.equal(['unknown-song']);
    });

    it("should not take another host's rows in a copied database for changes made here", () => {
      song('a.mp3', { hash: 'h1' });
      localChange({ at: '2026-12-20T11:00:00.000Z', field: 'rating', host: 'minerva' });
      const plan = planPull({ db, config, entries: [entry({ field: 'rating', value: '5' })] });
      expect(plan.lost).to.deep.equal([]);
      expect(plan.apply).to.have.length(1);
    });

    it('should see a newer change here to a value beyond ASCII, in any case', () => {
      song('a.mp3', { hash: 'h1' });
      localChange({
        at: '2026-12-20T11:00:00.000Z',
        kind: 'add',
        field: 'context',
        value: 'Énergique'
      });
      const plan = planPull({
        db,
        config,
        entries: [entry({ kind: 'remove', field: 'context', value: 'énergique' })]
      });
      expect(_.map(plan.lost, 'newer')).to.deep.equal(['2026-12-20T11:00:00.000Z']);
    });

    it('should drop the fields each host fills in for itself, which an older build pushed', () => {
      song('a.mp3', { hash: 'h1' });
      const filled = entry({ field: 'es_bpm', value: '120' });
      const plan = planPull({
        db,
        config: { ...config, library: { tags: [...config.library.tags, { name: 'es_bpm' }] } },
        entries: [filled, entry({ field: 'rating', value: '5' })]
      });
      expect(plan.done).to.deep.equal([filled]);
      expect(_.map(plan.apply, 'entry.field')).to.deep.equal(['rating']);
    });

    it('should keep entries it cannot apply, skip applied ones, and count future ones', () => {
      song('a.mp3', { hash: 'h1' });
      const applied = entry();
      localChange({ at: '2026-12-20T09:00:00.000Z', origin: applied.id });
      const plan = planPull({
        db,
        config,
        now: new Date('2026-12-20T10:00:00.000Z'),
        entries: [
          applied,
          entry({ field: 'title', value: 'Other' }),
          entry({ kind: 'add-song', field: null }),
          entry({ at: '2026-12-20T10:05:00.000Z' })
        ]
      });
      expect(plan.done).to.deep.equal([applied]);
      expect(_.map(plan.pending, 'reason')).to.deep.equal(['unsupported', 'unsupported']);
      expect(plan.apply).to.have.length(1);
      expect(plan.skewed).to.equal(1);
    });
  });

  it('should merge one song’s entries in order into assignments, the later of an add and a remove winning', () => {
    const entries = [
      entry({ field: 'rating', value: '3' }),
      entry({ kind: 'add', field: 'context', value: 'Study' }),
      entry({ field: 'rating', value: null }),
      entry({ kind: 'add', field: 'context', value: 'Lounge' }),
      entry({ kind: 'remove', field: 'context', value: 'study' })
    ];
    const { assignments, origins } = songAssignments(entries);
    expect(assignments).to.deep.equal({ rating: '', context: ['-study', '+Lounge'] });
    expect(origins).to.deep.equal({
      'set:rating': entries[2].id,
      'context:study': entries[4].id,
      'context:lounge': entries[3].id
    });
  });

  describe('applyPull', () => {
    const run = { id: 'run-1', command: 'sync', args: ['--hosts'], startedAt: new Date() };
    afterEach(() => endJournal());

    it('should write each song once, apply matches, and keep what waits', async () => {
      const a = song('a.mp3', { hash: 'h1' });
      beginJournal({ run, config, db });
      const writes = [];
      const match = entry({
        kind: 'match',
        field: null,
        value: JSON.stringify({ status: 'matched', track_id: 'sp9', source: 'review' })
      });
      const waiting = entry({ song: { hash: 'gone' } });
      db.prepare(
        "INSERT INTO host_sync_pending (entry_id, host, at, entry, reason, added_at) VALUES ('minerva-000000050', 'minerva', 'x', '{}', 'unknown-song', 'x')"
      ).run();
      const plan = planPull({
        db,
        config,
        entries: [
          entry({ value: '4' }),
          entry({ kind: 'add', field: 'context', value: 'Study' }),
          match,
          waiting
        ]
      });
      // the old pending entry was applied by now
      plan.done.push({ id: 'minerva-000000050' });
      const result = await applyPull({
        db,
        config: { ...config, mpd: { baseDirectory: '/music' } },
        plan,
        writeSong: (file, assignments) => {
          writes.push([file, assignments]);
          return null;
        }
      });
      expect(writes).to.deep.equal([['/music/a.mp3', { rating: '4', context: ['+Study'] }]]);
      expect(result).to.deep.equal({ files: ['/music/a.mp3'], failed: [], applied: 3, waiting: 0 });
      expect(
        db.prepare('SELECT status, track_id, source FROM spotify_matches WHERE song_id = ?').get(a)
      ).to.deep.equal({
        status: 'matched',
        track_id: 'sp9',
        source: 'review'
      });
      // the match change is recorded as coming from the entry, so it is not pushed back
      expect(db.prepare("SELECT origin FROM changes WHERE kind = 'match'").get().origin).to.equal(
        match.id
      );
      expect(
        _.map(db.prepare('SELECT entry_id, reason FROM host_sync_pending').all(), 'entry_id')
      ).to.deep.equal([waiting.id]);
    });

    const pending = () =>
      db.prepare('SELECT entry_id, reason FROM host_sync_pending ORDER BY entry_id').all();

    it('should keep the entries of a write that failed for the next pull, and go on', async () => {
      song('a.mp3', { hash: 'h1' });
      song('b.mp3', { hash: 'h2' });
      const plan = planPull({
        db,
        config,
        entries: [entry(), entry({ song: { hash: 'h2' } })]
      });
      const result = await applyPull({
        db,
        config: { ...config, mpd: { baseDirectory: '/music' } },
        plan,
        writeSong: file => (file.endsWith('a.mp3') ? new Error('read-only') : null)
      });
      expect(result.failed).to.deep.equal([{ file: '/music/a.mp3', error: 'read-only' }]);
      expect(result.files).to.deep.equal(['/music/b.mp3']);
      expect(result).to.include({ applied: 1, waiting: 1 });
      expect(pending()).to.deep.equal([{ entry_id: 'minerva-000000001', reason: 'failed' }]);
    });

    it('should give up an entry that waited too long, list it, and forget it', async () => {
      const keep = (id, reason, addedAt) =>
        db
          .prepare(
            `INSERT INTO host_sync_pending (entry_id, host, at, entry, reason, added_at, tried_at)
             VALUES (?, 'minerva', '2026-12-01T00:00:00.000Z', ?, ?, ?, ?)`
          )
          .run(id, JSON.stringify({ ...entry(), id }), reason, addedAt, addedAt);
      keep('minerva-1', 'unknown-song', '2026-11-01T00:00:00.000Z');
      keep('minerva-2', 'unknown-song', '2026-12-25T00:00:00.000Z');
      keep('minerva-3', 'unsupported', '2026-12-25T00:00:00.000Z');
      expect(expirePending(db, { now: new Date('2026-12-30T00:00:00.000Z'), days: 30 })).to.equal(
        1
      );
      expect(_.map(listPending(db), ({ entry: { id }, reason }) => [id, reason])).to.deep.equal([
        ['minerva-1', 'given-up'],
        ['minerva-2', 'unknown-song'],
        ['minerva-3', 'unsupported']
      ]);
      // given up ones are not tried; unsupported ones only after this computer's fields change
      expect(_.map(pendingEntries(db), 'id')).to.deep.equal(['minerva-2', 'minerva-3']);
      expect(_.map(pendingEntries(db, { retryUnsupported: false }), 'id')).to.deep.equal([
        'minerva-2'
      ]);
      expect(fieldsHash(config)).to.equal(fieldsHash(_.cloneDeep(config)));
      expect(fieldsHash(config)).to.not.equal(fieldsHash({ library: { tags: [] } }));
      expect(forgetPending(db)).to.equal(1);
      expect(forgetPending(db, { all: true })).to.equal(2);
    });

    it('should take a write that throws (a file gone) as failed, and a write marked written as done', async () => {
      song('a.mp3', { hash: 'h1' });
      song('b.mp3', { hash: 'h2' });
      const plan = planPull({
        db,
        config,
        entries: [entry(), entry({ song: { hash: 'h2' } })]
      });
      const result = await applyPull({
        db,
        config: { ...config, mpd: { baseDirectory: '/music' } },
        plan,
        writeSong: file => {
          if (file.endsWith('a.mp3')) {
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT', path: file });
          }
          return Object.assign(new Error('tags were written, but PRIV could not be kept'), {
            written: true
          });
        }
      });
      expect(result.failed).to.deep.equal([
        {
          file: '/music/a.mp3',
          error: 'not found: /music/a.mp3 (musicman db --update finds where it went)'
        }
      ]);
      expect(result.files).to.deep.equal(['/music/b.mp3']);
      expect(pending()).to.deep.equal([{ entry_id: 'minerva-000000001', reason: 'failed' }]);
    });

    it('should keep a match entry it cannot read, and apply the rest', async () => {
      song('a.mp3', { hash: 'h1' });
      const bad = entry({ kind: 'match', field: null, value: '{not json' });
      const plan = planPull({ db, config, entries: [bad, entry({ value: '4' })] });
      const result = await applyPull({
        db,
        config: { ...config, mpd: { baseDirectory: '/music' } },
        plan,
        writeSong: () => null
      });
      expect(result).to.include({ applied: 1, waiting: 1 });
      expect(result.failed[0].error).to.match(/^Spotify match: /);
      expect(pending()).to.deep.equal([{ entry_id: bad.id, reason: 'failed' }]);
    });
  });

  describe('sync --hosts', () => {
    let library;
    let dbPath;
    let libraryConfig;
    const now = new Date('2026-12-20T12:00:00Z');
    const run = async (store, switches = {}) => {
      const printed = [];
      const result = await runHosts({
        config: libraryConfig,
        switches: { hosts: true, ...switches },
        openDb: () => openDatabase(dbPath),
        version: '1.157.0',
        store,
        now,
        print: line => printed.push(line),
        lock: () => takeLock(path.join(library, 'host-sync.lock'), 'sync --hosts'),
        afterWrite: async files => {
          const own = openDatabase(dbPath);
          await updateDatabase(own, { config: libraryConfig, files, record: false });
          own.close();
        }
      });
      return { result, printed };
    };

    beforeEach(async () => {
      library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-pull-'));
      fs.copyFileSync(
        path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'),
        path.join(library, 'a.mp3')
      );
      dbPath = path.join(library, 'musicman.sqlite');
      libraryConfig = { ...config, mpd: { baseDirectory: library }, db: { path: dbPath } };
      const own = openDatabase(dbPath);
      syncTagDefinitions(own, libraryConfig);
      await updateDatabase(own, { config: libraryConfig, target: library });
      await initHost({ db: own, store: memoryStore(), host: 'charon', now });
      own.close();
    });
    afterEach(() => {
      endJournal();
      fs.rmSync(library, { recursive: true, force: true });
    });

    it('should pull before a Spotify push on a started computer, and do nothing on another', async () => {
      const printed = [];
      const pulled = await pullFirst({
        config: libraryConfig,
        openDb: () => openDatabase(dbPath),
        store: memoryStore(),
        now,
        print: line => printed.push(line),
        lock: () => takeLock(path.join(library, 'host-sync.lock'), 'sync --hosts')
      });
      expect(pulled.read).to.equal(0);
      expect(printed).to.deep.equal(['Nothing new from the other hosts']);
      const fresh = path.join(library, 'fresh.sqlite');
      openDatabase(fresh).close();
      expect(
        await pullFirst({
          config: libraryConfig,
          openDb: () => openDatabase(fresh),
          store: memoryStore(),
          print: line => printed.push(line)
        })
      ).to.equal(null);
      expect(printed).to.have.length(1);
    });

    it("should apply minerva's changes to the file, not push them back, and read them once", async () => {
      const own = openDatabase(dbPath);
      const { audio_hash: hash } = own.prepare('SELECT audio_hash FROM songs').get();
      expect(hash).to.be.a('string');
      beginJournal({
        run: { id: 'run-1', command: 'sync', args: ['--hosts'], startedAt: now },
        config: libraryConfig,
        db: own
      });
      const store = memoryStore({
        'log/minerva/000000001.jsonl': batch([
          entry({ song: { hash }, field: 'rating', value: '4.5' }),
          entry({ song: { hash }, kind: 'add', field: 'context', value: 'Study' }),
          entry({ song: { hash: 'other' }, field: 'rating', value: '2' })
        ])
      });
      const dry = await run(store, { dryRun: true });
      expect(dry.printed).to.deep.equal([
        'Would pull 3 changes from minerva: 2 to apply, 1 waiting for songs not here',
        'No changes to push'
      ]);
      const first = await run(store);
      endJournal();
      own.close();
      expect(first.printed).to.deep.equal([
        'Pulled 3 changes from minerva: 2 applied, 1 waiting for songs not here',
        'No changes to push'
      ]);
      const fields = parseMetadata(NodeId3.read(path.join(library, 'a.mp3')).raw, libraryConfig);
      expect(`${fields.rating}`).to.equal('4.5');
      expect([].concat(fields.context)).to.deep.equal(['Study']);
      const check = openDatabase(dbPath);
      expect(
        check.prepare('SELECT field, value, origin FROM changes ORDER BY field').all()
      ).to.deep.equal([
        { field: 'context', value: 'Study', origin: 'minerva-000000002' },
        { field: 'rating', value: '4.5', origin: 'minerva-000000001' }
      ]);
      expect(check.prepare('SELECT rating FROM songs').get().rating).to.equal(4.5);
      check.close();
      const second = await run(store);
      expect(second.printed).to.deep.equal([
        'Nothing new from the other hosts; 1 change still waiting',
        'No changes to push'
      ]);
      const status = await run(store, { status: true });
      expect(status.printed).to.include.members([
        '  read from minerva: up to change 3',
        '  waiting to apply: 1 for songs not here'
      ]);
    });

    it('should go on past a file moved since the database saw it, and apply its changes once it is back', async () => {
      const own = openDatabase(dbPath);
      const { audio_hash: hash } = own.prepare('SELECT audio_hash FROM songs').get();
      own.close();
      const store = memoryStore({
        'log/minerva/000000001.jsonl': batch([
          entry({ song: { hash }, field: 'rating', value: '4.5' }),
          entry({ song: { hash }, kind: 'add', field: 'context', value: 'Study' })
        ])
      });
      const file = path.join(library, 'a.mp3');
      fs.renameSync(file, path.join(library, 'moved.mp3'));
      const first = await run(store);
      expect(first.printed).to.deep.equal([
        'Pulled 2 changes from minerva: 0 applied, 1 write failed (tried again at the next pull)',
        `  failed: ${file}: not found: ${file} (musicman db --update finds where it went)`,
        'No changes to push'
      ]);
      const status = await run(store, { status: true });
      expect(status.printed).to.include.members([
        '  read from minerva: up to change 2',
        '  waiting to apply: 2 whose write failed'
      ]);
      fs.renameSync(path.join(library, 'moved.mp3'), file);
      const second = await run(store);
      expect(second.printed).to.deep.equal([
        'Pulled 0 changes from minerva: 2 applied',
        'No changes to push'
      ]);
      const fields = parseMetadata(NodeId3.read(file).raw, libraryConfig);
      expect(`${fields.rating}`).to.equal('4.5');
      expect([].concat(fields.context)).to.deep.equal(['Study']);
      const third = await run(store);
      expect(third.printed[0]).to.equal('Nothing new from the other hosts');
    });
  });
});
