const _ = require('lodash');
const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { fetchPlays, forgottenSongs, normal, playBounds, playKey } = require('./plays.js');

describe('Last.fm plays', () => {
  let db;
  beforeEach(() => {
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  // Last.fm with these plays (newest first), pages of size; asked keeps each request's range
  const lastfmWith = (all, { size = 2, failAt = null } = {}) => {
    const asked = [];
    return {
      asked,
      playsPage: async (creds, { page, from = null, to = null }) => {
        asked.push({ page, from, to });
        if (failAt && asked.length === failAt) {
          throw new Error('Last.fm did not answer');
        }
        const inRange = _.filter(
          _.orderBy(all, 'at', 'desc'),
          ({ at }) => (from === null || at >= from) && (to === null || at <= to)
        );
        return {
          plays: inRange.slice((page - 1) * size, page * size),
          page,
          pages: Math.ceil(inRange.length / size)
        };
      }
    };
  };
  const play = (at, artist = 'Air', title = `Song ${at}`, mbid = null) => ({
    at,
    artist,
    title,
    album: null,
    mbid
  });
  const fetch = (api, options = {}) =>
    fetchPlays({
      db,
      creds: { key: 'k', user: 'me' },
      api,
      sleep: async () => {},
      now: () => 10000 * 1000,
      ...options
    });

  it('should read every play the first time, page by page, up to a fixed end', async () => {
    const api = lastfmWith([play(1), play(2), play(3), play(4), play(5)]);
    expect(await fetch(api)).to.deep.equal({ added: 5, total: 5, complete: true });
    expect(_.map(api.asked, 'to')).to.deep.equal([10000, 10000, 10000]);
    expect(playBounds(db)).to.include({ count: 5, oldest: 1, newest: 5 });
  });

  it('should go on with the older plays after a fetch stopped part way, and then read only newer ones', async () => {
    const all = [play(1), play(2), play(3), play(4), play(5)];
    const stopped = lastfmWith(all, { failAt: 2 });
    await fetch(stopped).catch(err => err);
    expect(playBounds(db)).to.include({ count: 2, oldest: 4 });
    const again = lastfmWith([...all, play(6)]);
    expect(await fetch(again)).to.deep.equal({ added: 4, total: 6, complete: true });
    // first the newer ones, then those older than the oldest kept
    expect(_.map(again.asked, ({ from, to }) => [from, to])).to.deep.equal([
      [6, null],
      [null, 3],
      [null, 3]
    ]);
    const later = lastfmWith([...all, play(6), play(7)]);
    expect(await fetch(later)).to.deep.equal({ added: 1, total: 7, complete: true });
    expect(later.asked).to.deep.equal([{ page: 1, from: 7, to: null }]);
  });

  it('should leave the older plays for later with newerOnly', async () => {
    await fetch(lastfmWith([play(5)]), { newerOnly: true });
    expect(playBounds(db).count).to.equal(0);
  });

  it('should compare artists and titles without case, accents, versions or featured artists', () => {
    expect(normal('Sigur Rós')).to.equal('sigur ros');
    expect(normal('Porcelain (Remastered 2011)')).to.equal('porcelain');
    expect(normal('Teardrop - 2006 Remaster')).to.equal('teardrop');
    expect(normal('Walk On By feat. Someone')).to.equal('walk on by');
    expect(playKey('AIR', 'Sexy Boy!')).to.equal(playKey('Air', 'Sexy Boy'));
  });

  describe('forgottenSongs', () => {
    const now = () => 400 * 86400 * 1000;
    const day = n => n * 86400;
    beforeEach(() => {
      const song = db.prepare(
        'INSERT INTO songs (path, mtime, size, rating, mb_track_id) VALUES (?, 1, 1, ?, ?)'
      );
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      _.each(
        [
          ['recent.mp3', 5, 'Air', 'Sexy Boy', null],
          ['old.mp3', 4.5, 'Moby', 'Porcelain', null],
          ['never.mp3', 5, 'Zero 7', 'Destiny', null],
          ['by-mbid.mp3', 4.5, 'Massive Attack', 'Teardrop', 'mb-1'],
          ['low.mp3', 3, 'Low', 'Song', null]
        ],
        ([songPath, rating, artist, title, mbid]) => {
          const { lastInsertRowid: id } = song.run(songPath, rating, mbid);
          tag.run(id, 'TPE1', artist);
          tag.run(id, 'TIT2', title);
        }
      );
      const insert = db.prepare(
        'INSERT INTO plays (played_at, artist, title, mbid) VALUES (?, ?, ?, ?)'
      );
      insert.run(day(390), 'air', 'Sexy Boy (Live)', null);
      insert.run(day(100), 'Moby', 'Porcelain', null);
      insert.run(day(395), 'Massive Attack', 'Teardrop (Mad Professor Mix)', 'mb-1');
    });

    it('should give the songs rated 4.5 or more not played in the months, never played ones too', () => {
      const songs = forgottenSongs(db, { baseDirectory: '/music', months: 6, now });
      expect(_.map(songs, ({ path, lastPlayed }) => [path, lastPlayed])).to.deep.equal([
        ['never.mp3', null],
        ['old.mp3', day(100)]
      ]);
      expect(songs[0].file).to.equal('/music/never.mp3');
    });

    it('should take every rating without one, and keep only the paths given', () => {
      const songs = forgottenSongs(db, { baseDirectory: '/music', rating: null, now });
      expect(_.map(songs, 'path')).to.include('low.mp3');
      const only = forgottenSongs(db, {
        baseDirectory: '/music',
        now,
        paths: new Set(['old.mp3'])
      });
      expect(_.map(only, 'path')).to.deep.equal(['old.mp3']);
    });
  });
});
