const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  currentPath,
  keepAnswer,
  playsFrom,
  pressQueue,
  readSongs,
  undoButton,
  writeSong
} = require('./menu.js');
const NodeId3 = require('node-id3');
const { openDatabase } = require('../db/database.js');
const { syncTagDefinitions } = require('../db/tags.js');
const { updateDatabase } = require('../db/update.js');
const { updateTags } = require('../metadata/write.js');
const { beginJournal, endJournal } = require('../history/journal.js');
const { openLibrary } = require('../db/index.js');
const { rememberMoves } = require('../db/moved.js');

describe('Menu songs that moved', () => {
  let directory;
  let config;
  const inLibrary = file => path.join(directory, 'library', file);

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-menu-'));
    fs.cpSync(path.join(process.cwd(), 'test/data/source'), path.join(directory, 'library'), {
      recursive: true
    });
    config = {
      mpd: { baseDirectory: path.join(directory, 'library') },
      rating: { tag: 'POPM', max: 5 },
      db: { path: path.join(directory, 'musicman.db') },
      library: { tags: [{ id: 'TIT2', name: 'title' }] },
      tags: []
    };
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('should read the playing song from where an earlier menu moved it', async () => {
    const [name] = fs.readdirSync(inLibrary('')).filter(file => file.endsWith('.mp3'));
    const db = openLibrary(config);
    rememberMoves(db, [[name, 'moved.mp3']]);
    db.close();
    fs.renameSync(inLibrary(name), inLibrary('moved.mp3'));

    expect(currentPath(config)(inLibrary(name))).to.equal(inLibrary('moved.mp3'));
    const [[file]] = await readSongs(config)([inLibrary(name)]);
    expect(file).to.equal(inLibrary('moved.mp3'));
  });

  it('should leave out a song that is gone, and say so when it is written', async () => {
    expect(await readSongs(config)([inLibrary('gone.mp3')])).to.deep.equal([]);
    let error;
    await writeSong(config)(inLibrary('gone.mp3'), { title: 'X' }).catch(err => {
      error = err;
    });
    expect(error.message).to.equal(`Not found: ${inLibrary('gone.mp3')}`);
  });
});

describe('Answers the menu waits for', () => {
  const later = (value, ms) => new Promise(resolve => setTimeout(resolve, ms, value));

  it('should not hold up a drawing, and give a late answer to the next one', async () => {
    let asks = 0;
    const answer = keepAnswer(
      () => {
        asks += 1;
        return later('Mix', 40);
      },
      key => key,
      { patience: 10 }
    );
    expect(await answer('a')).to.equal(null);
    await later(null, 50);
    expect(await answer('a')).to.equal('Mix');
    expect(asks).to.equal(1);
  });

  it('should ask again for another song, and some time after the answer came', async () => {
    let asks = 0;
    let clock = 0;
    const answer = keepAnswer(
      async () => {
        asks += 1;
        clock += 100;
        return asks;
      },
      key => key,
      { ms: 50, now: () => clock }
    );
    expect(await answer('a')).to.equal(1);
    expect(await answer('a')).to.equal(1);
    expect(await answer('b')).to.equal(2);
    clock += 51;
    expect(await answer('b')).to.equal(3);
  });

  it('should pass on an error', async () => {
    const answer = keepAnswer(
      async () => {
        throw new Error('not logged in');
      },
      key => key
    );
    expect(await answer('a').catch(err => err.message)).to.equal('not logged in');
  });
});

describe('Where the menu song plays from', () => {
  const track = { file: '/m/a.mp3' };
  const from = (status, { context = null, back = null, source = 'mpd' } = {}) =>
    playsFrom(
      { player: { source }, status: { track, ...status }, track },
      { contextOf: async () => context, point: () => back }
    );

  it("should name Spotify's playlist, album, or the shuffled source", async () => {
    const named = context => from({}, { source: 'spotify', context });
    expect(await named({ type: 'playlist', name: 'Mix' })).to.equal('Mix');
    expect(await named({ type: 'album', name: 'LP' })).to.equal('LP (album)');
    expect(await named({ type: 'shuffle', name: 'Mix' })).to.equal('Mix (reshuffled)');
    expect(await named(null)).to.equal(null);
  });

  it("should name MPD's temporary playlist, else the playlist loaded, with the place in it", async () => {
    const queue = { position: 2, length: 9 };
    const back = { side: { source: 'mpd', ids: ['/m/a.mp3'], label: 'artist:Low' } };
    expect(await from({ queue, playlist: 'old' }, { back })).to.equal('temporary: artist:Low  2/9');
    expect(await from({ queue, playlist: 'road' })).to.equal('road  2/9');
    expect(await from({ queue })).to.equal('queue  2/9');
    expect(await from({})).to.equal(null);
  });
});

