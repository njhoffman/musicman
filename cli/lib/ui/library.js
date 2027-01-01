const _ = require('lodash');
const crypto = require('crypto');
const { join: joinPath, resolve: resolvePath } = require('path');

const { artistGroups } = require('../artists/library.js');
const { beetsLayouts, songLayout } = require('../beets/layout.js');
const { matchesWords, parseTerms } = require('../commands/search.js');
const { excludedPaths } = require('../db/exclusions.js');
const { filterFiles } = require('../metadata/filter.js');

/**
 * The library as the page browses it, kept in memory: reading every song from the database on each request
 * would take seconds. Read again when the database changed. It shows what db --update last stored; files
 * are never read.
 */

// fields the albums need that may not be library tags
const extraFrames = { TPOS: 'disc', TRCK: 'trackNumber' };

// the fields of a song in the lists
const listFields = ['artist', 'title', 'album', 'year', 'genre', 'grouping'];

// a field of one value with more values than this has none to suggest
const maxValues = 400;

const keyOf = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);

const mostCommon = values => _.first(_.maxBy(_.entries(_.countBy(_.compact(values))), 1)) || null;

// 3 of "3/12"; songs without a number come last
const numberOf = value => Number.parseInt(value, 10) || Infinity;

const average = values => (values.length ? _.round(_.mean(values), 2) : null);

/**
 * The words of a query as the shell would pass them to musicman search: split at spaces, quotes keep a
 * value with spaces together (mood:"Deep Focus") and go.
 */
const splitTerms = query =>
  _.map(`${query || ''}`.match(/(?:"[^"]*"?|[^\s"])+/g), term => term.replace(/"/g, '')).filter(
    Boolean
  );

// what changes with the tags of a song: db --update stores the file's time and size with them
const stateOf = row => [row.path, row.mtime, row.size, row.rating, row.updated_at].join('|');

/**
 * Every song with its library tags by name, as parseMetadata gives them: several values comma-joined. The
 * songs of previous that did not change are taken over, since reading the tags of all takes seconds.
 */
const readSongs = (db, config, previous = new Map()) => {
  const nameOf = new Map(_.map(_.get(config, 'library.tags', []), ({ id, name }) => [id, name]));
  const readTags = db.prepare(
    'SELECT frame_id, value FROM song_tags WHERE song_id = ? ORDER BY rowid'
  );
  // objects for 600,000 rows take seconds longer
  readTags.setReturnArrays(true);
  const excluded = excludedPaths(db);
  const songs = new Map();
  let changed = 0;
  _.each(
    db
      .prepare(
        'SELECT id, path, mtime, size, duration, rating, added_at, updated_at FROM songs ORDER BY path'
      )
      .all(),
    row => {
      if (excluded.has(row.path)) {
        return;
      }
      const state = stateOf(row);
      const before = previous.get(row.id);
      if (before && before.state === state) {
        songs.set(row.id, before);
        return;
      }
      changed += 1;
      const song = {
        id: row.id,
        state,
        path: row.path,
        duration: row.duration,
        rating: row.rating,
        addedAt: row.added_at,
        extra: {},
        meta: row.rating === null ? {} : { rating: Number(row.rating).toFixed(1) }
      };
      _.each(readTags.all(row.id), ([frame, value]) => {
        const name = nameOf.get(frame);
        if (name) {
          song.meta[name] = name in song.meta ? `${song.meta[name]},${value}` : value;
        }
        if (extraFrames[frame]) {
          song.extra[extraFrames[frame]] = value;
        }
      });
      songs.set(row.id, song);
    }
  );
  return { songs, changed: changed > 0 || songs.size !== previous.size };
};

// songs in the order of their album
const inAlbumOrder = songs =>
  _.sortBy(songs, [
    ({ extra }) => numberOf(extra.disc),
    ({ extra }) => numberOf(extra.trackNumber),
    'path'
  ]);

/**
 * The albums, songs grouped by album artist (the artist without one) and album name; single when none of
 * its songs is filed in an album's folder by the beets layout.
 */
