const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { currentPath, playsFrom, readSongs, writeSong } = require('./menu.js');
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
