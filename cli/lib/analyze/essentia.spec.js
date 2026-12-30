const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter, PassThrough } = require('stream');
const NodeId3 = require('node-id3');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const {
  analysisWrites,
  keyName,
  parseStyleScores,
  pickStyles,
  restyledSongs,
  runAnalysis,
  songsMissingParts,
  songsToAnalyze,
  styleSettings
} = require('./essentia.js');

const result = (file, extra = {}) => ({
  file,
  bpm: 98.6,
  key: 'Bb',
  scale: 'minor',
  danceability: 1.182,
  moods: { happy: 0.802, sad: 0.385, relaxed: 0.414, aggressive: 0.028, party: 0.279 },
  ...extra
});

// the script's styles: the best 5 [name, score] pairs
const styles = [
  ['Alternative Rock', 0.338],
  ['Indie Rock', 0.258],
  ['Brit Pop', 0.229],
  ['Pop Rock', 0.2],
  ['Soft Rock', 0.062]
];

// the script's moodthemes: every label, best first (6 here, 56 from the classifier)
const moodthemes = [
  ['love', 0.10372],
  ['energetic', 0.0951],
  ['melodic', 0.081],
  ['dark', 0.0532],
  ['film', 0.04],
  ['christmas', 0.00041]
];

describe('Essentia analysis', () => {
  it('should write keys with sharps, minor with m', () => {
    expect(keyName('Bb', 'minor')).to.equal('A#m');
    expect(keyName('G', 'major')).to.equal('G');
    expect(keyName('', 'major')).to.equal(null);
  });

  it('should fill tempo and key only where empty, and the rest into es_ fields', () => {
    const now = new Date('2026-11-03T10:00:00Z');
    const empty = analysisWrites(result('a.mp3'), { now });
    expect(empty.standard).to.deep.equal({ TBPM: '99', TKEY: 'A#m' });
    expect(empty.custom).to.deep.equal([
      { name: 'es_danceability', value: '1.18' },
      { name: 'es_mood_happy', value: '0.80' },
      { name: 'es_mood_sad', value: '0.39' },
      { name: 'es_mood_relaxed', value: '0.41' },
      { name: 'es_mood_aggressive', value: '0.03' },
      { name: 'es_mood_party', value: '0.28' },
      { name: 'es_analyzed_at', value: '2026-11-03' }
    ]);
    // ReccoBeats' tempo and key stay
    const filled = analysisWrites(result('a.mp3'), { current: { TBPM: '165', TKEY: 'C#' } });
    expect(filled.standard).to.deep.equal({});
    const some = analysisWrites(result('a.mp3'), { fields: ['mood_party'] });
    expect(some.custom.map(({ name }) => name)).to.deep.equal(['es_mood_party', 'es_analyzed_at']);
  });

  it('should pick at most max styles, each over min and the relative share of the best', () => {
    // the defaults: over 0.12 and half of 0.338, at most 3
    expect(pickStyles(styles)).to.deep.equal(['Alternative Rock', 'Indie Rock', 'Brit Pop']);
    expect(pickStyles(styles, { min: 0.12, relative: 0.7, max: 3 })).to.deep.equal([
      'Alternative Rock',
      'Indie Rock'
    ]);
    expect(pickStyles(styles, { min: 0.3, relative: 0, max: 5 })).to.deep.equal([
      'Alternative Rock'
    ]);
    expect(pickStyles(styles, { min: 0.1, relative: 0, max: 5 })).to.have.length(4);
    // no score is sure enough, or no scores
    expect(pickStyles([['Grime', 0.08]])).to.deep.equal([]);
    expect(pickStyles([])).to.deep.equal([]);
    // analyze.styles overrides some of the defaults
    const ignore = ['Horrorcore', 'Britcore', 'Grime', 'Speedcore'];
    expect(styleSettings({ analyze: { styles: { max: 2 } } })).to.deep.equal({
      min: 0.12,
      relative: 0.5,
      max: 2,
      ignore
    });
    expect(styleSettings({})).to.deep.equal({ min: 0.12, relative: 0.5, max: 3, ignore });
    expect(styleSettings({ analyze: { styles: { ignore: [] } } }).ignore).to.deep.equal([]);
  });

  it('should never pick an ignored style, in any case, the next best taking its place', () => {
    const settings = { min: 0.12, relative: 0.5, max: 3, ignore: ['alternative rock'] };
    // without Alternative Rock the best is 0.258: Pop Rock (0.2) is over half of it
    expect(pickStyles(styles, settings)).to.deep.equal(['Indie Rock', 'Brit Pop', 'Pop Rock']);
    expect(
      pickStyles([
        ['Grime', 0.5],
        ['Dubstep', 0.3]
      ])
    ).to.deep.equal(['Dubstep']);
    expect(
      pickStyles([
        ['Horrorcore', 0.5],
        ['Boom Bap', 0.1]
      ])
    ).to.deep.equal([]);
  });

  it('should keep the current decision for a rounded score within rounding of the cut', () => {
    // half of 0.26 is 0.13: Electro at 0.13 may have been under it before rounding
    const rounded = [
      ['Big Beat', 0.26],
      ['Breakbeat', 0.15],
      ['Electro', 0.13],
      ['Industrial', 0.12]
    ];
    expect(pickStyles(rounded)).to.deep.equal(['Big Beat', 'Breakbeat', 'Electro']);
    expect(
      pickStyles(rounded, undefined, { kept: new Set(['Big Beat', 'Breakbeat']) })
    ).to.deep.equal(['Big Beat', 'Breakbeat']);
    expect(
      pickStyles(rounded, undefined, { kept: new Set(['Big Beat', 'Breakbeat', 'Electro']) })
    ).to.deep.equal(['Big Beat', 'Breakbeat', 'Electro']);
    // at min: 0.12 kept out stays out, kept in stays in
    expect(pickStyles([['Big Beat', 0.12]], undefined, { kept: new Set() })).to.deep.equal([]);
    expect(
      pickStyles([['Big Beat', 0.12]], undefined, { kept: new Set(['Big Beat']) })
    ).to.deep.equal(['Big Beat']);
    // clear of the cut, the score decides
    expect(pickStyles(rounded, undefined, { kept: new Set(['Industrial']) })).to.deep.equal([
      'Big Beat',
      'Breakbeat'
    ]);
  });

  it('should read es_style_scores back, best first, leaving out what does not parse', () => {
    expect(parseStyleScores('Ambient=0.43; Drum n Bass=0.36; RnB/Swing=0.5')).to.deep.equal([
      ['RnB/Swing', 0.5],
      ['Ambient', 0.43],
      ['Drum n Bass', 0.36]
    ]);
    expect(parseStyleScores('broken; =0.2; Name=x; ')).to.deep.equal([]);
    expect(parseStyleScores(null)).to.deep.equal([]);
  });

  it('should list the songs whose styles change with the settings, and none with the same ones', () => {
    const db = openDatabase(':memory:');
    const song = db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    song.run(1, 'b.mp3');
    song.run(2, 'a.mp3');
    song.run(3, 'c.mp3');
    tag.run(1, 'TXXX.es_style_scores', 'Grime=0.30; Dubstep=0.25; House=0.10');
    tag.run(1, 'TXXX.es_styles', 'Grime');
    tag.run(1, 'TXXX.es_styles', 'Dubstep');
    tag.run(2, 'TXXX.es_style_scores', 'Horrorcore=0.20; Boom Bap=0.09');
    tag.run(2, 'TXXX.es_styles', 'Horrorcore');
    tag.run(3, 'TXXX.es_style_scores', 'House=0.40; Techno=0.20');
    tag.run(3, 'TXXX.es_styles', 'House');
    tag.run(3, 'TXXX.es_styles', 'Techno');
    expect(restyledSongs(db, styleSettings({}))).to.deep.equal([
      { path: 'a.mp3', styles: [], before: ['Horrorcore'] },
      { path: 'b.mp3', styles: ['Dubstep'], before: ['Grime', 'Dubstep'] }
    ]);
    expect(restyledSongs(db, { ...styleSettings({}), ignore: [] })).to.deep.equal([]);
    db.close();
  });

  it('should write the chosen styles and their scores, and leave fields a styles only result lacks', () => {
    const now = new Date('2026-11-28T10:00:00Z');
    const full = analysisWrites(result('a.mp3', { styles }), { now });
    expect(full.custom).to.deep.include({
      name: 'es_styles',
      value: 'Alternative Rock,Indie Rock,Brit Pop'
    });
    expect(full.custom).to.deep.include({
      name: 'es_style_scores',
      value: 'Alternative Rock=0.34; Indie Rock=0.26; Brit Pop=0.23; Pop Rock=0.20; Soft Rock=0.06'
    });
    // a styles only analysis: no tempo, key, danceability or moods to write
    const only = analysisWrites({ file: 'a.mp3', styles }, { now });
    expect(only.standard).to.deep.equal({});
    expect(only.custom.map(({ name }) => name)).to.deep.equal([
      'es_styles',
      'es_style_scores',
      'es_analyzed_at'
    ]);
    // none sure enough: es_styles is emptied, so a refresh clears the old ones
    const none = analysisWrites({ file: 'a.mp3', styles: [['Grime', 0.08]] }, { now });
    expect(none.custom[0]).to.deep.equal({ name: 'es_styles', value: '' });
    // the settings reach the pick, and a result without styles writes neither field
    const two = analysisWrites(
      { file: 'a.mp3', styles },
      { styles: { min: 0, relative: 0, max: 2 } }
    );
    expect(two.custom[0].value).to.equal('Alternative Rock,Indie Rock');
    const without = analysisWrites(result('a.mp3'), { now });
    expect(_.map(without.custom, 'name')).to.not.include('es_styles');
  });

  it('should write the 5 best moodthemes, unfiltered, and every score to 4 places', () => {
    const full = analysisWrites(result('a.mp3', { moodthemes }));
    expect(full.custom).to.deep.include({
      name: 'es_moodthemes',
      value: 'love,energetic,melodic,dark,film'
    });
    expect(full.custom).to.deep.include({
      name: 'es_moodtheme_scores',
      value:
        'love=0.1037; energetic=0.0951; melodic=0.0810; dark=0.0532; film=0.0400; christmas=0.0004'
    });
    expect(
      parseStyleScores(_.find(full.custom, { name: 'es_moodtheme_scores' }).value)
    ).to.have.length(6);
    // a moodthemes only analysis, and fields without moodthemes: neither field
    const only = analysisWrites({ file: 'a.mp3', moodthemes });
    expect(_.map(only.custom, 'name')).to.deep.equal([
      'es_moodthemes',
      'es_moodtheme_scores',
      'es_analyzed_at'
    ]);
    const without = analysisWrites(result('a.mp3', { moodthemes }), { fields: ['styles'] });
    expect(_.map(without.custom, 'name')).to.not.include('es_moodthemes');
  });

  it('should pick the analysed songs missing styles or moodthemes, with the parts they miss', () => {
    const db = openDatabase(':memory:');
    ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3', 'e.mp3'].forEach((p, i) =>
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(i + 1, p)
    );
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    // a: not analysed; b: analysed before both; c: with styles; d: with moodthemes; e: with both
    [2, 3, 4, 5].forEach(id => tag.run(id, 'TXXX.es_analyzed_at', '2026-11-01'));
    [3, 5].forEach(id => tag.run(id, 'TXXX.es_style_scores', 'Ambient=0.43'));
    [4, 5].forEach(id => tag.run(id, 'TXXX.es_moodtheme_scores', 'dark=0.0532'));
    expect(songsMissingParts(db)).to.deep.equal([
      { path: 'b.mp3', parts: ['styles', 'moodthemes'] },
      { path: 'c.mp3', parts: ['moodthemes'] },
      { path: 'd.mp3', parts: ['styles'] }
    ]);
    expect(songsMissingParts(db, { limit: 1 })).to.deep.equal([
      { path: 'b.mp3', parts: ['styles', 'moodthemes'] }
    ]);
    // only the parts in analyze.fields
    expect(songsMissingParts(db, { fields: ['styles', 'mood_happy'] })).to.deep.equal([
      { path: 'b.mp3', parts: ['styles'] },
      { path: 'd.mp3', parts: ['styles'] }
    ]);
    expect(songsMissingParts(db, { fields: ['mood_happy'] })).to.deep.equal([]);
    expect(songsToAnalyze(db)).to.deep.equal(['a.mp3']);
    db.close();
  });

  it('should pick the songs not analysed yet, all with refresh, the first N with a limit', () => {
    const db = openDatabase(':memory:');
    ['a.mp3', 'b.mp3', 'c.mp3'].forEach((p, i) =>
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(i + 1, p)
    );
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (2, 'TXXX.es_analyzed_at', '2026-11-01')"
    ).run();
    expect(songsToAnalyze(db)).to.deep.equal(['a.mp3', 'c.mp3']);
    expect(songsToAnalyze(db, { refresh: true })).to.deep.equal(['a.mp3', 'b.mp3', 'c.mp3']);
    expect(songsToAnalyze(db, { limit: 1 })).to.deep.equal(['a.mp3']);
    db.close();
  });

  it('should share the files among the workers, one at a time each, and report every result', async () => {
    const spawned = [];
    // a worker answers each file it is given with its result line
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      let buffer = '';
      child.stdin.on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(file => child.stdout.write(`${JSON.stringify(result(file))}\n`));
      });
      child.stdin.on('finish', () => {
        child.stdout.end();
        child.stderr.end();
        setImmediate(() => child.emit('close', 0));
      });
      spawned.push(child);
      return child;
    };
    const results = [];
    const files = ['1.mp3', '2.mp3', '3.mp3', '4.mp3', '5.mp3'];
    // a file with parts goes to the script as path<TAB>parts
    const lines = [];
    const recording = () => {
      const child = spawnProcess();
      child.stdin.on('data', chunk => lines.push(...String(chunk).split('\n').filter(Boolean)));
      return child;
    };
    await runAnalysis({
      files: ['x.mp3', { file: 'y.mp3', parts: ['styles'] }],
      workers: 1,
      spawnProcess: recording,
      onResult: () => {}
    }).done;
    expect(lines).to.deep.equal(['x.mp3', 'y.mp3\tstyles']);
    spawned.length = 0;
    const { done } = runAnalysis({
      files,
      workers: 2,
      spawnProcess,
      onResult: r => results.push(r.file)
    });
    await done;
    expect(spawned).to.have.length(2);
    expect(results.sort()).to.deep.equal(files);
    // never more workers than files
    const one = runAnalysis({ files: ['x.mp3'], workers: 4, spawnProcess, onResult: () => {} });
    await one.done;
    expect(spawned).to.have.length(3);

    // finish: the worker ends after the file it has, and active counts the workers still running; this
    // worker answers on the next turn, as a real one does
    const slowSpawn = () => {
      const child = spawnProcess();
      const { write } = child.stdout;
      child.stdout.write = (...args) => setImmediate(() => write.apply(child.stdout, args));
      return child;
    };
    const finished = [];
    const run = runAnalysis({
      files,
      workers: 1,
      spawnProcess: slowSpawn,
      onResult: r => {
        finished.push(r.file);
        run.finish();
      }
    });
    expect(run.active()).to.equal(1);
    await run.done;
    expect(finished).to.deep.equal(['1.mp3']);
    expect(run.active()).to.equal(0);
  });

  it('should stop a worker that holds a file too long, count the file as a crash and go on', async () => {
    const spawned = [];
    // the worker loads its models, then never answers hang.mp3
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.killed = null;
      child.kill = signal => {
        child.killed = signal;
        setImmediate(() => child.emit('close', null, signal));
      };
      child.stdout.write(`${JSON.stringify({ ready: true })}\n`);
      child.stdin.on('data', chunk =>
        String(chunk)
          .split('\n')
          .filter(file => file && file !== 'hang.mp3')
          .forEach(file => child.stdout.write(`${JSON.stringify(result(file))}\n`))
      );
      child.stdin.on('finish', () => setImmediate(() => child.emit('close', 0)));
      spawned.push(child);
      return child;
    };
    const results = [];
    await runAnalysis({
      files: ['hang.mp3', 'ok.mp3'],
      workers: 1,
      spawnProcess,
      fileTimeoutMs: 30,
      onResult: r => results.push(r)
    }).done;
    expect(spawned[0].killed).to.equal('SIGKILL');
    expect(results[0]).to.deep.include({ file: 'hang.mp3', crashed: true });
    expect(results[0].error).to.match(/took over 0 minutes on it and was stopped/);
    // a new worker takes the rest
    expect(spawned).to.have.length(2);
    expect(results[1].file).to.equal('ok.mp3');
  });

  describe('analyze', () => {
    const { func: analyze } = require('../commands/analyze.js');
    let root;
    let config;

    beforeEach(async () => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-analyze-'));
      const library = path.join(root, 'music');
      fs.mkdirSync(library);
      ['a.mp3', 'b.mp3'].forEach(name =>
        fs.copyFileSync(
          path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'),
          path.join(library, name)
        )
      );
      NodeId3.update({ TBPM: '120' }, path.join(library, 'b.mp3'));
      config = {
        mpd: { baseDirectory: library },
        db: { path: path.join(root, 'musicman.sqlite'), backupDirectory: path.join(root, 'b') },
        library: {
          tags: [
            { name: 'bpm', id: 'TBPM' },
            { name: 'key', id: 'TKEY' },
            { name: 'es_mood_happy', id: 'TXXX.es_mood_happy' },
            { name: 'es_styles', id: 'TXXX.es_styles', multi: true },
            { name: 'es_style_scores', id: 'TXXX.es_style_scores' },
            { name: 'es_moodthemes', id: 'TXXX.es_moodthemes', multi: true },
            { name: 'es_moodtheme_scores', id: 'TXXX.es_moodtheme_scores' },
            { name: 'es_analyzed_at', id: 'TXXX.es_analyzed_at' }
          ]
        },
        tags: [],
        analyze: { workers: 2 }
      };
      const db = require('../db/index.js').openLibrary(config);
      await require('../db/update.js').updateDatabase(db, { config, target: library });
      db.close();
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    // the analysis without Essentia: each file's result (only the styles for a styles only file), b.mp3
    // failing when told to; sent lists what each run was given
    let sent = [];
    const fakeRun =
      ({ fail = null, withStyles = true } = {}) =>
      ({ files, onResult }) => {
        sent = files;
        files.forEach(entry => {
          const file = _.isString(entry) ? entry : entry.file;
          const only = !_.isString(entry);
          if (file.endsWith(fail)) {
            onResult({ file, error: 'cannot decode' });
          } else if (only) {
            onResult({
              file,
              ...(entry.parts.includes('styles') ? { styles } : {}),
              ...(entry.parts.includes('moodthemes') ? { moodthemes } : {})
            });
          } else {
            onResult(result(file, withStyles ? { styles, moodthemes } : {}));
          }
        });
        return { done: Promise.resolve() };
      };

    it('should write the analysis to the files and the database, and skip analysed songs next time', async () => {
      const told = await analyze({
        options: { switches: {} },
        config,
        run: fakeRun(),
        confirm: async () => false
      });
      expect(told.analyze).to.include({ songs: 2, written: 0 });
      const res = await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() });
      expect(res.analyze).to.include({ songs: 2, written: 2 });
      const tags = name => NodeId3.read(path.join(config.mpd.baseDirectory, name)).raw;
      expect(tags('a.mp3')).to.include({ TBPM: '99', TKEY: 'A#m' });
      // b.mp3 had a tempo, which stays
      expect(tags('b.mp3').TBPM).to.equal('120');
      const custom = Object.fromEntries(
        [].concat(tags('a.mp3').TXXX).map(t => [t.description, t.value])
      );
      expect(custom).to.include({ es_mood_happy: '0.80', es_mood_party: '0.28' });
      const db = openDatabase(config.db.path);
      expect(
        db
          .prepare("SELECT COUNT(*) AS n FROM song_tags WHERE frame_id = 'TXXX.es_analyzed_at'")
          .get().n
      ).to.equal(2);
      db.close();
      expect(
        (await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() })).analyze
      ).to.include({
        songs: 0
      });
    });

    it('should give songs analysed before styles and moodthemes those alone, and count them in --limit', async () => {
      // analysed before styles were a field: no es_style_scores
      await analyze({
        options: { switches: { yes: true } },
        config,
        run: fakeRun({ withStyles: false })
      });
      const dry = await analyze({
        options: { switches: { dryRun: true } },
        config,
        run: fakeRun()
      });
      expect(dry.analyze).to.include({ songs: 2, written: 0 });
      // --limit 1 takes one of them
      const one = await analyze({
        options: { switches: { yes: true, limit: '1' } },
        config,
        run: fakeRun()
      });
      expect(one.analyze).to.include({ songs: 1, written: 1 });
      expect(sent).to.deep.equal([
        { file: path.join(config.mpd.baseDirectory, 'a.mp3'), parts: ['styles', 'moodthemes'] }
      ]);
      const custom = name =>
        Object.fromEntries(
          []
            .concat(NodeId3.read(path.join(config.mpd.baseDirectory, name)).raw.TXXX)
            .map(t => [t.description, t.value])
        );
      expect(custom('a.mp3')).to.include({
        es_styles: 'Alternative Rock,Indie Rock,Brit Pop',
        es_moodthemes: 'love,energetic,melodic,dark,film',
        es_mood_happy: '0.80'
      });
      // the rest, then nothing; without styles in analyze.fields they are not asked for
      await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() });
      expect(
        (await analyze({ options: { switches: { dryRun: true } }, config, run: fakeRun() })).analyze
      ).to.include({ songs: 0 });
      const db = openDatabase(config.db.path);
      db.prepare(
        "DELETE FROM song_tags WHERE frame_id IN ('TXXX.es_style_scores', 'TXXX.es_moodtheme_scores')"
      ).run();
      db.close();
      const moodsOnly = { ...config, analyze: { workers: 2, fields: ['mood_happy'] } };
      expect(
        (
          await analyze({
            options: { switches: { dryRun: true } },
            config: moodsOnly,
            run: fakeRun()
          })
        ).analyze
      ).to.include({ songs: 0 });
    });

    describe('--suggest-moods', () => {
      it('should write a suggestion learnt from the moods given, never the mood itself', async () => {
        await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() });
        const moodConfig = {
          ...config,
          tags: [
            { name: 'mood', id: 'TXXX.Mood', multi: true },
            { name: 'es_mood_suggested', id: 'TXXX.es_mood_suggested', multi: true }
          ],
          library: {
            ...config.library,
            tags: [
              ...config.library.tags,
              { name: 'es_mood_suggested', id: 'TXXX.es_mood_suggested' }
            ]
          },
          analyze: { workers: 2, moods: { neighbours: 1, minSongs: 1, minVotes: 0.5 } }
        };
        // the test files have moods given by hand (Gloomy among them), which the suggestions learn from
        const custom = name =>
          Object.fromEntries(
            []
              .concat(NodeId3.read(path.join(config.mpd.baseDirectory, name)).raw.TXXX || [])
              .map(t => [t.description, t.value])
          );
        const files = fs
          .readdirSync(config.mpd.baseDirectory)
          .filter(name => name.endsWith('.mp3'));
        const moodsBefore = files.map(name => custom(name).Mood);
        const dry = await analyze({
          options: { switches: { suggestMoods: true, dryRun: true } },
          config: moodConfig
        });
        expect(dry.analyze).to.include({ written: 0, dryRun: true });
        expect(dry.analyze.songs).to.be.above(0);
        files.forEach(name => expect(custom(name)).to.not.have.property('es_mood_suggested'));
        const done = await analyze({
          options: { switches: { suggestMoods: true, yes: true } },
          config: moodConfig
        });
        expect(done.analyze.written).to.equal(dry.analyze.songs);
        expect(done.analyze.changes).to.deep.equal(dry.analyze.changes);
        const suggested = files.map(name => custom(name).es_mood_suggested).filter(Boolean);
        expect(suggested).to.have.length(done.analyze.written);
        // the moods given by hand stay as they were
        expect(files.map(name => custom(name).Mood)).to.deep.equal(moodsBefore);
        // nothing left to change
        expect(
          (
            await analyze({
              options: { switches: { suggestMoods: true, yes: true } },
              config: moodConfig
            })
          ).analyze
        ).to.include({ songs: 0 });
      });

      it('should take only --dry-run and --yes', async () => {
        for (const switches of [{ limit: '5' }, { refresh: true }, { restyle: true }]) {
          let error = null;
          await analyze({
            options: { switches: { suggestMoods: true, ...switches } },
            config
          }).catch(err => {
            error = err;
          });
          expect(error, JSON.stringify(switches)).to.be.an('error');
        }
      });
    });

    describe('--restyle', () => {
      const custom = name =>
        Object.fromEntries(
          []
            .concat(NodeId3.read(path.join(config.mpd.baseDirectory, name)).raw.TXXX)
            .map(t => [t.description, t.value])
        );

      it('should pick the styles again from the scores and write the songs that change', async () => {
        await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() });
        const same = await analyze({ options: { switches: { restyle: true, yes: true } }, config });
        expect(same.analyze).to.include({ restyle: true, songs: 0, written: 0 });
        const ignoring = {
          ...config,
          analyze: { workers: 2, styles: { ignore: ['Indie Rock'] } }
        };
        const dry = await analyze({
          options: { switches: { restyle: true, dryRun: true } },
          config: ignoring
        });
        expect(dry.analyze).to.deep.include({
          songs: 2,
          written: 0,
          dryRun: true,
          changes: ['+Pop Rock 2', '-Indie Rock 2']
        });
        expect(custom('a.mp3').es_styles).to.equal('Alternative Rock,Indie Rock,Brit Pop');
        const told = await analyze({
          options: { switches: { restyle: true } },
          config: ignoring,
          confirm: async () => false
        });
        expect(told.analyze).to.include({ songs: 2, written: 0 });
        const done = await analyze({
          options: { switches: { restyle: true, yes: true } },
          config: ignoring
        });
        expect(done.analyze).to.include({ songs: 2, written: 2 });
        expect(custom('a.mp3').es_styles).to.equal('Alternative Rock,Brit Pop,Pop Rock');
        // the database has the new styles (one row a style, or the comma list), so nothing is left
        const db = openDatabase(config.db.path);
        const stored = db
          .prepare(
            `SELECT t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
             WHERE s.path = 'b.mp3' AND t.frame_id = 'TXXX.es_styles'`
          )
          .all();
        db.close();
        expect(_.sortBy(_.flatMap(stored, ({ value }) => value.split(',')))).to.deep.equal([
          'Alternative Rock',
          'Brit Pop',
          'Pop Rock'
        ]);
        expect(
          (await analyze({ options: { switches: { restyle: true, yes: true } }, config: ignoring }))
            .analyze
        ).to.include({ songs: 0 });
      });

      it('should take only --dry-run and --yes', async () => {
        for (const switches of [{ limit: '5' }, { refresh: true }, { idle: true }]) {
          let error = null;
          await analyze({
            options: { switches: { restyle: true, ...switches } },
            config,
            check: () => ({ ready: true })
          }).catch(err => {
            error = err;
          });
          expect(error, JSON.stringify(switches)).to.be.an('error');
        }
      });
    });

    describe('--idle', () => {
      // a run whose files arrive when told: release() reports them all, finish is recorded
      const heldRun = () => {
        const calls = { finish: 0, workers: null };
        let release;
        const run = ({ files, workers, onResult }) => {
          calls.workers = workers;
          return {
            done: new Promise(resolve => {
              release = () => {
                files.forEach(file => onResult(result(file)));
                resolve();
              };
            }),
            finish: () => {
              calls.finish += 1;
            },
            active: () => workers
          };
        };
        return { run, calls, release: () => release() };
      };
      const ready = () => ({ ready: true, reason: '2 songs to analyse' });
      const lock = () => () => {};

      it('should do nothing when not idle, and say why', async () => {
        const res = await analyze({
          options: { switches: { idle: true } },
          config,
          check: () => ({ ready: false, reason: 'on battery' }),
          run: () => expect.fail('should not analyse'),
          lock: () => expect.fail('should not take the lock')
        });
        expect(res.analyze).to.deep.equal({ songs: 0, written: 0, idle: 'on battery' });
      });

      it('should analyse with analyze.idle.workers without asking, and finish when the watch stops it', async () => {
        const held = heldRun();
        let stop;
        let unwatched = false;
        const pending = analyze({
          options: { switches: { idle: true } },
          config: { ...config, analyze: { workers: 4, idle: { workers: 1 } } },
          check: ready,
          lock,
          run: held.run,
          confirm: () => expect.fail('should not ask'),
          watch: ({ stop: stopRun, workers }) => {
            expect(workers()).to.equal(1);
            stop = stopRun;
            return () => {
              unwatched = true;
            };
          }
        });
        await new Promise(resolve => setImmediate(resolve));
        stop('on battery');
        expect(held.calls).to.deep.equal({ finish: 1, workers: 1 });
        held.release();
        const res = await pending;
        expect(res.analyze).to.include({ songs: 2, written: 2, stopped: 'on battery' });
        expect(unwatched).to.equal(true);
      });

      it('should leave a held lock alone in the background and refuse a manual run', async () => {
        const held = () => {
          const err = new Error('another musicman analyze is running (pid 7)');
          err.holder = 7;
          throw err;
        };
        const res = await analyze({
          options: { switches: { idle: true } },
          config,
          check: ready,
          lock: held
        });
        expect(res.analyze.idle).to.equal('another musicman analyze is running (pid 7)');
        await analyze({ options: { switches: { yes: true } }, config, lock: held }).then(
          () => expect.fail('should reject'),
          err =>
            expect(err.message).to.equal(
              'another musicman analyze is running (pid 7), the background one stops with: systemctl --user stop musicman-analyze'
            )
        );
        await analyze({ options: { switches: { idle: true, limit: '3' } }, config }).then(
          () => expect.fail('should reject'),
          err => expect(err.message).to.match(/--idle takes no other switches/)
        );
      });

      it('should release the lock after a run, and archive only a run that will analyse', async () => {
        let released = 0;
        await analyze({
          options: { switches: { yes: true } },
          config,
          run: fakeRun(),
          lock: () => () => {
            released += 1;
          }
        });
        expect(released).to.equal(1);
        const command = require('../commands/analyze.js');
        const quiet = { one: 0, five: 0, fifteen: 0.2 };
        const deps = { load: () => quiet, battery: () => false, holder: () => null };
        // every song was analysed above, but moods were never suggested
        expect(command.idleCheck(config, deps).reason).to.equal('mood suggestions are a day old');
        const { openLibrary } = require('../db/index.js');
        const { setMeta } = require('../db/database.js');
        const db = openLibrary(config);
        setMeta(db, 'analyze.moodsSuggestedAt', new Date().toISOString());
        db.close();
        expect(command.idleCheck(config, deps)).to.deep.equal({
          ready: false,
          reason: 'every song is analysed'
        });
        expect(command.idleCheck(config, { ...deps, battery: () => true }).ready).to.equal(false);
        expect(command.archive({ dryRun: true }, config)).to.equal(false);
        expect(command.archive({}, config)).to.equal(true);
      });
    });

    it('should list the files that fail and leave them for the next run, and refuse a bad limit', async () => {
      const res = await analyze({
        options: { switches: { yes: true } },
        config,
        run: fakeRun({ fail: 'b.mp3' })
      });
      expect(res.analyze.written).to.equal(1);
      expect(res.analyze.failed).to.deep.equal([
        { file: 'b.mp3', error: 'cannot decode', count: 1 }
      ]);
      const next = await analyze({
        options: { switches: { dryRun: true } },
        config,
        run: fakeRun()
      });
      expect(next.analyze).to.include({ songs: 1, dryRun: true });
      await analyze({ options: { switches: { limit: 'x' } }, config }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/--limit needs a positive number/)
      );
    });

    it('should leave out a song after 3 failures until its file changes, --refresh, or it works', async () => {
      const failing = () =>
        analyze({ options: { switches: { yes: true } }, config, run: fakeRun({ fail: 'b.mp3' }) });
      const dryRun = (switches = {}) =>
        analyze({ options: { switches: { dryRun: true, ...switches } }, config, run: fakeRun() });
      expect((await failing()).analyze.failed[0].count).to.equal(1);
      expect((await failing()).analyze.failed[0].count).to.equal(2);
      expect((await failing()).analyze.failed[0]).to.include({ count: 3, error: 'cannot decode' });
      // the fourth run leaves it out and says so
      expect((await dryRun()).analyze).to.include({ songs: 0, skipped: 1 });
      expect((await dryRun({ refresh: true })).analyze).to.include({ songs: 2, skipped: 0 });
      const db = openDatabase(config.db.path);
      const failures = () => db.prepare('SELECT count, error FROM analysis_failures').all();
      expect(failures()).to.deep.equal([{ count: 3, error: 'cannot decode' }]);
      // a changed file (db --update stores its new mtime) is tried again, its count starting over
      db.prepare("UPDATE songs SET mtime = mtime + 1 WHERE path = 'b.mp3'").run();
      expect((await dryRun()).analyze).to.include({ songs: 1, skipped: 0 });
      expect((await failing()).analyze.failed[0].count).to.equal(1);
      // an analysis that works forgets the failures
      expect(
        (await analyze({ options: { switches: { yes: true } }, config, run: fakeRun() })).analyze
      ).to.include({ written: 1 });
      expect(failures()).to.deep.equal([]);
      // the table follows the songs
      db.prepare("DELETE FROM songs WHERE path = 'b.mp3'").run();
      db.close();
    });
  });
});