const albumsOf = (songs, layouts) => {
  const groups = _.groupBy(
    _.filter(songs, ({ meta }) => meta.album),
    ({ meta }) => `${meta.album_artist || meta.artist || ''}\n${meta.album}`.toLowerCase()
  );
  return _.map(groups, (group, name) => {
    const ordered = inAlbumOrder(group);
    const ratings = _.map(ordered, 'rating');
    return {
      key: keyOf(name),
      name: mostCommon(_.map(group, 'meta.album')),
      artist: mostCommon(_.map(group, ({ meta }) => meta.album_artist || meta.artist)),
      year: mostCommon(_.map(group, ({ meta }) => `${meta.year || ''}`.slice(0, 4))),
      single: !_.some(group, ({ path }) => songLayout(layouts, path) === 'album'),
      ratings,
      rating: average(_.reject(ratings, _.isNull)),
      addedAt: _.max(_.map(group, 'addedAt')),
      cover: ordered[0].id,
      songs: ordered
    };
  });
};

const pictureOf = ({ id, kind, source, width, height, banned }) => ({
  id,
  kind,
  source,
  width,
  height,
  banned: Boolean(banned)
});

// the pictures of every artist row, by the artist's MusicBrainz id, Spotify id, or name
const readPictures = db => {
  const byArtist = _.groupBy(
    db
      .prepare(
        `SELECT p.id, p.artist_id, p.kind, p.source, p.width, p.height, p.banned FROM artist_pictures p
         ORDER BY p.kind DESC,
           CASE p.source WHEN 'file' THEN 0 WHEN 'manual' THEN 1 WHEN 'theaudiodb' THEN 2
             WHEN 'fanarttv' THEN 3 ELSE 4 END, p.id`
      )
      .all(),
    'artist_id'
  );
  const rows = db.prepare('SELECT id, name, mbid, spotify_id FROM artists').all();
  const mbids = new Map();
  const spotifyIds = new Map();
  const names = new Map();
  _.each(rows, row => {
    const pictures = _.map(byArtist[row.id], pictureOf);
    if (row.mbid) {
      mbids.set(row.mbid, pictures);
    }
    if (row.spotify_id) {
      spotifyIds.set(row.spotify_id, pictures);
    }
    // two artists of one name: neither, rather than the wrong face
    const name = row.name.toLowerCase();
    names.set(name, names.has(name) ? [] : pictures);
  });
  return ({ mbid, spotifyId, name }) =>
    mbids.get(mbid) || spotifyIds.get(spotifyId) || names.get(name.toLowerCase()) || [];
};

const artistsOf = (db, songs, albumOfSong) => {
  const picturesFor = readPictures(db);
  return _.compact(
    _.map(artistGroups(db), group => {
      const own = _.compact(_.map(group.songIds, id => songs.get(id)));
      if (own.length === 0) {
        return null;
      }
      const [banned, pictures] = _.partition(picturesFor(group), 'banned');
      const best = _.maxBy(own, song => song.rating || 0);
      return {
        key: keyOf(group.mbid || group.spotifyId || group.name.toLowerCase()),
        name: group.name,
        mbid: group.mbid,
        spotifyId: group.spotifyId,
        pictures,
        banned,
        // shown for an artist without a picture
        cover: best.id,
        rating: average(_.reject(_.map(own, 'rating'), _.isNull)),
        albums: _.uniq(_.compact(_.map(own, ({ id }) => albumOfSong.get(id)))),
        songs: own
      };
    })
  );
};

const buildIndex = (db, config, songs) => {
  const albums = albumsOf([...songs.values()], beetsLayouts(config));
  const albumOfSong = new Map(
    _.flatMap(albums, album => _.map(album.songs, ({ id }) => [id, album]))
  );
  const artists = artistsOf(db, songs, albumOfSong);
  const artistOfSong = new Map(
    _.flatMap(artists, artist => _.map(artist.songs, ({ id }) => [id, artist]))
  );
  return {
    songs,
    albums: new Map(_.map(albums, album => [album.key, album])),
    artists: new Map(_.map(artists, artist => [artist.key, artist])),
    albumOfSong,
    artistOfSong
  };
};

