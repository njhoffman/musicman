const { expect } = require('chai');

const { reviewVideos, searchLibrary, videoFor } = require('./youtubeVideos.js');
const { openDatabase } = require('../db/database.js');
const { candidatesOf, saveSearch } = require('../youtube/library.js');

describe('YouTube videos of the library', () => {
  let db;
  const config = { mpd: { baseDirectory: '/music' } };
  const url = id => `https://www.youtube.com/watch?v=${id}`;
  const candidate = { id: 'bbbbbbbbbbb', url: url('bbbbbbbbbbb'), title: 'B', channel: 'C' };
  const files = ['a.mp3', 'b.mp3', 'c.mp3'];
  const status = id => {
    const row = db.prepare('SELECT status FROM video_searches WHERE song_id = ?').get(id);
    return row ? row.status : null;
  };

  // runs fn with fakes, recording the files written
  const runWith = async (fn, switches = {}, extra = {}) => {
    const written = [];
    const updated = [];
    const result = await fn({
      options: { terms: ['rating:4'], switches },
      config,
      open: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      find: async () => files.map(file => [`/music/${file}`, { artist: 'X', title: file }]),
      video: async ({ title }) =>
        ({
          'a.mp3': { video: { url: url('aaaaaaaaaaa'), title: 'A' }, candidates: [] },
          'b.mp3': { video: null, candidates: [candidate] }
        })[title] || { video: null, candidates: [] },
      write: (tags, file) => {
        written.push([file, tags.userDefinedText[0]]);
        return true;
      },
      update: async (unused, options) => updated.push(...options.files),
      ...extra
    });
    return { result, written, updated };
  };

  beforeEach(() => {
    process.exitCode = 0;
    db = openDatabase(':memory:');
    files.forEach(file =>
      db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 0, 0)').run(file)
    );
  });
  afterEach(() => {
    db.close();
    process.exitCode = 0;
  });

  it('should write the sure videos and remember the rest', async () => {
    const { result, written, updated } = await runWith(searchLibrary);
    expect(result.videos).to.include({ found: 1, review: 1, none: 1, left: 0 });
    expect(written).to.deep.equal([
      ['/music/a.mp3', { description: 'video_url', value: url('aaaaaaaaaaa') }]
    ]);
    expect(updated).to.deep.equal(['/music/a.mp3']);
    expect([1, 2, 3].map(status)).to.deep.equal([null, 'review', 'none']);
    expect(candidatesOf(db, 2)).to.deep.equal([candidate]);
  });

  it('should skip songs with a video or searched before, which --refresh searches again', async () => {
    db.prepare("INSERT INTO song_tags VALUES (1, 'TXXX.video_url', 'x')").run();
    saveSearch(db, 2, [candidate]);
    saveSearch(db, 3, []);
    expect((await runWith(searchLibrary)).result.videos).to.include({
      found: 0,
      review: 0,
      none: 0
    });
    expect((await runWith(searchLibrary, { refresh: true })).result.videos).to.include({
      review: 1,
      none: 1
    });
  });

  it('should write nothing with --dry-run, and stop at --limit', async () => {
    const { result, written } = await runWith(searchLibrary, { dryRun: true, limit: '2' });
    expect(result.videos).to.include({ found: 1, review: 1, none: 0, left: 1 });
    expect(written).to.be.empty;
    expect(status(2)).to.equal(null);
    let error;
    await runWith(searchLibrary, { limit: 'x' }).catch(err => {
      error = err;
    });
    expect(error.message).to.match(/--limit takes a number/);
  });

  it('should stop when YouTube keeps refusing, without remembering those songs', async () => {
    files.push('d.mp3', 'e.mp3', 'f.mp3', 'g.mp3', 'h.mp3');
    files
      .slice(3)
      .forEach(file =>
        db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 0, 0)').run(file)
      );
    const { result } = await runWith(
      searchLibrary,
      {},
      {
        video: async () => {
          throw new Error('HTTP Error 429');
        }
      }
    );
    files.length = 3;
    expect(result.videos.failed).to.be.within(4, 5);
    expect(result.videos.left).to.be.greaterThan(0);
    expect(process.exitCode).to.equal(1);
    expect(status(1)).to.equal(null);
  });

  it('should review the unsure videos one song at a time, until Esc', async () => {
    files.forEach((file, i) => saveSearch(db, i + 1, [candidate]));
    const answers = [[candidate.url], ['none'], []];
    const shown = [];
    const { result, written } = await runWith(
      reviewVideos,
      {},
      {
        pick: (lines, options) => {
          shown.push(options.header);
          expect(lines).to.have.length(2);
          return answers.shift();
        }
      }
    );
    expect(result.reviewed).to.deep.equal({ written: 1, rejected: 1, left: 1 });
    expect(written[0][1].value).to.equal(candidate.url);
    expect([1, 2, 3].map(status)).to.deep.equal([null, 'rejected', 'review']);
    expect(shown[0]).to.match(/^1\/3 {2}X - a.mp3/);
  });

  it('should only list the unsure videos with --review --dry-run', async () => {
    saveSearch(db, 1, [candidate]);
    const { result, written } = await runWith(
      reviewVideos,
      { dryRun: true },
      { pick: () => expect.fail('asked') }
    );
    expect(result.reviewed).to.deep.equal({ written: 0, rejected: 0, left: 1 });
    expect(written).to.have.length(0);
    expect(status(1)).to.equal('review');
  });

  describe('videoFor', () => {
    const song = { artist: 'X', title: 'Song', own: [], links: [] };
    const find = async () => ({ video: null, candidates: [] });

    it('should take the video a song was imported from, unless it is the audio alone', async () => {
      const own = { ...song, own: ['aaaaaaaaaaa'] };
      const readVideo = title => async id => ({ id, title, channel: 'Anyone' });
      const taken = await videoFor(own, { find, readVideo: readVideo('X Song in the rain') });
      expect(taken.video.url).to.equal(url('aaaaaaaaaaa'));
      const audio = await videoFor(own, { find, readVideo: readVideo('X - Song (Lyrics)') });
      expect(audio.video).to.equal(null);
    });

    it('should look at the videos its tags link to when a search finds none', async () => {
      const linked = { ...song, links: ['bbbbbbbbbbb', 'ccccccccccc'] };
      const readVideo = async id => {
        if (id === 'bbbbbbbbbbb') {
          throw new Error('Video unavailable');
        }
        return { id, title: 'X - Song (Official Video)', channel: 'X' };
      };
      expect((await videoFor(linked, { find, readVideo })).video.id).to.equal('ccccccccccc');
    });
  });
});
