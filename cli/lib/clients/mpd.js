const _ = require('lodash');
const { MpdClient, cmd } = require('musicman-common/mpd/MpdClient.js');
const logger = require('../utils/logger.js');

const connectMpd = ({ port, host }, { timeout = 2000 } = {}) =>
  new Promise((resolve, reject) => {
    const mpdClient = MpdClient.connect({ port, host });

    // an unreachable host never errors on its own, give up after timeout
    const timer = setTimeout(() => {
      if (mpdClient.socket) {
        mpdClient.socket.destroy();
      }
      reject(new Error(`timed out connecting to ${host}:${port}`));
    }, timeout);

    // MPD may hang up without greeting
    mpdClient.on('end', () => {
      clearTimeout(timer);
      reject(new Error(`${host}:${port} closed the connection`));
    });

    mpdClient.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });

    mpdClient.on('ready', async () => {
      clearTimeout(timer);
      resolve(mpdClient);
    });
  });

const getCurrentSong = async mpdClient => {
  const currentSong = await mpdClient.sendCommandAsync('currentsong');
  const status = await mpdClient.sendCommandAsync('status');
  return status.state === 'play' ? currentSong : false;
};

// current song if MPD is reachable, otherwise false so commands with explicit targets still work
const getAvailableSong = async (mpdConfig, options) => {
  let mpdClient;
  try {
    mpdClient = await connectMpd(mpdConfig, options);
    return await getCurrentSong(mpdClient);
  } catch (err) {
    logger.warn(`MPD is not available (${err.message}), continuing without the current song`);
    return false;
  } finally {
    // close the connection so the process can exit once output is flushed
    if (mpdClient && mpdClient.socket) {
      mpdClient.socket.destroy();
    }
  }
};

// commands per MPD command list, well under MPD's default max_command_list_size
const commandListSize = 500;

/**
 * Adds songs (paths relative to the MPD music directory) to the queue. With replace the queue is
 * cleared first and playback starts with the new songs, in modes ({ random: 0, ... }) when given.
 */
const queueSongs = async (mpdConfig, songPaths, { replace = false, modes = {} } = {}) => {
  const mpdClient = await connectMpd(mpdConfig);
  try {
    const adds = songPaths.map(songPath => cmd('add', [songPath]));
    const commands = replace
      ? [
          cmd('clear', []),
          ..._.map(modes, (value, mode) => cmd(mode, [value])),
          ...adds,
          cmd('play', [])
        ]
      : adds;
    for (const chunk of _.chunk(commands, commandListSize)) {
      await mpdClient.sendCommandListAsync(chunk);
    }
    return songPaths.length;
  } finally {
    mpdClient.socket.destroy();
  }
};

const wait = ms =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

/**
 * Has MPD rescan a folder of its music directory (a relative path) and waits until the update is done,
 * so songs just put there can be queued. Rejects after timeoutMs.
 */
const updateFolder = async (
  mpdConfig,
  folder,
  { connect = connectMpd, timeoutMs = 120000, pollMs = 250, sleep = wait } = {}
) => {
  const mpdClient = await connect(mpdConfig);
  try {
    await mpdClient.sendCommandListAsync([cmd('update', [folder])]);
    const deadline = Date.now() + timeoutMs;
    while (_.has(await mpdClient.sendCommandAsync('status'), 'updating_db')) {
      if (Date.now() > deadline) {
        throw new Error(`MPD did not finish updating ${folder} in ${timeoutMs / 1000}s`);
      }
      await sleep(pollMs);
    }
  } finally {
    mpdClient.socket.destroy();
  }
};

/**
 * Inserts songs (paths relative to the MPD music directory) right after the current song, in order
 * (positions +0, +1, ...); without a current song they are appended. In random mode, where places do not
 * matter, they get priorities, so they still play next. Resolves to how many were queued.
 */
const queueNext = async (mpdConfig, songPaths, { connect = connectMpd } = {}) => {
  if (songPaths.length === 0) {
    return 0;
  }
  const mpdClient = await connect(mpdConfig);
  try {
    const status = await mpdClient.sendCommandAsync('status');
    const current = _.has(status, 'song');
    const adds = songPaths.map((songPath, i) =>
      cmd('add', current ? [songPath, `+${i}`] : [songPath])
    );
    const first = Number(status.song) + 1;
    const priorities =
      current && status.random === '1'
        ? songPaths.map((songPath, i) => cmd('prio', [Math.max(1, 255 - i), first + i]))
        : [];
    for (const chunk of _.chunk([...adds, ...priorities], commandListSize)) {
      await mpdClient.sendCommandListAsync(chunk);
    }
    return songPaths.length;
  } finally {
    mpdClient.socket.destroy();
  }
};

module.exports = {
  connectMpd,
  getAvailableSong,
  getCurrentSong,
  queueNext,
  queueSongs,
  updateFolder
};
