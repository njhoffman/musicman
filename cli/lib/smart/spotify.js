const _ = require('lodash');
const { parsePlaylistId } = require('musicman-common/config/validator.js');

const {
  ensurePlaylist,
  playlistTracks,
  replaceTracks,
  userPlaylists
} = require('../spotify/shuffle.js');
const { ignorePlaylistId, playlistTargets } = require('../sync/targets.js');
const { smartSongs } = require('./songs.js');

/**
 * Smart playlists kept on Spotify: those marked with spotify in smart.yml each have a private playlist
 * of their own that a push makes exactly the songs they find, in their order. Songs without a Spotify
 * id are left out. What is changed in such a playlist on Spotify is undone by the next push.
 */

// the id of a preset's playlist, null while it has none (spotify: true)
const playlistOf = ({ spotify }) => (_.isString(spotify) ? parsePlaylistId(spotify) : null);

const playlistUrl = id => `https://open.spotify.com/playlist/${id}`;

// the playlists sync keeps by the tags or the ignore list, which a smart playlist must not rewrite
const reservedPlaylists = config =>
  new Set(_.compact([..._.map(playlistTargets(config), 'id'), ignorePlaylistId(config)]));

/**
 * What a push of presets would do, as [{ preset, id, trackIds, skipped, action }]: action is create (no
 * playlist yet), update, none (the playlist has those songs in that order), empty (no song to put
 * there, so the playlist is left as it is), or error with the message.
 */
const planSmart = async ({ presets, config, find, client, random }) => {
  const reserved = reservedPlaylists(config);
  let names = null;
  const plans = [];
  for (const preset of presets) {
    const id = playlistOf(preset);
    const plan = { preset, id };
    try {
      if (id && reserved.has(id)) {
        throw new Error('its playlist is one of sync.playlists or sync.ignorePlaylist');
      }
      const { songs } = await smartSongs(preset, { config, find, random });
      const ids = _.map(songs, ([, meta]) => (meta && meta.sp_track_id) || null);
      plan.trackIds = _.uniq(_.compact(ids));
      plan.skipped = _.reject(ids).length;
      if (plan.trackIds.length === 0) {
        plan.action = 'empty';
      } else if (id) {
        const current = (await playlistTracks(client, id)).trackIds;
        // a random order is not drawn again for the same songs
        const same =
          preset.order === 'random'
            ? _.isEqual(_.sortBy(current), _.sortBy(plan.trackIds))
            : _.isEqual(current, plan.trackIds);
        plan.action = same ? 'none' : 'update';
        plan.current = current;
      } else {
        names = names || _.map(await userPlaylists(client), ({ name }) => _.toLower(name));
        if (names.includes(_.toLower(preset.name))) {
          throw new Error(
            `Spotify already has a playlist with that name; to have it rewritten, put its URL in smart.yml (spotify: URL)`
          );
        }
        plan.action = 'create';
      }
    } catch (err) {
      plan.action = 'error';
      plan.error = err.message;
    }
    plans.push(plan);
  }
  return plans;
};

/**
 * Carries plans out, one playlist at a time: onCreated(preset, url) gets the new playlist's address
 * before its songs are added, to keep it in smart.yml. Resolves to the plans, with the error of those
 * that failed.
 */
const pushSmart = async ({ plans, client, onCreated = () => {} }) => {
  const results = [];
  for (const plan of plans) {
    let result = plan;
    if (['create', 'update'].includes(plan.action)) {
      try {
        let { id } = plan;
        if (!id) {
          ({ id } = await ensurePlaylist(client, {
            name: plan.preset.name,
            description: 'A smart playlist kept up to date by musicman.'
          }));
          onCreated(plan.preset, playlistUrl(id));
        }
        await replaceTracks(client, id, plan.trackIds, {
          record: { name: plan.preset.name, before: plan.current || [] }
        });
        result = { ...plan, id };
      } catch (err) {
        result = { ...plan, action: 'error', error: err.message };
      }
    }
    results.push(result);
  }
  return results;
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// a plan, or what came of it, in one line
const describePlan = (
  { preset, action, trackIds = [], skipped = 0, error },
  { done = false } = {}
) => {
  const count = `${plural(trackIds.length, 'song')}${skipped ? `, ${skipped} not on Spotify` : ''}`;
  return `${preset.name}: ${
    {
      create: `${done ? 'created' : 'would be created'} (${count})`,
      update: `${done ? 'updated' : 'would be updated'} (${count})`,
      none: `up to date (${count})`,
      empty: 'has no song on Spotify, left as it is there',
      error
    }[action]
  }`;
};

module.exports = { describePlan, planSmart, playlistOf, playlistUrl, pushSmart };
