const { expect } = require('chai');
const sinon = require('sinon');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase } = require('../db/database.js');
const {
  artistGrouping,
  genreGrouping,
  downloadAndImport,
  downloadLeftovers,
  execOutput,
  runShown,
  downloadArgs,
  downloadFrames,
  libraryPaths,
  prepareVideos,
  videoIdOf
} = require('./import.js');

describe('YouTube import', () => {
  const beets = {
    paths: {
      'grouping:IndieRock.Artists': 'Rated/Rock/Indie/Artists/$albumartist',
      'grouping:IndieRock.Singles': 'Rated/Rock/Indie/Singles/$artist - $title',
      'grouping:Folk.Artists': 'Rated/Folk/Artists/$albumartist',
      default: 'Unrated/$albumartist'
    }
  };
  // songs: [path, { frame: value }]
  const withSongs = songs => {
    const db = openDatabase(':memory:');
    songs.forEach(([songPath, tags], i) => {
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(
        i + 1,
        songPath
      );
      Object.entries(tags).forEach(([frame, value]) =>
        db
          .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
          .run(i + 1, frame, value)
      );
    });
    return db;
  };
  const library = () =>
    withSongs([
      ['a/1.mp3', { TPE1: 'Mazzy Star', TIT2: 'Fade Into You', TIT1: 'IndieRock.Artists' }],
      ['a/2.mp3', { TPE1: 'mazzy star', TIT2: 'Halah', TIT1: 'IndieRock.Artists' }],
      ['a/3.mp3', { TPE1: 'Mazzy Star', TIT2: 'Other', TIT1: 'Folk.Artists' }],
      ['b/1.mp3', { TPE1: 'Folk Band', TIT2: 'Tune', TIT1: 'Folk.Artists' }],
      ['b/2.mp3', { TPE1: 'Nowhere', TIT2: 'Tune', TIT1: 'Unknown.Artists' }],
      ['u/1.mp3', { TPE1: 'Mazzy Star', TIT2: 'Into Dust', 'TXXX.yt_video_id': '04J0ihSeIuI' }]
    ]);

  it("should hint the Singles grouping most songs sharing the artist's genres have, from three songs", () => {
    const db = library();
    const genre = db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.sp_genres', ?)"
    );
    db.prepare("INSERT INTO songs (id, path, mtime, size) VALUES (7, 'c/1.mp3', 0, 0)").run();
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (7, 'TIT1', 'IndieRock.Artists')"
    ).run();
    // Mazzy Star's songs and another band's are dream pop and shoegaze, the folk band's folk
    [1, 2, 3, 7].forEach(id => genre.run(id, 'dream pop'));
    [1, 2].forEach(id => genre.run(id, 'shoegaze'));
    genre.run(4, 'folk');
    expect(genreGrouping(db, ['Shoegaze', 'dream pop'], beets)).to.equal('IndieRock.Singles');
    // one folk song is too few to go by, and no genres give no hint
    expect(genreGrouping(db, ['folk'], beets)).to.equal(null);
    expect(genreGrouping(db, [], beets)).to.equal(null);
    db.close();
  });

  it('should read a video id out of its urls', () => {
    expect(videoIdOf('https://www.youtube.com/watch?v=ImKY6TZEyrI&t=4')).to.equal('ImKY6TZEyrI');
    expect(videoIdOf('https://youtu.be/o4m5jQy5A2U')).to.equal('o4m5jQy5A2U');
    expect(videoIdOf('https://music.youtube.com/watch?v=04J0ihSeIuI&list=x')).to.equal(
      '04J0ihSeIuI'
    );
    expect(videoIdOf('https://www.youtube.com/shorts/abcdefghijk')).to.equal('abcdefghijk');
    expect(videoIdOf(' 04J0ihSeIuI ')).to.equal('04J0ihSeIuI');
    expect(videoIdOf('mazzy star')).to.equal(null);
  });

  it("should hint the Singles grouping of the artist's most used grouping", () => {
    const db = library();
    expect(artistGrouping(db, 'MAZZY STAR', beets)).to.equal('IndieRock.Singles');
    // no Singles rule: the grouping itself
    expect(artistGrouping(db, 'Folk Band', beets)).to.equal('Folk.Artists');
    // groupings beets has no rule for, and unknown artists, give none
    expect(artistGrouping(db, 'Nowhere', beets)).to.equal(null);
    expect(artistGrouping(db, 'Someone', beets)).to.equal(null);
    expect(artistGrouping(db, '', beets)).to.equal(null);
    db.close();
  });

  it('should save the best audio as mp3 with a square cover', () => {
    const args = downloadArgs('/d/id.info.json', '/d');
    expect(args).to.include.members([
      '--load-info-json',
      '/d/id.info.json',
      '-x',
      '--embed-thumbnail'
    ]);
    expect(args[args.indexOf('--audio-format') + 1]).to.equal('mp3');
    expect(args[args.indexOf('--audio-quality') + 1]).to.equal('0');
    expect(args[args.indexOf('-o') + 1]).to.equal('/d/%(id)s.%(ext)s');
    expect(args[args.indexOf('--ppa') + 1]).to.match(/^ThumbnailsConvertor\+ffmpeg_o:.*crop="'/);
  });

  it('should write the tags, the video id and url, and the grouping hint', () => {
    const config = { tags: [{ name: 'year', id: 'TYER' }] };
    const frames = downloadFrames(config, {
      id: 'ImKY6TZEyrI',
      tags: { artist: 'Mazzy Star', title: 'Fade Into You', album: null, year: '1993' },
      hint: 'IndieRock.Singles'
    });
    expect(frames).to.deep.equal({
      TPE1: 'Mazzy Star',
      TIT2: 'Fade Into You',
      TYER: '1993',
      userDefinedText: [
        { description: 'yt_video_id', value: 'ImKY6TZEyrI' },
        { description: 'yt_url', value: 'https://www.youtube.com/watch?v=ImKY6TZEyrI' },
        { description: 'playlist_grouping', value: 'IndieRock.Singles' }
      ]
    });
    expect(downloadFrames(config, { id: 'x', tags: { artist: 'A', title: 'T' } }))
      .to.have.property('userDefinedText')
      .with.length(2);
  });

  it('should look the videos up, skipping those already imported or unreadable', async () => {
    const db = library();
    const infos = {
      ImKY6TZEyrI: { title: 'Mazzy Star - Fade Into You (Official Music Video)', duration: 261 },
      AAAAAAAAAAA: {
        title: 'New Song',
        artists: ['New Artist'],
        track: 'New',
        album: 'LP',
        release_year: 2001
      }
    };
    const readVideo = sinon.spy(async id => {
      if (!infos[id]) {
        throw new Error('Video unavailable');
      }
      return infos[id];
    });
    const lookup = sinon.stub().resolves({ album: 'So Tonight That I Might See', year: '1993' });
    const onVideo = sinon.spy();
    const items = await prepareVideos({
      db,
      config: {},
      beets,
      ids: ['ImKY6TZEyrI', '04J0ihSeIuI', 'BBBBBBBBBBB', 'AAAAAAAAAAA', 'ImKY6TZEyrI'],
      readVideo,
      lookup,
      onVideo
    });
    db.close();
    expect(items.map(({ id, status }) => [id, status])).to.deep.equal([
      ['ImKY6TZEyrI', 'ready'],
      ['04J0ihSeIuI', 'skipped'],
      ['BBBBBBBBBBB', 'skipped'],
      ['AAAAAAAAAAA', 'ready']
    ]);
    expect(items[0].tags).to.deep.include({
      artist: 'Mazzy Star',
      title: 'Fade Into You',
      album: 'So Tonight That I Might See',
      year: '1993',
      musicbrainz: true
    });
    expect(items[0].hint).to.equal('IndieRock.Singles');
    expect(items[0].copies).to.deep.equal(['a/1.mp3']);
    expect(items[1].reason).to.equal('already in the library');
    expect(items[2].reason).to.equal('Video unavailable');
    // YouTube's album and year: no MusicBrainz lookup
    expect(lookup.callCount).to.equal(1);
    expect(lookup.firstCall.args[0]).to.include({ artist: 'Mazzy Star', duration: 261 });
    expect(items[3].tags).to.include({ album: 'LP', musicbrainz: false });
    expect(readVideo.callCount).to.equal(3);
    expect(onVideo.withArgs('looking').callCount).to.equal(4);
  });

  it('should take the video itself as the music video, or search for one when it is the audio alone', async () => {
    const prepare = async (title, find) => {
      const db = library();
      const [item] = await prepareVideos({
        db,
        config: {},
        beets,
        ids: ['o4m5jQy5A2U'],
        readVideo: async id => ({ id, title, channel: 'Anyone' }),
        lookup: async () => null,
        find
      });
      db.close();
      return item;
    };
    const none = async () => expect.fail('no search is needed');
    const own = 'https://www.youtube.com/watch?v=o4m5jQy5A2U';
    expect((await prepare('Mazzy Star - Halah', none)).video.url).to.equal(own);
    const found = { video: { url: 'u' }, candidates: [] };
    expect((await prepare('Mazzy Star - Halah (Lyrics)', async () => found)).video.url).to.equal(
      'u'
    );
    const failed = await prepare('Mazzy Star - Halah (Audio)', async () => {
      throw new Error('offline');
    });
    expect(failed).to.include({ status: 'ready', video: null });
    const frames = downloadFrames({}, { id: 'x', tags: {}, video: { url: own } });
    expect(frames.userDefinedText).to.deep.include({ description: 'video_url', value: own });
  });

  it('should keep the guessed tags when MusicBrainz fails', async () => {
    const db = library();
    const [item] = await prepareVideos({
      db,
      config: {},
      beets,
      ids: ['ImKY6TZEyrI'],
      readVideo: async () => ({ title: 'Mazzy Star - Halah' }),
      lookup: sinon.stub().rejects(new Error('MusicBrainz search failed: HTTP 503'))
    });
    db.close();
    expect(item.status).to.equal('ready');
    expect(item.tags).to.include({ title: 'Halah', album: null, musicbrainz: false });
    expect(item.lookupError).to.include('503');
  });

  describe('download and import', () => {
    let directory;
    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-youtube-'));
    });
    afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

    const item = (id, artist = 'A', title = 'T') => ({
      id,
      info: { id },
      tags: { artist, title },
      status: 'ready'
    });

    it('should download, tag and import the videos with beets as singletons', async () => {
      const config = { sync: { downloadDirectory: directory }, tags: [] };
      const youtube = path.join(directory, 'youtube');
      // yt-dlp saves <id>.mp3 from the info file, except for the failing video
      const run = sinon.spy(async (command, args) => {
        const info = JSON.parse(fs.readFileSync(args[args.indexOf('--load-info-json') + 1]));
        if (info.id === 'fail0000000') {
          // what it saved before it failed
          fs.writeFileSync(path.join(youtube, 'fail0000000.webm.part'), 'half');
          fs.writeFileSync(path.join(youtube, 'fail0000000.jpg'), 'thumbnail');
          throw new Error('yt-dlp exited with 1');
        }
        fs.writeFileSync(path.join(youtube, `${info.id}.mp3`), 'audio');
      });
      const writeTags = sinon.stub().returns(true);
      // beets moves the files it imports and logs the one it skips
      const runBeet = sinon.spy(async args => {
        const log = args[args.indexOf('-l') + 1];
        fs.writeFileSync(log, `skip ${path.join(youtube, 'skip0000000.mp3')}\n`);
        fs.rmSync(path.join(youtube, 'good0000000.mp3'));
      });
      const items = [item('good0000000'), item('fail0000000'), item('skip0000000')];
      const result = await downloadAndImport({ config, items, run, runBeet, writeTags });
      expect(run.firstCall.args[0]).to.equal('yt-dlp');
      expect(writeTags.callCount).to.equal(2);
      expect(writeTags.firstCall.args[1]).to.equal(path.join(youtube, 'good0000000.mp3'));
      const beetArgs = runBeet.firstCall.args[0];
      expect(beetArgs.slice(0, 4)).to.deep.equal(['import', '-s', '-q', '-A']);
      expect(beetArgs.slice(-2)).to.deep.equal([
        path.join(youtube, 'good0000000.mp3'),
        path.join(youtube, 'skip0000000.mp3')
      ]);
      expect(result.imported.map(({ id }) => id)).to.deep.equal(['good0000000']);
      expect(result.skipped.map(({ id }) => id)).to.deep.equal(['skip0000000']);
      expect(items[1]).to.include({ status: 'failed', reason: 'yt-dlp exited with 1' });
      // the info files and the failed video's partial files are removed, the skipped mp3 stays
      expect(fs.readdirSync(youtube).filter(name => !name.endsWith('.log'))).to.deep.equal([
        'skip0000000.mp3'
      ]);
      expect(downloadLeftovers(config)).to.deep.equal([
        path.join(youtube, 'beets-import.log'),
        path.join(youtube, 'skip0000000.mp3')
      ]);
    });

    it('should list the youtube and discography leftovers', () => {
      const config = { sync: { downloadDirectory: directory } };
      expect(downloadLeftovers(config)).to.deep.equal([]);
      fs.mkdirSync(path.join(directory, 'youtube'));
      fs.mkdirSync(path.join(directory, 'discography', 'rg-1'), { recursive: true });
      fs.writeFileSync(path.join(directory, 'youtube', 'skip0000000.mp3'), 'audio');
      expect(downloadLeftovers(config)).to.deep.equal([
        path.join(directory, 'youtube', 'skip0000000.mp3'),
        path.join(directory, 'discography', 'rg-1')
      ]);
    });

    it('should stop a yt-dlp that takes too long', async () => {
      const started = Date.now();
      const looked = await execOutput('sleep', ['5'], { timeoutMs: 100 }).catch(err => err);
      expect(looked.message).to.equal('sleep was stopped after 0 s');
      const shown = await runShown('sleep', ['5'], { timeoutMs: 100 }).catch(err => err);
      expect(shown.message).to.equal('sleep was stopped after 0 s');
      expect(Date.now() - started).to.be.below(3000);
      expect(await execOutput('echo', ['ok'])).to.equal('ok\n');
    });

    it('should not run beets when no download succeeded', async () => {
      const config = { sync: { downloadDirectory: directory }, tags: [] };
      const runBeet = sinon.spy();
      const result = await downloadAndImport({
        config,
        items: [item('fail0000000')],
        run: async () => {},
        runBeet
      });
      expect(runBeet.called).to.equal(false);
      expect(result.imported).to.deep.equal([]);
    });
  });

  it('should find the library path of each imported video', () => {
    const db = library();
    expect(libraryPaths(db, ['04J0ihSeIuI', 'missing0000'])).to.deep.equal({
      '04J0ihSeIuI': 'u/1.mp3',
      missing0000: null
    });
    db.close();
  });
});
