const _ = require('lodash');
const fs = require('fs');

const { chipColors, clock, defaultChip, icons, stars, tones } = require('./menu.js');
const { escapeMarkup, reservedKeys } = require('./rofi.js');
const {
  labelStats,
  lyricsMoods,
  moodthemeSettings,
  notableMoods
} = require('../analyze/moodthemes.js');
const { shownAlbum } = require('../status/album.js');
const parseFilters = require('../parser/options/filters.js');
const {
  cachedLocalLiked,
  cachedLocalPlaylists,
  libraryFileForPlaying
} = require('../player/library.js');
const { filterTag } = require('../sync/membership.js');
const { refreshPlaylist } = require('../sync/cache.js');
const { cachedIn, changeTrack, pushSong } = require('../sync/song.js');
const { mergeAssignments } = require('../metadata/write.js');
const { copyText } = require('../utils/clipboard.js');
const { within } = require('../utils/promise.js');
const { decide } = require('../recommend/decide.js');
const { ignorePlaylistId, likedId, playlistTargets } = require('../sync/targets.js');

// keys of the main menu's song buttons, besides the playback controls, shuffle (u), repeat (r),
// reshuffle (o) and ratings (1, 2, ...)
const likeKey = 'y';
const ignoreKey = 'x';
const groupingKey = 'g';
const tagsKey = 'e';
const detailsKey = 'i';

// pinned tags (menu.buttons) answer their key in the tags submenu where rofi can tell keys from typing
// (plainKeys), else Alt+<key>, since plain letters filter there; those
// without a key get the next free one of buttonKeys: letters whose Alt+ form rofi does not bind
// (rofiAltKeys in common/config/rofiKeys.js), and none once those run out
const buttonKeys = 'asdzcvmwe'.split('');
const pinnedKey = (key, plainKeys) =>
  plainKeys && !reservedKeys.includes(key) ? String(key) : `Alt+${key}`;

// the key that edits the field under the cursor in the details
const editKey = 'e';

// library fields the details cannot edit: the ones musicman fills in itself
const filledIn = /^(sp|es|mx)_|^gain$/;

// the fields of the tags submenu and how many songs a value needs to be listed there, unless set in
// menu.tagFields and menu.tagMinSongs
const defaultTagFields = ['picks', 'context', 'mood'];
const defaultTagMinSongs = 5;

// layout of the submenus: buttons per row, lines of text per button, rows shown before scrolling
const tagsLayout = { columns: 6, height: 2, maxLines: 7 };
const groupingLayout = { columns: 4, height: 2, maxLines: 7 };
const detailsLayout = { columns: 1, height: 1, maxLines: 18, align: 'left' };

// width of the field names in the details, so the values line up
const detailsFieldWidth = 22;

// grouping values used in the library, alphabetical (in any case)
const libraryGroupings = (db, frameId) =>
  _.map(
    db
      .prepare(
        `SELECT DISTINCT value FROM song_tags WHERE frame_id = ?
         ORDER BY value COLLATE NOCASE, value`
      )
      .all(frameId),
    'value'
  );

// the sync.playlists targets of exactly one grouping (filter grouping:<value>), as { value, id }
const groupingTargets = config =>
  _.compact(
    _.map(playlistTargets(config), ({ id, filter }) => {
      const match = /^grouping:([^\s|]+)$/i.exec(_.trim(filter));
      return match ? { value: match[1], id } : null;
    })
  );

const sameTag = (a, b) =>
  Boolean(a && b) && a.field === b.field && _.toLower(a.value) === _.toLower(b.value);

// the exact rating of a filter like rating:4.5-4.5, else null
const exactRating = (filter, config) => {
  const { rating } = parseFilters(filter.split(/\s+(?=~?[\w]+:)/), config, 'sync');
  const min = Number(rating.min);
  return rating.min && !rating.exclude && min === Number(rating.max) && !_.isNaN(min) ? min : null;
};

/**
 * The menu's tag and rating buttons from menu.buttons and menu.ratings, each with the sync.playlists
 * target of the same filter (or exact rating), used for Spotify songs that are not in the library.
 * Throws for a button whose filter is not one value of a multi value field (context:Study).
 */
const menuButtons = config => {
  const targets = playlistTargets(config);
  const used = new Set(_.compact(_.map(_.get(config, 'menu.buttons'), 'key')));
  const free = _.reject(buttonKeys, key => used.has(key));
  const tags = _.map(_.get(config, 'menu.buttons') || [], (button, i) => {
    const tag = _.isString(button.filter) ? filterTag(button.filter, config) : null;
    if (!tag) {
      throw new Error(
        `menu.buttons[${i}].filter '${button.filter}' must be one value of a multi value field, e.g. context:Study`
      );
    }
    const target = _.find(targets, ({ filter }) => sameTag(filterTag(filter, config), tag));
    return {
      ...tag,
      label: button.label || tag.value,
      key: button.key || free.shift(),
      icon: button.icon || icons.tag,
      playlistId: target ? target.id : null
    };
  });
  const ratings = _.map(_.get(config, 'menu.ratings') || [], (value, i) => {
    const target = _.find(targets, ({ filter }) => exactRating(filter, config) === Number(value));
    return {
      value: Number(value).toFixed(1),
      label: Number(value).toFixed(1),
      key: `${i + 1}`,
      icon: icons.rating,
      playlistId: target ? target.id : null
    };
  });
  return { tags, ratings };
};