// a counter that moves when this connection or another one changed the database
const changeCounter = db =>
  `${_.values(db.prepare('PRAGMA data_version').get())[0]}.${
    db.prepare('SELECT total_changes() AS n').get().n
  }`;

// what the artists' pictures are made from, as far as it is cheap to see
const pictureMarker = db =>
  _.values(
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM artists), (SELECT COUNT(mbid) + COUNT(spotify_id) FROM artists),
           (SELECT COUNT(*) FROM artist_pictures), (SELECT MAX(id) FROM artist_pictures),
           (SELECT SUM(id) FROM artist_pictures WHERE banned = 1)`
      )
      .get()
  ).join('|');

const notFound = message => Object.assign(new Error(message), { status: 404 });

/**
 * What the library pages ask for: songs, facets, albums, artists. The index is made on the first request
 * (or warm) and brought up to date by the first one after the database changed.
 */
const libraryService = ({ db, config, startedAt = Date.now() }) => {
  const baseDirectory = resolvePath(config.mpd.baseDirectory);
  let index = null;
  let counter = null;
  let pictures = null;
  let builds = 0;

  const current = () => {
    const nextCounter = changeCounter(db);
    if (index && nextCounter === counter) {
      return index;
    }
    const { songs, changed } = readSongs(db, config, index ? index.songs : undefined);
    const nextPictures = pictureMarker(db);
    if (!index || changed || nextPictures !== pictures) {
      index = buildIndex(db, config, songs);
      builds += 1;
    }
    counter = nextCounter;
    pictures = nextPictures;
    return index;
  };

  const tags = _.get(config, 'library.tags', []);
  const multiFields = _.map(_.filter(tags, 'multi'), 'name');
  // the fields counted beside the songs, those of the menu's tags first; ids say nothing to a reader
  const facetFields = _.uniq([..._.get(config, 'menu.tagFields', []), ...multiFields]).filter(
    name => multiFields.includes(name) && !name.endsWith('_id')
  );
  const shownTags = _.take(facetFields, 3);

  const songRow = ({ albumOfSong, artistOfSong }, song) => ({
    id: song.id,
    ..._.pick(song.meta, listFields),
    rating: song.rating,
    duration: song.duration,
    addedAt: song.addedAt,
    tags: _.flatMap(shownTags, name => _.compact(`${song.meta[name] || ''}`.split(','))),
    albumKey: _.get(albumOfSong.get(song.id), 'key', null),
    artistKey: _.get(artistOfSong.get(song.id), 'key', null)
  });

  const albumCard = album => ({
    ..._.pick(album, ['key', 'name', 'artist', 'year', 'single', 'rating', 'ratings', 'cover']),
    addedAt: album.addedAt,
    songs: album.songs.length
  });

  const artistCard = artist => ({
    ..._.pick(artist, ['key', 'name', 'rating', 'cover']),
    picture: _.get(_.find(artist.pictures, { kind: 'portrait' }), 'id', null),
    albums: _.reject(artist.albums, 'single').length,
    songs: artist.songs.length
  });

  // the songs musicman search finds for a query, all of them without one
  const find = (query, { leaveOut = null } = {}) => {
    const { songs } = current();
    const terms = _.reject(splitTerms(query), term => leaveOut && term.startsWith(leaveOut));
    const { filters, words } = parseTerms(terms, config);
    const matches = filterFiles(filters);
    const hasWords = matchesWords(words);
    return _.filter([...songs.values()], ({ path, meta }) => {
      const pair = [path, meta];
      return matches(pair) && hasWords(pair);
    });
  };

  return {
    // changes when the lists do, and with a restart of the server
    version: () => {
      current();
      return `${startedAt}.${builds}`;
    },

    songs: query => {
      const index_ = current();
      return _.map(find(query), song => songRow(index_, song));
    },

    /**
     * How many of a query's songs have each rating and each value of the multi value fields, with the
     * term that narrows the query to them: { rating: [{ value, count, term }], mood: [...] }. The ratings
     * are counted without the query's own, so another one can be picked.
     */
    facets: query => {
      const found = find(query);
      const ratings = _.countBy(
        find(query, { leaveOut: 'rating:' }),
        ({ meta }) => meta.rating || ''
      );
      return {
        rating: _.map(_.orderBy(_.keys(ratings), Number, 'desc'), value => ({
          value: value || 'Unrated',
          count: ratings[value],
          term: value ? `rating:${value}-${value}` : 'rating:'
        })),
        ..._.fromPairs(
          _.map(facetFields, name => {
            const counts = _.countBy(
              _.flatMap(found, ({ meta }) =>
                _.uniq(_.compact(_.map(`${meta[name] || ''}`.split(','), _.trim)))
              )
            );
            return [
              name,
              _.orderBy(
                _.map(counts, (count, value) => ({
                  value,
                  count,
                  term: /\s/.test(value) ? `${name}:"${value}"` : `${name}:${value}`
                })),
                ['count', 'value'],
                ['desc', 'asc']
              )
            ];
          })
        )
      };
    },

    // songs as musicman search finds them ([absolute file, fields]), in the order of ids, those gone left out
    pairs: ids => {
      const { songs } = current();
      return _.map(_.compact(_.map(_.uniq(ids), id => songs.get(id))), ({ path, meta }) => [
        joinPath(baseDirectory, path),
        meta
      ]);
    },

    // everything the library knows of a song, its fields in the order of library.tags
    song: id => {
      const index_ = current();
      const song = index_.songs.get(id);
      if (!song) {
        throw notFound(`No song ${id}`);
      }
      return {
        ...songRow(index_, song),
        path: song.path,
        fields: _.filter(
          _.map(tags, ({ name, multi }) => ({
            name,
            multi: Boolean(multi),
            value: song.meta[name]
          })),
          ({ value }) => value !== undefined && value !== ''
        )
      };
    },

    albums: () => _.map([...current().albums.values()], albumCard),

    album: key => {
      const index_ = current();
      const album = index_.albums.get(key);
      if (!album) {
        throw notFound('That album is not in the library any more');
      }
      const artist = _.get(index_.artistOfSong.get(album.cover), 'key', null);
      return {
        ...albumCard(album),
        artistKey: artist,
        tracks: _.map(album.songs, song => ({
          ...songRow(index_, song),
          disc: song.extra.disc ? Number.parseInt(song.extra.disc, 10) || null : null,
          number: Number.parseInt(song.extra.trackNumber, 10) || null
        }))
      };
    },

    // who an artist is, for looking it up
    artistIds: key => {
      const artist = current().artists.get(key);
      if (!artist) {
        throw notFound('That artist is not in the library any more');
      }
      return _.pick(artist, ['name', 'mbid', 'spotifyId']);
    },

    // the values songs have of a field, the most common first; none of a field nearly every song has another of
    values: name => {
      const several = multiFields.includes(name);
      const counts = _.countBy(
        _.flatMap([...current().songs.values()], ({ meta }) =>
          _.compact(_.map(several ? `${meta[name] || ''}`.split(',') : [meta[name]], _.trim))
        )
      );
      const values = _.map(
        _.orderBy(_.entries(counts), [1, 0], ['desc', 'asc']),
        ([value]) => value
      );
      return several || values.length <= maxValues ? values : [];
    },

    artists: () => _.map([...current().artists.values()], artistCard),

    artist: key => {
      const index_ = current();
      const artist = index_.artists.get(key);
      if (!artist) {
        throw notFound('That artist is not in the library any more');
      }
      return {
        ...artistCard(artist),
        pictures: artist.pictures,
        banned: artist.banned,
        albums: _.map(_.sortBy(_.reject(artist.albums, 'single'), 'year'), albumCard),
        tracks: _.map(
          _.orderBy(artist.songs, [({ rating }) => rating || 0, 'meta.title'], ['desc', 'asc']),
          song => songRow(index_, song)
        )
      };
    }
  };
};

module.exports = { libraryService, splitTerms };
