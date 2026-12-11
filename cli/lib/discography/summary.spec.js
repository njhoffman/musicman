const { DatabaseSync } = require('node:sqlite');

const { pathLayouts } = require('../beets/layout.js');
const { createMusicBrainz } = require('./releases.js');
const { missingNotice, missingSummary, noteMissing } = require('./summary.js');

const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';

describe('missing albums summary', () => {
  const layouts = pathLayouts({
    'grouping:Rock.Artists':
      'Rated/Rock/Artists/$albumartist/$albumtype/$year - $album/$track - $title',
    'grouping:Rock.Singles': 'Rated/Rock/Singles/$artist - $title'
  });
  const group = (id, title, date) => ({
    id,
    title,
    'first-release-date': date,
    'primary-type': 'Album',
    'secondary-types': []
  });
  let db;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE songs (id INTEGER, path TEXT);
       CREATE TABLE song_tags (song_id INTEGER, frame_id TEXT, value TEXT);
       CREATE TABLE recommend_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL,
         fetched_at TEXT NOT NULL DEFAULT (datetime('now')))`
    );
    const add = (id, path, tags) => {
      db.prepare('INSERT INTO songs VALUES (?, ?)').run(id, path);
      Object.entries(tags).forEach(([frame, value]) =>
        db.prepare('INSERT INTO song_tags VALUES (?, ?, ?)').run(id, frame, value)
      );
    };
    add(1, 'Rated/Rock/Artists/Radiohead/album/1997 - OK Computer/01 - Airbag.mp3', {
      TALB: 'OK Computer',
      TPE2: 'Radiohead',
      'TXXX.MusicBrainz Album Artist Id': radiohead
    });
    add(2, 'Rated/Rock/Artists/Blur/album/1994 - Parklife/01 - Girls & Boys.mp3', {
      TALB: 'Parklife',
      TPE2: 'Blur'
    });
  });

  afterEach(() => db.close());

  it('should count the albums missing from the answers kept, asking nothing', async () => {
    // musicman discography Radiohead looked them up before
    await createMusicBrainz({
      db,
      json: async () => ({
        'release-group-count': 3,
        'release-groups': [
          group('ok', 'OK Computer', '1997-05-21'),
          group('b', 'The Bends', '1995-03-08'),
          group('p', 'Pablo Honey', '1993-02-22')
        ]
      })
    }).groups(radiohead);
    const summary = await missingSummary({ db, layouts });
    expect(summary).to.deep.equal({ albums: 2, artists: 1, unknown: 1, of: 2 });
    expect(missingNotice(summary)).to.equal(
      '2 albums across 1 artist are not imported yet; 1 artist not looked up yet (musicman discography --fzf)'
    );
  });

  it('should say nothing when nothing is missing or known', () => {
    expect(missingNotice({ albums: 0, artists: 0, unknown: 0, of: 3 })).to.equal(null);
    expect(missingNotice({ albums: 0, artists: 0, unknown: 2, of: 2 })).to.equal(
      '2 artists not looked up yet (musicman discography --fzf)'
    );
  });

  it('should log the notice, and never fail the command it is in', async () => {
    const logged = [];
    const logger = {
      info: text => logged.push(['info', text]),
      debug: text => logged.push(['debug', text])
    };
    expect(await noteMissing(db, {}, { logger })).to.equal(
      '2 artists not looked up yet (musicman discography --fzf)'
    );
    db.exec('DROP TABLE recommend_cache');
    expect(await noteMissing(db, {}, { logger })).to.equal(null);
    expect(logged[0]).to.deep.equal([
      'info',
      'notice: 2 artists not looked up yet (musicman discography --fzf)'
    ]);
    expect(logged[1][0]).to.equal('debug');
  });
});