/**
 * The fields of the tags submenu (menu.tagFields) as { name, id }; throws for a configured one that is
 * not a multi value field of library.tags. Of the default fields, those the library lacks are left out.
 */
const tagFields = config => {
  const configured = _.get(config, 'menu.tagFields');
  const fieldOf = name => {
    const tag = _.find(_.get(config, 'library.tags'), { name });
    return tag && tag.multi ? { name, id: tag.id } : null;
  };
  if (!configured) {
    return _.compact(_.map(defaultTagFields, fieldOf));
  }
  return _.map(configured, name => {
    const field = fieldOf(name);
    if (!field) {
      throw new Error(`menu.tagFields: '${name}' is not a multi value field of library.tags`);
    }
    return field;
  });
};

// tags added by hand to the tags submenu (menu.extraTags), as { field, value }; throws for one that is
// not one value of a menu.tagFields field
const extraTags = (config, fields) =>
  _.map(_.get(config, 'menu.extraTags') || [], (filter, i) => {
    const tag = _.isString(filter) ? filterTag(filter, config) : null;
    if (!tag || !_.some(fields, { name: tag.field })) {
      throw new Error(
        `menu.extraTags[${i}] '${filter}' must be one value of a menu.tagFields field, e.g. mood:Mellow`
      );
    }
    return tag;
  });

/**
 * The values of fields used in the library as { field, value, count }, most used first. Values that
 * differ only in case are one, spelled the way most songs spell it.
 */
const libraryTagValues = (db, fields) => {
  if (!fields.length) {
    return [];
  }
  const byId = _.keyBy(fields, 'id');
  const rows = db
    .prepare(
      `SELECT frame_id, value, COUNT(*) AS count FROM song_tags
       WHERE frame_id IN (${_.map(fields, () => '?').join(', ')})
       GROUP BY frame_id, value`
    )
    .all(..._.map(fields, 'id'));
  const merged = _.map(
    _.groupBy(
      _.filter(rows, ({ value }) => _.trim(value)),
      ({ frame_id: id, value }) => `${id}\u0000${_.toLower(_.trim(value))}`
    ),
    group => ({
      field: byId[group[0].frame_id].name,
      value: _.trim(_.maxBy(group, 'count').value),
      count: _.sumBy(group, 'count')
    })
  );
  return _.orderBy(merged, ['count', 'value'], ['desc', 'asc']);
};

/**
 * The tags listed in the tags submenu, as { field, value, pinned }: the pinned ones (menu.buttons)
 * first, then per field (in menu.tagFields order) the values on at least minSongs songs, most used
 * first, then the song's own values and menu.extraTags not listed yet. Each tag is listed once.
 */
const tagList = ({ pinned, fields, values, extras, songTags, minSongs }) => {
  const listed = [];
  const add = (tag, extra = {}) => {
    if (!_.some(listed, other => sameTag(other, tag))) {
      listed.push({ field: tag.field, value: tag.value, ...extra });
    }
  };
  _.each(pinned, button => add(button, { pinned: button }));
  _.each(fields, ({ name }) => {
    _.each(_.filter(values, { field: name }), tag => tag.count >= minSongs && add(tag));
    _.each(_.sortBy(_.filter([...songTags, ...extras], { field: name }), 'value'), tag => add(tag));
  });
  return listed;
};

const hasValue = (meta, { field, value }) =>
  _.some(
    `${(meta && meta[field]) || ''}`.split(','),
    item => _.toLower(item.trim()) === _.toLower(value)
  );

// the values of a multi value field; stored values can carry empty items (a trailing comma)
const valuesOf = (meta, field) =>
  _.compact(_.map(`${(meta && meta[field]) || ''}`.split(','), _.trim));

// spaces inside a chip are no-break spaces, so rofi wraps the details only between chips, never
// between a tag's icon and its name or inside a name of several words
const nbsp = ' ';

// a tag of the song in the details, colored per field
const chip = (field, value) => {
  const [foreground, background] = chipColors[field] || defaultChip;
  const name = escapeMarkup(value).replace(/ /g, nbsp);
  return `<span foreground="${foreground}" background="${background}">${nbsp}${
    icons[field] || icons.tag
  }${nbsp}${name}${nbsp}</span>`;
};

