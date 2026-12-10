const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { currentPath, readSongs, writeSong } = require('./menu.js');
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