describe('Essentia analysis workers', () => {
  // a worker that says it is ready (or not), answers each file, and dies on the ones named crash, with
  // code 139 and SIGSEGV as Essentia's decoder does
  const workerSpawn = ({ crash = [], ready = true, dieAtStart = false } = {}) => {
    const spawned = [];
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      let dead = false;
      const die = (code, signal) => {
        if (!dead) {
          dead = true;
          child.stdout.end();
          child.stderr.end();
          setImmediate(() => child.emit('close', code, signal));
        }
      };
      child.kill = signal => die(null, signal);
      if (ready) {
        child.stdout.write(`${JSON.stringify({ ready: true })}\n`);
      }
      if (dieAtStart) {
        setImmediate(() => die(1, null));
      }
      let buffer = '';
      child.stdin.on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(line => {
          const file = line.split('\t')[0];
          if (crash.includes(file)) {
            die(null, 'SIGSEGV');
          } else if (!dead && !dieAtStart) {
            child.stdout.write(`${JSON.stringify(result(file))}\n`);
          }
        });
      });
      child.stdin.on('finish', () => die(0, null));
      spawned.push(child);
      return child;
    };
    return { spawnProcess, spawned };
  };

  it('should report the file a worker crashes on, replace the worker, and analyse the rest', async () => {
    const { spawnProcess, spawned } = workerSpawn({ crash: ['2.mp3'] });
    const results = [];
    const logs = [];
    await runAnalysis({
      files: ['1.mp3', '2.mp3', '3.mp3', '4.mp3'],
      workers: 1,
      spawnProcess,
      onResult: r => results.push(r),
      onLog: line => logs.push(line)
    }).done;
    expect(_.map(results, 'file')).to.deep.equal(['1.mp3', '2.mp3', '3.mp3', '4.mp3']);
    expect(results[1]).to.deep.equal({
      file: '2.mp3',
      error: 'the analysis worker crashed on it (SIGSEGV)',
      crashed: true
    });
    expect(spawned).to.have.length(2);
    expect(logs.join('\n')).to.include('crashed on it (SIGSEGV): 2.mp3');
    // a crash on the last file reports it and starts nothing more
    const last = workerSpawn({ crash: ['y.mp3'] });
    const lastResults = [];
    await runAnalysis({
      files: ['x.mp3', { file: 'y.mp3', parts: ['styles'] }],
      workers: 1,
      spawnProcess: last.spawnProcess,
      onResult: r => lastResults.push(r)
    }).done;
    expect(_.map(lastResults, 'file')).to.deep.equal(['x.mp3', 'y.mp3']);
    expect(last.spawned).to.have.length(1);
  });

  it('should name the signal behind the exit code of uv, and give a plain exit code as it is', async () => {
    const exiting = code => {
      const { spawnProcess } = workerSpawn();
      return () => {
        const child = spawnProcess();
        child.stdin.removeAllListeners('data');
        child.stdin.once('data', () => {
          child.stdout.end();
          setImmediate(() => child.emit('close', code, null));
        });
        return child;
      };
    };
    const errorOf = async code => {
      const results = [];
      await runAnalysis({
        files: ['1.mp3'],
        workers: 1,
        spawnProcess: exiting(code),
        onResult: r => results.push(r)
      }).done;
      return results[0].error;
    };
    expect(await errorOf(139)).to.equal(
      'the analysis worker crashed on it (SIGSEGV, exit code 139)'
    );
    expect(await errorOf(134)).to.equal(
      'the analysis worker crashed on it (SIGABRT, exit code 134)'
    );
    expect(await errorOf(2)).to.equal('the analysis worker exited with code 2 on it');
  });

  it('should blame no file for a worker that dies before it is ready, or that is stopped', async () => {
    const early = workerSpawn({ ready: false, dieAtStart: true });
    const results = [];
    await runAnalysis({
      files: ['1.mp3', '2.mp3'],
      workers: 1,
      spawnProcess: early.spawnProcess,
      onResult: r => results.push(r)
    }).done;
    expect(results).to.deep.equal([]);
    expect(early.spawned).to.have.length(1);
    // stop: the files in progress are left for next time
    const slow = workerSpawn();
    const stopped = [];
    const run = runAnalysis({
      files: ['1.mp3', '2.mp3'],
      workers: 2,
      spawnProcess: () => {
        const child = slow.spawnProcess();
        child.stdin.removeAllListeners('data');
        return child;
      },
      onResult: r => stopped.push(r)
    });
    run.stop();
    await run.done;
    expect(stopped).to.deep.equal([]);
  });
});
