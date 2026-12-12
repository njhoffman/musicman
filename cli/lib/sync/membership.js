const _ = require('lodash');
const path = require('path');

const parseFilters = require('../parser/options/filters.js');
const { likedId, playlistTargets } = require('./targets.js');

/**
 * The tag a playlist filter can be inverted to: { field, value } when the filter is one value of a multi
 * value field (context:Study), so adding or removing that value adds or removes the song. Other filters
 * (grouping:IndieRock.Artists, several conditions, exclusions, ratings) are null.
 */
const filterTag = (filter, config) => {
  const { include, exclude, rating } = parseFilters(
    filter.split(/\s+(?=~?[\w]+:)/),
    config,
    'sync'
  );
  const fields = _.keys(include);
  const value = include[fields[0]];
  const ratingSet = _.isString(rating.min) || _.isString(rating.max);
  if (fields.length !== 1 || !_.isEmpty(exclude) || ratingSet || !_.isArray(value)) {
    return null;
  }
  return value.length === 1 && value[0] ? { field: fields[0], value: value[0] } : null;
};

// the rating a playlist stands for (rating:4.5, rating:4.5-4.5), else null
const playlistRating = filter => {
  const match = /^rating:(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(`${filter}`.trim());
  return match && (!match[2] || Number(match[2]) === Number(match[1])) ? Number(match[1]) : null;
};

// the genre of a playlist whose every filter is one grouping:GENRE.Artists or GENRE.Singles, else null
const playlistGenre = filters => {
  const genres = _.uniq(
    _.map(filters, filter => {
      const match = /^grouping:([^\s.]+)\.(Artists|Singles)$/.exec(`${filter}`.trim());
      return match ? match[1] : null;
    })
  );
  return genres.length === 1 && genres[0] ? genres[0] : null;
};

const genreOf = grouping => (grouping ? `${grouping}`.split('.')[0] : null);

// a single: grouped as one (GENRE.Singles), or with no grouping yet and stored in a Singles folder
// (beets files ungrouped singles under Unrated/_Singles)
const isSingle = (file, grouping) =>
  grouping
    ? /\.Singles$/.test(grouping)
    : file.split(path.sep).some(folder => /^_?Singles$/.test(folder));

const ratingText = rating => Number(rating).toFixed(1);

/**
 * What a pull does with the changes made on Spotify in a plan (spotifyAdded, spotifyRemoved), per song:
 * - assignments: per file, the tag changes. A playlist whose filter is one value of a multi value field
 *   adds or removes that value ({ context: ['+Study'] }). Ratings and groupings are set:
 *   - moved into one Rating playlist (rating:4.5): that rating
 *   - taken out of Liked Songs: 4.0, unless it also left its Rating playlist without joining another
 *   - liked without a rating: sync.likedRating
 *   - a single that left its genre playlist for another, or had none and joined one: that genre's
 *     Singles grouping (and sync.likedRating when liked without a rating); only rated or liked songs
 * - keep: the changes the library wins, which the next push undoes on Spotify ({ targetId, trackId,
 *   change }): a song liked though rated below sync.likedRating, an album track put in another genre's
 *   playlist, and every change (tags too) to a song whose path contains one of keepLocal
 * - regroup: the files given a new grouping, for beets to move
 * - decide: the rest, for you to decide (a removal alone, a single in two genre playlists, an album
 *   track taken out of its genre's playlist, unrated songs, filters with several conditions)
 * songs are the plan's [{ file, meta }] (songTargets), for the tags a song has now.
 */
const membershipChanges = (plan, config, songs = [], { keepLocal = [] } = {}) => {
  const targets = playlistTargets(config);
  const filtersOf = _.mapValues(_.groupBy(targets, 'id'), group => _.map(group, 'filter'));
  const likedRating = Number(_.get(config, 'sync.likedRating', 4.5));
  const metaOf = new Map(_.map(songs, ({ file, meta }) => [file, meta || {}]));
  const assignments = {};
  const pending = {};
  const keep = [];
  const kept = new Set(_.map(keepLocal, pattern => `${pattern}`.toLowerCase()));
  const keptByPath = file => [...kept].some(pattern => file.toLowerCase().includes(pattern));
  _.each(plan, target => {
    const filters = filtersOf[target.id] || [];
    const tag =
      target.id === likedId || filters.length !== 1 ? null : filterTag(filters[0], config);
    const kind =
      target.id === likedId
        ? { liked: true }
        : filters.length === 1 && playlistRating(filters[0]) !== null
          ? { rating: playlistRating(filters[0]) }
          : playlistGenre(filters)
            ? { genre: playlistGenre(filters) }
            : {};
    // a playlist tag goes on every copy of the song, a decision is asked once per track
    const changes = [
      ..._.flatMap(target.spotifyAdded, ({ file, files = [file], name, artists, libraryId }) =>
        _.map(tag ? files : [file], copy => ({
          file: copy,
          sign: '+',
          trackId: libraryId,
          label: `${artists} - ${name}`
        }))
      ),
      ..._.map(target.spotifyRemoved, ({ file, trackId }) => ({ file, sign: '-', trackId }))
    ];
    _.each(changes, ({ file, sign, label, trackId }) => {
      if (tag && keptByPath(file)) {
        const change = sign === '+' ? 'added' : 'removed';
        if (!_.some(keep, { targetId: target.id, trackId, change })) {
          keep.push({ file, label, target: target.name, targetId: target.id, trackId, change });
        }
        return;
      }
      if (tag) {
        const fileAssignments = assignments[file] || {};
        fileAssignments[tag.field] = [...(fileAssignments[tag.field] || []), `${sign}${tag.value}`];
        assignments[file] = fileAssignments;
        return;
      }
      pending[file] = [
        ...(pending[file] || []),
        {
          file,
          label,
          target: target.name,
          targetId: target.id,
          trackId,
          change: sign === '+' ? 'added' : 'removed',
          filter: filters.join(' | ') || undefined,
          ...kind
        }
      ];
    });
  });

  const decide = [];
  const regroup = [];
  _.each(pending, (items, file) => {
    if (keptByPath(file)) {
      keep.push(...items);
      return;
    }
    const meta = metaOf.get(file) || {};
    const rating = meta.rating ? Number(meta.rating) : null;
    const grouping = meta.grouping || null;
    const set = {};
    const resolved = new Set();
    const of = (key, change) => _.filter(items, item => key in item && item.change === change);

    const ratingAdded = of('rating', 'added');
    const ratingRemoved = of('rating', 'removed');
    const liked = _.find(items, 'liked');
    let newRating = rating;
    if (ratingAdded.length === 1) {
      newRating = ratingAdded[0].rating;
      [ratingAdded[0], ...ratingRemoved].forEach(item => resolved.add(item));
    }
    if (liked && !resolved.has(liked)) {
      if (ratingAdded.length === 1) {
        // the Rating playlist says what the song is rated; Liked Songs follows from it
        if (newRating >= likedRating === (liked.change === 'added')) {
          resolved.add(liked);
        } else {
          keep.push(liked);
          resolved.add(liked);
        }
      } else if (liked.change === 'removed') {
        if (ratingRemoved.length === 0) {
          newRating = Math.min(rating || 4, 4);
          resolved.add(liked);
        }
      } else if (rating === null) {
        newRating = likedRating;
        resolved.add(liked);
      } else if (rating < likedRating) {
        keep.push(liked);
        resolved.add(liked);
      }
    }

    const genreAdded = of('genre', 'added');
    const genreRemoved = of('genre', 'removed');
    if (genreAdded.length > 0) {
      if (!isSingle(file, grouping)) {
        // an album track goes where its artist is: the library wins
        genreAdded.forEach(item => {
          keep.push(item);
          resolved.add(item);
        });
      } else {
        const current = genreOf(grouping);
        const leftCurrent = !current || _.some(genreRemoved, { genre: current });
        const likedNow = liked
          ? liked.change === 'added'
          : rating !== null && rating >= likedRating;
        if (genreAdded.length === 1 && leftCurrent && (newRating !== null || likedNow)) {
          set.grouping = `${genreAdded[0].genre}.Singles`;
          if (newRating === null) {
            newRating = likedRating;
          }
          [genreAdded[0], ...genreRemoved].forEach(item => resolved.add(item));
          regroup.push(file);
        }
      }
    }
    if (newRating !== rating && newRating !== null) {
      set.rating = ratingText(newRating);
    }
    if (!_.isEmpty(set)) {
      assignments[file] = { ...(assignments[file] || {}), ...set };
    }
    decide.push(
      ..._.map(
        _.filter(items, item => !resolved.has(item) && !keep.includes(item)),
        item => _.pick(item, ['file', 'label', 'target', 'targetId', 'change', 'filter'])
      )
    );
  });
  return {
    assignments,
    decide,
    keep: _.map(keep, item => _.pick(item, ['file', 'target', 'targetId', 'trackId', 'change'])),
    regroup
  };
};

module.exports = { filterTag, membershipChanges, playlistGenre, playlistRating };
