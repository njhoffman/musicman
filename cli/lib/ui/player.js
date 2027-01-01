const _ = require('lodash');
const path = require('path');

const playerCommand = require('../commands/player.js');
const { readBack } = require('../player/back.js');
const { peekData } = require('../player/backFile.js');
const { libraryFileForPlaying, libraryFileForTrack } = require('../player/library.js');
const { choosePlayer } = require('../player/players.js');
const { HttpError } = require('./http.js');

/**
 * The player bar of the page: what MPD and Spotify do, and controlling them. Commands go through musicman
 * player, so playing songs from the page is the same side trip, with the same way back.
 */

// a player on another device is asked through Spotify's servers: not on every look at the bar
const remoteRestMs = 15000;
// the songs of MPD's queue sent to the page; Spotify tells about 20
const maxQueue = 200;
// each song for Spotify's queue takes a request, at 5 a second
const maxSpotifyAdds = 50;

const number = (value, min, max) => {
  if (!_.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, `Not a number from ${min} to ${max}: ${value}`);
  }
  return `${Math.round(value)}`;
};

// the actions of the bar: the arguments musicman player takes for a value, and what the state is then
const controls = {
  toggle: {},
  stop: {},
  next: {},
  prev: {},
  seek: { args: value => [number(value, 0, 86400)] },
  vol: { args: value => [number(value, 0, 100)], after: value => ({ volume: Math.round(value) }) },
  shuffle: { args: value => [`${value}`] },
  repeat: { args: value => [`${value}`], after: value => ({ repeat: value }) }
};

// player with its state kept for a while; rest.clear() has it asked again
const rested = (player, ms, now = Date.now) => {
  let kept = null;
  const state = () => {
    if (!kept || now() - kept.at >= ms) {
      kept = { at: now(), state: player.state() };
    }
    return kept.state;
  };
  return {
    // name is a getter
    player: Object.create(player, { state: { value: state } }),
    clear: () => {
      kept = null;
    }
  };
};

/**
 * players are those of musicman player: Spotify here, MPD, and Spotify on another device (remote).
 * client() is the Spotify user client. run is musicman player.
 */
