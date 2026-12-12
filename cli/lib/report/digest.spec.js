const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { digest } = require('./digest.js');
const { renderDigest } = require('../commands/report.js');

describe('The digest', () => {
  let db;
  const since = new Date('2026-12-05T00:00:00Z');

  beforeEach(() => {
    db = openDatabase(':memory:');
    const song = db.prepare(
      'INSERT INTO songs (path, mtime, size, rating, added_at, audio_hash) VALUES (?, 1, 1, ?, ?, ?)'
    );
    song.run('Rated/a.mp3', 5, '2026-12-06 10:00:00', 'ha');
    song.run('Rated/b.mp3', 4, '2026-11-01 10:00:00', 'hb');
    song.run('Unrated/c.mp3', null, '2026-11-01 10:00:00', 'hc');
    const change = db.prepare(
      `INSERT INTO changes (at, host, song_hash, song_path, kind, field, value, previous, run_id)
       VALUES (?, 'h', ?, ?, 'set', ?, ?, ?, ?)`
    );
    // a was rated under the path it had before it moved
    change.run('2026-12-06T11:00:00Z', 'ha', 'Unrated/a.mp3', 'rating', '4.5', null, 'r1');
    change.run('2026-12-07T11:00:00Z', 'ha', 'Rated/a.mp3', 'rating', '5.0', '4.5', 'r1');
    change.run('2026-12-07T11:00:00Z', 'hb', 'Rated/b.mp3', 'mood', 'Calm', null, 'r2');
    change.run('2026-12-07T11:00:00Z', 'hb', 'Rated/b.mp3', 'es_danceability', '1', null, 'r2');
    // before the period
    change.run('2026-11-07T11:00:00Z', 'hb', 'Rated/b.mp3', 'rating', '4.0', null, 'r0');
    db.prepare(
      "INSERT INTO history_runs (id, command, args, started_at) VALUES ('r2', 'sync', '[\"sync\",\"--pull\"]', '2026-12-07T10:00:00Z')"
    ).run();
    db.prepare(
      "INSERT INTO history_runs (id, command, args, started_at) VALUES ('r3', 'sync', '[\"sync\",\"--push\"]', '2026-12-08T10:00:00Z')"
    ).run();
    const pushed = db.prepare(
      "INSERT INTO spotify_changes (run_id, target_id, target_name, action, track_id) VALUES ('r3', 'p', 'Study', ?, ?)"
    );
    pushed.run('add', 't1');
    pushed.run('add', 't2');
    pushed.run('remove', 't3');
    const play = db.prepare('INSERT INTO plays (played_at, artist, title) VALUES (?, ?, ?)');
    const at = new Date('2026-12-06T00:00:00Z').getTime() / 1000;
    play.run(at, 'Air', 'Sexy Boy');
    play.run(at + 300, 'Air', 'Sexy Boy');
    play.run(at + 600, 'Moby', 'Porcelain');
    play.run(at - 30 * 86400, 'Old', 'Play');
    db.prepare(
      "INSERT INTO spotify_matches (song_id, status, checked_at) VALUES (1, 'review', '2026-12-01')"
    ).run();
  });
  afterEach(() => db.close());

  it('should count what changed in the period and what waits', () => {
    const report = digest(db, { since, manifest: { tracks: [{}, {}] }, downloads: 1 });
    expect(report.rated).to.deep.equal({
      first: 1,
      again: 1,
      // the last rating, at the path the song has now
      top: [{ path: 'Rated/a.mp3', rating: 5 }]
    });
    expect(report.imported).to.deep.equal({ count: 1, paths: ['Rated/a.mp3'] });
    // filled-in fields left out
    expect(report.tags).to.deep.equal([{ field: 'mood', changes: 1 }]);
    expect(report.plays).to.deep.equal({
      count: 3,
      top: [
        { artist: 'Air', title: 'Sexy Boy', plays: 2 },
        { artist: 'Moby', title: 'Porcelain', plays: 1 }
      ]
    });
    expect(report.spotify).to.deep.equal({ added: 2, removed: 1, playlists: ['Study'], pulled: 1 });
    expect(report.waiting).to.deep.equal({
      unrated: 1,
      review: 1,
      missing: 0,
      manifest: 2,
      downloads: 1
    });
  });

  it('should render a part for each kind that has something, and leave the empty ones out', () => {
    const text = renderDigest(digest(db, { since }), { from: '2026-12-05 00:00' });
    expect(text).to.include('Since 2026-12-05 00:00');
    expect(text).to.include('1 song rated, 1 rated again');
    expect(text).to.include('pushed: 2 added, 1 removed');
    expect(text).to.include('1 match to review (sync --review)');
    expect(text).not.to.include('to download');
    const quiet = digest(db, { since: new Date('2027-01-01T00:00:00Z') });
    const empty = renderDigest(quiet, { from: '2027-01-01 00:00' });
    expect(empty).not.to.include('Rated');
    expect(empty).to.include('Waiting');
  });
});
