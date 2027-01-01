const _ = require('lodash');

const { getFilteredFiles } = require('../commands/common.js');
const { decide } = require('../recommend/decide.js');
const { recommendationPlaylists } = require('../recommend/store.js');
const { localSpotifyIds } = require('../sync/plan.js');
const { cachedIn, pushSong } = require('../sync/song.js');
const logger = require('../utils/logger.js');

// the most songs whose change goes to Spotify right away: each takes a few requests, at 5 a second. More
// wait for the next sync
const maxPushed = 50;

/**
 * Takes edits of songs to Spotify as a press in the menu does: each song is added to and removed from the
 * playlists (and Liked Songs) its change moved it into and out of, and a rating accepts a recommended song.
 * songs are { file, before } with file where the song is now and before its fields before the edit.
 * Resolves to { changes: [{ name, action }], later, error }: later when there were too many songs, error
 * when Spotify failed part of the way. Never rejects: the tags are written, and the next sync does the rest.
 */
const pushEdits = async ({ db, config, client, songs, rated, push = pushSong }) => {
  if (songs.length > maxPushed) {
    return { changes: [], later: true, error: null };
  }
  const readSongs = files => getFilteredFiles({ options: {}, config }, files);
  const refreshed = new Set();
  const changes = [];
  try {
    for (const { file, before } of songs) {
      const [[, after]] = await readSongs([file]);
      changes.push(
        ...(await push({ db, client, config, file, before, after, readSongs, refreshed }))
      );
      const trackId = rated && localSpotifyIds(db, config).get(file);
      // asked of the cache first: looking at the playlists of recommendations takes a request each
      if (trackId && _.some(recommendationPlaylists(db), ({ id }) => cachedIn(db, id, trackId))) {
        const track = { trackId, artist: after.artist, title: after.title };
        const accepted = await decide({
          db,
          client,
          config,
          track,
          decision: 'accept',
          like: false
        });
        changes.push(..._.get(accepted, 'changes', []));
      }
    }
  } catch (err) {
    logger.warn(`Spotify does not have all of it yet: ${err.message}`);
    return { changes, later: false, error: err.message };
  }
  return { changes, later: false, error: null };
};

module.exports = { maxPushed, pushEdits };
