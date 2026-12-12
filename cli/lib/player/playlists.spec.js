const { expect } = require('chai');
const { browsePlaylists, mpdArg, mpdPlaylistNames, playlistService } = require('./playlists.js');

describe('Playlists to play', () => {
  const player = (source, state) => {
    const calls = [];
    return {
      calls,
      source,
      state: async () => ({ state }),
      pause: async () => calls.push('pause'),
      stop: async () => calls.push('stop')
    };
  };
  const spotifyClient = ({ items, fail = false } = {}) => {
    const requests = [];
    return {
      requests,
      paginate: async () => {
        if (fail) {
          throw new Error('offline');
        }
        return items;
      },
      request: async (method, url, body) => requests.push([method, url, body])
    };
  };
  const device = { id: 'dev 1', name: 'charon' };

  it('should quote MPD names and read listplaylists replies', () => {
    expect(mpdArg('Say "hi" \\ there')).to.equal('"Say \\"hi\\" \\\\ there"');
    expect(
      mpdPlaylistNames('playlist: hot\nLast-Modified: 2026-01-01\nplaylist: Nas\nOK\n')
    ).to.deep.equal(['hot', 'Nas']);
  });

  it('should list MPD and Spotify playlists together, A to Z', async () => {
    const api = spotifyClient({
      items: [
        { id: 'p1', name: 'Lounge' },
        { id: 'p2', name: 'drive' }
      ]
    });
    const service = playlistService({
      mpdSend: async () => 'playlist: hot\nplaylist: Nas\n',
      client: () => api
    });
    expect(await service.list()).to.deep.equal([
      { source: 'spotify', id: 'p2', name: 'drive' },
      { source: 'mpd', id: 'hot', name: 'hot' },
      { source: 'spotify', id: 'p1', name: 'Lounge' },
      { source: 'mpd', id: 'Nas', name: 'Nas' }
    ]);
  });

  it('should list the cached Spotify playlists when Spotify cannot be asked, and no MPD ones without MPD', async () => {
    const service = playlistService({
      mpdSend: async () => {
        throw new Error('MPD is down');
      },
      client: () => spotifyClient({ fail: true }),
      cached: () => [
        { id: 'liked', name: 'Liked Songs' },
        { id: 'p1', name: 'Lounge' }
      ]
    });
    expect(await service.list()).to.deep.equal([{ source: 'spotify', id: 'p1', name: 'Lounge' }]);
  });

  it('should load an MPD playlist in place of the queue, pausing Spotify', async () => {
    const sent = [];
    const spotify = player('spotify', 'playing');
    const remote = player('spotify', 'paused');
    const mpd = player('mpd', 'paused');
    const service = playlistService({
      mpdSend: async command => sent.push(command),
      client: () => spotifyClient(),
      players: [spotify, mpd, remote]
    });
    expect(await service.play({ source: 'mpd', id: 'hot', name: 'hot' })).to.equal(
      'Playing hot in MPD'
    );
    expect(sent).to.deep.equal([
      'listplaylist "hot"',
      'command_list_begin\nclear\nload "hot"\nplay\ncommand_list_end'
    ]);
    expect(spotify.calls).to.deep.equal(['pause']);
    expect(remote.calls).to.be.empty;
    expect(mpd.calls).to.be.empty;
  });

  it('should leave the queue and Spotify alone when the MPD playlist is gone', async () => {
    const sent = [];
    const spotify = player('spotify', 'playing');
    const service = playlistService({
      mpdSend: async command => {
        if (command.startsWith('listplaylist')) {
          throw new Error('No such playlist');
        }
        sent.push(command);
      },
      client: () => spotifyClient(),
      players: [spotify]
    });
    let error;
    try {
      await service.play({ source: 'mpd', id: 'gone', name: 'gone' });
    } catch (err) {
      error = err;
    }
    expect(error.message).to.equal('No such playlist');
    expect(sent).to.be.empty;
    expect(spotify.calls).to.be.empty;
  });

  it('should play a Spotify playlist on the device found, stopping MPD', async () => {
    const api = spotifyClient();
    const mpd = player('mpd', 'playing');
    const service = playlistService({
      mpdSend: async () => {},
      client: () => api,
      players: [mpd],
      playDevice: async () => device
    });
    expect(await service.play({ source: 'spotify', id: 'p1', name: 'Lounge' })).to.equal(
      'Playing Lounge on charon'
    );
    expect(mpd.calls).to.deep.equal(['stop']);
    expect(api.requests).to.deep.equal([
      ['PUT', '/me/player/play?device_id=dev%201', { context_uri: 'spotify:playlist:p1' }]
    ]);
  });

  it('should leave MPD playing when no Spotify device can play', async () => {
    const mpd = player('mpd', 'playing');
    const service = playlistService({
      mpdSend: async () => {},
      client: () => spotifyClient(),
      players: [mpd],
      playDevice: async () => null
    });
    let error;
    try {
      await service.play({ source: 'spotify', id: 'p1', name: 'Lounge' });
    } catch (err) {
      error = err;
    }
    expect(error.message).to.match(/No Spotify Connect device/);
    expect(mpd.calls).to.be.empty;
  });

  describe('browsePlaylists', () => {
    const ui = pick => {
      const told = [];
      const shown = [];
      return {
        told,
        shown,
        choose: async menu => {
          shown.push(menu);
          return pick;
        },
        tell: async text => told.push(text)
      };
    };
    const playlists = [
      { source: 'mpd', id: 'hot', name: 'hot' },
      { source: 'spotify', id: 'p1', name: 'Lounge' }
    ];

    it('should mark each playlist with its source icon and play the one picked', async () => {
      const played = [];
      const view = ui(1);
      await browsePlaylists({
        ui: view,
        icons: { mpd: 'M', spotify: 'S' },
        service: {
          list: async () => playlists,
          play: async playlist => {
            played.push(playlist.id);
            return `Playing ${playlist.name}`;
          }
        }
      });
      expect(view.shown[0].options.map(({ label }) => label)).to.deep.equal([
        'M  hot',
        'S  Lounge'
      ]);
      expect(played).to.deep.equal(['p1']);
      expect(view.told).to.deep.equal(['Playing Lounge']);
    });

    it('should play nothing when called off, and say why a playlist could not play', async () => {
      const service = {
        list: async () => playlists,
        play: async () => {
          throw new Error('MPD is down');
        }
      };
      const closed = ui(null);
      await browsePlaylists({ ui: closed, service });
      expect(closed.told).to.be.empty;
      const failed = ui(0);
      await browsePlaylists({ ui: failed, service });
      expect(failed.told).to.deep.equal(['Could not play hot: MPD is down']);
    });
  });
});
