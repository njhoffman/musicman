const sinon = require('sinon');
const { expect } = require('chai');
const proxyquire = require('proxyquire');

describe('MPD Client', () => {
  let mockMpdClient;
  let mpdModule;

  beforeEach(() => {
    mockMpdClient = {
      on: sinon.stub(),
      sendCommandAsync: sinon.stub()
    };

    mpdModule = proxyquire('./mpd.js', {
      'musicman-common/mpd/MpdClient.js': {
        MpdClient: {
          connect: sinon.stub().returns(mockMpdClient)
        }
      }
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  describe('connectMpd', () => {
    it('should resolve when MPD connection is ready', async () => {
      const connectPromise = mpdModule.connectMpd({ port: 6600, host: 'localhost' });

      // Simulate ready event
      const readyCallback = mockMpdClient.on.withArgs('ready').firstCall.args[1];
      readyCallback();

      const client = await connectPromise;
      expect(client).to.equal(mockMpdClient);
    });

    it('should reject when MPD connection fails', async () => {
      const connectPromise = mpdModule.connectMpd({ port: 6600, host: 'localhost' });

      // Simulate error event
      const errorCallback = mockMpdClient.on.withArgs('error').firstCall.args[1];
      const testError = new Error('Connection failed');
      errorCallback(testError);

      try {
        await connectPromise;
        expect.fail('Should have rejected');
      } catch (err) {
        expect(err.message).to.equal('Connection failed');
      }
    });
  });

  describe('a connection MPD drops', () => {
    const net = require('net');
    const { connectMpd } = require('./mpd.js');
    // an MPD that does what answer says with each connection once it got a command
    const serve = async (greeting, answer) => {
      const server = net.createServer(socket => {
        socket.on('error', () => {});
        if (greeting === null) {
          socket.destroy();
          return;
        }
        socket.write(greeting);
        socket.on('data', data => String(data).includes('status') && answer(socket));
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      return { config: { host: '127.0.0.1', port: server.address().port }, server };
    };
    const failure = promise =>
      promise.then(
        () => null,
        err => err.message
      );

    it('should fail the command that waits, and the ones after it', async () => {
      const { config, server } = await serve('OK MPD 0.23.5\n', socket => socket.destroy());
      const waiting = await connectMpd(config);
      expect(await failure(waiting.sendCommandAsync('status'))).to.equal(
        'MPD closed the connection'
      );
      const client = await connectMpd(config);
      client.socket.destroy();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(await failure(client.sendCommandAsync('status'))).to.equal(
        'MPD closed the connection'
      );
      server.close();
    });

    it('should give up on a command MPD does not answer', async () => {
      const { config, server } = await serve('OK MPD 0.23.5\n', () => {});
      const client = await connectMpd(config);
      client.commandTimeout = 10;
      expect(await failure(client.sendCommandAsync('status'))).to.equal(
        'MPD closed the connection'
      );
      server.close();
    });

    it('should fail to connect when MPD hangs up at once', async () => {
      const { config, server } = await serve(null);
      expect(await failure(connectMpd(config))).to.match(/closed the connection|ECONNRESET/);
      server.close();
    });
  });

  describe('connectMpd timeout', () => {
    it('should reject and close the socket when MPD does not respond', async () => {
      const clock = sinon.useFakeTimers();
      mockMpdClient.socket = { destroy: sinon.stub() };
      const connectPromise = mpdModule.connectMpd(
        { port: 6600, host: 'unreachable' },
        { timeout: 100 }
      );
      clock.tick(100);

      try {
        await connectPromise;
        expect.fail('Should have rejected');
      } catch (err) {
        expect(err.message).to.equal('timed out connecting to unreachable:6600');
        expect(mockMpdClient.socket.destroy).to.have.been.calledOnce;
      }
    });
  });

  describe('getAvailableSong', () => {
    it('should return the current song when MPD is available', async () => {
      const mockSong = { file: 'test.mp3' };
      mockMpdClient.sendCommandAsync.withArgs('currentsong').resolves(mockSong);
      mockMpdClient.sendCommandAsync.withArgs('status').resolves({ state: 'play' });

      const songPromise = mpdModule.getAvailableSong({ port: 6600, host: 'localhost' });
      mockMpdClient.on.withArgs('ready').firstCall.args[1]();
      expect(await songPromise).to.equal(mockSong);
    });

    it('should close the connection after reading the current song', async () => {
      mockMpdClient.socket = { destroy: sinon.stub() };
      mockMpdClient.sendCommandAsync.withArgs('currentsong').resolves({ file: 'test.mp3' });
      mockMpdClient.sendCommandAsync.withArgs('status').resolves({ state: 'play' });

      const songPromise = mpdModule.getAvailableSong({ port: 6600, host: 'localhost' });
      mockMpdClient.on.withArgs('ready').firstCall.args[1]();
      await songPromise;
      expect(mockMpdClient.socket.destroy).to.have.been.calledOnce;
    });

    it('should return false when MPD connection fails', async () => {
      const songPromise = mpdModule.getAvailableSong({ port: 6600, host: 'localhost' });
      mockMpdClient.on.withArgs('error').firstCall.args[1](new Error('connect ECONNREFUSED'));
      expect(await songPromise).to.be.false;
    });
  });

  describe('getCurrentSong', () => {
    it('should return current song when playing', async () => {
      const mockSong = { file: 'test.mp3', artist: 'Test Artist' };
      const mockStatus = { state: 'play' };

      mockMpdClient.sendCommandAsync
        .withArgs('currentsong')
        .resolves(mockSong)
        .withArgs('status')
        .resolves(mockStatus);

      const result = await mpdModule.getCurrentSong(mockMpdClient);
      expect(result).to.deep.equal(mockSong);
    });

    it('should return false when not playing', async () => {
      const mockSong = { file: 'test.mp3' };
      const mockStatus = { state: 'pause' };

      mockMpdClient.sendCommandAsync
        .withArgs('currentsong')
        .resolves(mockSong)
        .withArgs('status')
        .resolves(mockStatus);

      const result = await mpdModule.getCurrentSong(mockMpdClient);
      expect(result).to.be.false;
    });

    it('should return false when stopped', async () => {
      const mockSong = {};
      const mockStatus = { state: 'stop' };

      mockMpdClient.sendCommandAsync
        .withArgs('currentsong')
        .resolves(mockSong)
        .withArgs('status')
        .resolves(mockStatus);

      const result = await mpdModule.getCurrentSong(mockMpdClient);
      expect(result).to.be.false;
    });
  });

  describe('MPD commands', () => {
    const { cmd } = require('musicman-common/mpd/MpdClient.js');
    const { argEscape, parseMpdReply } = require('musicman-common/mpd/utils.js');

    it('should split MPD replies on the first colon only', () => {
      expect(
        parseMpdReply('file: Artist/Live: 1999/01 - Intro: Part 1.mp3\nTitle: Intro: Part 1\nOK\n')
      ).to.deep.equal({
        file: 'Artist/Live: 1999/01 - Intro: Part 1.mp3',
        Title: 'Intro: Part 1'
      });
      expect(parseMpdReply('state: play\ntime: 12:240\nOK')).to.deep.equal({
        state: 'play',
        time: '12:240'
      });
    });

    it('should keep the full value when a reply goes through the client', async () => {
      const { MpdClient } = require('musicman-common/mpd/MpdClient.js');
      const client = new MpdClient();
      client.sendCommand = (command, callback) =>
        callback(null, 'file: Artist/Live: 1999/x.mp3\nOK\n');
      expect(await client.sendCommandAsync('currentsong')).to.deep.equal({
        file: 'Artist/Live: 1999/x.mp3'
      });
    });

    it('should escape backslashes and double quotes in arguments', () => {
      expect(argEscape('a "b" c\\d')).to.equal('"a \\"b\\" c\\\\d"');
    });

    it('should format commands without a trailing space when there are no arguments', () => {
      expect(String(cmd('clear', []))).to.equal('clear');
      expect(String(cmd('add', ['dir/song.mp3']))).to.equal('add "dir/song.mp3"');
    });
  });
  describe('updateFolder and queueNext', () => {
    const { queueNext, updateFolder } = require('./mpd.js');
    // a client whose status replies are given in turn, recording the command lists
    const fakeClient = statuses => {
      const client = {
        lists: [],
        socket: { destroy: sinon.stub() },
        sendCommandListAsync: sinon.spy(async commands => client.lists.push(commands.map(String))),
        sendCommandAsync: sinon.stub()
      };
      statuses.forEach((status, i) => client.sendCommandAsync.onCall(i).resolves(status));
      return client;
    };

    it('should update a folder and wait until MPD is done', async () => {
      const client = fakeClient([{ updating_db: '3' }, { updating_db: '3' }, { state: 'play' }]);
      const sleep = sinon.stub().resolves();
      await updateFolder({}, 'Unrated/_Singles', { connect: async () => client, sleep });
      expect(client.lists).to.deep.equal([['update "Unrated/_Singles"']]);
      expect(sleep.callCount).to.equal(2);
      expect(client.socket.destroy.called).to.equal(true);
    });

    it('should give up waiting for the update after the timeout', async () => {
      const client = fakeClient([{ updating_db: '3' }, { updating_db: '3' }]);
      let error;
      try {
        await updateFolder({}, 'x', {
          connect: async () => client,
          timeoutMs: -1,
          sleep: async () => {}
        });
      } catch (err) {
        error = err;
      }
      expect(error.message).to.include('did not finish updating x');
      expect(client.socket.destroy.called).to.equal(true);
    });

    it('should insert the songs after the current one, in order, else append them', async () => {
      const playing = fakeClient([{ state: 'play', song: '4' }]);
      expect(await queueNext({}, ['a.mp3', 'b.mp3'], { connect: async () => playing })).to.equal(2);
      expect(playing.lists).to.deep.equal([['add "a.mp3" "+0"', 'add "b.mp3" "+1"']]);
      const random = fakeClient([{ state: 'play', song: '4', random: '1' }]);
      await queueNext({}, ['a.mp3', 'b.mp3'], { connect: async () => random });
      expect(random.lists[0].slice(2)).to.deep.equal(['prio "255" "5"', 'prio "254" "6"']);
      const stopped = fakeClient([{ state: 'stop' }]);
      await queueNext({}, ['a.mp3'], { connect: async () => stopped });
      expect(stopped.lists).to.deep.equal([['add "a.mp3"']]);
      const connect = sinon.spy();
      expect(await queueNext({}, [], { connect })).to.equal(0);
      expect(connect.called).to.equal(false);
    });
  });
});
