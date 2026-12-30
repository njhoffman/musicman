const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase } = require('../db/database.js');
const { removeRunTrash, trashDirectory, trashFolders } = require('./trash.js');

describe('trash', () => {
  let directory;
  let config;
  let db;
  const put = (folder, file, bytes) => {
    fs.mkdirSync(path.join(trashDirectory(config), folder), { recursive: true });
    fs.writeFileSync(path.join(trashDirectory(config), folder, file), 'x'.repeat(bytes));
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-trash-'));
    config = { db: { backupDirectory: directory }, mpd: { baseDirectory: '/music' } };
    db = openDatabase(':memory:');
    db.prepare(
      "INSERT INTO history_runs (id, command, args, started_at) VALUES ('20261229-202326-check', 'check', '[]', 'now')"
    ).run();
  });
  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should tell the folders of runs the history dropped from the others', () => {
    expect(trashDirectory(config)).to.equal(path.join(directory, 'trash'));
    expect(trashFolders(config, db)).to.deep.equal([]);
    put('20261102-161304-check', 'a.mp3', 10);
    put('20261229-202326-check', 'b.mp3', 20);
    put('20261230-101010-check', 'c.mp3', 5);
    put('Unrated', 'd.mp3', 30);
    const folders = trashFolders(config, db, { running: ['20261230-101010-check'] });
    expect(folders.map(({ name, bytes, gone }) => [name, bytes, gone])).to.deep.equal([
      ['20261102-161304-check', 10, true],
      ['20261229-202326-check', 20, false],
      // running: its history row comes at the end
      ['20261230-101010-check', 5, false],
      // not a run's: kept
      ['Unrated', 30, false]
    ]);
  });

  it('should remove only the folders of runs', () => {
    put('20261102-161304-check', 'a.mp3', 1);
    put('Unrated', 'd.mp3', 1);
    const trash = trashDirectory(config);
    expect(
      removeRunTrash(trash, ['20261102-161304-check', 'Unrated', '20991231-000000-x'])
    ).to.deep.equal(['20261102-161304-check']);
    expect(fs.readdirSync(trash)).to.deep.equal(['Unrated']);
  });
});
