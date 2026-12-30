const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { syncTagDefinitions } = require('../db/tags.js');
const { updateDatabase } = require('../db/update.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { applyUndo, findHistoryRun, listHistory, planUndo } = require('../history/undo.js');
const { rewriteTags } = require('../metadata/write.js');
const { excludedPaths, excludedTracks } = require('../db/exclusions.js');
const { readStoredMetadata } = require('../db/read.js');
const {
  applyDuplicates,
  audioHash,
  duplicateGroups,
  mergedTags,
  planDuplicates,
  planGroup,
  releaseType,
  resolveGroup,
  titleCloseness,
  trashPath
} = require('./duplicates.js');

describe('Duplicates repair', () => {
  describe('releaseType', () => {
    it('should read singles folders, release folders, and default to album', () => {
      expect(releaseType('Rated/E/Downbeat/Singles/A - Song.mp3')).to.equal('single');
      expect(releaseType('Unrated/_Singles/A - Song.mp3')).to.equal('single');
      expect(releaseType('Rated/R/Indie/Artists/A/ep/1992 - Drill/01 - Song.mp3')).to.equal('ep');
      expect(releaseType('Rated/Rap/Artists/Nas/compilation/2007 - Hits/17 - Song.mp3')).to.equal(
        'compilation'
      );
      expect(releaseType('Rated/R/P/Artists/Pink Floyd/live/1995 - Pulse/20 - Song.mp3')).to.equal(
        'live'
      );
      // an album named Live is still an album
      expect(releaseType('Rated/R/A/Artists/311/album/1998 - Live/01 - Down.mp3')).to.equal(
        'album'
      );
      expect(releaseType('Unrated/Men I Trust/2019 - Oncle Jazz/04 - Tailwhip.mp3')).to.equal(
        'album'
      );
    });
  });

  describe('planGroup', () => {
    const song = (songPath, mtime = 1, audio = null) => ({
      path: songPath,
      mtime,
      audio,
      trackId: 'track'
    });
    const album = 'Rated/R/I/Artists/A/album/2000 - Album/01 - Song.mp3';
    const ep = 'Rated/R/I/Artists/A/ep/1999 - EP/01 - Song.mp3';
    const single = 'Rated/R/I/Artists/A/single/1999 - Song/01 - Song.mp3';
    const singles = 'Rated/R/I/Singles/A - Song.mp3';
    const comp = 'Rated/R/I/Artists/A/compilation/2010 - Hits/05 - Song.mp3';
    const live = 'Rated/R/I/Artists/A/live/2005 - Live/03 - Song.mp3';

    const unratedAlbum = 'Unrated/A/2000 - Album/01 - Song.mp3';

    it('should keep every copy under Artists, and trash the Singles copies', () => {
      const unrated = 'Unrated/_Singles/A - Song.mp3';
      const plan = planGroup([
        song(comp),
        song(singles),
        song(album),
        song(ep),
        song(single),
        song(unrated)
      ]);
      expect(plan).to.deep.include({
        keep: album,
        trash: [unrated, singles],
        exclude: [],
        unrate: []
      });
      expect(plan.reasons[singles]).to.equal('Singles copy, the album copy under Artists is kept');
      expect(plan.candidates).to.be.empty;
    });

    it('should unrate the rated copies under Artists that lose, and leave unrated ones alone', () => {
      const rated = (file, rating = 4) => ({ ...song(file), rating });
      const plan = planGroup([rated(comp), song(ep), rated(single, 3), rated(album)]);
      expect(plan).to.deep.include({ keep: album, unrate: [comp, single], exclude: [], trash: [] });
      expect(plan.reasons[comp]).to.equal('compilation copy, the album copy is kept');
      // only unrated copies beside the kept one: nothing to do
      expect(planDuplicates([{ files: [song(comp), rated(album)] }])).to.be.empty;
    });

    it('should unrate a rated Unrated album import of a Rated song, and leave an unrated one', () => {
      expect(planGroup([{ ...song(unratedAlbum), rating: 4 }, song(album)])).to.deep.include({
        keep: album,
        unrate: [unratedAlbum]
      });
      expect(planDuplicates([{ files: [song(unratedAlbum), song(album)] }])).to.be.empty;
    });

    it('should keep the only rated copy of tied copies under Artists, and pick between rated ones', () => {
      const other = 'Rated/R/I/Artists/A/album/2004 - Other/03 - Song.mp3';
      expect(planGroup([song(album), { ...song(other), rating: 4 }])).to.deep.include({
        keep: other,
        candidates: [],
        unrate: []
      });
      const tied = planGroup([
        { ...song(album), rating: 4 },
        { ...song(other), rating: 5 }
      ]);
      expect(tied.candidates).to.have.members([album, other]);
      const files = [
        { ...song(album), rating: 4 },
        { ...song(other), rating: 5 }
      ];
      expect(resolveGroup({ ...tied, files }, other)).to.deep.include({
        keep: other,
        unrate: [album],
        exclude: []
      });
    });

    it('should trash a Singles copy for any copy under Artists, the best one taking its tags', () => {
      expect(planGroup([song(comp), song(singles)])).to.deep.include({
        keep: comp,
        trash: [singles],
        exclude: []
      });
      expect(planGroup([song(comp), song(ep), song(singles)]).keep).to.equal(ep);
    });

    it('should leave groups without a Singles copy alone', () => {
      expect(planDuplicates([{ files: [song(single), song(ep)] }])).to.be.empty;
      expect(planDuplicates([{ files: [song(album), song(comp)] }])).to.be.empty;
      expect(planDuplicates([{ files: [song(unratedAlbum), song(album)] }])).to.be.empty;
    });

    it('should trash an Unrated single of any Rated copy', () => {
      const unrated = 'Unrated/_Singles/A - Song.mp3';
      expect(planGroup([song(unrated), song(album)])).to.deep.include({
        keep: album,
        trash: [unrated]
      });
      const plan = planGroup([song(unrated), song(singles)]);
      expect(plan).to.deep.include({ keep: singles, exclude: [], trash: [unrated] });
      expect(plan.reasons[unrated]).to.equal('Unrated import of a Rated song');
      expect(planGroup([song(unrated), song(comp)])).to.deep.include({
        keep: comp,
        trash: [unrated]
      });
    });

    it('should leave an Unrated album import alone, and decide the Singles copies beside it', () => {
      const unrated = 'Unrated/_Singles/A - Song.mp3';
      expect(planDuplicates([{ files: [song(unrated), song(unratedAlbum)] }])).to.be.empty;
      expect(planGroup([song(unrated), song(singles), song(unratedAlbum)])).to.deep.include({
        keep: singles,
        trash: [unrated],
        exclude: []
      });
    });

    it('should trash a numbered copy with the same audio, and leave one with other audio to pick', () => {
      const numbered = 'Rated/R/I/Singles/A - Song.1.mp3';
      expect(planGroup([song(numbered, 9, 'aa'), song(singles, 1, 'aa')])).to.deep.include({
        keep: singles,
        trash: [numbered]
      });
      const plan = planGroup([song(numbered, 9, 'bb'), song(singles, 1, 'aa')]);
      expect(plan).to.deep.include({ keep: null, trash: [] });
      expect(plan.candidates).to.have.members([numbered, singles]);
    });

    it('should match a live copy again instead of dropping it', () => {
      const plan = planGroup([song(live), song(album)]);
      expect(plan).to.deep.include({ keep: album, clear: [live], trash: [], exclude: [] });
    });

    it('should leave out a live copy linked to no track, its match rejected before', () => {
      const plan = planGroup([{ ...song(live), trackId: null }, song(album)]);
      expect(plan).to.deep.include({ keep: album, clear: [], trash: [], exclude: [] });
      expect(plan.candidates).to.be.empty;
    });

    it('should clear a live copy linked by its match alone, without a Spotify id tag', () => {
      const plan = planGroup([{ ...song(live), trackId: null, matchedTrack: 't2' }, song(album)]);
      expect(plan.clear).to.deep.equal([live]);
    });

    it('should match a remix or a named version again, and keep an album version', () => {
      const remix = 'Rated/R/I/Artists/A/remix/2002 - Remixes/01 - Song (Arsenal mix).mp3';
      const edit = 'Rated/R/I/Artists/A/album/2000 - Album/13 - Song (radio edit).mp3';
      const albumVersion = 'Rated/R/I/Artists/A/single/1999 - Song/01 - Song (album version).mp3';
      const early = 'Rated/R/I/Artists/A/album/2000 - Album/14 - Song (early version).mp3';
      const plan = planGroup([
        song(remix),
        song(edit),
        song(albumVersion),
        song(early),
        song(album)
      ]);
      expect(plan).to.include({ keep: album });
      expect(plan.clear).to.deep.equal([remix, edit, early]);
      expect(plan.reasons[early]).to.equal('(early version) version matched to the original track');
      expect(plan.reasons[remix]).to.equal('remix matched to the original track');
      expect(plan.reasons[edit]).to.equal('(radio edit) version matched to the original track');
      expect(plan).to.deep.include({ exclude: [], trash: [] });
    });

    it('should match a copy marked as another recording again instead of unrating it', () => {
      // an EP of acoustic versions: its folder and file name say nothing, its recording field does
      const acoustic = 'Rated/R/I/Artists/A/ep/2000 - Acoustic/01 - Song.mp3';
      const plan = planGroup([
        { ...song(acoustic), rating: 4.5, recording: 'acoustic' },
        { ...song(album), rating: 4.5 },
        { ...song(comp), rating: 4.5 }
      ]);
      expect(plan).to.include({ keep: album });
      expect(plan.clear).to.deep.equal([acoustic]);
      expect(plan.reasons[acoustic]).to.equal('acoustic recording matched to the original track');
      expect(plan.unrate).to.deep.equal([comp]);
    });

    it('should leave copies that tie to a pick, and drop the ones not picked', () => {
      const other = 'Rated/E/Ambient/Singles/A - Song.mp3';
      const plan = planGroup([song(singles), song(other)]);
      expect(plan.keep).to.be.null;
      expect(plan.candidates).to.deep.equal([singles, other]);
      const resolved = resolveGroup({ ...plan, files: [] }, other);
      expect(resolved).to.deep.include({
        keep: other,
        candidates: [],
        exclude: [singles],
        trash: []
      });
    });

    it('should keep the copy of identical ties named closest to its title', () => {
      const ambient = 'Rated/E/Ambient/Singles/Sigur Ros - Svefn-g-englar.mp3';
      const downbeat = 'Rated/E/Downbeat/Singles/Sigur Ros - Svefn-G-Englar.mp3';
      const tie = (audioA, audioB, titleA = 'Svefn-g-englar', titleB = 'Svefn-g-englar (live)') =>
        planGroup([
          { ...song(ambient, 1, audioA), title: titleA },
          { ...song(downbeat, 1, audioB), title: titleB }
        ]);
      const plan = tie('aa', 'aa');
      expect(plan).to.deep.include({ keep: ambient, trash: [downbeat], candidates: [] });
      expect(plan.reasons[downbeat]).to.equal(
        'same audio, the copy named closest to its title is kept'
      );
      // other audio, or names as close to their titles: picked by hand
      expect(tie('aa', 'bb').candidates).to.have.length(2);
      expect(tie('aa', 'aa', 'Svefn-g-englar', 'Svefn-G-Englar').candidates).to.have.length(2);
    });

    it('should decide identical ties named after their own titles by the Spotify artist and title', () => {
      const amp = 'Rated/E/Indie/Singles/Pusher & Mothica - Clear.mp3';
      const ft = 'Rated/E/Indie/Singles/Pusher ft. Mothica - Clear.mp3';
      const copy = (file, spotifyTitle) => ({
        ...song(file, 1, 'aa'),
        title: 'Clear',
        spotifyTitle
      });
      expect(
        planGroup([copy(ft, 'Pusher, Mothica - Clear'), copy(amp, 'Pusher, Mothica - Clear')])
      ).to.deep.include({ keep: amp, trash: [ft] });
      expect(planGroup([copy(ft, null), copy(amp, null)]).candidates).to.have.length(2);
    });

    it('should leave an identical tie outside the Singles folders alone', () => {
      const a = 'Rated/R/I/Artists/A/album/2000 - Album/01 - Song.mp3';
      const b = 'Rated/R/I/Artists/A/album/2000 - Album/14 - Song (bonus).mp3';
      const plan = planGroup([
        { ...song(a, 1, 'aa'), title: 'Song' },
        { ...song(b, 1, 'aa'), title: 'Song' }
      ]);
      expect(plan).to.deep.include({ exclude: [], trash: [], candidates: [] });
    });

    it('should trash a numbered copy with the same audio under Artists too', () => {
      const numbered = 'Rated/R/I/Artists/A/album/2000 - Album/01 - Song.1.mp3';
      expect(planGroup([song(album, 1, 'aa'), song(numbered, 9, 'aa')])).to.deep.include({
        keep: album,
        trash: [numbered]
      });
      // other audio: two files of the album, nothing rated, left alone
      expect(planDuplicates([{ files: [song(album, 1, 'aa'), song(numbered, 9, 'bb')] }])).to.be
        .empty;
    });

    it('should keep the original of a numbered copy in an Unrated album, for its rating', () => {
      const original = 'Unrated/A/2000 - Album/01 - Song.mp3';
      const numbered = 'Unrated/A/2000 - Album/01 - Song.1.mp3';
      expect(
        planGroup([song(original, 1, 'aa'), { ...song(numbered, 9, 'aa'), rating: 4 }])
      ).to.deep.include({ keep: original, trash: [numbered] });
    });

    it('should read audio hashes only where a rule needs them, and keep them on the files', () => {
      const read = [];
      const hash = file => {
        read.push(path.basename(file));
        return 'same';
      };
      const other = 'Rated/E/Ambient/Singles/A - Song.mp3';
      const [tied, decided] = planDuplicates(
        [
          { files: [{ path: singles }, { path: other }] },
          { files: [{ path: album }, { path: 'Rated/R/I/Singles/A - Song (2).mp3' }] }
        ],
        { baseDirectory: '/music', hash }
      );
      expect(read).to.deep.equal(['A - Song.mp3', 'A - Song.mp3']);
      expect(tied.files.map(item => item.audio)).to.deep.equal(['same', 'same']);
      expect(decided.files.map(item => item.audio)).to.deep.equal([null, null]);
    });

    it('should leave two live copies under Artists alone, with nothing to clear', () => {
      const other = 'Rated/R/I/Artists/A/live/2008 - Unplugged/02 - Song.mp3';
      const plan = planGroup([song(live), song(other)]);
      expect(plan).to.deep.include({ clear: [], candidates: [], trash: [], exclude: [] });
    });

    it('should join groups that share a file, so no file is kept by one and removed by another', () => {
      const db = openDatabase(':memory:');
      [album, singles, comp].forEach(file =>
        db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)').run(file)
      );
      const groups = duplicateGroups(db, [{ files: [singles, comp] }, { files: [album, singles] }]);
      expect(groups.map(({ files }) => _.map(files, 'path'))).to.deep.equal([
        [album, comp, singles].sort()
      ]);
      expect(planDuplicates(groups)[0]).to.deep.include({
        keep: album,
        trash: [singles],
        exclude: []
      });
      db.close();
    });

    it('should leave groups with nothing to do out of the plan', () => {
      expect(planDuplicates([{ files: [song(album)] }])).to.be.empty;
    });
  });

  describe('titleCloseness', () => {
    it('should score a name that is the title 1, without track numbers, numbering, or artist', () => {
      expect(titleCloseness('Rated/A/album/2000 - X/03 - Lost!.mp3', 'Lost!')).to.equal(1);
      expect(titleCloseness('Rated/G/Singles/Coldplay - Lost!.1.mp3', 'lost!')).to.equal(1);
      expect(titleCloseness('Rated/A/album/2000 - X/03 - Lost@.mp3', 'Lost!')).to.be.below(1);
      expect(titleCloseness('a.mp3', null)).to.equal(0);
    });
  });

  describe('audioHash', () => {
    it('should compare the audio without the ID3 tags', () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-audio-'));
      try {
        const a = path.join(directory, 'a.mp3');
        const b = path.join(directory, 'b.mp3');
        const c = path.join(directory, 'c.mp3');
        const source = path.join(process.cwd(), 'test/data/source/dir1');
        fs.copyFileSync(path.join(source, 'testFile01.mp3'), a);
        fs.copyFileSync(path.join(source, 'testFile01.mp3'), b);
        fs.copyFileSync(path.join(source, 'testFile02.mp3'), c);
        NodeId3.update({ title: 'Another title and a much longer tag than before' }, b);
        expect(audioHash(a)).to.be.a('string');
        expect(audioHash(b)).to.equal(audioHash(a));
        expect(audioHash(c)).to.not.equal(audioHash(a));
        expect(audioHash(path.join(directory, 'missing.mp3'))).to.be.null;
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });
  });

  describe('mergedTags', () => {
    const tags = (context, rating) => ({
      TXXX: [{ description: 'Context', value: context }],
      ...(rating ? { POPM: { email: 'x', rating, counter: 0 } } : {})
    });

    it('should merge multi values once in any case and take the newer rating', () => {
      const { raw, changes } = mergedTags({
        keepRaw: tags('Run,Study', 128),
        keepMtime: 1,
        others: [{ raw: tags('study,Lift', 255), mtime: 5 }],
        descriptions: ['Context']
      });
      expect(_.find(raw.TXXX, { description: 'Context' }).value).to.equal('Run,Study,Lift');
      expect(raw.POPM.rating).to.equal(255);
      expect(changes).to.deep.equal(['Context +Lift', 'rating of the newer copy']);
    });

    it('should take the rating set last by rated_at, not the newer file', () => {
      // the kept copy's file is newer (a tag write), but the other copy was rated later
      const { raw } = mergedTags({
        keepRaw: tags('Run', 128),
        keepMtime: 9,
        keepRatedAt: '2026-10-01 10:00:00',
        others: [{ raw: tags('Run', 255), mtime: 5, ratedAt: '2026-11-01 10:00:00' }],
        descriptions: ['Context']
      });
      expect(raw.POPM.rating).to.equal(255);
      // a copy with a rating time beats a newer file without one
      expect(
        mergedTags({
          keepRaw: tags('Run', 128),
          keepMtime: 1,
          keepRatedAt: '2026-10-01 10:00:00',
          others: [{ raw: tags('Run', 255), mtime: 9, ratedAt: null }],
          descriptions: ['Context']
        }).changes
      ).to.be.empty;
    });

    it('should keep the rating when the kept copy is newer or the newer copy has none', () => {
      expect(
        mergedTags({
          keepRaw: tags('Run', 128),
          keepMtime: 9,
          others: [{ raw: tags('Run', 255), mtime: 5 }],
          descriptions: ['Context']
        }).changes
      ).to.be.empty;
      expect(
        mergedTags({
          keepRaw: tags('Run', 128),
          keepMtime: 1,
          others: [{ raw: tags('Run'), mtime: 5 }],
          descriptions: ['Context']
        }).raw.POPM.rating
      ).to.equal(128);
    });
  });

  describe('applyDuplicates', () => {
    let db;
    let library;
    let config;
    let beetCalls;
    const singles = 'Rated/G/Singles';
    const kept = `${singles}/A - Song.mp3`;
    const copy = `${singles}/A - Song.1.mp3`;
    const abs = file => path.join(library, file);
    const custom = (file, description) =>
      _.get(_.find([].concat(NodeId3.read(abs(file)).raw.TXXX || []), { description }), 'value');
    const beet = async args => {
      beetCalls.push(args);
      return args[0] === 'ls' ? `${args[2].slice(5)}\n` : '';
    };
    const setTags = (file, change, mtime) => {
      rewriteTags(abs(file), raw => change(raw));
      fs.utimesSync(abs(file), mtime, mtime);
    };

    beforeEach(async () => {
      library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-dups-'));
      const source = path.join(process.cwd(), 'test/data/source/dir1');
      fs.mkdirSync(path.join(library, singles), { recursive: true });
      fs.copyFileSync(path.join(source, 'testFile01.mp3'), abs(kept));
      fs.copyFileSync(path.join(source, 'testFile01.mp3'), abs(copy));
      config = {
        mpd: { baseDirectory: library },
        db: { backupDirectory: path.join(library, '.musicman') },
        rating: { tag: 'POPM', max: 5 },
        library: {
          tags: [
            { id: 'TIT2', name: 'title' },
            { id: 'TXXX.Context', name: 'context', multi: true }
          ]
        },
        tags: []
      };
      const txxx = (raw, values) => ({
        ...raw,
        TXXX: [
          ..._.reject([].concat(raw.TXXX || []), ({ description }) => _.has(values, description)),
          ..._.map(values, (value, description) => ({ description, value }))
        ]
      });
      setTags(
        kept,
        raw => ({
          ...txxx(raw, { Context: 'Run', sp_track_id: 'track1' }),
          POPM: { email: 'x', rating: 128, counter: 0 }
        }),
        1000
      );
      setTags(
        copy,
        raw => ({
          ...txxx(raw, { Context: 'Study', sp_track_id: 'track1' }),
          POPM: { email: 'x', rating: 255, counter: 0 }
        }),
        2000
      );
      db = openDatabase(':memory:');
      syncTagDefinitions(db, config);
      await updateDatabase(db, { config, target: library });
      beetCalls = [];
    });

    afterEach(() => {
      endJournal();
      db.close();
      fs.rmSync(library, { recursive: true, force: true });
    });

    const planOf = files =>
      planDuplicates(duplicateGroups(db, [{ files }]), { baseDirectory: library });
    const plan = () => planOf([kept, copy]);
    const undoPlan = id =>
      planUndo(db, findHistoryRun(listHistory(db), id), { baseDirectory: library });

    it('should merge into the kept copy, and trash a numbered copy with the same audio', async () => {
      const groups = plan();
      expect(groups.map(({ keep, trash }) => [keep, trash])).to.deep.equal([[kept, [copy]]]);
      const result = await applyDuplicates({ db, config, groups, runId: 'r1', beet });
      expect(result.failed).to.be.empty;
      expect(result.merged).to.deep.equal([
        { file: kept, changes: ['Context +Study', 'rating of the newer copy'] }
      ]);
      expect(custom(kept, 'Context')).to.equal('Run,Study');
      expect(NodeId3.read(abs(kept)).raw.POPM.rating).to.equal(255);
      const to = trashPath(config, 'r1', copy);
      expect(fs.existsSync(abs(copy))).to.be.false;
      expect(fs.existsSync(to)).to.be.true;
      expect(beetCalls).to.deep.equal([
        ['ls', '-p', `path:${abs(copy)}`],
        ['remove', '-f', `path:${abs(copy)}`]
      ]);
      expect(
        db
          .prepare('SELECT path FROM songs')
          .all()
          .map(row => row.path)
      ).to.deep.equal([kept]);
      // listed for its Spotify track, which sync removes from the playlists
      expect([...excludedTracks(db)]).to.deep.equal([['track1', copy]]);
    });

    it('should keep a copy in the library and in beets when beets fails to forget it', async () => {
      const failing = async args => {
        beetCalls.push(args);
        if (args[0] === 'remove') {
          throw new Error('beet remove failed');
        }
        return `${args[2].slice(5)}\n`;
      };
      const result = await applyDuplicates({
        db,
        config,
        groups: plan(),
        runId: 'r1',
        beet: failing
      });
      expect(result.failed).to.deep.equal([{ file: copy, error: 'beet remove failed' }]);
      // moved back
      expect(fs.existsSync(abs(copy))).to.be.true;
      expect(fs.existsSync(trashPath(config, 'r1', copy))).to.be.false;
    });

    it('should restore the tags of a trashed copy with its file', async () => {
      beginJournal({
        run: { id: 'r0', command: 'edit', args: ['edit'], startedAt: new Date() },
        config,
        db
      });
      const before = NodeId3.read(abs(copy)).raw.TIT2;
      rewriteTags(abs(copy), raw => ({ ...raw, TIT2: 'In the run' }));
      await applyDuplicates({ db, config, groups: plan(), runId: 'r0', beet });
      endJournal();
      expect(fs.existsSync(abs(copy))).to.be.false;
      beginJournal({
        run: { id: 'r1', command: 'undo', args: ['undo'], startedAt: new Date() },
        config,
        db
      });
      const { complete } = await applyUndo({ db, config, plan: undoPlan('r0'), beet });
      endJournal();
      expect(complete).to.be.true;
      expect(NodeId3.read(abs(copy)).raw.TIT2).to.equal(before);
    });

    it('should drop a copy not picked from the library and keep its file, until undone', async () => {
      // the same song in two genres' Singles folders, named alike: picked by hand
      const album = 'Rated/G/Singles/A - Song.mp3';
      const comp = 'Rated/H/Singles/A - Song.mp3';
      [album, comp].forEach(file => fs.mkdirSync(path.dirname(abs(file)), { recursive: true }));
      fs.renameSync(abs(kept), abs(album));
      fs.renameSync(abs(copy), abs(comp));
      await updateDatabase(db, { config, target: library });
      const [tied] = planOf([album, comp]);
      expect(tied.candidates).to.have.members([album, comp]);
      const groups = [resolveGroup(tied, album)];
      expect(groups.map(({ keep, exclude }) => [keep, exclude])).to.deep.equal([[album, [comp]]]);
      beginJournal({
        run: { id: 'r1', command: 'check', args: ['check'], startedAt: new Date() },
        config,
        db
      });
      const result = await applyDuplicates({ db, config, groups, runId: 'r1', beet });
      endJournal();
      expect(result.excluded).to.deep.equal([{ file: comp, reason: groups[0].reasons[comp] }]);
      expect(fs.existsSync(abs(comp))).to.be.true;
      expect(beetCalls).to.be.empty;
      expect([...excludedPaths(db)]).to.deep.equal([comp]);
      // db --update and the commands reading the library leave it out
      await updateDatabase(db, { config, target: library });
      const paths = () =>
        db
          .prepare('SELECT path FROM songs ORDER BY path')
          .all()
          .map(row => row.path);
      expect(paths()).to.deep.equal([album]);
      const { stored, stale } = readStoredMetadata(db, { config, files: [abs(album), abs(comp)] });
      expect([...stored.map(([file]) => file), ...stale]).to.deep.equal([abs(album)]);
      const undo = undoPlan('r1');
      expect(undo.moves.map(({ action, status }) => [action, status])).to.deep.equal([
        ['exclude', 'restore']
      ]);
      beginJournal({
        run: { id: 'r2', command: 'undo', args: ['undo'], startedAt: new Date(Date.now() + 1000) },
        config,
        db
      });
      await applyUndo({ db, config, plan: undo, beet });
      endJournal();
      expect([...excludedPaths(db)]).to.be.empty;
      expect(paths()).to.deep.equal([album, comp]);
      expect(undoPlan('r2').moves.map(({ action, status }) => [action, status])).to.deep.equal([
        ['include', 'restore']
      ]);
    });

    it('should unrate a copy under Artists: its rating moves to the kept copy, it stays, until undone', async () => {
      const album = 'Rated/G/Artists/A/album/2000 - Album/01 - Song.mp3';
      const comp = 'Rated/G/Artists/A/compilation/2010 - Hits/05 - Song.mp3';
      [album, comp].forEach(file => fs.mkdirSync(path.dirname(abs(file)), { recursive: true }));
      fs.renameSync(abs(kept), abs(album));
      fs.renameSync(abs(copy), abs(comp));
      await updateDatabase(db, { config, target: library });
      const ratingOf = file =>
        _.get(db.prepare('SELECT rating FROM songs WHERE path = ?').get(file), 'rating', 'gone');
      const compRating = ratingOf(comp);
      const groups = planOf([album, comp]);
      expect(groups.map(({ keep, unrate }) => [keep, unrate])).to.deep.equal([[album, [comp]]]);
      beginJournal({
        run: { id: 'r1', command: 'check', args: ['check'], startedAt: new Date() },
        config,
        db
      });
      const result = await applyDuplicates({ db, config, groups, runId: 'r1', beet });
      endJournal();
      expect(result.failed).to.be.empty;
      expect(result.unrated).to.deep.equal([{ file: comp, reason: groups[0].reasons[comp] }]);
      expect(result.excluded).to.be.empty;
      // the newer rating (255, the compilation copy) is the album copy's now; the compilation copy
      // stays in the library and its file, without a rating
      expect(NodeId3.read(abs(album)).raw.POPM.rating).to.equal(255);
      expect(NodeId3.read(abs(comp)).raw.POPM).to.be.undefined;
      expect(ratingOf(album)).to.equal(compRating);
      expect(ratingOf(comp)).to.be.null;
      expect([...excludedPaths(db)]).to.be.empty;
      expect(beetCalls).to.be.empty;
      beginJournal({
        run: { id: 'r2', command: 'undo', args: ['undo'], startedAt: new Date(Date.now() + 1000) },
        config,
        db
      });
      await applyUndo({ db, config, plan: undoPlan('r1'), beet });
      endJournal();
      expect(NodeId3.read(abs(comp)).raw.POPM.rating).to.equal(255);
      expect(ratingOf(comp)).to.equal(compRating);
    });

    it('should not remove a copy when the merge into the kept copy fails', async () => {
      const result = await applyDuplicates({
        db,
        config,
        groups: plan(),
        runId: 'r1',
        beet,
        write: () => new Error('read-only')
      });
      expect(result.failed).to.deep.equal([{ file: kept, error: 'read-only' }]);
      expect(fs.existsSync(abs(copy))).to.be.true;
      expect(beetCalls).to.be.empty;
    });

    it('should clear the match of a live copy and reject its track for it', async () => {
      const live = 'Rated/G/Artists/A/live/2005 - Live/01 - Song.mp3';
      fs.mkdirSync(path.dirname(abs(live)), { recursive: true });
      fs.renameSync(abs(copy), abs(live));
      await updateDatabase(db, { config, target: library });
      const groups = planOf([kept, live]);
      expect(groups[0].clear).to.deep.equal([live]);
      const result = await applyDuplicates({ db, config, groups, runId: 'r1', beet });
      expect(result.cleared).to.deep.equal([live]);
      expect(custom(live, 'sp_track_id')).to.be.undefined;
      const songId = db.prepare('SELECT id FROM songs WHERE path = ?').get(live).id;
      expect(
        JSON.parse(
          db.prepare('SELECT rejected FROM spotify_matches WHERE song_id = ?').get(songId).rejected
        )
      ).to.deep.equal(['track1']);
      expect(fs.existsSync(abs(live))).to.be.true;
    });

    it('should reject the matched track of a live copy without a Spotify id tag', async () => {
      const live = 'Rated/G/Artists/A/live/2005 - Live/01 - Song.mp3';
      fs.mkdirSync(path.dirname(abs(live)), { recursive: true });
      fs.renameSync(abs(copy), abs(live));
      setTags(
        live,
        raw => ({
          ...raw,
          TXXX: _.reject([].concat(raw.TXXX || []), ({ description }) => /^sp_/.test(description))
        }),
        new Date(2020, 0, 1)
      );
      await updateDatabase(db, { config, target: library });
      const songId = db.prepare('SELECT id FROM songs WHERE path = ?').get(live).id;
      db.prepare(
        `INSERT INTO spotify_matches (song_id, status, track_id, source) VALUES (?, 'match', 'studio', 'isrc')`
      ).run(songId);
      const groups = planOf([kept, live]);
      expect(groups[0].clear).to.deep.equal([live]);
      const result = await applyDuplicates({ db, config, groups, runId: 'r1', beet });
      expect(result.cleared).to.deep.equal([live]);
      const row = db
        .prepare('SELECT status, track_id, rejected FROM spotify_matches WHERE song_id = ?')
        .get(songId);
      expect(row).to.deep.include({ status: 'rejected', track_id: null });
      expect(JSON.parse(row.rejected)).to.deep.equal(['studio']);
      // rejected now and linked to nothing, the next plan has nothing left to do for it
      expect(planOf([kept, live])).to.be.empty;
    });

    it('should be undone: the copy moved back and imported into beets as is', async () => {
      beginJournal({
        run: { id: 'r1', command: 'check', args: ['check'], startedAt: new Date() },
        config,
        db
      });
      await applyDuplicates({ db, config, groups: plan(), runId: 'r1', beet });
      endJournal();
      expect(findHistoryRun(listHistory(db), 'r1')).to.include({ moves: 1 });
      const undo = undoPlan('r1');
      expect(undo.moves.map(({ file, status }) => [file, status])).to.deep.equal([
        [abs(copy), 'restore']
      ]);
      beetCalls = [];
      beginJournal({
        run: { id: 'r2', command: 'undo', args: ['undo'], startedAt: new Date(Date.now() + 1000) },
        config,
        db
      });
      const result = await applyUndo({ db, config, plan: undo, beet });
      endJournal();
      expect(result.moves.failed).to.be.empty;
      expect(fs.existsSync(abs(copy))).to.be.true;
      expect(beetCalls).to.deep.equal([
        ['-p', 'types', 'import', '-q', '-s', '-A', '-C', '-M', '-I', abs(copy)]
      ]);
      expect(custom(kept, 'Context')).to.equal('Run');
      expect(
        db
          .prepare('SELECT path FROM songs ORDER BY path')
          .all()
          .map(row => row.path)
      ).to.deep.equal([copy, kept]);
      // the undo is recorded too, undoing it moves the copy to the trash again
      expect([...excludedTracks(db)]).to.be.empty;
      const redo = undoPlan('r2');
      expect(redo.moves.map(({ action, status }) => [action, status])).to.deep.equal([
        ['restore', 'restore']
      ]);
    });

    it('should leave a move alone when a file is back at its old path', async () => {
      beginJournal({
        run: { id: 'r1', command: 'check', args: ['check'], startedAt: new Date() },
        config,
        db
      });
      await applyDuplicates({ db, config, groups: plan(), runId: 'r1', beet });
      endJournal();
      fs.copyFileSync(abs(kept), abs(copy));
      expect(_.map(undoPlan('r1').moves, 'status')).to.deep.equal(['changed']);
    });
  });
});
