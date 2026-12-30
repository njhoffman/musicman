const fs = require('fs');
const os = require('os');
const path = require('path');

const { albumFrames, importAlbum, matchAlbum, searchAlbums } = require('./download.js');

describe('discography download', () => {
  const track = (title, length, position) => ({
    id: `t${position}`,
    title,
    length,
    position,
    recording: { id: `r${position}` },
    'artist-credit': [{ name: 'Radiohead', artist: { id: 'artist' } }]
  });
  const release = (id, ...tracks) => ({ id, media: [{ tracks }] });
  const ok = release('ok', track('Airbag', 284000, 1), track('Lucky', 259000, 2));
  const video = (id, title, duration) => ({ id, title, duration });
  const album = {
    title: 'OK Computer',
    tracks: [video('v1', 'Airbag', 288), video('v2', 'Lucky - Remastered', 260)]
  };

  describe('matchAlbum', () => {
    it('should give the release that is the album, with the video of each song', () => {
      const longer = release('longer', track('Airbag', 284000, 1), track('Lucky', 270000, 2));
      const found = matchAlbum([longer, ok], [{ title: 'X', tracks: [] }, album]);
      expect(found.release.id).to.equal('ok');
      expect(found.tracks.map(({ videoId, title }) => [videoId, title])).to.deep.equal([
        ['v1', 'Airbag'],
        ['v2', 'Lucky']
      ]);
    });

    it('should refuse one with other songs, lengths or a song that cannot be played', () => {
      const refused = tracks => expect(matchAlbum([ok], [{ title: 'x', tracks }])).to.equal(null);
      refused(album.tracks.slice(0, 1));
      refused([album.tracks[0], video('v2', 'Karma Police', 260)]);
      refused([album.tracks[0], video('v2', 'Lucky', 300)]);
      refused([album.tracks[0], video('v2', 'Lucky', null)]);
      refused([...album.tracks].reverse());
      expect(matchAlbum([], [album])).to.equal(null);
    });

    it('should number the songs of several discs', () => {
      const discs = {
        id: 'two',
        media: [{ tracks: [track('Airbag', 284000, 1)] }, { tracks: [track('Lucky', 259000, 1)] }]
      };
      const { tracks } = matchAlbum([discs], [album]);
      expect(tracks.map(({ disc, discs: of, position }) => [disc, of, position])).to.deep.equal([
        [1, 2, 1],
        [2, 2, 1]
      ]);
    });
  });

  it('should search YouTube Music for albums, without those it cannot read', async () => {
    const exec = sinon.spy(async (command, args) => {
      const url = args[args.length - 1];
      if (url.includes('search')) {
        return JSON.stringify({ entries: [{ url: 'bad' }, { url: 'good' }] });
      }
      if (url === 'bad') {
        throw new Error('gone');
      }
      return JSON.stringify({ title: 'Album - OK Computer', entries: album.tracks });
    });
    expect(await searchAlbums({ artist: 'Radiohead', title: 'OK?' }, { exec })).to.deep.equal([
      album
    ]);
    expect(exec.firstCall.args[1].pop()).to.equal(
      'https://music.youtube.com/search?q=Radiohead%20OK%3F#albums'
    );
  });

  describe('importing', () => {
    const item = {
      id: 'group',
      artist: 'Radiohead',
      artistId: 'artist',
      title: 'OK Computer',
      year: '1997',
      type: 'album'
    };
    let directory;
    let config;
    let found;
    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discography-'));
      config = { sync: { downloadDirectory: directory } };
      found = matchAlbum([ok], [album]);
    });
    afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

    const run = async (command, args) =>
      fs.writeFileSync(args[args.length - 1].replace('%(id)s.%(ext)s', `${current}.mp3`), 'audio');
    let current;
    const readVideo = async id => {
      current = id;
      return { id };
    };

    it('should write the tags beets files an album by', () => {
      const frames = albumFrames(found.tracks[1], { item, release: ok, hint: 'IndieRock.Artists' });
      expect(frames).to.include({
        TPE1: 'Radiohead',
        TPE2: 'Radiohead',
        TIT2: 'Lucky',
        TALB: 'OK Computer',
        TYER: '1997',
        TRCK: '2/2',
        TPOS: '1/1'
      });
      expect(`${frames.UFID[0].identifier}`).to.equal('r2');
      expect(frames.userDefinedText).to.deep.include.members([
        { description: 'MusicBrainz Album Type', value: 'album' },
        { description: 'MusicBrainz Release Group Id', value: 'group' },
        { description: 'playlist_grouping', value: 'IndieRock.Artists' }
      ]);
    });

    it('should download, tag and import every song as an album', async () => {
      const written = [];
      const runBeet = sinon.spy(async args => {
        const folder = args[args.length - 1];
        fs.readdirSync(folder).forEach(name => fs.rmSync(path.join(folder, name)));
      });
      const count = await importAlbum(item, found, {
        config,
        run,
        readVideo,
        runBeet,
        writeTags: (frames, file) => written.push([frames.TIT2, path.basename(file)])
      });
      expect(count).to.equal(2);
      expect(written).to.deep.equal([
        ['Airbag', 'v1.mp3'],
        ['Lucky', 'v2.mp3']
      ]);
      const [args] = runBeet.firstCall.args;
      expect(args).to.include.members(['import', '-q', '-A']);
      // not as singletons
      expect(args).not.to.include('-s');
      expect(fs.existsSync(path.join(directory, 'discography', 'group'))).to.equal(false);
    });

    it('should import nothing when a song fails, and tell when beets leaves them', async () => {
      const runBeet = sinon.stub().resolves();
      // a download that leaves its partial file behind
      const failing = sinon.spy(async (command, args) => {
        fs.writeFileSync(
          args[args.length - 1].replace('%(id)s.%(ext)s', `${current}.webm.part`),
          'half'
        );
        throw new Error('yt-dlp exited with 1');
      });
      const sleep = sinon.stub().resolves();
      const deps = { config, readVideo, runBeet, sleep, writeTags: () => true };
      let err = await importAlbum(item, found, { ...deps, run: failing }).catch(e => e);
      expect(err.message).to.equal('yt-dlp exited with 1');
      expect(failing.callCount).to.equal(4);
      expect(fs.readdirSync(path.join(directory, 'discography', item.id))).to.deep.equal([]);
      expect(runBeet.called).to.equal(false);
      err = await importAlbum(item, found, { ...deps, run }).catch(e => e);
      expect(err.message).to.match(/^beets left 2 of 2 songs/);
    });
  });
});
