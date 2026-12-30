const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const { expect } = require('chai');

const { func: sortCommand } = require('./sort.js');
const { openLibrary, updateDatabase } = require('../db/index.js');
const { rewriteTags } = require('../metadata/write.js');
const logger = require('../utils/logger.js');

describe('Sort Command', () => {
  let root;
  let library;
  let config;
  let lines;
  const unsorted = 'Unrated/A/Song.mp3';
  const sorted = 'Rated/Rock/A/Song.mp3';
  const abs = file => path.join(library, file);
  const paths = () => {
    const db = openLibrary(config);
    try {
      return db
        .prepare('SELECT path FROM songs ORDER BY path')
        .all()
        .map(row => row.path);
    } finally {
      db.close();
    }
  };
  // a beet that does what beets would: moves the file by its rule and keeps it in its library
  const beet = sinon.stub().callsFake(async args => {
    fs.mkdirSync(path.dirname(abs(sorted)), { recursive: true });
    fs.renameSync(abs(unsorted), abs(sorted));
    return args;
  });
  const run = (switches = {}, confirm = async () => true) =>
    sortCommand({ options: { switches }, config, runBeet: beet, confirm });

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-sort-'));
    library = path.join(root, 'music');
    fs.mkdirSync(path.dirname(abs(unsorted)), { recursive: true });
    fs.copyFileSync(
      path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'),
      abs(unsorted)
    );
    rewriteTags(abs(unsorted), raw => ({
      ...raw,
      TIT1: 'IndieRock.Artists',
      POPM: { email: 'x', rating: 230, counter: 0 }
    }));
    const beetsConfig = path.join(root, 'beets.yaml');
    fs.writeFileSync(
      beetsConfig,
      [
        `directory: ${library}`,
        `library: ${path.join(root, 'library.db')}`,
        'paths:',
        "  'grouping:IndieRock.Artists': Rated/Rock/$albumartist/$title",
        '  default: Unrated/$albumartist/$title'
      ].join('\n')
    );
    config = {
      mpd: { baseDirectory: library },
      db: { path: path.join(root, 'musicman.sqlite'), backupDirectory: path.join(root, 'backups') },
      sync: { beetsConfig },
      rating: { tag: 'POPM', max: 5 },
      library: { tags: [{ id: 'TIT1', name: 'grouping' }] },
      tags: []
    };
    const db = openLibrary(config);
    await updateDatabase(db, { config, target: library });
    db.close();
    beet.resetHistory();
    lines = [];
    sinon.stub(logger, 'info').callsFake(line => lines.push(line));
    sinon.stub(logger, 'warn').callsFake(line => lines.push(line));
    sinon.stub(logger, 'error').callsFake(line => lines.push(line));
  });

  afterEach(() => {
    sinon.restore();
    process.exitCode = 0;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('should have beets import a rated song with a sorted grouping and follow it in the database', async () => {
    const result = await run();
    expect(beet).to.have.been.calledOnce;
    expect(beet.firstCall.args[0]).to.deep.equal([
      '-c',
      config.sync.beetsConfig,
      'import',
      '-s',
      '-q',
      '-A',
      '-l',
      require('path').join(require('os').tmpdir(), 'beets-sort.log'),
      abs(unsorted)
    ]);
    expect(result).to.include({ sorted: 1, failed: 0 });
    expect(result.summary).to.include({ moved: 1, removed: 0 });
    expect(paths()).to.deep.equal([sorted]);
  });

  it('should move nothing in a dry run or when the question is declined', async () => {
    const dry = await run({ dryRun: true });
    expect(dry.candidates).to.have.length(1);
    expect(lines.join('\n')).to.include('Dry run: would sort 1 songs with beets');
    await run({}, async () => false);
    expect(lines).to.include('Sort cancelled');
    expect(beet).to.not.have.been.called;
    expect(fs.existsSync(abs(unsorted))).to.equal(true);
    expect(paths()).to.deep.equal([unsorted]);
  });

  it('should keep the song where it was and say so when beets fails', async () => {
    beet.callsFake(async () => {
      throw new Error('beets crashed');
    });
    const result = await run();
    expect(result).to.include({ sorted: 0, failed: 1 });
    expect(lines.join('\n')).to.include(`failed ${unsorted}: beets crashed`);
    expect(paths()).to.deep.equal([unsorted]);
    expect(process.exitCode).to.equal(1);
    process.exitCode = 0;
  });

  it('should keep a run of a sort, not of a dry run', () => {
    const { archive } = require('./sort.js');
    expect(archive({})).to.equal(true);
    expect(archive({ dryRun: true })).to.equal(false);
  });

  it('should refuse without a beets config or a library database', async () => {
    fs.rmSync(config.sync.beetsConfig);
    expect(await run()).to.equal(false);
    expect(process.exitCode).to.equal(1);
    expect(lines.join('\n')).to.include('No beets config');
    process.exitCode = 0;
    fs.writeFileSync(config.sync.beetsConfig, 'paths: {}');
    config.db.path = path.join(root, 'none.sqlite');
    expect(await run()).to.equal(false);
    expect(process.exitCode).to.equal(1);
    expect(lines.join('\n')).to.include('No library database');
    expect(beet).to.not.have.been.called;
  });
});