const playerService = ({ db, config, library, players, client, run = playerCommand.run }) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const rests = _.map(players, player => rested(player, player.remote ? remoteRestMs : 0));
  const idOfPath = db.prepare('SELECT id FROM songs WHERE path = ?');
  const songIdOf = file =>
    (file && _.get(idOfPath.get(path.relative(baseDirectory, file)), 'id')) || null;

  // the library song of what a player plays, looked up again when the track or the library changed
  const lastSongs = new Map();
  const playingSong = (player, track) => {
    const key = `${library.version()}|${track.file || track.trackId || track.localUri}`;
    const last = lastSongs.get(player.source);
    if (last && last.key === key) {
      return last.id;
    }
    const id = songIdOf(libraryFileForPlaying(db, config, player, track));
    lastSongs.set(player.source, { key, id });
    return id;
  };

  // the player in use; of two paused ones the one that played last, so pause and play are of the same one
  let lastPlayed;
  const choose = async list => {
    const chosen = await choosePlayer(list, { preferred: lastPlayed });
    if (chosen.active && chosen.active.status.state === 'playing') {
      lastPlayed = chosen.active.player.source;
    }
    return chosen;
  };

  const view = ({ player, status }) => {
    const { track } = status;
    const songId = track ? playingSong(player, track) : null;
    const song = songId ? library.song(songId) : null;
    return {
      source: player.source,
      name: player.name,
      remote: Boolean(player.remote),
      state: status.state,
      volume: _.isNil(status.volume) ? null : status.volume,
      shuffle: status.shuffleMode || (status.shuffle ? 'on' : 'off'),
      repeat: status.repeat || null,
      shuffleModes: player.shuffleModes,
      repeatModes: player.repeatModes,
      queue: status.queue || null,
      track: track
        ? {
            ..._.pick(track, ['title', 'artist', 'album', 'position', 'duration']),
            artUrl: track.artUrl || null,
            songId,
            artistKey: _.get(song, 'artistKey', null)
          }
        : null
    };
  };

  /**
   * One entry per source that runs, as the page shows them: Spotify on this computer or on the other
   * device, the one in use. active is the source in use, null when nothing plays or is paused.
   */
  const state = async () => {
    const { active, all } = await choose(_.map(rests, 'player'));
    const running = _.filter(all, ({ status }) => status.state);
    const shown = _.compact(
      _.map(['mpd', 'spotify'], source =>
        active && active.player.source === source
          ? active
          : _.find(running, ({ player }) => player.source === source)
      )
    );
    const point = readBack(db);
    return {
      active: active ? active.player.source : null,
      players: _.map(shown, view),
      back: point ? { ...peekData(point), stopped: Boolean(point.stopped) } : null
    };
  };

  // one command at a time: two plays at once would mix their songs, and lose the way back
  let last = Promise.resolve();
  const inOrder = work => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
  const command = args =>
    inOrder(async () => {
      try {
        return await run({ config, client, players, ...args });
      } catch (err) {
        throw err.status && err instanceof HttpError ? err : new HttpError(409, err.message);
      } finally {
        rests.forEach(({ clear }) => clear());
      }
    });

  const target = ({ source, remote = false }) => {
    const player = _.find(
      players,
      entry => entry.source === source && Boolean(entry.remote) === Boolean(remote)
    );
    if (!player) {
      throw new HttpError(400, `No player ${source}`);
    }
    return player;
  };

  const songsOf = ids => {
    if (!_.isArray(ids) || ids.length === 0 || !_.every(ids, _.isInteger)) {
      throw new HttpError(400, 'ids must be song ids');
    }
    const songs = library.pairs(ids);
    if (songs.length === 0) {
      throw new HttpError(404, 'Those songs are not in the library any more');
    }
    return songs;
  };

  return {
    state,

    // { source, remote, action, value } of the bar
    control: async ({ source, remote, action, value }) => {
      if (!_.has(controls, action)) {
        throw new HttpError(400, `No action ${action}`);
      }
      const { args = () => [], after = () => ({}) } = controls[action];
      const words = [source, action, ...args(value)];
      // the player shown, even when another one came into use since
      await command({ players: [target({ source, remote })], options: { terms: words } });
      const now = await state();
      // the app tells of a change some moments later
      return {
        ...now,
        players: _.map(now.players, player =>
          player.source === source ? { ...player, ...after(value) } : player
        )
      };
    },

    /**
     * Plays songs in MPD as they are listed, or shuffled: a side trip, as musicman play. What went
     * before is where back goes.
     */
    play: async ({ ids, shuffle = false, label }) => {
      const songs = songsOf(ids);
      const name = _.isString(label) && label.trim() ? label.trim() : 'songs of the page';
      const { result } = await command({
        options: {
          terms: ['play', name],
          switches: shuffle ? { shuffle: true } : { straight: true },
          label: name
        },
        find: async () => songs
      });
      return { ...(await state()), done: result };
    },

    // songs after the one playing, in the player in use, as musicman add
    add: async ({ ids }) => {
      const songs = songsOf(ids);
      const { active } = await choose(players);
      const source = _.get(active, 'player.source');
      if (source === 'spotify' && songs.length > maxSpotifyAdds) {
        throw new HttpError(
          409,
          `Spotify's queue takes at most ${maxSpotifyAdds} songs at a time. Play them instead, or add fewer`
        );
      }
      const { result } = await command({
        options: { terms: [...(source === 'mpd' ? ['mpd'] : []), 'add', 'songs of the page'] },
        find: async () => songs
      });
      return { ...(await state()), done: result };
    },

    back: async () => {
      await command({ options: { terms: ['back'] } });
      return state();
    },

    // what comes next; MPD's entries have an id to jump to or take out
    queue: async source => {
      if (source === 'mpd') {
        const { length, current, tracks } = await target({ source }).queue(maxQueue);
        return {
          source,
          length,
          current,
          tracks: _.map(tracks, ({ file, ...track }) => ({
            ..._.pick(track, ['id', 'position', 'title', 'artist', 'duration']),
            songId: songIdOf(file)
          }))
        };
      }
      if (source !== 'spotify') {
        throw new HttpError(400, `No player ${source}`);
      }
      let answer;
      try {
        answer = await client().get('/me/player/queue');
      } catch (err) {
        throw new HttpError(503, err.message);
      }
      return {
        source,
        tracks: _.map(_.get(answer, 'queue', []), item => ({
          title: item.name,
          artist: _.map(item.artists, 'name').join(', '),
          duration: (item.duration_ms || 0) / 1000,
          songId: songIdOf(libraryFileForTrack(db, config, item.id))
        }))
      };
    },

    // plays an entry of MPD's queue, or takes it out (action jump or remove)
    queueEntry: async (action, id) => {
      const mpd = target({ source: 'mpd' });
      await inOrder(() => mpd[action](id)).catch(err => {
        throw new HttpError(409, err.message);
      });
      return state();
    }
  };
};

module.exports = { controls, maxSpotifyAdds, playerService, remoteRestMs };