// the song's rating, grouping and year, then its tags of fields as chips, then the moods suggested for
// it (es_mood_suggested, from analyze --suggest-moods) that its mood field (moodField) does not have yet,
// with the tags the library has by another name (newMoods with known), and after `new` the moods no song
// has yet that its mood and theme labels or its lyrics' moods suggest (newMoods, { field, value }), as chips, as Pango markup
// lines
const songDetails = (meta, fields, { moodField = 'mood', newMoods = [] } = {}) => {
  const rating = meta.rating
    ? `<span foreground="${tones.rating}">${escapeMarkup(stars(meta.rating))}</span>  ${escapeMarkup(
        meta.rating
      )}`
    : '<span alpha="50%">unrated</span>';
  const more = _.compact([
    meta.grouping && `${icons.grouping}  ${escapeMarkup(meta.grouping)}`,
    meta.year && escapeMarkup(meta.year)
  ]);
  const chips = _.flatMap(fields, field =>
    _.map(valuesOf(meta, field), value => chip(field, value))
  );
  const suggested = _.reject(valuesOf(meta, 'es_mood_suggested'), value =>
    hasValue(meta, { field: moodField, value })
  );
  const caption = text => `<span alpha="65%">${text}</span>`;
  const [known, unknown] = _.partition(newMoods, 'known');
  const offered = [..._.map(suggested, value => ({ field: moodField, value })), ...known];
  const suggestions = [
    ...(offered.length
      ? [caption('suggested'), ..._.map(offered, ({ field, value }) => chip(field, value))]
      : []),
    ...(unknown.length
      ? [caption('new'), ..._.map(unknown, ({ field, value }) => chip(field, value))]
      : [])
  ];
  return _.compact([
    [rating, ..._.map(more, text => caption(text))].join('     '),
    chips.length ? chips.join('  ') : null,
    suggestions.length ? suggestions.join('  ') : null
  ]);
};

// a line of the details: the field name, padded so the values line up, and its value (what Enter
// on the line copies)
const detailRow = (field, value) => ({
  label: `${field.padEnd(detailsFieldWidth)}${value}`,
  field,
  value: String(value)
});

const fileSize = bytes => `${(bytes / 1048576).toFixed(1)} MB`;

/**
 * The details screen of a song: the file (path, size, modified) and every tag with a value, or the
 * track as Spotify plays it when the song is not in the library; then its Spotify link and the cached
 * Spotify playlists it is in, and those only the release its file is linked to is in. unset fields are
 * listed also without a value, to be given one.
 */
const songInfo = ({
  track,
  file,
  meta,
  playlists,
  releasePlaylists = [],
  unset = [],
  stat = fs.statSync
}) => {
  const rows = [];
  if (file) {
    rows.push(detailRow('file', file));
    try {
      const { size, mtime } = stat(file);
      rows.push(detailRow('size', fileSize(size)));
      rows.push(detailRow('modified', mtime.toISOString().slice(0, 16).replace('T', ' ')));
    } catch {
      rows.push(detailRow('size', 'file not found'));
    }
    _.each(meta, (value, field) => {
      const text = _.compact(
        _.map(`${value === null || value === undefined ? '' : value}`.split(','), _.trim)
      );
      if (text.length) {
        rows.push(detailRow(field, text.join(', ')));
      }
    });
    _.each(unset, field => {
      if (!_.trim(_.get(meta, field))) {
        rows.push(detailRow(field, 'not set'));
      }
    });
  } else {
    _.each(['title', 'artist', 'album'], field => {
      if (track[field]) {
        rows.push(detailRow(field, track[field]));
      }
    });
    if (track.duration) {
      rows.push(detailRow('length', clock(track.duration)));
    }
    rows.push(detailRow('library', 'not in the library'));
  }
  if (track.local) {
    rows.push(detailRow('spotify', 'local file (no Spotify track)'));
  }
  const trackId = track.trackId || _.get(meta, 'sp_track_id');
  if (trackId) {
    rows.push(detailRow('spotify', `https://open.spotify.com/track/${trackId}`));
    rows.push(detailRow('uri', `spotify:track:${trackId}`));
  }
  if (playlists.length) {
    rows.push(detailRow('playlists', playlists.join(', ')));
  }
  if (releasePlaylists.length) {
    rows.push(detailRow('other release in', releasePlaylists.join(', ')));
  }
  return rows;
};

// names of the cached Spotify playlists (and Liked Songs) a track is in
const playlistNames = (db, trackId) =>
  trackId
    ? _.map(
        db
          .prepare(
            `SELECT DISTINCT p.name FROM spotify_playlist_tracks t
             JOIN spotify_playlists p ON p.id = t.playlist_id
             WHERE t.track_id = ? ORDER BY p.name`
          )
          .all(trackId),
        'name'
      )
    : [];

// how long (ms) a drawing waits for Spotify to say whether a song is liked
const likedPatience = 1000;

