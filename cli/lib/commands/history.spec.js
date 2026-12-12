const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const { expect } = require('chai');

const { func: historyCommand } = require('./history.js');
const { getFilteredFiles } = require('./common.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { recordChanges, songIdentity } = require('../history/changes.js');
const { describeChange, putBackAssignment } = require('../history/songHistory.js');
const { rewriteTags } = require('../metadata/write.js');
const logger = require('../utils/logger.js');

describe('History Command', () => {
  let root;
  let config;
  let file;
  let output;
  let lines;
  const song = 'Rated/A/Song.mp3';
  const run = (switches = {}, target = file) =>
    historyCommand({
      target,
      options: { switches },
      config,
      write: text => {
        output += text;
      }
    });
  const fields = async () => (await getFilteredFiles({ options: {}, config }, [file]))[0][1];
  // entries for the song as it is now, or as it was at another path before it moved
  const record = (
    entries,
    { at = song, runId = 'run-1', now = new Date('2026-12-01T10:00:00Z') } = {}
  ) => {
    const db = openLibrary(config);
    try {
      const identity = songIdentity(db, { relativePath: song });
      recordChanges(db, { config, song: { ...identity, path: at }, entries, runId, now });
      return db.prepare('SELECT max(id) AS id FROM changes').get().id;
    } finally {
      db.close();
    }
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-history-'));
    const library = path.join(root, 'music');
    file = path.join(library, song);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'), file);
    rewriteTags(file, raw => ({
      ...raw,
      TIT1: 'Rock.Artists',
      TXXX: [{ description: 'Context', value: 'Run' }]
    }));
    config = {
      mpd: { baseDirectory: library },
      db: { path: path.join(root, 'musicman.sqlite'), backupDirectory: path.join(root, 'backups') },
      rating: { tag: 'POPM', max: 5 },
      library: {
        tags: [
          { id: 'TIT1', name: 'grouping' },
          { id: 'TXXX.Context', name: 'context', multi: true }
        ]
      },
      tags: []
    };
    const db = openLibrary(config);
    await updateDatabase(db, { config, target: library });
    db.close();
    output = '';
    lines = [];
    sinon.stub(logger, 'info').callsFake(line => lines.push(line));
    sinon.stub(logger, 'error').callsFake(line => lines.push(line));
  });

  afterEach(() => {
    sinon.restore();
    process.exitCode = 0;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('should list the changes of the song, also those made before it moved, oldest first', async () => {
    record([{ kind: 'set', field: 'grouping', value: 'Pop.Artists', previous: null }], {
      at: 'Unrated/_Singles/Song.mp3'
    });
    record([{ kind: 'add', field: 'context', value: 'Run' }], { runId: 'run-2' });
    const { changes } = await run();
    expect(_.map(changes, 'kind')).to.deep.equal(['set', 'add']);
    const shown = output.trim().split('\n');
    expect(shown).to.have.length(2);
    expect(shown[0]).to.include('grouping (none) -> Pop.Artists').and.include('run run-1');
    expect(shown[1]).to.include('context +Run').and.include('run run-2');
  });

  it('should say when nothing was recorded, and print json with --format', async () => {
    expect((await run()).changes).to.deep.equal([]);
    expect(lines).to.include(`No changes recorded for ${file}`);
    record([{ kind: 'set', field: 'grouping', value: 'Rock.Artists', previous: 'Pop.Artists' }]);
    await run({ format: 'json' });
    expect(JSON.parse(output)).to.have.length(1);
    expect(JSON.parse(output)[0]).to.include({ field: 'grouping', previous: 'Pop.Artists' });
  });

  describe('--since', () => {
    const since = (switches, { terms = [], targetGiven = false, find } = {}) =>
      historyCommand({
        target: file,
        options: { switches: { since: '2026-11-30', ...switches }, terms, targetGiven },
        config,
        find,
        write: text => {
          output += text;
        }
      });

    beforeEach(() => {
      record([{ kind: 'set', field: 'rating', value: '4', previous: '3' }]);
      record([{ kind: 'set', field: 'es_danceability', value: '0.5', previous: null }]);
      record([{ kind: 'add', field: 'context', value: 'Run' }], {
        now: new Date('2026-11-01T10:00:00Z')
      });
    });

    it('should list the changes of the period across the library, with the paths, filled-in fields left out', async () => {
      const { changes } = await since();
      expect(_.map(changes, 'field')).to.deep.equal(['rating']);
      expect(output).to.include('rating 3 -> 4').and.include(song);
      expect(lines).to.include('1 changes to 1 songs since 2026-11-30 00:00');
      // --field names the fields, filled-in ones too
      expect(_.map((await since({ field: ['es_danceability'] })).changes, 'field')).to.deep.equal([
        'es_danceability'
      ]);
      expect(_.map((await since({ since: '2026-10-01' })).changes, 'field')).to.deep.equal([
        'rating',
        'context'
      ]);
    });

    it('should keep the songs of a target and the filters, found by the search', async () => {
      const asked = [];
      const find = async args => {
        asked.push(args);
        return [];
      };
      const { changes } = await since({}, { terms: ['genre:Jazz'], find });
      expect(changes).to.deep.equal([]);
      expect(asked[0])
        .to.include({ target: undefined })
        .and.deep.include({ terms: ['genre:Jazz'] });
      const found = async () => [[file, {}]];
      expect((await since({}, { targetGiven: true, find: found })).changes).to.have.length(1);
    });

    it('should refuse a bad period, and filters or --field without --since', async () => {
      await since({ since: 'soon' }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.match(/--since takes a period/)
      );
      await run({ field: ['rating'] });
      expect(lines).to.include(
        'Filters and --field go with --since: musicman history --since 7d FILTER ...'
      );
      await since({ putBack: '1' });
      expect(_.last(lines)).to.match(/--put-back takes a change of one song/);
    });
  });

  it('should put back a value that was set, and an added value, writing the file and the database', async () => {
    const set = record([
      { kind: 'set', field: 'grouping', value: 'Rock.Artists', previous: 'Pop.Artists' }
    ]);
    const added = record([{ kind: 'add', field: 'context', value: 'Run' }]);
    expect((await run({ putBack: `${set}` })).putBack.assignments).to.deep.equal({
      grouping: 'Pop.Artists'
    });
    await run({ putBack: `${added}` });
    const now = await fields();
    expect(now.grouping).to.equal('Pop.Artists');
    expect(now.context || '').to.equal('');
    const db = openLibrary(config);
    try {
      expect(
        db
          .prepare("SELECT value FROM song_tags WHERE frame_id = 'TIT1'")
          .all()
          .map(row => row.value)
      ).to.deep.equal(['Pop.Artists']);
    } finally {
      db.close();
    }
  });

  it('should refuse a change of another song, a match decision, and a missing file', async () => {
    const db = openLibrary(config);
    recordChanges(db, {
      config,
      song: { hash: 'other', mbid: null, spotify: null, path: 'Other.mp3' },
      entries: [{ kind: 'set', field: 'grouping', value: 'X' }]
    });
    db.close();
    expect((await run({ putBack: '1' })).changes).to.equal(null);
    expect(lines.join('\n')).to.include('Change 1 is not one of this song');
    const match = record([{ kind: 'match', value: null }]);
    expect((await run({ putBack: `${match}` })).changes).to.equal(null);
    expect(lines.join('\n')).to.include('sync --review');
    expect((await run({}, path.join(root, 'gone.mp3'))).changes).to.equal(null);
    expect(process.exitCode).to.equal(1);
    expect((await fields()).grouping).to.equal('Rock.Artists');
  });

  describe('a change put back', () => {
    const change = fields => ({
      id: 7,
      kind: 'set',
      field: 'grouping',
      previous: null,
      value: 'A',
      ...fields
    });

    it('should give the assignment edit takes', () => {
      expect(putBackAssignment(change({ previous: 'B' }))).to.deep.equal({ grouping: 'B' });
      expect(putBackAssignment(change())).to.deep.equal({ grouping: '' });
      expect(putBackAssignment(change({ kind: 'add', field: 'context' }))).to.deep.equal({
        context: ['-A']
      });
      expect(putBackAssignment(change({ kind: 'remove', field: 'context' }))).to.deep.equal({
        context: ['+A']
      });
      expect(putBackAssignment(change({ field: 'rating', previous: '3.5' }))).to.deep.equal({
        rating: '3.5'
      });
    });

    it('should not clear a rating or change a match decision', () => {
      expect(() => putBackAssignment(change({ field: 'rating' }))).to.throw(
        /ratings are not cleared/
      );
      expect(() => putBackAssignment(change({ kind: 'match' }))).to.throw(/sync --review/);
    });

    it('should describe each kind', () => {
      expect(describeChange(change({ previous: 'B' }))).to.equal('grouping B -> A');
      expect(describeChange(change({ value: '' }))).to.equal('grouping (none) -> (none)');
      expect(describeChange(change({ kind: 'remove', field: 'context' }))).to.equal('context -A');
      expect(describeChange(change({ kind: 'match', value: '{"status":"accepted"}' }))).to.equal(
        'match accepted'
      );
      expect(describeChange(change({ kind: 'match', value: null }))).to.equal('match cleared');
    });
  });
});
