const fs = require('fs');
const os = require('os');
const path = require('path');
const _ = require('lodash');
const { expect } = require('chai');
const { DatabaseSync } = require('node:sqlite');

const { dataSource, parseTopic, topicOutput } = require('./index.js');
const { askedFor, cacheDirectory } = require('../helpCache.js');
const { examplesProblems } = require('../helpExamples.js');

describe('Topic pages of the data', () => {
  let dir;
  let db;
  const config = () => ({
    db: { path: path.join(dir, 'musicman.sqlite'), backupDirectory: path.join(dir, 'backups') },
    library: {
      tags: [
        { name: 'artist', id: 'TPE1' },
        { name: 'mood', id: 'TXXX.Mood', multi: true }
      ]
    },
    logger: { archive: { directory: path.join(dir, 'runs') } }
  });
  const page = topic =>
    topicOutput(['help', topic], {
      env: { NO_COLOR: '1', XDG_CONFIG_HOME: dir },
      columns: 80,
      data: dataSource({ env: { XDG_CONFIG_HOME: dir }, readConfig: config, openDb: () => db })
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-topics-'));
    db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE songs (id INTEGER PRIMARY KEY, path TEXT, rating REAL);
      CREATE TABLE song_tags (song_id INTEGER, frame_id TEXT, value TEXT);
      CREATE TABLE spotify_playlists (id TEXT PRIMARY KEY, name TEXT, synced_at TEXT);
      CREATE TABLE spotify_playlist_tracks (playlist_id TEXT, track_id TEXT, is_local INTEGER);
      CREATE VIEW spotify_track_files AS SELECT value AS track_id FROM song_tags
        WHERE frame_id = 'TXXX.sp_track_id';
      CREATE TABLE recommend_sources (id INTEGER PRIMARY KEY, playlist_id TEXT, label TEXT,
        kind TEXT, value TEXT, created_at TEXT);
      CREATE TABLE recommend_playlists (id TEXT PRIMARY KEY, name TEXT);
      CREATE TABLE recommendations (track_id TEXT, status TEXT, source_id INTEGER);
      CREATE TABLE changes (id INTEGER PRIMARY KEY, at TEXT, host TEXT, song_path TEXT, kind TEXT,
        field TEXT, value TEXT, previous TEXT);
      INSERT INTO songs VALUES (1, '/m/a.mp3', 4.5), (2, '/m/b.mp3', 3), (3, '/m/c.mp3', NULL);
      INSERT INTO song_tags VALUES (1, 'TPE1', 'Mazzy Star'), (2, 'TPE1', 'Mazzy Star'),
        (3, 'TPE1', 'Beck'), (1, 'TXXX.Mood', 'Chill'), (2, 'TXXX.Mood', 'Chill'),
        (3, 'TXXX.Mood', 'Upbeat'), (1, 'TXXX.sp_track_id', 't1');
      INSERT INTO spotify_playlists VALUES ('p1', 'Night Drive', '2026-12-01 10:00:00');
      INSERT INTO spotify_playlist_tracks VALUES ('p1', 't1', 0), ('p1', 't2', 0), ('p1', NULL, 1);
      INSERT INTO recommend_playlists VALUES ('r1', 'Recommended');
      INSERT INTO recommend_sources VALUES (1, 'r1', 'chill', 'terms', 'mood:Chill', '2026-12-02');
      INSERT INTO recommendations VALUES ('x1', 'recommended', 1), ('x2', 'accepted', 1);
      INSERT INTO changes VALUES (7, '2026-12-03T10:00:00Z', 'charon', '/m/a.mp3', 'set', 'mood',
        'Chill', 'Upbeat');
    `);
    fs.mkdirSync(path.join(dir, 'runs'));
    fs.writeFileSync(
      path.join(dir, 'runs', '20261212-060445-menu.json'),
      JSON.stringify({ command: 'menu', args: ['mood=+Happy'], status: 'ok', seconds: 2 })
    );
    fs.mkdirSync(path.join(dir, 'backups'));
    fs.writeFileSync(path.join(dir, 'backups', 'musicman-20261110-020524.sqlite'), 'x');
    fs.mkdirSync(path.join(dir, 'musicman'));
    fs.writeFileSync(
      path.join(dir, 'musicman', 'smart.yml'),
      'study:\n  filter: context:Study rating:4\n  order: added\n  spotify: true\nmazzy: artist:"Mazzy Star"\n'
    );
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const topics = {
    'mood:Chill': '2 songs, 1 of them rated 4 or more',
    'artist:Mazzy Star': '2 songs, 1 of them rated 4 or more',
    'rating:4': '1 song rated 4 or more',
    'playlist:Night Drive': '3 tracks on Spotify, 2 of them in the library',
    'label:chill': '2 songs found like terms mood:Chill',
    'smart:study': 'context:Study rating:4',
    'smart:mazzy': 'artist:"Mazzy Star"',
    'run:20261212-060445-menu': 'menu mood=+Happy: ok',
    'backup:musicman-20261110-020524': 'The library database as it was on 2026-11-10 02:05',
    'country:gb': 'United Kingdom: its top tracks and artists on Musixmatch',
    'change:7': 'mood of a.mp3'
  };

  it('should give each kind a help-format page whose line 1 fzf-tab matches', () => {
    _.each(topics, (summary, topic) => {
      const text = page(topic);
      const lines = text.split('\n');
      expect(lines[0], topic).to.equal(`musicman ${topic} - ${summary}`);
      expect(summary.length, topic).to.be.at.most(70);
      expect(
        _.filter(lines, line => /^[A-Z][a-z ]+:$/.test(line)),
        topic
      ).to.deep.equal(['Usage:', 'Description:', 'Examples:']);
      expect(examplesProblems(text), topic).to.deep.equal([]);
      expect(_.max(_.map(lines.slice(1), 'length')), topic).to.be.at.most(80);
    });
  });

  it('should quote a value with spaces in its usage and examples', () => {
    const text = page('artist:Mazzy Star');
    expect(text).to.include('  musicman [COMMAND] "artist:Mazzy Star"');
    expect(text).to.include('  musicman shuffle "artist:Mazzy Star"');
  });

  it('should refuse a value the data does not have', () => {
    _.each(
      [
        'mood:Sad',
        'playlist:Nope',
        'label:nope',
        'smart:nope',
        'run:nope',
        'backup:nope',
        'country:zz',
        'change:99'
      ],
      topic => expect(() => page(topic), topic).to.throw(/^No /)
    );
  });

  it('should leave a name that is not a topic to the other help', () => {
    expect(page('mood')).to.equal(null);
    expect(page('nokind:x')).to.equal(null);
    expect(parseTopic('smart:My Mix')).to.deep.equal({ kind: 'smart', word: 'My Mix' });
    expect(askedFor(['help', 'smart:My Mix'])).to.equal('smart:My Mix');
  });

  it('should describe a field value without the database', () => {
    const text = topicOutput(['help', 'mood:Chill'], {
      env: { NO_COLOR: '1' },
      columns: 80,
      data: dataSource({ readConfig: () => null, openDb: () => null })
    });
    expect(text.split('\n')[0]).to.match(/^musicman mood:Chill - A value of mood: /);
  });

  it('should never cache a topic, whose data changes', () => {
    const { cachedHelp, storeHelp } = require('../helpCache.js');
    const env = { XDG_CACHE_HOME: dir, NO_COLOR: '1' };
    expect(storeHelp(['help', 'mood:Chill'], 'x', { env })).to.equal(false);
    expect(cachedHelp(['help', 'mood:Chill'], { env })).to.equal(null);
    expect(fs.existsSync(cacheDirectory(env))).to.equal(false);
  });
});