describe('Menu press queue of the command', () => {
  it('should tell what a press says, and a press that fails, as notifications', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-menu-queue-'));
    const told = [];
    try {
      const queue = pressQueue(
        {},
        {
          notice: text => told.push(['notice', text]),
          error: text => told.push(['error', text]),
          paths: {
            file: path.join(directory, 'menu-queue.jsonl'),
            lock: path.join(directory, 'menu-queue.lock')
          }
        }
      );
      queue.actions = {
        applyLocal: async job => {
          if (job.fail) {
            throw new Error('cannot write');
          }
          return { notice: 'Moved to Rated' };
        }
      };
      const track = { artist: 'X', title: 'A' };
      queue.add({ track, assignments: { rating: '5.0' } });
      queue.add({ track, assignments: { rating: '4.5' }, fail: true });
      await queue.idle();
      expect(told).to.deep.equal([
        ['notice', 'Moved to Rated'],
        ['error', 'X - A: cannot write']
      ]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('Menu undo button', () => {
  let library;
  let config;
  let db;
  const file = name => path.join(library, name);
  const title = name => NodeId3.read(file(name)).raw.TIT2;
  let second = 0;
  const at = () => new Date(Date.UTC(2026, 11, 12, 0, 0, (second += 1)));
  // a press archived as a run of menu, as withRun does, at the next second
  const withRun = (label, action) => {
    beginJournal({
      run: { id: `run-${second + 1}`, command: 'menu', args: [label], startedAt: at() },
      config
    });
    return Promise.resolve(action()).finally(() => endJournal());
  };
  const press = (label, value) =>
    withRun(label, () => updateTags({ TIT2: value }, file('testFile01.mp3')));

  beforeEach(async () => {
    library = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-menu-undo-'));
    fs.cpSync(path.join(process.cwd(), 'test/data/source/dir1'), library, { recursive: true });
    config = {
      mpd: { baseDirectory: library },
      db: { path: path.join(library, 'library.sqlite'), backupDirectory: library },
      rating: { tag: 'POPM', max: 5 },
      library: {
        tags: [
          { id: 'TPE1', name: 'artist' },
          { id: 'TIT2', name: 'title' }
        ]
      },
      tags: []
    };
    db = openDatabase(config.db.path);
    syncTagDefinitions(db, config);
    await updateDatabase(db, { config, target: library });
  });

  afterEach(() => {
    endJournal();
    db.close();
    fs.rmSync(library, { recursive: true, force: true });
  });

  it("should undo this menu's presses newest first, and leave earlier ones alone", async () => {
    await press('title=Before', 'Before');
    const opened = at();
    const button = undoButton(config, {
      client: () => null,
      readDb: () => db,
      openDb: () => openDatabase(config.db.path),
      withRun,
      now: opened
    });
    expect(button.available()).to.be.false;
    await press('title=A', 'A');
    await press('title=B', 'B');
    expect(button.available()).to.be.true;
    expect(await button.run()).to.deep.equal({ notice: 'Undid title=B' });
    expect(title('testFile01.mp3')).to.equal('A');
    expect(await button.run()).to.deep.equal({ notice: 'Undid title=A' });
    expect(title('testFile01.mp3')).to.equal('Before');
    expect(button.available()).to.be.false;
    expect(await button.run()).to.deep.equal({ notice: 'Nothing pressed in this menu to undo' });
  });

  it('should write the presses still queued before it undoes', async () => {
    const opened = at();
    let queued = null;
    const button = undoButton(config, {
      client: () => null,
      readDb: () => db,
      openDb: () => openDatabase(config.db.path),
      withRun,
      queue: { idle: () => queued },
      now: opened
    });
    queued = press('title=Queued', 'Queued');
    expect(await button.run()).to.deep.equal({ notice: 'Undid title=Queued' });
  });
});
