const path = require('path');
const playlistFunc = require('../../../lib/commands/playlist.js').func;
const { resetSandbox, checkFileExists, readFile } = require('../../utils.js');

describe('Playlist Command', () => {
  const dirTarget = path.join(process.cwd(), 'test/data/sandbox');
  const config = {
    rating: { tag: 'POPM', max: 5 },
    // write playlists into the sandbox, which is reset before each test
    playlist: {
      outputPath: 'test.m3u',
      outputDirectory: dirTarget
    },
    views: {
      table: {
        tags: [{ name: 'rating' }, { name: 'artist' }, { name: 'title' }, { name: 'album' }]
      }
    },
    mpd: {
      baseDirectory: process.cwd()
    },
    library: {
      tags: [
        {
          name: 'artist',
          id: 'TPE1',
          viewIndex: 1
        },
        {
          name: 'title',
          id: 'TIT2',
          viewIndex: 2
        },
        {
          name: 'album',
          id: 'TALB',
          viewIndex: 3
        },
        {
          name: 'mood',
          id: 'TXXX.Mood',
          viewIndex: 4,
          multi: true
        }
      ]
    }
  };

  let options = { switches: {}, filters: {}, assignments: {} };
  const playlistPath = path.join(config.playlist.outputDirectory, config.playlist.outputPath);

  beforeEach(function () {
    resetSandbox();
  });

  describe('No match', () => {
    const fs = require('fs');
    const empty = path.join(dirTarget, 'nothing-here');
    afterEach(() => {
      process.exitCode = 0;
    });

    it('Should leave the playlist as it was when nothing matched, unless --yes', async () => {
      fs.mkdirSync(empty, { recursive: true });
      fs.writeFileSync(playlistPath, 'kept.mp3');
      await playlistFunc({ target: empty, options, config });
      expect(fs.readFileSync(playlistPath, 'utf8')).to.equal('kept.mp3');
      expect(process.exitCode).to.equal(1);
      process.exitCode = 0;
      await playlistFunc({
        target: empty,
        options: { ...options, switches: { yes: true } },
        config
      });
      expect(fs.readFileSync(playlistPath, 'utf8')).to.equal('');
      expect(process.exitCode).to.equal(0);
    });
  });

  describe('Switches', () => {
    it('Should list all files recursively if recursive switch (-r) provided or set in config', async () => {
      const newOptions = { ...options, switches: { recursive: true } };
      const results = await playlistFunc({ target: dirTarget, options: newOptions, config });
      expect(results.split('\n')).be.an('array').of.length(17);

      const newConfig = { ...config, recursive: true };
      const results2 = await playlistFunc({ target: dirTarget, options, config: newConfig });
      expect(results2.split('\n')).be.an('array').of.length(17);
    });

    it('Should only list files in current directory if non-recursive switch (-nr) provided', async () => {
      const newOptions = { ...options, switches: { recursive: false } };
      const results = await playlistFunc({ target: dirTarget, options: newOptions, config });
      expect(results.split('\n')).be.an('array').of.length(11);
    });
  });

  // describe('Filters', () => {
  //   it('Should filter on normal fields corectly', () => {});
  //   it('Should filter on array fields corectly', () => {});
  //   it('Should filter on rating fields corectly', () => {});
  //   it('Should only include files that match provided field filter string', async () => {
  //   const filters = { include: { album: 'Albums!!' } };
  //   const newOptions = { ...options, switches: { recursive: true }, filters };
  //   const results = await playlistFunc({ target: dirTarget, options: newOptions, config });
  //   expect(results.split('\n'))
  //     .be.an('array')
  //     .of.length(5);
  //   })
  // });

  describe('Playlist output', () => {
    options = { ...options, switches: { recursive: true } };
    it('Should output playlist file to configured directory', async () => {
      await playlistFunc({ target: dirTarget, options, config });
      const fileExists = await checkFileExists(playlistPath);
      expect(fileExists, playlistPath).to.be.true;
    });

    it('Should append m3u extension if not specified', async () => {
      const newConfig = { ...config, playlist: { ...config.playlist, outputPath: 'test' } };
      await playlistFunc({ target: dirTarget, options, config: newConfig });
      const fileExists = await checkFileExists(playlistPath);
      expect(fileExists, playlistPath).to.be.true;
    });

    it('Should output playlist with list of matching songs', async () => {
      await playlistFunc({ target: dirTarget, options, config });
      const fileContents = await readFile(playlistPath);
      expect(fileContents).to.be.a.string;
      expect(fileContents.trim().split('\n').length).to.equal(16);
    });

    it('Should keep to playlist.scope, leaving out the songs outside it', async () => {
      await playlistFunc({ target: dirTarget, options, config });
      const all = (await readFile(playlistPath)).trim().split('\n');
      const scoped = { ...config, playlist: { ...config.playlist, scope: 'rating:4.5-5' } };
      await playlistFunc({ target: dirTarget, options, config: scoped });
      const kept = (await readFile(playlistPath)).trim().split('\n');
      expect(kept.length).to.be.above(0);
      expect(kept.length).to.be.below(all.length);
      expect(all).to.include.members(kept);
    });

    // it('Should output current playlist with id3 info if no target provided', async () => {});
    // it('Should output playlist for target without writing if -w not provided', async () => {});
    // it ('Should use playlist as a target for source files for new playlist if matching filename of target', () => {})
    // it ('Should use playlist as a target for source files for new playlist if matching full path of target', () => {})

    describe('-w switch', () => {
      it('Should output playlist with resolved paths based on config.mpd.baseDirectory', async () => {
        await playlistFunc({ target: dirTarget, options, config });
        const fileContents = (await readFile(playlistPath)).split('\n');
        expect(fileContents[0]).to.not.contain(process.cwd());
        expect(/^test\/data\/sandbox/.test(fileContents[0])).to.be.true;
      });
      it('Should write paths relative to a relative config.mpd.baseDirectory', async () => {
        const relativeConfig = { ...config, mpd: { baseDirectory: 'test/data/sandbox' } };
        await playlistFunc({ target: dirTarget, options, config: relativeConfig });
        const fileContents = (await readFile(playlistPath)).trim().split('\n');
        expect(fileContents).to.include('dir1/testFile01.mp3');
        fileContents.forEach(line => expect(line).to.not.match(/^\/|\/\//));
      });

      // it('Should throw an error if directory does not exist', async () => {});
      // it('Should throw an error if directory not writeable', async () => {});
      // it('Should prompt for confirmation if playlist will be overwritten', async () => {});

      it('Should write playlist to custom filename if parameter to -w switch provided', async () => {
        const newName = 'Custom Name Wtih Spaces.m3u';
        const newPath = path.join(config.playlist.outputDirectory, newName);
        const newOptions = { ...options, switches: { write: newName } };
        await playlistFunc({ target: dirTarget, options: newOptions, config });
        const fileExists = await checkFileExists(newPath);
        expect(fileExists, newPath).to.be.true;
      });

      it('Should attach m3u extension if not provided with custom filename', async () => {
        const newName = 'Custom Name Wtih Spaces';
        const newPath = path.join(config.playlist.outputDirectory, `${newName}.m3u`);
        const newOptions = { ...options, switches: { write: newName } };
        await playlistFunc({ target: dirTarget, options: newOptions, config });
        const fileExists = await checkFileExists(newPath);
        expect(fileExists, newPath).to.be.true;
      });

      it('Should write playlist to directory if -w switch provided with path ', async () => {});
      // it('Should create directory if not exists if -w switch provided with path', async () => {});
    });
  });
});
