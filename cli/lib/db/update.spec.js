const fs = require('fs');
const os = require('os');
const path = require('path');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { openDatabase } = require('./database.js');
const { excludeSong } = require('./exclusions.js');
const { movedTo } = require('./moved.js');
const { syncTagDefinitions } = require('./tags.js');
const { frameRows, updateDatabase } = require('./update.js');

const sourceDir = path.join(process.cwd(), 'test/data/source');

describe('Database Update', () => {
  let db;
  let library;
  const config = () => ({
    mpd: { baseDirectory: library },
    rating: { tag: 'POPM', max: 5 },
    library: {
      tags: [
        { id: 'TPE1', name: 'artist' },
        { id: 'TIT2', name: 'title' }
      ]
    },
    tags: [{ id: 'TXXX.Mood', name: 'mood', multi: true }]
  });
  const update = (target = library, options = {}) =>
    updateDatabase(db, { config: config(), target, ...options });
  const song = file => db.prepare('SELECT * FROM songs WHERE path = ?').get(file);
  const songTags = file =>
    db
      .prepare(
        'SELECT frame_id, value FROM song_tags JOIN songs ON songs.id = song_id WHERE path = ? ORDER BY frame_id, value'
      )
      .all(file)
      .map(({ frame_id: frameId, value }) => [frameId, value]);
  const paths = () =>
    db
      .prepare('SELECT path FROM songs')
      .all()
      .map(row => row.path);
  // change mtime so the next update reads the file again
  const touch = file =>
    fs.utimesSync(path.join(library, file), new Date(), new Date(Date.now() + 5000));

  beforeEach(() => {
    library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-library-'));
    fs.cpSync(sourceDir, library, { recursive: true });
    db = openDatabase(':memory:');
    syncTagDefinitions(db, config());
  });

  afterEach(() => {
    db.close();
    fs.rmSync(library, { recursive: true, force: true });
  });

  describe('frameRows', () => {
    const multiFrames = new Set(['TXXX.Mood', 'TCON']);

    it('should create a row per populated frame and skip blank values', () => {
      expect(
        frameRows({ TPE1: 'Artist', TIT2: ' ', duration: 10, size: 20 }, multiFrames)
      ).to.deep.equal([['TPE1', 'Artist']]);
    });

    it('should identify custom fields by description and split multi value fields', () => {
      const TXXX = [
        { description: 'Mood', value: 'Happy, Sad,,Happy' },
        { description: 'Context', value: 'Work, Study' }
      ];
      expect(frameRows({ TXXX, TCON: 'Rock,Pop' }, multiFrames)).to.deep.equal([
        ['TXXX.Mood', 'Happy'],
        ['TXXX.Mood', 'Sad'],
        ['TXXX.Context', 'Work, Study'],
        ['TCON', 'Rock'],
        ['TCON', 'Pop']
      ]);
    });

    it('should store structured frames as JSON and cover art as a marker', () => {
      expect(
        frameRows(
          { POPM: { rating: 255 }, APIC: true, COMM: [{ text: 'a' }, { text: 'b' }] },
          multiFrames
        )
      ).to.deep.equal([
        ['POPM', '{"rating":255}'],
        ['APIC', '1'],
        ['COMM', '{"text":"a"}'],
        ['COMM', '{"text":"b"}']
      ]);
    });
  });

  describe('updateDatabase', () => {
    it('should add every mp3 file with tags, rating, duration, and size', async () => {
      const summary = await update();
      expect(summary).to.include({ scanned: 16, added: 16, unchanged: 0, failed: 0, target: '.' });

      const row = song('dir1/testFile01.mp3');
      expect(row.rating).to.equal(5);
      expect(row.size).to.equal(fs.statSync(path.join(library, 'dir1/testFile01.mp3')).size);
      expect(row.duration).to.be.greaterThan(0);
      expect(songTags('dir1/testFile01.mp3')).to.deep.include(['TPE1', 'Artist J']);
      expect(songTags('dir1/testFile01.mp3')).to.deep.include(['TXXX.Mood', 'Sad']);
      expect(songTags('dir1/testFile01.mp3')).to.deep.include(['TXXX.Mood', 'Gloomy']);
    });

    it('should skip files with unchanged mtime and size', async () => {
      await update();
      const summary = await update();
      expect(summary).to.include({ scanned: 16, unchanged: 16, added: 0, updated: 0 });
    });

    it('should update changed files and replace their tags', async () => {
      await update();
      const file = path.join(library, 'dir1/testFile01.mp3');
      NodeId3.update({ artist: 'New Artist' }, file);
      touch('dir1/testFile01.mp3');

      const summary = await update();
      expect(summary).to.include({ updated: 1, unchanged: 15 });
      expect(songTags('dir1/testFile01.mp3')).to.deep.include(['TPE1', 'New Artist']);
      expect(songTags('dir1/testFile01.mp3')).to.not.deep.include(['TPE1', 'Artist J']);
    });

    it('should stamp rated_at when the rating changes, and only then', async () => {
      await update();
      const file = 'dir1/testFile01.mp3';
      expect(song(file).rated_at).to.be.null;
      NodeId3.update({ artist: 'Another Artist' }, path.join(library, file));
      touch(file);
      await update();
      expect(song(file).rated_at).to.be.null;
      NodeId3.update(
        { popularimeter: { email: 'musicman', rating: 196, counter: 0 } },
        path.join(library, file)
      );
      touch(file);
      await update();
      const stamped = song(file).rated_at;
      expect(stamped).to.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      // another tag write leaves the rating time alone
      db.prepare('UPDATE songs SET rated_at = ? WHERE path = ?').run('2026-01-01 00:00:00', file);
      NodeId3.update({ artist: 'Third Artist' }, path.join(library, file));
      touch(file);
      await update();
      expect(song(file).rated_at).to.equal('2026-01-01 00:00:00');
    });

    it('should re-link a moved file by MusicBrainz track id and keep its song id', async () => {
      const file = path.join(library, 'dir1/testFile02.mp3');
      NodeId3.update(
        {
          userDefinedText: [
            {
              description: 'MusicBrainz Release Track Id',
              value: 'a1b2c3d4-0000-4000-8000-000000000001'
            }
          ]
        },
        file
      );
      await update();
      const { id, added_at: addedAt } = song('dir1/testFile02.mp3');

      fs.renameSync(file, path.join(library, 'moved.mp3'));
      const summary = await update();
      expect(summary).to.include({ moved: 1, added: 0, removed: 0 });
      expect(song('dir1/testFile02.mp3')).to.be.undefined;
      expect(song('moved.mp3')).to.include({
        id,
        mb_track_id: 'a1b2c3d4-0000-4000-8000-000000000001',
        added_at: addedAt
      });
      expect(movedTo(db, path.relative(library, file))).to.equal('moved.mp3');
    });

    it('should re-link a moved file without a MusicBrainz id by its Spotify track id', async () => {
      const file = path.join(library, 'dir1/testFile02.mp3');
      NodeId3.update(
        { userDefinedText: [{ description: 'sp_track_id', value: '4uLU6hMCjMI75M1A2tKUQC' }] },
        file
      );
      await update();
      const { id } = song('dir1/testFile02.mp3');
      fs.renameSync(file, path.join(library, 'moved.mp3'));
      const summary = await update();
      expect(summary).to.include({ moved: 1, added: 0, removed: 0 });
      expect(song('moved.mp3')).to.include({ id });
    });

    it('should re-link a moved file without ids by artist, title and length, one song only', async () => {
      await update();
      const { id } = song('dir1/testFile03.mp3');
      fs.renameSync(path.join(library, 'dir1/testFile03.mp3'), path.join(library, 'moved.mp3'));
      expect(await update()).to.include({ moved: 1, added: 0, removed: 0 });
      expect(song('moved.mp3')).to.include({ id });

      // two copies of one song moved at once: which is which cannot be told, so neither is followed
      fs.copyFileSync(path.join(library, 'moved.mp3'), path.join(library, 'copy.mp3'));
      await update();
      fs.renameSync(path.join(library, 'moved.mp3'), path.join(library, 'moved2.mp3'));
      fs.renameSync(path.join(library, 'copy.mp3'), path.join(library, 'copy2.mp3'));
      expect(await update()).to.include({ moved: 0, added: 2, removed: 2 });
    });

    it('should store the audio hash, follow a move by it, and hash unchanged songs once', async () => {
      await update();
      const file = 'dir1/testFile02.mp3';
      const { id, audio_hash: hash } = db
        .prepare('SELECT id, audio_hash FROM songs WHERE path = ?')
        .get(file);
      expect(hash).to.match(/^[0-9a-f]{64}$/);
      // new tags and a new name, the same audio: the same song, by its hash
      NodeId3.update({ title: 'Renamed', artist: 'Someone Else' }, path.join(library, file));
      fs.renameSync(path.join(library, file), path.join(library, 'elsewhere.mp3'));
      expect(await update()).to.include({ moved: 1, added: 0, removed: 0 });
      expect(
        db.prepare('SELECT id, audio_hash FROM songs WHERE path = ?').get('elsewhere.mp3')
      ).to.deep.equal({ id, audio_hash: hash });
      // songs stored before the hash existed get one from a full update, once
      db.prepare('UPDATE songs SET audio_hash = NULL').run();
      const first = await update();
      expect(first.hashed).to.equal(first.unchanged);
      expect(
        db.prepare('SELECT COUNT(*) AS n FROM songs WHERE audio_hash IS NULL').get().n
      ).to.equal(0);
      expect((await update()).hashed).to.equal(0);
    });

    it('should write a song whose audio cannot be hashed, keeping the hash it had', async () => {
      await update();
      const file = path.join(library, 'dir1/testFile02.mp3');
      const before = db
        .prepare("SELECT audio_hash FROM songs WHERE path = 'dir1/testFile02.mp3'")
        .get();
      NodeId3.update({ title: 'Changed' }, file);
      const unhashed = [];
      const summary = await update(library, {
        hash: async () => {
          throw new Error('EIO');
        },
        onFile: (action, name, detail) => action === 'unhashed' && unhashed.push([name, detail])
      });
      expect(summary).to.include({ updated: 1, failed: 0 });
      expect(unhashed).to.deep.equal([['dir1/testFile02.mp3', 'EIO']]);
      expect(
        db.prepare("SELECT audio_hash FROM songs WHERE path = 'dir1/testFile02.mp3'").get()
      ).to.deep.equal(before);
    });

    it('should point the undo history of a moved file at its new path', async () => {
      const file = path.join(library, 'dir1/testFile02.mp3');
      const moved = path.join(library, 'moved.mp3');
      NodeId3.update(
        {
          userDefinedText: [
            {
              description: 'MusicBrainz Release Track Id',
              value: 'a1b2c3d4-0000-4000-8000-000000000001'
            }
          ]
        },
        file
      );
      await update();
      const { id } = song('dir1/testFile02.mp3');
      db.prepare(
        `INSERT INTO history_runs (id, command, args, started_at) VALUES ('run-1', 'edit', '[]', 'now')`
      ).run();
      db.prepare(
        `INSERT INTO tag_changes (run_id, path, frame, before, after_hash) VALUES ('run-1', ?, 'TIT2', '"a"', 'h')`
      ).run(file);
      db.prepare(
        `INSERT INTO match_changes (run_id, song_id, path, before, after_hash) VALUES ('run-1', ?, ?, 'null', 'h')`
      ).run(id, 'dir1/testFile02.mp3');

      fs.renameSync(file, moved);
      await update();
      expect(db.prepare('SELECT path FROM tag_changes').all()).to.deep.equal([{ path: moved }]);
      expect(db.prepare('SELECT path FROM match_changes').all()).to.deep.equal([
        { path: 'moved.mp3' }
      ]);
    });

    it('should remove songs whose files are gone', async () => {
      await update();
      fs.unlinkSync(path.join(library, 'dir1/testFile03.mp3'));
      const removedFiles = [];
      const summary = await update(library, {
        onFile: (action, file) => action === 'removed' && removedFiles.push(file)
      });
      expect(summary).to.include({ removed: 1, scanned: 15 });
      expect(removedFiles).to.deep.equal(['dir1/testFile03.mp3']);
      expect(song('dir1/testFile03.mp3')).to.be.undefined;
    });

    it('should only scan and remove within a target directory', async () => {
      await update();
      fs.unlinkSync(path.join(library, 'dir1/testFile03.mp3'));
      fs.unlinkSync(path.join(library, '1-second-of-silence.mp3'));

      const summary = await update(path.join(library, 'dir1'));
      expect(summary).to.include({ target: 'dir1', scanned: 5, removed: 1 });
      expect(song('1-second-of-silence.mp3')).to.not.be.undefined;
    });

    it('should count files that cannot be read as failed and keep going', async () => {
      fs.writeFileSync(path.join(library, 'broken.mp3'), '');
      fs.chmodSync(path.join(library, 'broken.mp3'), 0o000);
      const failures = [];
      const summary = await update(library, {
        onFile: (action, file) => action === 'failed' && failures.push(file)
      });
      expect(summary).to.include({ failed: 1, added: 16 });
      expect(failures).to.deep.equal(['broken.mp3']);
    });

    it('should report progress for every file read', async () => {
      const progress = [];
      await update(library, { onProgress: ({ done, total }) => progress.push([done, total]) });
      expect(progress).to.have.length(16);
      expect(progress[15]).to.deep.equal([16, 16]);
    });

    it('should reject a target outside mpd.baseDirectory', async () => {
      try {
        await update(os.tmpdir());
        expect.fail('Should have rejected');
      } catch (err) {
        expect(err.message).to.include('is not inside mpd.baseDirectory');
      }
    });

    it('should record the last update summary', async () => {
      await update();
      const { value } = db.prepare("SELECT value FROM meta WHERE key = 'lastUpdate'").get();
      expect(JSON.parse(value)).to.include({ added: 16, target: '.' });
    });
  });

  describe('with other processes at work', () => {
    const mp3 = path.join(sourceDir, 'dir1/testFile01.mp3');

    it('should count a listed file that is gone as failed, and read one that moved where it is', async () => {
      await update();
      const at = name => path.join(library, name);
      fs.renameSync(at('dir1/testFile01.mp3'), at('dir1/moved.mp3'));
      await update();
      touch('dir1/moved.mp3');
      const failed = [];
      const summary = await updateDatabase(db, {
        config: config(),
        files: [at('dir1/testFile01.mp3'), at('dir1/never.mp3')],
        onFile: (action, file) => action === 'failed' && failed.push(file)
      });
      expect(summary).to.include({ updated: 1, failed: 1, removed: 0 });
      expect(failed).to.deep.equal(['dir1/never.mp3']);
    });

    it('should keep a song another process added while it read, and one that went meanwhile', async () => {
      await update();
      const count = paths().length;
      touch('dir1/testFile01.mp3');
      let once = true;
      const hash = async () => {
        if (once) {
          once = false;
          // a new song, its file and row, and the row of the song being read
          fs.copyFileSync(mp3, path.join(library, 'new.mp3'));
          db.prepare("INSERT INTO songs (path, mtime, size) VALUES ('new.mp3', 1, 1)").run();
          db.prepare("DELETE FROM songs WHERE path = 'dir1/testFile01.mp3'").run();
        }
        return null;
      };
      const summary = await update(library, { hash });
      expect(summary.removed).to.equal(0);
      expect(paths()).to.have.length(count + 1);
      expect(songTags('dir1/testFile01.mp3')).to.not.be.empty;
    });

    it('should update a new file another process added first', async () => {
      const hash = async () => {
        db.prepare(
          "INSERT OR IGNORE INTO songs (path, mtime, size) VALUES ('dir1/testFile01.mp3', 1, 1)"
        ).run();
        return null;
      };
      const summary = await update(library, { hash });
      expect(summary).to.include({ updated: 1, failed: 0 });
    });

    it('should not remove most of the library unless forced to', async () => {
      const insert = db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)');
      for (let i = 0; i < 40; i += 1) {
        insert.run(`gone/${i}.mp3`);
      }
      let failure = null;
      await update().catch(err => (failure = err));
      expect(failure.message).to.match(/^40 of 40 songs are gone from .*, is it mounted\?/);
      expect(paths().filter(file => file.startsWith('gone/'))).to.have.length(40);
      // a folder is not the library
      fs.mkdirSync(path.join(library, 'gone'));
      expect((await update(path.join(library, 'gone'))).removed).to.equal(40);
      for (let i = 0; i < 40; i += 1) {
        insert.run(`gone/${i}.mp3`);
      }
      expect((await update(library, { force: true })).removed).to.equal(40);
    });
  });

  describe('with songs taken out of the library', () => {
    const excluded = () =>
      db
        .prepare('SELECT path, kept FROM excluded_songs ORDER BY path')
        .all()
        .map(row => ({ ...row }));
    const at = name => path.join(library, name);

    it('should keep a moved copy out, and follow the copy kept', async () => {
      await update();
      fs.cpSync(at('dir1/testFile01.mp3'), at('copy.mp3'));
      excludeSong(db, { path: 'copy.mp3', kept: 'dir1/testFile02.mp3' });
      await update();
      fs.renameSync(at('copy.mp3'), at('elsewhere.mp3'));
      fs.renameSync(at('dir1/testFile02.mp3'), at('kept.mp3'));
      const summary = await update();
      expect(summary).to.include({ added: 0, moved: 1 });
      expect(excluded()).to.deep.equal([{ path: 'elsewhere.mp3', kept: 'kept.mp3' }]);
      expect(paths()).to.not.include('elsewhere.mp3');
    });

    it('should take a new file with the audio of a trashed copy for a song', async () => {
      await update();
      fs.cpSync(at('dir1/testFile01.mp3'), at('copy.mp3'));
      // in the trash by the time the library is read
      excludeSong(db, { path: 'trashed.mp3', kept: 'dir1/testFile01.mp3' });
      expect((await update()).added).to.equal(1);
    });
  });
});
