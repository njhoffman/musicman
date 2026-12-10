const _ = require('lodash');
const path = require('path');

const { openLibrary } = require('../db/index.js');
const { fieldValues } = require('../commands/values.js');
const { findSongs } = require('../commands/search.js');
const { checkName, findPreset, readPresets, smartFile, writePresets } = require('./presets.js');
const { checkLimit, checkOrder, orderNames, smartSongs } = require('./songs.js');
const {
  checkTerms,
  describePreset,
  ratingField,
  rowsOf,
  termsOf,
  textField
} = require('./terms.js');

// most songs a preview lists
const previewSongs = 200;

// a song as a smart playlist lists it, its file relative to the MPD music directory
const songRow = (config, [file, meta = {}]) => ({
  artist: meta.artist || '',
  title: meta.title || path.basename(file, path.extname(file)),
  rating: _.isNil(meta.rating) ? '' : String(meta.rating),
  file: path.relative(path.resolve(config.mpd.baseDirectory), file)
});

const onSpotify = songs => _.filter(songs, ([, meta]) => meta && meta.sp_track_id).length;

// smart requires the builders, which use this module, so it is loaded when something is to play or push
const playPreset = args => require('../commands/smart.js').playPreset(args);
const pushPresets = args => require('../commands/smart.js').pushPresets(args);

/**
 * What the builders of smart playlists (the page of musicman ui, rofi, fzf) do with them. A draft is
 * { name, rows, order, limit, spotify }, rows as in terms.js. Dependencies (tests): file (smart.yml), find
 * (findSongs), open (the library database), play, push.
 */
const smartService = ({
  config,
  env = process.env,
  file = smartFile(env),
  find = findSongs,
  open = openLibrary,
  client,
  play = playPreset,
  push = pushPresets
}) => {
  // the preset a draft stands for, checked; without a name when it has none
  const presetOf = ({ name, rows, order, limit, spotify }) => {
    const terms = termsOf(rows || [], config);
    checkTerms(terms, config);
    return {
      ...(name ? { name } : {}),
      terms,
      ...(order ? { order: checkOrder(order) } : {}),
      ...(limit ? { limit: checkLimit(limit) } : {}),
      ...(spotify ? { spotify } : {})
    };
  };

  const draftOf = preset => ({
    name: preset.name,
    rows: rowsOf(preset.terms, config),
    order: preset.order || null,
    limit: preset.limit || null,
    spotify: Boolean(preset.spotify)
  });

  const songsOf = preset => smartSongs(preset, { config, find });

  return {
    orders: orderNames,

    // the smart playlists as drafts, with their filter in one line; counts adds their songs
    list: async ({ counts = true } = {}) => {
      const listed = [];
      for (const preset of readPresets(file)) {
        const draft = {
          ...draftOf(preset),
          text: describePreset(preset),
          url: _.isString(preset.spotify) ? preset.spotify : null
        };
        if (counts) {
          const { songs } = await songsOf(preset);
          draft.songs = songs.length;
          draft.songsOnSpotify = onSpotify(songs);
        }
        listed.push(draft);
      }
      return listed;
    },

    get: name => draftOf(findPreset(readPresets(file), name)),

    // the fields a row can have: rating, the fields with several values, the others, those
    // of Spotify and the analysis, and text
    fields: () => {
      const tags = _.sortBy(_.get(config, 'library.tags'), [
        ({ name }) => /^(sp|es|mx)_/.test(name),
        ({ multi }) => !multi
      ]);
      return [
        { name: ratingField, multi: false },
        ..._.map(tags, ({ name, multi }) => ({ name, multi: Boolean(multi) })),
        { name: textField, multi: false }
      ];
    },

    // the values of a field in the library with their songs, the most used first
    values: field => {
      const tag = _.find(_.get(config, 'library.tags'), { name: field });
      if (!tag) {
        throw new Error(`'${field}' is not a library tag`);
      }
      const db = open(config);
      try {
        return tag.multi
          ? fieldValues(db, [{ name: field, frameId: tag.id }])[field]
          : _.map(
              db
                .prepare(
                  `SELECT value, COUNT(DISTINCT song_id) AS count FROM song_tags
                   WHERE frame_id = ? AND value <> '' GROUP BY value ORDER BY count DESC, value`
                )
                .all(tag.id),
              ({ value, count }) => ({ value, count })
            );
      } finally {
        db.close();
      }
    },

    // the songs a draft finds now: { text, found, count, onSpotify, songs } (songs up to previewSongs)
    preview: async draft => {
      const preset = presetOf(draft);
      const { songs, found } = await songsOf(preset);
      return {
        text: describePreset(preset),
        found,
        count: songs.length,
        onSpotify: onSpotify(songs),
        songs: _.map(_.take(songs, previewSongs), song => songRow(config, song))
      };
    },

    /**
     * Saves a draft; previous is the name it was saved under before, which it replaces. A name another
     * smart playlist has is refused. One kept on Spotify stays with its playlist there.
     */
    save: async (draft, previous = null) => {
      checkName(draft.name);
      const presets = readPresets(file);
      const before = previous ? findPreset(presets, previous) : null;
      if (draft.name !== previous && _.some(presets, { name: draft.name })) {
        throw new Error(`There is a smart playlist '${draft.name}' already`);
      }
      const preset = presetOf(draft);
      if (preset.spotify) {
        preset.spotify = (before && before.spotify) || true;
      }
      writePresets(
        file,
        before ? _.map(presets, other => (other === before ? preset : other)) : [...presets, preset]
      );
      return { name: preset.name, text: describePreset(preset) };
    },

    remove: async name => {
      const presets = readPresets(file);
      const preset = findPreset(presets, name);
      writePresets(file, _.without(presets, preset));
      return { name };
    },

    // plays a draft, saved or not, as a temporary playlist
    play: async (draft, { shuffle = false } = {}) => {
      const preset = presetOf(draft);
      return play({
        preset: { ...preset, name: preset.name || describePreset(preset) },
        switches: shuffle ? { shuffle } : {},
        config,
        env,
        find
      });
    },

    // brings the Spotify playlist of a saved one up to date
    push: async name => push({ names: [name], file, config, find, client })
  };
};

module.exports = { previewSongs, smartService, songRow };
