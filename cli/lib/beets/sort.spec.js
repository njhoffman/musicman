const _ = require('lodash');
const path = require('path');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const fs = require('fs');
const os = require('os');
const NodeId3 = require('node-id3');

const {
  groupingHintFrame,
  sortCandidates,
  sortReady,
  sortSongs,
  sortedGroupings,
  unsortedFolder,
  waitingSongs
} = require('./sort.js');

describe('Beets Sort', () => {
  let db;
  const config = { mpd: { baseDirectory: '/music' } };
  const beets = {
    paths: {
      'grouping:IndieRock.Artists': 'Rated/Rock/Indie-Rock/Artists/$albumartist/$title',
      'singleton:true': 'Unrated/_Singles/$artist - $title',
      default: 'Unrated/$albumartist/$album/$title'
    }
  };
  const addSong = (songPath, rating, grouping) => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO songs (path, mtime, size, rating) VALUES (?, 1, 1, ?)')
      .run(songPath, rating);
    if (grouping) {
      db.prepare("INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TIT1', ?)").run(
        lastInsertRowid,
        grouping
      );
    }
  };

  beforeEach(() => {
    db = openDatabase(':memory:');
    addSong('Unrated/A/a.mp3', 4.5, 'IndieRock.Artists');
    addSong('Unrated/_Singles/b.mp3', 3, 'IndieRock.Artists');
    addSong('Unrated/C/c.mp3', null, 'IndieRock.Artists');
    addSong('Unrated/D/d.mp3', 5, 'Unmapped.Artists');
    addSong('Unrated/E/e.mp3', 5, null);
    addSong('Rated/Rock/f.mp3', 5, 'IndieRock.Artists');
  });

  afterEach(() => {
    db.close();
  });

  it('should read the unsorted folder and sorted groupings from beets paths', () => {
    expect(unsortedFolder(beets)).to.equal('Unrated');
    expect([...sortedGroupings(beets)]).to.deep.equal(['IndieRock.Artists']);
  });

  it('should select rated songs in the unsorted folder with a sorted grouping', () => {
    const candidates = sortCandidates(db, {
      config,
      beets,
      beetsItems: new Set(['/music/Unrated/A/a.mp3'])
    });
    expect(candidates.map(({ path: songPath, action }) => [songPath, action])).to.deep.equal([
      ['Unrated/A/a.mp3', 'move'],
      ['Unrated/_Singles/b.mp3', 'import']
    ]);
  });

  it('should take the grouping hint of a rated song without a grouping, marked fromHint', () => {
    const hint = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    // e.mp3 (rated, no grouping) has a hint beets has a rule for; a.mp3's own grouping wins over its hint
    hint.run(5, groupingHintFrame, 'IndieRock.Artists');
    hint.run(1, groupingHintFrame, 'Unmapped.Artists');
    const { lastInsertRowid } = db
      .prepare("INSERT INTO songs (path, mtime, size) VALUES ('Unrated/_Singles/u.mp3', 1, 1)")
      .run();
    // an unrated song with a hint stays
    hint.run(lastInsertRowid, groupingHintFrame, 'IndieRock.Artists');
    const candidates = sortCandidates(db, { config, beets, beetsItems: new Set() });
    expect(
      candidates.map(({ path: songPath, grouping, fromHint }) => [songPath, grouping, fromHint])
    ).to.deep.equal([
      ['Unrated/A/a.mp3', 'IndieRock.Artists', false],
      ['Unrated/_Singles/b.mp3', 'IndieRock.Artists', false],
      ['Unrated/E/e.mp3', 'IndieRock.Artists', true]
    ]);
  });

  it('should write a hinted grouping to TIT1 and drop the hint before beets runs', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-sort-'));
    try {
      const file = path.join(directory, 'e.mp3');
      fs.copyFileSync(path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'), file);
      NodeId3.update(
        {
          userDefinedText: [
            { description: 'playlist_grouping', value: 'IndieRock.Singles' },
            { description: 'Context', value: 'Study' }
          ]
        },
        file
      );
      const seen = [];
      const result = await sortSongs(
        [
          {
            file,
            path: 'Unrated/_Singles/e.mp3',
            grouping: 'IndieRock.Singles',
            fromHint: true,
            action: 'import'
          }
        ],
        {
          runBeet: async () => {
            const raw = NodeId3.read(file).raw;
            seen.push([raw.TIT1, _.map([].concat(raw.TXXX || []), 'description')]);
            // beets moves what it imports
            fs.renameSync(file, `${file}.sorted`);
          }
        }
      );
      expect(result).to.include({ sorted: 1, failed: 0 });
      expect(seen).to.have.length(1);
      expect(seen[0][0]).to.equal('IndieRock.Singles');
      expect(seen[0][1]).to.include('Context');
      expect(seen[0][1]).to.not.include('playlist_grouping');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('should not write a grouping for candidates with their own', async () => {
    const written = [];
    await sortSongs([{ file: '/music/a.mp3', grouping: 'X', fromHint: false, action: 'move' }], {
      runBeet: async () => {},
      writeGrouping: (...args) => written.push(args)
    });
    expect(written).to.be.empty;
  });

  describe('sortReady', () => {
    const tagTrack = (songId, id) =>
      db
        .prepare(
          "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_track_id', ?)"
        )
        .run(songId, id);

    it('should sort only the given files that are ready, and report where they went', async () => {
      tagTrack(1, 'trackA');
      const calls = [];
      const results = await sortReady({
        db,
        config: { ...config, sync: { beetsConfig: '/beets.yaml' } },
        files: ['/music/Unrated/A/a.mp3', '/music/Unrated/C/c.mp3', '/music/Unrated/E/e.mp3'],
        readBeets: () => beets,
        readItems: () => new Set(['/music/Unrated/A/a.mp3']),
        runBeet: async args => calls.push(args),
        // beets moved a.mp3: the update finds it under Rated
        update: async () => {
          db.prepare(
            "UPDATE songs SET path = 'Rated/Rock/Indie-Rock/Artists/X/a.mp3' WHERE id = 1"
          ).run();
          db.prepare(
            "INSERT INTO songs (path, mtime, size) VALUES ('Unrated/A/a.mp3', 1, 1)"
          ).run();
        }
      });
      // c.mp3 has no rating, e.mp3 no grouping: not ready, left alone
      expect(calls).to.deep.equal([
        ['-c', '/beets.yaml', 'update', '-m', 'path:/music/Unrated/A/a.mp3']
      ]);
      expect(results).to.deep.equal([
        {
          from: 'Unrated/A/a.mp3',
          to: 'Rated/Rock/Indie-Rock/Artists/X/a.mp3',
          grouping: 'IndieRock.Artists',
          fromHint: false,
          status: 'sorted',
          error: null
        }
      ]);
    });

    it('should move sorted files whose grouping changed, when beets has them', async () => {
      const calls = [];
      const results = await sortReady({
        db,
        config: { ...config, sync: { beetsConfig: '/beets.yaml' } },
        files: ['/music/Rated/Rock/f.mp3'],
        regrouped: ['/music/Rated/Rock/f.mp3', '/music/Unrated/C/c.mp3'],
        readBeets: () => beets,
        readItems: () => new Set(['/music/Rated/Rock/f.mp3']),
        runBeet: async args => calls.push(args),
        update: async () => {}
      });
      // c.mp3 is not a beets item: beets could not move it
      expect(calls).to.deep.equal([
        ['-c', '/beets.yaml', 'update', '-m', 'path:/music/Rated/Rock/f.mp3']
      ]);
      expect(results.map(({ from, status }) => [from, status])).to.deep.equal([
        ['Rated/Rock/f.mp3', 'sorted']
      ]);
    });

    it('should find where a song without a Spotify id went', async () => {
      const [result] = await sortReady({
        db,
        config: { ...config, sync: { beetsConfig: '/beets.yaml' } },
        files: ['/music/Unrated/A/a.mp3'],
        readBeets: () => beets,
        readItems: () => new Set(),
        runBeet: async () => {},
        update: async () =>
          db.prepare("UPDATE songs SET path = 'Rated/Singles/a.mp3' WHERE id = 1").run()
      });
      expect(result.to).to.equal('Rated/Singles/a.mp3');
    });

    it('should do nothing without a beets config or a ready file', async () => {
      const update = async () => expect.fail('the database should not be updated');
      const runBeet = async () => expect.fail('beets should not run');
      const base = { db, config, runBeet, update, readItems: () => new Set() };
      expect(
        await sortReady({ ...base, files: ['/music/Unrated/A/a.mp3'], readBeets: () => null })
      ).to.deep.equal([]);
      expect(
        await sortReady({ ...base, files: ['/music/Unrated/C/c.mp3'], readBeets: () => beets })
      ).to.deep.equal([]);
    });
  });

  it('should list the songs waiting in the unsorted folder with what they miss', () => {
    db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)').run(
      3,
      groupingHintFrame,
      'IndieRock.Artists'
    );
    expect(waitingSongs(db, { beets })).to.deep.equal([
      {
        path: 'Unrated/C/c.mp3',
        missing: ['rating'],
        grouping: 'IndieRock.Artists',
        hint: 'IndieRock.Artists'
      },
      { path: 'Unrated/D/d.mp3', missing: ['grouping'], grouping: 'Unmapped.Artists', hint: null },
      { path: 'Unrated/E/e.mp3', missing: ['grouping'], grouping: null, hint: null }
    ]);
  });

  it('should return no candidates without beets path rules', () => {
    expect(sortCandidates(db, { config, beets: { paths: {} }, beetsItems: new Set() })).to.be.empty;
  });

  it('should update and move songs beets has, and import the others as singletons', async () => {
    const calls = [];
    const candidates = sortCandidates(db, {
      config,
      beets,
      beetsItems: new Set(['/music/Unrated/A/a.mp3'])
    });
    const result = await sortSongs(candidates, {
      beetsConfig: '/beets/config.yaml',
      runBeet: async args => calls.push(args)
    });
    expect(result).to.include({ sorted: 2, failed: 0 });
    expect(calls).to.deep.equal([
      [
        '-c',
        '/beets/config.yaml',
        'update',
        '-m',
        `path:${path.join('/music', 'Unrated/A/a.mp3')}`
      ],
      [
        '-c',
        '/beets/config.yaml',
        'import',
        '-s',
        '-q',
        '-A',
        '-l',
        path.join(os.tmpdir(), 'beets-sort.log'),
        path.join('/music', 'Unrated/_Singles/b.mp3')
      ]
    ]);
  });

  it('should fail a song beets skipped or left where it was, with the import config', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-sort-'));
    try {
      const file = path.join(directory, 'b.mp3');
      fs.writeFileSync(file, 'audio');
      const config = {
        sync: {
          beetsConfig: path.join(directory, 'none.yaml'),
          downloadDirectory: directory,
          importLyrics: false
        }
      };
      const calls = [];
      const candidate = { file, path: 'Unrated/_Singles/b.mp3', grouping: 'X', action: 'import' };
      const skipping = async args => {
        calls.push(args);
        fs.writeFileSync(args[args.indexOf('-l') + 1], `skip ${file}\n`);
      };
      let result = await sortSongs([candidate], { config, runBeet: skipping });
      expect(result).to.include({ sorted: 0, failed: 1 });
      expect(result.results[0].error).to.match(/^beets skipped it/);
      // lyrics off: the overlay config, as sync --import has it
      expect(calls[0].slice(0, 2)).to.deep.equal(['-c', path.join(directory, 'beets-import.yaml')]);
      result = await sortSongs([candidate], { config, runBeet: async () => {} });
      expect(result.results[0].error).to.equal('beets left it where it was');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('should report beets failures per song and keep going', async () => {
    const candidates = sortCandidates(db, { config, beets, beetsItems: new Set() });
    const result = await sortSongs(candidates, {
      runBeet: async args => {
        if (args.includes(path.join('/music', 'Unrated/A/a.mp3'))) {
          throw new Error('beet import failed: database locked');
        }
      }
    });
    expect(result).to.include({ sorted: 1, failed: 1 });
    expect(result.results[0]).to.include({
      status: 'failed',
      error: 'beet import failed: database locked'
    });
  });
});