/**
 * The song buttons of the menu (see Menu songActions): details, genre (the grouping tag), tags (a
 * submenu of the menu.tagFields values, menu.buttons pinned first), a rating button per menu.ratings
 * value, like and ignore. MPD songs and Spotify songs in the library (by their Spotify id) get local tag
 * changes, for Spotify ones pushed to Spotify right away (pushSong); Spotify songs not in the library
 * are added to or removed from the matching sync.playlists target, Liked Songs, or sync.ignorePlaylist.
 * Like and ignore only apply to songs not in the library, whose Liked Songs membership follows
 * sync.likedRating. Each action runs as its own archived run (withRun), so musicman undo takes back one
 * press at a time.
 * Dependencies: openDb() opens the library database, client() the Spotify user client, readSongs(files)
 * and writeSong(file, assignments) read and write tags as [file, metadata], withRun(label, fn), and
 * stat(file) (fs.statSync) for the details, currentFile(file) the path of a song beets may have
 * moved since it was read (writeSong sorts songs a change makes ready), and copy(text) puts a line of
 * the details on the clipboard. onRated(context) (optional) hears of a library song rated (or given a
 * genre once rated), and resolves to what to add to the press's result (triage moves on to the next song).
 */
const songActions = ({
  config,
  openDb,
  client,
  readSongs,
  writeSong,
  withRun,
  stat = fs.statSync,
  plainKeys = false,
  currentFile = file => file,
  copy = copyText,
  likePatience = likedPatience,
  queue = null,
  onRated = null
}) => {
  const buttons = menuButtons(config);
  const fields = tagFields(config);
  const extras = extraTags(config, fields);
  const minSongs = _.get(config, 'menu.tagMinSongs', defaultTagMinSongs);
  const fieldNames = _.map(fields, 'name');
  const targets = playlistTargets(config);
  // the sync.playlists target of one tag (an entry whose filter is just field:value), else null
  const tagPlaylist = tag =>
    _.get(
      _.find(targets, ({ filter }) => sameTag(filterTag(filter, config), tag)),
      'id',
      null
    );
  const likedRating = _.get(config, 'sync.likedRating', 4.5);
  const ignoreId = ignorePlaylistId(config);
  const groupingFrame = _.get(_.find(_.get(config, 'library.tags'), { name: 'grouping' }), 'id');
  const groupings = groupingTargets(config);
  const groupingPlaylist = value =>
    _.get(
      _.find(groupings, ({ value: mapped }) => _.toLower(mapped) === _.toLower(value)),
      'id',
      null
    );

  const withDb = async fn => {
    const db = openDb();
    try {
      return await fn(db);
    } finally {
      db.close();
    }
  };

  // the mood field (analyze.moods.field) and what new moods are judged by: the labels' library means
  // (labelStats) and the moods the library uses, read once a menu session
  const moodField = _.get(config, 'analyze.moods.field') || 'mood';
  const moodFrame = _.get(_.find(_.get(config, 'library.tags'), { name: moodField }), 'id');
  const moodthemes = moodthemeSettings(config);
  let newMoodBasis = null;
  // the tags of the song the tags menu was last drawn for, with those it had in the drawings before
  let shownBefore = { songKey: null, tags: [] };
  const newMoodsOf = async meta => {
    const lyrics = valuesOf(meta, 'mx_moods');
    if (!moodFrame || !(_.get(meta, 'es_moodtheme_scores') || lyrics.length)) {
      return [];
    }
    if (!newMoodBasis) {
      newMoodBasis = await withDb(db => ({
        stats: labelStats(db, moodthemes),
        // a row can hold a comma list of moods
        used: _.flatMap(libraryTagValues(db, [{ name: moodField, id: moodFrame }]), ({ value }) =>
          _.map(value.split(','), _.trim)
        ),
        tags: libraryTagValues(db, fields),
        // songs with each of Musixmatch's moods
        lyrics: _.mapValues(
          _.keyBy(libraryTagValues(db, [{ name: 'mx_moods', id: 'TXXX.mx_moods' }]), ({ value }) =>
            _.toLower(value)
          ),
          'count'
        )
      }));
    }
    // a label with a synonym is the tag of that name, in whichever field the library has it
    const synonyms = _.mapKeys(moodthemes.synonyms, (value, label) => _.toLower(label));
    const tagOf = mood => {
      const value = synonyms[_.toLower(mood)] || mood;
      const known = _.find(newMoodBasis.tags, tag => _.toLower(tag.value) === _.toLower(value));
      return known
        ? { field: known.field, value: known.value, known: true }
        : { field: moodField, value };
    };
    const given = _.filter(_.keys(synonyms), label =>
      _.some([moodField, ...fieldNames], field => hasValue(meta, { ...tagOf(label), field }))
    );
    const own = [...valuesOf(meta, moodField), ...valuesOf(meta, 'es_mood_suggested'), ...given];
    const moods = [
      ...notableMoods(meta.es_moodtheme_scores, newMoodBasis.stats, moodthemes, [
        ..._.reject(newMoodBasis.used, value => synonyms[_.toLower(value)]),
        ...own
      ]),
      // a mood of the lyrics the library uses is suggested too, unless the song has that tag
      ...lyricsMoods(
        _.reject(lyrics, mood => hasValue(meta, tagOf(mood))),
        newMoodBasis.lyrics,
        moodthemes,
        own
      )
    ];
    return _.uniqBy(_.map(moods, tagOf), ({ field, value }) => `${field}:${_.toLower(value)}`);
  };

  // the local file of the playing song (MPD's, the first linked to the Spotify track, or the one a
  // Spotify local file was made from) and its tags
  const song = async ({ player, track }) => {
    if (!track) {
      return {};
    }
    const playing =
      player.source === 'mpd'
        ? track.file
        : await withDb(db => libraryFileForPlaying(db, config, player, track));
    const file = playing ? currentFile(playing) : null;
    const [[, read] = []] = file ? await readSongs([file]) : [];
    // the presses not written yet count as done, so the menu draws them at once
    const meta = read && queue ? queuedMeta(read, file) : read;
    if (!meta) {
      return {
        file: null,
        meta: null,
        details: ['<span alpha="60%"><i>not in the library</i></span>'],
        status: ['not in library']
      };
    }
    const newMoods = await newMoodsOf(meta);
    return {
      file,
      meta: meta || {},
      newMoods,
      album: shownAlbum(config, { source: player.source, file, meta, album: track.album }),
      details: songDetails(meta || {}, fieldNames, { moodField, newMoods }),
      status: player.source === 'spotify' ? ['in library'] : []
    };
  };

  // carries out what a press decided on a recommended song (accept, ignore; null: nothing), as { notice }
  const settle = async (db, track, decision, options = {}) => {
    const settled = decision
      ? await decide({ db, client: client(), config, track, decision, ...options })
      : null;
    return settled ? { recommendation: settled.changes, notice: settled.notice } : {};
  };

  // the song's tags with its queued presses applied over them, in the order they were pressed
  const queuedMeta = (meta, file) =>
    _.reduce(
      _.filter(queue.pending(), job => currentFile(job.file) === file),
      (merged, job) =>
        _.mapValues(mergeAssignments(merged, job.assignments), value =>
          _.isArray(value) ? value.join(',') : value
        ),
      meta
    );

  /**
   * Carries out a local tag change, pushed to Spotify right away for a Spotify song: job is { file, source,
   * track, assignments }, the song's tags read as they are now (an earlier press may have changed them, or
   * beets moved the file).
   */
  const applyLocal = async ({ file: pressed, source, track, assignments }) => {
    const file = currentFile(pressed);
    const [[, meta] = []] = await readSongs([file]);
    if (!meta) {
      throw new Error(
        `${track.artist} - ${track.title}: ${file} is gone, the change was not written`
      );
    }
    return writeNow({ player: { source }, track, song: { file, meta } }, assignments);
  };

  // a local tag change: queued when the menu has a queue (applyLocal writes it), else written now
  const writeLocal = async (context, assignments) => {
    if (!queue) {
      return writeNow(context, assignments);
    }
    queue.add({
      file: context.song.file,
      source: context.player.source,
      track: _.pick(context.track, ['artist', 'title', 'trackId', 'album', 'file']),
      assignments
    });
    return { queued: true };
  };

  // a local tag change, pushed to Spotify right away for a Spotify song
  const writeNow = async ({ player, track, song: current }, assignments) => {
    const label = `${_.map(assignments, (value, field) => `${field}=${[].concat(value).join(',')}`).join(' ')}`;
    return withRun(`${label} ${track.artist} - ${track.title}`, async () => {
      const after = await writeSong(current.file, assignments);
      if (player.source !== 'spotify') {
        return { file: current.file, assignments };
      }
      const pushed = await withDb(async db =>
        pushSong({
          db,
          client: client(),
          config,
          // a write that gave an Unrated song its rating and grouping has beets move it
          file: currentFile(current.file),
          before: current.meta,
          after,
          readSongs
        })
      );
      const skipped = _.map(_.filter(pushed, { action: 'skip' }), 'name');
      // a rating puts the song in Liked Songs or not by itself
      const settled = Number(assignments.rating)
        ? await withDb(db => settle(db, track, 'accept', { like: false }))
        : {};
      return {
        ...settled,
        file: current.file,
        assignments,
        pushed,
        ...(skipped.length
          ? {
              notice: `Not added to ${skipped.join(', ')} on Spotify: copies of this song belong in different playlists there (musicman check --only=exclusive)`
            }
          : {})
      };
    });
  };

  /**
   * Whether Spotify has the track in Liked Songs now, with the cached Liked Songs corrected to match;
   * null (the cache stays as it is) when Spotify cannot be asked. The cache is refreshed only by sync,
   * so a song liked in the app since would show as not liked, and pressing like would record an add
   * that undo then removes. A drawing gives patience: the ms it waits for the answer.
   */
  const likedNow = async (db, trackId, { patience = null } = {}) => {
    let liked;
    try {
      const asked = client().get(`/me/tracks/contains?ids=${encodeURIComponent(trackId)}`);
      [liked] = patience === null ? await asked : await within(asked, patience, []);
    } catch {
      return null;
    }
    if (!_.isBoolean(liked)) {
      return null;
    }
    if (liked !== cachedIn(db, likedId, trackId)) {
      try {
        if (liked) {
          db.prepare(
            'INSERT INTO spotify_playlist_tracks (playlist_id, track_id) VALUES (?, ?)'
          ).run(likedId, trackId);
        } else {
          db.prepare(
            'DELETE FROM spotify_playlist_tracks WHERE playlist_id = ? AND track_id = ?'
          ).run(likedId, trackId);
        }
      } catch {
        // no cached Liked Songs yet (no sync has run), the live answer still counts
      }
    }
    return liked;
  };

  // adds a Spotify-only track to a target or removes it, the playlist refreshed first so it is never
  // added twice; decision is what that decides on a recommended song (settle)
  const toggleRemote = (track, targetId, add, label, decision = null) =>
    withRun(`${label} ${track.artist} - ${track.title}`, () =>
      withDb(async db => {
        const spotify = client();
        if (targetId !== likedId) {
          await refreshPlaylist(db, spotify, targetId);
        }
        const live = targetId === likedId ? await likedNow(db, track.trackId) : null;
        const present = live === null ? cachedIn(db, targetId, track.trackId) : live;
        if (present === add) {
          return { unchanged: targetId, ...(await settle(db, track, decision)) };
        }
        const change = await changeTrack({
          db,
          client: spotify,
          targetId,
          trackId: track.trackId,
          action: add ? 'add' : 'remove',
          meta: track,
          synced: false
        });
        return { ...change, ...(await settle(db, track, decision)) };
      })
    );

  const entries = async ({ player, track, song: current }) => {
    const local = Boolean(current && current.file);
    // a Spotify local file without a library match has no track id to act on
    const remote = !local && player.source === 'spotify' && Boolean(track && track.trackId);
    const context = { player, track, song: current };
    const inTarget = await withDb(db => {
      const ids = _.compact([
        ..._.map(targets, 'id'),
        ..._.map(buttons.ratings, 'playlistId'),
        likedId,
        ignoreId
      ]);
      return remote
        ? new Set(_.filter(_.uniq(ids), id => cachedIn(db, id, track.trackId)))
        : new Set();
    });
    const likedLive = remote
      ? await withDb(db => likedNow(db, track.trackId, { patience: likePatience }))
      : null;
    // another release of the library song than the one its file is linked to: whether Spotify has this one
    // in Liked Songs, and the linked one
    const linkedId = local ? _.get(current, 'meta.sp_track_id') : null;
    const otherRelease = Boolean(track && track.trackId && linkedId && linkedId !== track.trackId);
    const [likedThis, likedLinked] = otherRelease
      ? await withDb(db =>
          Promise.all(
            _.map([track.trackId, linkedId], async id => {
              const live = await likedNow(db, id, { patience: likePatience });
              return live === null ? cachedIn(db, likedId, id) : live;
            })
          )
        )
      : [false, false];
    // a library song without a Spotify id can only be in Liked Songs as a local file, whatever its rating
    const likedLocal =
      local && !(track && track.trackId) && !_.get(current, 'meta.sp_track_id')
        ? await withDb(db => cachedLocalLiked(db, track))
        : null;

    // a tag of a library song, or the playlist of the tag a Spotify-only song is in; pressing it adds
    // or removes the tag (or the track)
    const tagEntry = (tag, extra = {}) => {
      const playlistId = tagPlaylist(tag);
      const active = local ? hasValue(current.meta, tag) : inTarget.has(playlistId);
      const change = `${tag.field}=${active ? '-' : '+'}${tag.value}`;
      return {
        icon: icons[tag.field] || icons.tag,
        label: tag.value,
        field: tag.field,
        value: tag.value,
        playlistId,
        active,
        disabled: !track || (!local && !(remote && playlistId)),
        run: () =>
          local
            ? writeLocal(context, { [tag.field]: [`${active ? '-' : '+'}${tag.value}`] })
            : toggleRemote(track, playlistId, !active, change),
        ...extra
      };
    };

    // the tags the song has: its values of the tag fields, or the tag playlists a Spotify-only song is in
    const songTags = local
      ? _.flatMap(fieldNames, field =>
          _.map(valuesOf(current.meta, field), value => ({ field, value }))
        )
      : _.compact(
          _.map(targets, ({ id, filter }) => {
            const tag = inTarget.has(id) ? filterTag(filter, config) : null;
            return tag && fieldNames.includes(tag.field) ? tag : null;
          })
        );

    const tagsEntry = {
      icon: icons.tags,
      label: 'tags',
      caption: songTags.length
        ? `${songTags.length} tag${songTags.length === 1 ? '' : 's'}`
        : 'tags',
      key: tagsKey,
      tone: tones.song,
      active: songTags.length > 0,
      disabled: !track || (!local && !remote),
      stay: true,
      // adds or removes several tags (choices that were flipped) at once: one change of a library song,
      // pushed once; a change per playlist for a Spotify-only one
      apply: async flipped => {
        if (local) {
          return writeLocal(
            context,
            _.mapValues(_.groupBy(flipped, 'field'), tags =>
              _.map(tags, ({ active, value }) => `${active ? '-' : '+'}${value}`)
            )
          );
        }
        for (const { field, value, active, playlistId } of flipped) {
          await toggleRemote(track, playlistId, !active, `${field}=${active ? '-' : '+'}${value}`);
        }
        return {};
      },
      ...tagsLayout,
      choices: async () => {
        const values = await withDb(db => libraryTagValues(db, fields));
        // the song's new moods can be given from here, like menu.extraTags
        const newMoodTags = local
          ? _.map(_.get(current, 'newMoods') || [], tag => _.pick(tag, ['field', 'value']))
          : [];
        const songKey = current.file || _.get(track, 'trackId');
        // a tag just taken off stays, so it can be put back
        const shownTags = shownBefore.songKey === songKey ? shownBefore.tags : [];
        const listed = tagList({
          pinned: buttons.tags,
          fields,
          values,
          extras: [...extras, ...newMoodTags],
          songTags: [...songTags, ...shownTags],
          minSongs
        });
        shownBefore = { songKey, tags: songTags.concat(shownTags) };
        return _.map(listed, tag =>
          tagEntry(tag, {
            ...(tag.pinned
              ? {
                  key: tag.pinned.key ? pinnedKey(tag.pinned.key, plainKeys) : undefined,
                  label: tag.pinned.label
                }
              : {}),
            // a suggestion, or one of menu.extraTags, that no song has yet
            ...(_.some([...newMoodTags, ...extras], other => sameTag(other, tag)) &&
            !_.some([...values, ...songTags], other => sameTag(other, tag))
              ? { fresh: true, hint: `${tag.value}: suggested, no song has this ${tag.field} yet` }
              : {})
          })
        );
      }
    };

    // the grouping: the tag of a library song, or the grouping playlist a Spotify-only song is in
    const currentGrouping = local
      ? _.get(current, 'meta.grouping') || null
      : _.get(
          _.find(groupings, ({ id }) => inTarget.has(id)),
          'value',
          null
        );
    const sameGrouping = value => _.toLower(value) === _.toLower(currentGrouping || '');
    const groupingEntry = {
      icon: icons.grouping,
      label: 'genre',
      caption: currentGrouping || 'genre',
      key: groupingKey,
      tone: tones.song,
      active: Boolean(currentGrouping),
      disabled: !track || !groupingFrame || (!local && !remote),
      ...groupingLayout,
      // picked from the groupings used in the library; Spotify-only songs move between grouping playlists
      choices: async () =>
        _.map(await withDb(db => libraryGroupings(db, groupingFrame)), value => {
          const playlistId = groupingPlaylist(value);
          return {
            icon: icons.grouping,
            label: value,
            active: sameGrouping(value),
            disabled: sameGrouping(value) || (!local && !playlistId),
            run: async () => {
              if (local) {
                const written = await writeLocal(context, { grouping: value });
                // a genre finishes a song that was rated already (triage moves on); an unrated one
                // still waits for its rating
                return onRated && _.get(current, 'meta.rating')
                  ? { ...written, ...(await onRated(context)) }
                  : written;
              }
              const others = _.filter(groupings, ({ id }) => id !== playlistId && inTarget.has(id));
              for (const other of others) {
                await toggleRemote(track, other.id, false, `grouping=-${other.value}`);
              }
              return toggleRemote(track, playlistId, true, `grouping=${value}`);
            }
          };
        })
    };

    // how a line of the details is edited: a tag of the library's, written as musicman edit does
    const editOf = ({ field }) => {
      const tag = _.find(_.get(config, 'library.tags'), { name: field });
      if (
        !(tag || field === 'rating') ||
        filledIn.test(field) ||
        _.isObject(_.get(current.meta, field))
      ) {
        return null;
      }
      return {
        value: `${_.get(current.meta, field, '')}`,
        // empty takes the tag off
        clears: !['rating', 'instrumental'].includes(field),
        save: async text => {
          if (field === 'rating' && !(Number(text) >= 0 && Number(text) <= 5)) {
            throw new Error(`A rating is a number from 0 to 5, not '${text}'`);
          }
          if (field === 'instrumental' && !['yes', 'no'].includes(text)) {
            throw new Error(`instrumental is yes or no, not '${text}'`);
          }
          const value = _.get(tag, 'multi') ? _.compact(_.map(text.split(','), _.trim)) : text;
          return writeLocal(context, { [field]: value });
        }
      };
    };

    const detailsEntry = {
      icon: icons.details,
      label: 'details',
      key: detailsKey,
      tone: tones.song,
      disabled: !track,
      editKey,
      ...detailsLayout,
      // Enter on a line copies its value and goes back to the main menu, e edits it
      choices: async () =>
        _.map(
          songInfo({
            track,
            file: local ? current.file : null,
            meta: local ? current.meta : null,
            unset: _.some(_.get(config, 'library.tags'), { name: 'instrumental' })
              ? ['instrumental']
              : [],
            playlists: await withDb(db =>
              _.uniq([
                ...playlistNames(db, track.trackId || _.get(current, 'meta.sp_track_id')),
                ..._.map(track.trackId ? [] : cachedLocalPlaylists(db, track), 'name')
              ])
            ),
            releasePlaylists: otherRelease
              ? await withDb(db =>
                  _.difference(playlistNames(db, linkedId), playlistNames(db, track.trackId))
                )
              : [],
            stat
          }),
          row => ({
            ...row,
            edit: local ? editOf(row) : null,
            run: async () => {
              await copy(row.value);
              return { notice: `copied ${row.field}: ${row.value}` };
            }
          })
        )
    };

    const ratingEntries = _.map(buttons.ratings, button => {
      const active = local
        ? Number(_.get(current, 'meta.rating')) === Number(button.value)
        : inTarget.has(button.playlistId);
      return {
        icon: button.icon,
        label: `rating ${button.label}`,
        caption: button.label,
        key: button.key,
        tone: tones.rating,
        active,
        // a rating is set, never cleared, from the menu: pressing the current one does nothing
        disabled: !track || active || (!local && !(remote && button.playlistId)),
        run: async () => {
          if (local) {
            const written = await writeLocal(context, { rating: button.value });
            // a song rated is done with in triage, which moves on
            return onRated ? { ...written, ...(await onRated(context)) } : written;
          }
          // a Spotify-only song is in one rating playlist at a time
          const others = _.filter(
            buttons.ratings,
            other => other !== button && inTarget.has(other.playlistId)
          );
          for (const other of others) {
            await toggleRemote(track, other.playlistId, false, `rating=-${other.value}`);
          }
          return toggleRemote(track, button.playlistId, true, `rating=${button.value}`, 'accept');
        }
      };
    });

    const localLiked = () => {
      if (otherRelease) {
        return likedThis;
      }
      return likedLocal === null
        ? Number(_.get(current, 'meta.rating')) >= likedRating
        : likedLocal;
    };
    const remoteLiked = () => (likedLive === null ? inTarget.has(likedId) : likedLive);
    const liked = local ? localLiked() : remoteLiked();
    // only the release the file is linked to is liked: a dimmed heart, as in the bar and notifications
    const releaseLiked = !liked && likedLinked;
    const ignored = inTarget.has(ignoreId);
    return [
      detailsEntry,
      groupingEntry,
      tagsEntry,
      ...ratingEntries,
      {
        icon: icons.like,
        label: liked ? 'unlike' : 'like',
        caption: local ? 'liked' : 'like',
        key: likeKey,
        tone: tones.like,
        // a library song's button is disabled, so its heart is colored apart from the faded rest
        ...(local && liked ? { iconTone: tones.like } : {}),
        ...(releaseLiked ? { iconTone: tones.likeDim, hint: 'another release is liked' } : {}),
        active: liked,
        // songs in the library are in Liked Songs by their rating, or as local files in the app
        disabled: !remote,
        run: () =>
          toggleRemote(track, likedId, !liked, liked ? 'unlike' : 'like', liked ? null : 'accept')
      },
      {
        icon: icons.ignore,
        label: ignored ? 'unignore' : 'ignore',
        caption: 'ignore',
        key: ignoreKey,
        tone: tones.ignore,
        active: ignored,
        hidden: !remote || !ignoreId,
        run: () =>
          toggleRemote(
            track,
            ignoreId,
            !ignored,
            ignored ? 'unignore' : 'ignore',
            ignored ? null : 'ignore'
          )
      }
    ];
  };

  return { song, entries, buttons, applyLocal };
};

module.exports = {
  exactRating,
  extraTags,
  groupingTargets,
  hasValue,
  libraryGroupings,
  libraryTagValues,
  menuButtons,
  songActions,
  songDetails,
  songInfo,
  stars,
  tagFields,
  tagList
};
