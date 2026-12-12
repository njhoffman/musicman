const _ = require('lodash');
const os = require('os');

const { likedId } = require('../sync/targets.js');

const playingStates = ['playing', 'play'];

// a name as one MPD argument: quoted, with quotes and backslashes escaped
const mpdArg = value => `"${`${value}`.replace(/(["\\])/g, '\\$1')}"`;

// the names of a listplaylists reply ("playlist: NAME" lines)
const mpdPlaylistNames = text =>
  _.compact(
    _.map(`${text || ''}`.split('\n'), line =>
      line.startsWith('playlist: ') ? line.slice('playlist: '.length) : null
    )
  );

const byName = playlists => _.sortBy(playlists, [({ name }) => _.toLower(name), 'name', 'source']);

/**
 * The playlists the menu can play, of both players whichever plays now, and playing one:
 * - list(): MPD's stored playlists and every playlist of the Spotify account (the cached ones when
 *   Spotify cannot be asked), as { source: 'mpd' | 'spotify', name, id } in one list, A to Z
 * - play(playlist): an MPD playlist replaces MPD's queue and plays, a Spotify one plays on the active
 *   Spotify device (else this computer's app); the other player stops first when it plays
 * mpdSend(command, { raw }) sends one MPD command; client() is the Spotify Web API client; players are
 * the menu's players ({ source, state(), pause(), stop() }); cached() lists the cached Spotify ones.
 */
const playlistService = ({
  mpdSend,
  client,
  players = [],
  cached = () => [],
  playDevice,
  hostname = os.hostname()
}) => {
  const spotifyPlaylists = async () => {
    try {
      const items = await client().paginate('/me/playlists?limit=50');
      return _.map(_.compact(items), ({ id, name }) => ({ source: 'spotify', id, name }));
    } catch {
      return _.map(
        _.filter(cached(), ({ id }) => id !== likedId),
        ({ id, name }) => ({ source: 'spotify', id, name })
      );
    }
  };
  const mpdPlaylists = async () => {
    try {
      return _.map(mpdPlaylistNames(await mpdSend('listplaylists', { raw: true })), name => ({
        source: 'mpd',
        id: name,
        name
      }));
    } catch {
      return [];
    }
  };
  // stops the players of the other source that play now
  const silence = async source =>
    Promise.all(
      _.map(
        _.filter(players, player => player.source !== source),
        async player => {
          try {
            const { state } = (await player.state()) || {};
            if (playingStates.includes(state)) {
              await (player.source === 'mpd' ? player.stop() : player.pause());
            }
          } catch {
            // a player that is not running has nothing to stop
          }
        }
      )
    );
  return {
    list: async () => {
      const [mpd, spotify] = await Promise.all([mpdPlaylists(), spotifyPlaylists()]);
      return byName([...mpd, ...spotify]);
    },
    play: async playlist => {
      if (playlist.source === 'mpd') {
        // a playlist gone since it was listed fails here, before the queue is cleared
        await mpdSend(`listplaylist ${mpdArg(playlist.name)}`);
        await silence('mpd');
        await mpdSend(
          [
            'command_list_begin',
            'clear',
            `load ${mpdArg(playlist.name)}`,
            'play',
            'command_list_end'
          ].join('\n')
        );
        return `Playing ${playlist.name} in MPD`;
      }
      const api = client();
      const device = await playDevice(api, hostname);
      if (!device) {
        throw new Error('No Spotify Connect device is available: start the Spotify app');
      }
      await silence('spotify');
      await api.request('PUT', `/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
        context_uri: `spotify:playlist:${playlist.id}`
      });
      return `Playing ${playlist.name} on ${device.name}`;
    }
  };
};

/**
 * The playlists of service (playlistService) in one rofi list through ui (smart/rofiUi.js), each
 * marked with the icon of its source (icons: { spotify, mpd }); the picked one plays and tell(text)
 * says so, or why it could not.
 */
const browsePlaylists = async ({ ui, service, icons = {} }) => {
  const playlists = await service.list();
  if (playlists.length === 0) {
    await ui.tell('No MPD or Spotify playlists found');
    return;
  }
  const index = await ui.choose({
    title: 'playlist',
    hint: `${playlists.length} playlists: Enter plays one`,
    options: _.map(playlists, ({ source, name }) => ({
      label: `${icons[source] || source}  ${name}`
    }))
  });
  if (_.isNil(index)) {
    return;
  }
  try {
    await ui.tell(await service.play(playlists[index]));
  } catch (err) {
    await ui.tell(`Could not play ${playlists[index].name}: ${err.message}`);
  }
};

/**
 * The playlist name stands for in playlists (from playlistService list): the one of that name, case
 * ignored, else the only one whose name holds it. Throws when none or several do (the same name in MPD
 * and Spotify: name the player, musicman player mpd playlist NAME).
 */
const namedPlaylist = (playlists, name) => {
  const wanted = _.toLower(_.trim(name));
  const exact = _.filter(playlists, playlist => _.toLower(playlist.name) === wanted);
  const found = exact.length
    ? exact
    : _.filter(playlists, playlist => _.toLower(playlist.name).includes(wanted));
  if (found.length === 1) {
    return found[0];
  }
  if (found.length === 0) {
    throw new Error(`No MPD or Spotify playlist is named ${name}`);
  }
  const shown = _.map(_.take(found, 8), playlist => `${playlist.name} (${playlist.source})`);
  throw new Error(
    `${found.length} playlists match ${name}: ${shown.join(', ')}${found.length > 8 ? ', ...' : ''}; ` +
      'give the whole name, or the player first (musicman player mpd playlist NAME)'
  );
};

/**
 * playlistService for the config: MPD through config.mpd, Spotify through client, the cached Spotify
 * playlists from readDb() (the library database, or null), playDevice (shuffle's) for where Spotify plays.
 */
const configuredPlaylists = ({ config, client, players, readDb, playDevice }) =>
  playlistService({
    // required here: players.js loads the player modules
    mpdSend: (command, options) =>
      require('./players.js').mpdCommand(config.mpd, command, undefined, options),
    client,
    players,
    playDevice,
    cached: () => {
      const db = readDb();
      return db ? db.prepare('SELECT id, name FROM spotify_playlists').all() : [];
    }
  });

module.exports = {
  browsePlaylists,
  configuredPlaylists,
  namedPlaylist,
  mpdArg,
  mpdPlaylistNames,
  playlistService
};
