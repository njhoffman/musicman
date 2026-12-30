const { expect } = require('chai');
const sinon = require('sinon');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase } = require('../db/database.js');
const youtubeCommand = require('./youtube.js');

describe('YouTube Command', () => {
  let directory;
  let db;
  const beets = {
    paths: {
      'grouping:IndieRock.Singles': 'Rated/Indie/Singles/$artist - $title',
      'singleton:true': 'Unrated/_Singles/$artist - $title',
      default: 'Unrated/$albumartist'
    }
  };
  const config = () => ({
    db: { path: ':memory:' },
    mpd: { baseDirectory: path.join(directory, 'music'), host: 'localhost', port: 6600 },
    sync: { downloadDirectory: path.join(directory, 'download'), beetsConfig: 'beets.yaml' },
    tags: []
  });
  const open = () => ({ prepare: sql => db.prepare(sql), close: () => {} });
  const infos = {
    ImKY6TZEyrI: { id: 'ImKY6TZEyrI', title: 'Mazzy Star - Fade Into You (Official Music Video)' }
  };
  const fakes = () => {
    const youtube = path.join(directory, 'download', 'youtube');
    return {
      open,
      readBeets: () => beets,
      readVideo: async id => infos[id],
      lookup: async () => ({ album: 'So Tonight That I Might See', year: '1993' }),
      run: async (command, args) => {
        const { id } = JSON.parse(fs.readFileSync(args[args.indexOf('--load-info-json') + 1]));
        fs.writeFileSync(path.join(youtube, `${id}.mp3`), 'audio');
      },
      writeTags: () => true,
      // beets moves the download; the database update finds it under Unrated/_Singles
      runBeet: async args => fs.rmSync(args[args.length - 1]),
      update: sinon.spy(async () => {
        const { lastInsertRowid } = db
          .prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)')
          .run('Unrated/_Singles/Mazzy Star - Fade Into You.mp3');
        db.prepare(
          "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.yt_video_id', ?)"
        ).run(lastInsertRowid, 'ImKY6TZEyrI');
      }),
      mpd: { updateFolder: sinon.stub().resolves(), queueNext: sinon.stub().resolves(1) }
    };
  };

  beforeEach(() => {
    process.exitCode = 0;
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-youtube-command-'));
    db = openDatabase(':memory:');
  });
  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
    process.exitCode = 0;
  });

  it('should take the video urls given, else the videos picked in fzx', () => {
    const spawn = sinon.stub().returns({
      stdout: 'https://www.youtube.com/watch?v=ImKY6TZEyrI\nhttps://youtu.be/o4m5jQy5A2U\n'
    });
    expect(youtubeCommand.pickVideos(['https://youtu.be/o4m5jQy5A2U'], { spawn })).to.deep.equal([
      'o4m5jQy5A2U'
    ]);
    expect(spawn.called).to.equal(false);
    expect(youtubeCommand.pickVideos(['mazzy', 'star'], { spawn })).to.deep.equal([
      'ImKY6TZEyrI',
      'o4m5jQy5A2U'
    ]);
    expect(spawn.firstCall.args[0]).to.equal('fzx');
    expect(spawn.firstCall.args[1]).to.deep.equal([
      '-m',
      'youtube',
      '--print',
      '--query',
      'mazzy star'
    ]);
    // words that look like an id are a search, unless all of them do
    spawn.resetHistory();
    youtubeCommand.pickVideos(['bruce', 'springsteen'], { spawn });
    expect(spawn.firstCall.args[1]).to.include('bruce springsteen');
    expect(youtubeCommand.pickVideos(['springsteen', 'o4m5jQy5A2U'], { spawn })).to.have.length(2);
    expect(
      youtubeCommand.pickVideos(['springsteen', 'https://youtu.be/o4m5jQy5A2U'], { spawn })
    ).to.have.length(2);
    expect(
      youtubeCommand.pickVideos(['the', 'springsteen', 'https://youtu.be/o4m5jQy5A2U'], { spawn })
    ).to.deep.equal(['o4m5jQy5A2U']);
    youtubeCommand.pickVideos([], { spawn });
    expect(spawn.lastCall.args[1]).to.deep.equal(['-m', 'youtube', '--print']);
    expect(
      youtubeCommand.pickVideos([], { spawn: () => ({ error: new Error('ENOENT') }) })
    ).to.equal(null);
  });

  it('should import the videos as singles and queue them after the current song', async () => {
    const deps = fakes();
    const result = await youtubeCommand.func({
      options: { terms: ['https://www.youtube.com/watch?v=ImKY6TZEyrI'], switches: {} },
      config: config(),
      ...deps
    });
    expect(result.imported).to.have.length(1);
    expect(result.imported[0].path).to.equal('Unrated/_Singles/Mazzy Star - Fade Into You.mp3');
    expect(deps.update.firstCall.args[1].target).to.equal(path.join(directory, 'music', 'Unrated'));
    expect(deps.mpd.updateFolder.firstCall.args[1]).to.equal('Unrated/_Singles');
    expect(deps.mpd.queueNext.firstCall.args[1]).to.deep.equal([
      'Unrated/_Singles/Mazzy Star - Fade Into You.mp3'
    ]);
  });

  it('should only look the videos up with --dry-run', async () => {
    const deps = fakes();
    deps.run = sinon.spy();
    const result = await youtubeCommand.func({
      options: { terms: ['ImKY6TZEyrI'], switches: { dryRun: true } },
      config: config(),
      ...deps
    });
    expect(result.items[0]).to.include({ status: 'ready' });
    expect(result.items[0].tags).to.include({ artist: 'Mazzy Star', year: '1993' });
    expect(deps.run.called).to.equal(false);
    expect(deps.mpd.queueNext.called).to.equal(false);
  });

  it('should still report the import when MPD cannot queue', async () => {
    const deps = fakes();
    deps.mpd.updateFolder = sinon.stub().rejects(new Error('connect ECONNREFUSED'));
    const result = await youtubeCommand.func({
      options: { terms: ['ImKY6TZEyrI'], switches: {} },
      config: config(),
      ...deps
    });
    expect(result.imported).to.have.length(1);
    expect(process.exitCode).to.equal(0);
  });

  it('should list with --dry-run and remove with --clean what failed downloads left', async () => {
    const youtube = path.join(directory, 'download', 'youtube');
    const album = path.join(directory, 'download', 'discography', 'rg-1');
    fs.mkdirSync(youtube, { recursive: true });
    fs.mkdirSync(album, { recursive: true });
    fs.writeFileSync(path.join(youtube, 'skip0000000.mp3'), 'audio');
    fs.writeFileSync(path.join(album, 'a.mp3'), 'audio');
    const clean = switches =>
      youtubeCommand.func({ options: { terms: [], switches }, config: config() });
    expect((await clean({ clean: true, dryRun: true })).left).to.have.length(2);
    expect(fs.existsSync(album)).to.equal(true);
    await clean({ clean: true });
    expect(fs.readdirSync(youtube)).to.deep.equal([]);
    expect(fs.existsSync(album)).to.equal(false);
    expect((await clean({ clean: true })).left).to.deep.equal([]);
  });

  it('should stop without fzx or a beets config', async () => {
    expect(
      await youtubeCommand.func({
        options: { terms: [], switches: {} },
        config: config(),
        spawn: () => ({ error: new Error('ENOENT') })
      })
    ).to.equal(false);
    expect(process.exitCode).to.equal(1);
    process.exitCode = 0;
    expect(
      await youtubeCommand.func({
        options: { terms: ['ImKY6TZEyrI'], switches: {} },
        config: config(),
        readBeets: () => null
      })
    ).to.equal(false);
    expect(process.exitCode).to.equal(1);
  });
});
