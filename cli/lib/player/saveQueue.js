const _ = require('lodash');
const path = require('path');

const { localSpotifyIds } = require('../sync/plan.js');
const { ensurePlaylist, replaceTracks, userPlaylists } = require('../spotify/shuffle.js');

/**
 * Saving MPD's queue (the temporary playlist of musicman play, or any other) as a playlist of its own:
 * one of MPD's, which holds every song, or a private one on Spotify, which holds the songs with a
 * Spotify id. Neither ever changes a playlist that exists.
 */

const destinations = ['spotify', 'mpd'];

// the name a playlist is saved under; MPD keeps its playlists as files
const playlistName = text => {
  const name = _.trim(text);
  if (!name) {
    throw new Error('A playlist needs a name');
  }
  if (/[/\r\n]/.test(name) || name.startsWith('.')) {
    throw new Error(`A playlist name has no / and does not start with a dot, not '${name}'`);
  }
  return name;
};

const saveToMpd = async ({ mpd, name }) => {
  try {
    await mpd.save(name);
  } catch (err) {
    throw /exist/i.test(err.message)
      ? new Error(`MPD already has a playlist named '${name}'`)
      : err;
  }
};

/**
 * Saves tracks as a new private Spotify playlist, refusing a name that is taken. Resolves to { id, count }
 * (id null with dryRun, which only checks the name).
 */
const saveTracks = async ({ client, name, trackIds, description, dryRun = false }) => {
  const taken = _.some(
    await userPlaylists(client),
    playlist => _.toLower(playlist.name) === _.toLower(name)
  );
  if (taken) {
    throw new Error(`Spotify already has a playlist named '${name}'`);
  }
  if (dryRun) {
    return { id: null, count: trackIds.length };
  }
  const { id } = await ensurePlaylist(client, { name, description });
  await replaceTracks(client, id, trackIds, { record: { name, before: [] } });
  return { id, count: trackIds.length };
};

/**
 * Saves files (relative to the music directory) as a new private Spotify playlist. Resolves to
 * { id, count, skipped }, skipped the songs Spotify does not have.
 */
const saveToSpotify = async ({ client, db, config, files, name, dryRun = false }) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const ids = localSpotifyIds(db, config);
  const found = _.map(files, file => ids.get(path.join(baseDirectory, file)) || null);
  const trackIds = _.uniq(_.compact(found));
  if (trackIds.length === 0) {
    throw new Error('None of the songs in the queue has a Spotify id');
  }
  return {
    ...(await saveTracks({
      client,
      name,
      trackIds,
      description: 'Saved from a musicman temporary playlist.',
      dryRun
    })),
    skipped: _.reject(found).length
  };
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * Saves MPD's queue as name to each of to (destinations). Spotify comes first, as the one that can fail
 * half way (a name that is taken, no connection). Resolves to lines saying what was saved. Dependencies:
 * mpd (mpdPlayer), client() the Spotify user client, openDb() the library database. dryRun says what
 * would be saved (a Spotify name that is taken still fails) and saves nothing.
 */
const saveQueue = async ({ name: text, to, mpd, client, openDb, config, dryRun = false }) => {
  const saved = dryRun ? 'Would save' : 'Saved';
  const name = playlistName(text);
  const { files } = await mpd.snapshot();
  if (files.length === 0) {
    throw new Error("MPD's queue is empty, there is nothing to save");
  }
  const lines = [];
  if (to.includes('spotify')) {
    const db = openDb();
    if (!db) {
      throw new Error('No library database to find the songs on Spotify in');
    }
    try {
      const result = await saveToSpotify({ client: client(), db, config, files, name, dryRun });
      lines.push(
        `${saved} ${plural(result.count, 'song')} to the Spotify playlist '${name}'${
          result.skipped ? ` (${result.skipped} not on Spotify left out)` : ''
        }`
      );
    } finally {
      db.close();
    }
  }
  if (to.includes('mpd')) {
    if (!dryRun) {
      await saveToMpd({ mpd, name }).catch(err => {
        throw lines.length ? new Error(`${lines.join('; ')}, but not to MPD: ${err.message}`) : err;
      });
    }
    lines.push(`${saved} ${plural(files.length, 'song')} to the MPD playlist '${name}'`);
  }
  return lines;
};

module.exports = { destinations, playlistName, saveQueue, saveTracks };
