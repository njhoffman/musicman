const _ = require('lodash');
const path = require('path');
const { mapLimit } = require('../utils/promise.js');
const globalTags = require('musicman-common/config/tags.json');

const {
  bestCandidate,
  candidateOf,
  releaseRank,
  looseQuery,
  matchSimilarity,
  liveMismatch,
  sameTitle,
  searchQuery
} = require('../spotify/match.js');
const {
  assignFields,
  fetchDetails,
  fetchedAtName,
  similarityFields,
  trackIdName
} = require('../spotify/fields.js');
const { artistImageDirectory, cacheArtistImages } = require('../spotify/images.js');
const { songLayout } = require('../beets/layout.js');
const { ignoredTracks } = require('./targets.js');
const { getMeta, setMeta, transaction } = require('../db/database.js');
const { updateDatabase } = require('../db/update.js');
const { journaledMatch } = require('../history/journal.js');
const { rewriteTags, updateTags } = require('../metadata/write.js');
const {
  coverDownloader,
  coverState,
  defaultCoverFrame,
  embeddedCover,
  replaceable
} = require('../metadata/cover.js');
const logger = require('../utils/logger.js');

const spotifyIdFrame = `TXXX.${trackIdName}`;
const fetchedAtFrame = `TXXX.${fetchedAtName}`;

// days before review and missing results are looked up again
const defaultRecheckDays = 30;

// songs looked up and given their Spotify fields together, one batch of track requests each
const chunkSize = 50;

const daysAgo = (now, days) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

// MusicBrainz album type frames as beets and Picard write them, e.g. "album; live"
const albumTypeFrames = ['TXXX.MusicBrainz Album Type', 'TXXX.MUSICBRAINZ_ALBUMTYPE'];

const frameValue = (db, songId, frameId) =>
  _.get(
    db
      .prepare('SELECT value FROM song_tags WHERE song_id = ? AND frame_id = ? LIMIT 1')
      .get(songId, frameId),
    'value'
  );

const albumType = (db, songId) =>
  _.find(_.map(albumTypeFrames, frame => frameValue(db, songId, frame)));

// the song fields lookups and similarity use, from the database
// a release in a live folder of the library layout (Artists/A/live/1992 - Unplugged/...)
const liveFolder = /(^|\/)live\//;

// the title to match by: with the version a recording field names (acoustic, early version), so a
// copy marked as another recording only matches tracks of that version
const matchTitle = (db, songId) => {
  const title = frameValue(db, songId, 'TIT2');
  const recording = frameValue(db, songId, 'TXXX.recording');
  return title && recording ? `${title} (${recording})` : title;
};

const songFields = (db, row) => ({
  artist: frameValue(db, row.id, 'TPE1'),
  title: matchTitle(db, row.id),
  album: frameValue(db, row.id, 'TALB'),
  albumType: albumType(db, row.id),
  live: liveFolder.test(`${row.path || ''}`),
  duration: row.duration
});

const searchTracks = async (client, query, limit) =>
  _.get(
    await client.get(`/search?type=track&limit=${limit}&q=${encodeURIComponent(query)}`),
    'tracks.items',
    []
  );

// look up one song: beets id, then ISRC, then artist and title search, never a track rejected in review
const lookup = async ({ client, song, beetsId, rejected = new Set() }) => {
  if (beetsId && !rejected.has(beetsId)) {
    return { status: 'match', source: 'beets', candidate: { id: beetsId } };
  }
  const search = async (query, limit) =>
    _.reject(await searchTracks(client, query, limit), ({ id }) => rejected.has(id));
  if (song.isrc) {
    const result = bestCandidate(song, await search(`isrc:${song.isrc}`, 10), { isrc: true });
    if (result.status !== 'missing') {
      return { ...result, source: 'isrc' };
    }
  }
  const strict = bestCandidate(song, await search(searchQuery(song), 10));
  if (strict.status === 'match') {
    return { ...strict, source: 'search' };
  }
  // the looser query only replaces a strict result it improves on
  const loose = bestCandidate(song, await search(looseQuery(song), 10));
  const rank = { match: 0, review: 1, missing: 2 };
  return { ...(rank[loose.status] < rank[strict.status] ? loose : strict), source: 'search' };
};

// frame id of a tag name, user tags first like library.tags
const tagFrame = (config, name) =>
  _.get(_.find(config.tags || [], { name }) || _.find(globalTags, { name }), 'id');

// whether a song (path relative to mpd.baseDirectory) is organized in an album by the beets path rules
// (pathLayouts), true when no rule matches it so its fields are written as before
const inAlbum = (layouts, songPath) => songLayout(layouts, songPath) !== 'single';

/**
 * Splits assigned fields into what is written: every custom field, fallbacks only for standard tags
 * the song has no value for (the others are kept, never overwritten), and the album fields the song
 * has but should not keep (removed).
 */
const plannedWrites = (db, config, songId, assignment) => {
  const fallbacks = _.map(assignment.fallbacks, fallback => {
    const frame = tagFrame(config, fallback.name);
    const existing = frameValue(db, songId, frame);
    return { ...fallback, frame, filled: !existing };
  });
  return {
    custom: assignment.custom,
    filled: _.filter(fallbacks, 'filled'),
    kept: _.reject(fallbacks, 'filled'),
    removed: _.filter(assignment.removed || [], name => frameValue(db, songId, `TXXX.${name}`))
  };
};

// the similarity fields of a song and its Spotify track (or a candidate with name and durationMs), none
// when the track is not known beyond its id (a beets id without details)
const similarityOf = (song, track) => {
  const candidate = track && track.duration_ms !== undefined ? candidateOf(track) : track;
  return candidate && candidate.name ? similarityFields(matchSimilarity(song, candidate)) : [];
};

// writes of a match known only by its id (details could not be fetched)
const idOnlyWrites = (song, candidate) => ({
  custom: [{ name: trackIdName, value: candidate.id }, ...similarityOf(song, candidate)],
  filled: [],
  kept: []
});

// written with node-id3 update, or as one rewrite of the tag when custom fields are removed (update
// cannot remove frames), so a run records each frame's change once for undo
// track ids only songs outside albums are matched to, whose albums no album field needs
const singleTracks = results => {
  const [inAlbums, outside] = _.partition(results, ({ item }) => item.album);
  const albumIds = new Set(_.map(inAlbums, 'candidate.id'));
  return new Set(_.reject(_.map(outside, 'candidate.id'), id => albumIds.has(id)));
};

const writeFields = (file, { custom, filled, removed = [], cover = null }) => {
  const userDefinedText = _.map(custom, ({ name, value }) => ({ description: name, value }));
  const standard = {
    ..._.fromPairs(_.map(filled, ({ frame, value }) => [frame, value])),
    ...(cover ? { APIC: cover } : {})
  };
  if (removed.length === 0) {
    return updateTags({ userDefinedText, ...standard }, file);
  }
  const replaced = new Set([...removed, ..._.map(custom, 'name')]);
  return rewriteTags(file, raw => ({
    ...raw,
    ...standard,
    TXXX: [
      ..._.reject([].concat(raw.TXXX || []), ({ description }) => replaced.has(description)),
      ...userDefinedText
    ]
  }));
};

// writes a song's fields, returning why it failed instead of stopping the run (null when written)
const tryWrite = (file, writes) => {
  try {
    const result = writeFields(file, writes);
    return result instanceof Error ? result.message : null;
  } catch (err) {
    logger.logToFile('error', `writing ${file}: ${err.stack}`);
    return `could not write tags: ${err.message}`;
  }
};

// the album cover URL of a matched track's details (the full album's, else the track's album)
const albumImage = objects =>
  _.get(objects, 'album.images[0].url') || _.get(objects, 'track.album.images[0].url') || null;

/**
 * The Spotify album covers to embed, by file, for matches of singles (songs not organized in albums)
 * whose cover is missing or the default image (library.defaultCover); artwork a file came with is
 * kept. results are [{ file, album, objects }]; download(url) resolves to an APIC frame or null.
 */
const spotifyCovers = async ({ config, results, download }) => {
  const wanted = _.filter(
    results,
    ({ file, album, objects }) =>
      !album && albumImage(objects) && replaceable(coverState(embeddedCover(file), config))
  );
  const covers = await mapLimit(
    wanted,
    async ({ file, objects }) => [file, await download(albumImage(objects))],
    3
  );
  return new Map(_.filter(covers, ([, cover]) => cover));
};

// releaseRank of a compilation; matches on compilations or various artists releases are rechecked
const compilationRank = 3;

// the release a song is matched to now, from its sp_ fields, and its releaseRank
const currentRelease = (db, songId, song) => {
  const albumType = frameValue(db, songId, 'TXXX.sp_album_type');
  if (!albumType) {
    return null;
  }
  const albumArtists = `${frameValue(db, songId, 'TXXX.sp_album_artist') || ''}`;
  const track = {
    album: {
      name: frameValue(db, songId, 'TXXX.sp_album'),
      album_type: albumType,
      artists: _.map(_.compact(albumArtists.split(', ')), name => ({ name }))
    }
  };
  return { rank: releaseRank(song, track), album: track.album.name };
};

/**
 * Looks a song matched to a compilation up again (ISRC, then search) for the same recording on a
 * better release (releaseRank). The new track replaces the match only as a match (the same recording)
 * on a better release; otherwise the current match is refreshed, with a better release that is only a
 * probable match kept as alternative for the report.
 */
const lookupRelease = async ({ client, item, ignored }) => {
  const { trackId, rank } = item.release;
  const result = await lookup({ client, song: item.song, rejected: ignored });
  const better =
    result.candidate && result.candidate.id !== trackId && result.track
      ? releaseRank(item.song, result.track) < rank
      : false;
  if (better && result.status === 'match') {
    return { item, ...result, replaces: trackId };
  }
  return {
    item,
    status: 'refresh',
    candidate: { id: trackId },
    ...(better ? { alternative: result.candidate } : {})
  };
};

/**
 * Finds Spotify track ids for songs (from songTargets) that belong in a Spotify target and do not have
 * one yet, and writes the spotify.fields of matched songs. Confident matches get TXXX.sp_track_id and
 * their fields; probable matches are kept for review; misses are remembered for recheckDays. Songs
 * that already have an id get their fields again when they were never fetched, are older than
 * refreshDays, or refresh is set. Lookup results are cached in spotify_matches, also in a dry run, so a
 * cached match is not searched for again; dryRun writes nothing else (no files, no song tags). Results
 * are saved after every chunk of songs, so an interrupted run keeps what it did.
 *
 * Songs not organized in albums (layouts, the beets path rules of pathLayouts, put them in folders
 * without $album) get no album fields (spotify.fields with scope: album), and lose those they have.
 *
 * The photos of matched songs' first artists are saved to artistImageDirectory (spotify.artistImageDirectory)
 * for offline use, except in a dry run; artistImages in the result has the ids saved and failed.
 *
 * Every match also gets TXXX.sp_diff_percent and TXXX.sp_diff_details (matchSimilarity). Probable
 * matches always go to review, also those at least sync.autoAcceptPercent similar: sync --match shows
 * those and accepts them after asking (autoAcceptItems).
 *
 * onSong(status, item, result) is called once per looked up or refreshed song with status match,
 * review, missing, refresh, or failed, and result.writes ({ custom, filled, kept }) when fields were
 * assigned. A Spotify rate limit too long to wait for stops the run: the songs not looked up yet are
 * counted as skipped and rateLimited.retryAfter (seconds) is returned.
 */
const matchSongs = async ({
  db,
  config,
  songs,
  client,
  beetsIds = new Map(),
  layouts = [],
  dryRun = false,
  refresh = false,
  releases = false,
  recheckDays = defaultRecheckDays,
  refreshDays = _.get(config, 'spotify.refreshDays', 30),
  imageDirectory = artistImageDirectory(config),
  imageFetch = fetch,
  concurrency = 3,
  now = new Date(),
  onProgress = _.noop,
  onSong = _.noop
}) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const selectSong = db.prepare('SELECT id, path, duration FROM songs WHERE path = ?');
  const selectMatch = db.prepare(
    `SELECT status, track_id, source, checked_at, rejected, reviewed_at FROM spotify_matches
     WHERE song_id = ?`
  );
  const recheckBefore = daysAgo(now, recheckDays);
  const refreshBefore = daysAgo(now, refreshDays);
  const download = coverDownloader(imageFetch);

  const counts = {
    targets: 0,
    tagged: 0,
    cached: 0,
    cachedReview: 0,
    notInDatabase: 0,
    match: 0,
    review: 0,
    missing: 0,
    refresh: 0,
    failed: 0,
    skipped: 0,
    reused: 0
  };
  const bySource = { beets: 0, isrc: 0, search: 0 };
  const unassigned = {};
  const artistImages = { saved: [], failed: [] };
  const items = [];
  // tracks in sync.ignorePlaylist are never matched, like tracks rejected in review
  const ignored = ignoredTracks(db, config);
  // every song is matched and refreshed, also songs outside sync.scope or in no Spotify target: scope
  // and targets only decide what sync pushes and pulls
  _.each(songs, ({ file }) => {
    counts.targets += 1;
    const songPath = path.relative(baseDirectory, file);
    const row = selectSong.get(songPath);
    if (!row) {
      counts.notInDatabase += 1;
      return;
    }
    const song = { ...songFields(db, row), isrc: frameValue(db, row.id, 'TSRC') };
    const album = inAlbum(layouts, songPath);
    const trackId = frameValue(db, row.id, spotifyIdFrame);
    if (trackId) {
      const fetchedAt = frameValue(db, row.id, fetchedAtFrame);
      const current = releases ? currentRelease(db, row.id, song) : null;
      // a match on a compilation (not one accepted in review) is looked up again for its original album
      if (current && current.rank >= compilationRank) {
        const cached = selectMatch.get(row.id);
        if (!(cached && cached.reviewed_at)) {
          items.push({ file, songId: row.id, song, album, release: { trackId, ...current } });
          return;
        }
      }
      if (!refresh && fetchedAt && new Date(fetchedAt) > refreshBefore) {
        counts.tagged += 1;
      } else {
        items.push({ file, songId: row.id, song, album, trackId });
      }
      return;
    }
    const cached = selectMatch.get(row.id);
    const rejected = new Set(cached && cached.rejected ? JSON.parse(cached.rejected) : []);
    // a match found before (e.g. by a dry run) is used without searching again
    if (cached && cached.status === 'match' && cached.track_id && !rejected.has(cached.track_id)) {
      items.push({
        file,
        songId: row.id,
        song,
        album,
        cachedMatch: { id: cached.track_id, source: cached.source }
      });
      return;
    }
    // a song whose match was rejected in review is looked up again right away
    if (
      cached &&
      !['match', 'rejected'].includes(cached.status) &&
      new Date(`${cached.checked_at.replace(' ', 'T')}Z`) > recheckBefore
    ) {
      counts.cached += 1;
      if (cached.status === 'review') {
        counts.cachedReview += 1;
      }
      return;
    }
    items.push({ file, songId: row.id, song, album, rejected });
  });

  let done = 0;
  const finish = (status, item, result) => {
    counts[status] += 1;
    if (status === 'match') {
      bySource[result.source] += 1;
    }
    done += 1;
    onSong(status, item, result);
    onProgress({ done, total: items.length, ...counts });
  };

  const found = [];
  const upsert = db.prepare(
    `INSERT INTO spotify_matches (song_id, status, track_id, source, candidate, checked_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (song_id) DO UPDATE SET status = excluded.status, track_id = excluded.track_id,
       source = excluded.source, candidate = excluded.candidate, checked_at = excluded.checked_at`
  );
  // a long rate limit stops the lookups, the songs after it are skipped
  let rateLimit = null;
  for (const chunk of _.chunk(items, chunkSize)) {
    if (rateLimit) {
      counts.skipped += chunk.length;
      continue;
    }
    // songs with an id are only refreshed, the others are looked up first
    const looked = await mapLimit(
      chunk,
      async item => {
        if (item.trackId) {
          return { item, status: 'refresh', candidate: { id: item.trackId } };
        }
        if (item.release) {
          if (rateLimit) {
            return { item, status: 'skipped' };
          }
          try {
            return await lookupRelease({ client, item, ignored });
          } catch (err) {
            if (err.rateLimited) {
              rateLimit = rateLimit || err;
              return { item, status: 'skipped' };
            }
            return { item, status: 'failed', error: err.message };
          }
        }
        if (item.cachedMatch) {
          counts.reused += 1;
          return {
            item,
            status: 'match',
            source: item.cachedMatch.source,
            candidate: { id: item.cachedMatch.id }
          };
        }
        if (rateLimit) {
          return { item, status: 'skipped' };
        }
        try {
          return {
            item,
            ...(await lookup({
              client,
              song: item.song,
              beetsId: beetsIds.get(item.file),
              rejected: new Set([...item.rejected, ...ignored])
            }))
          };
        } catch (err) {
          if (err.rateLimited) {
            rateLimit = rateLimit || err;
            return { item, status: 'skipped' };
          }
          return { item, status: 'failed', error: err.message };
        }
      },
      concurrency
    );

    const withFields = _.filter(looked, ({ status }) => ['match', 'refresh'].includes(status));
    let details = new Map();
    let detailsError = null;
    try {
      const known = new Map(
        _.compact(_.map(withFields, ({ track }) => track && [track.id, track]))
      );
      details = await fetchDetails(client, _.map(withFields, 'candidate.id'), config, known, {
        singles: singleTracks(withFields)
      });
    } catch (err) {
      detailsError = err.message;
      if (err.rateLimited) {
        rateLimit = rateLimit || err;
      }
    }

    // singles still on the default image get their Spotify album cover with their fields
    const covers = dryRun
      ? new Map()
      : await spotifyCovers({
          config,
          results: _.compact(
            _.map(withFields, ({ item, candidate }) => {
              const objects = details.get(candidate.id);
              return objects && { file: item.file, album: item.album, objects };
            })
          ),
          download
        });

    const written = [];
    const chunkFound = [];
    _.each(looked, result => {
      const { item, status } = result;
      if (status === 'skipped') {
        counts.skipped += 1;
        return;
      }
      if (status === 'failed') {
        finish('failed', item, result);
        return;
      }
      if (status !== 'refresh') {
        chunkFound.push({ ...item, ...result });
      }
      if (!['match', 'refresh'].includes(status)) {
        finish(status, item, result);
        return;
      }
      const objects = details.get(result.candidate.id);
      if (!objects) {
        // a match is still written by its id alone, a refresh without details is a failure
        const error = detailsError || `track ${result.candidate.id} not found on Spotify`;
        if (status === 'refresh') {
          finish('failed', item, { ...result, error });
          return;
        }
        const writes = idOnlyWrites(item.song, result.candidate);
        const writeError = dryRun ? null : tryWrite(item.file, writes);
        if (writeError) {
          finish('failed', item, { ...result, error: writeError });
          return;
        }
        if (!dryRun) {
          written.push(item.file);
        }
        finish(status, item, { ...result, writes, error });
        return;
      }
      const assignment = assignFields(objects, config, now, { album: item.album });
      assignment.custom.push(...similarityOf(item.song, objects.track));
      _.each(assignment.unassigned, fieldPath => {
        unassigned[fieldPath] = (unassigned[fieldPath] || 0) + 1;
      });
      const writes = {
        ...plannedWrites(db, config, item.songId, assignment),
        cover: covers.has(item.file)
      };
      const writeError = dryRun
        ? null
        : tryWrite(item.file, { ...writes, cover: covers.get(item.file) || null });
      if (writeError) {
        finish('failed', item, { ...result, track: objects.track, error: writeError });
        return;
      }
      if (!dryRun) {
        written.push(item.file);
      }
      finish(status, item, { ...result, track: objects.track, writes });
    });

    // saved per chunk: the lookup cache always, the song tags only when files were written
    transaction(db, () =>
      chunkFound.forEach(({ songId, status, source, candidate }) =>
        upsert.run(
          songId,
          status,
          status === 'match' ? candidate.id : null,
          source,
          candidate ? JSON.stringify(candidate) : null
        )
      )
    );
    found.push(...chunkFound);
    if (written.length > 0) {
      await updateDatabase(db, { config, files: written, record: false });
    }
    if (!dryRun) {
      const images = await cacheArtistImages({
        artists: _.map([...details.values()], 'artist'),
        directory: imageDirectory,
        fetchImpl: imageFetch
      });
      artistImages.saved.push(...images.saved);
      artistImages.failed.push(...images.failed);
    }
  }

  return {
    ...counts,
    bySource,
    unassigned,
    artistImages,
    dryRun,
    rateLimited: rateLimit ? { retryAfter: rateLimit.retryAfter } : null,
    results: _.map(found, item => _.omit(item, ['track']))
  };
};

// songs waiting for review with their candidate and its similarity (matchSimilarity); linked when the
// file already has the candidate's id (a match moved to review by recheckMatches), so it is on Spotify
// already
const reviewItems = (db, config) =>
  _.map(
    db
      .prepare(
        `SELECT s.id, s.path, m.candidate, m.source, s.duration,
           (SELECT value FROM song_tags WHERE song_id = s.id AND frame_id = ?) AS linked_id
         FROM spotify_matches m JOIN songs s ON s.id = m.song_id
         WHERE m.status = 'review' ORDER BY s.path`
      )
      .all(spotifyIdFrame),
    row => {
      const candidate = JSON.parse(row.candidate);
      const song = songFields(db, row);
      return {
        songId: row.id,
        file: path.join(path.resolve(config.mpd.baseDirectory), row.path),
        path: row.path,
        duration: row.duration,
        song,
        source: row.source,
        candidate,
        similarity: matchSimilarity(song, candidate),
        linked: Boolean(row.linked_id) && row.linked_id === candidate.id
      };
    }
  );

/**
 * The accepted matches of songs (paths relative to the base directory) as review items, for rejecting a
 * match after all (sync --reject): the candidate is the linked track, named by the file's sp_ fields.
 * Songs without a match or a Spotify id are left out.
 */
const matchedItems = (db, config, paths) => {
  const select = db.prepare(
    `SELECT s.id, s.path, s.duration, m.source FROM songs s
     JOIN spotify_matches m ON m.song_id = s.id AND m.status = 'match' WHERE s.path = ?`
  );
  const tag = db.prepare('SELECT value FROM song_tags WHERE song_id = ? AND frame_id = ?');
  return _.compact(
    _.map(_.uniq(paths), songPath => {
      const row = select.get(songPath);
      if (!row) {
        return null;
      }
      const value = frame => _.get(tag.get(row.id, frame), 'value') || null;
      const trackId = value(spotifyIdFrame);
      if (!trackId) {
        return null;
      }
      const song = songFields(db, row);
      const candidate = {
        id: trackId,
        name: value('TXXX.sp_title'),
        artists: value('TXXX.sp_artist'),
        album: value('TXXX.sp_album'),
        durationMs: Number(value('TXXX.sp_duration_ms')) || null
      };
      return {
        songId: row.id,
        file: path.join(path.resolve(config.mpd.baseDirectory), row.path),
        path: row.path,
        duration: row.duration,
        song,
        source: row.source,
        candidate,
        similarity: matchSimilarity(song, candidate),
        linked: true
      };
    })
  );
};

/**
 * Moves matches whose Spotify title fails the current title rule (sameTitle), or that link a live song
 * to a studio track or a studio song to a live one (liveMismatch), to review, for songs with targets
 * (songTargets); each carries reason: 'title' or 'live'. The files keep their Spotify id and fields, so nothing changes on Spotify until
 * the match is accepted or rejected. Matches accepted in review before are left alone. Returns the songs
 * moved; with dryRun nothing is written.
 */
const recheckMatches = ({ db, config, songs, dryRun = false }) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const selectSong = db.prepare('SELECT id, path, duration FROM songs WHERE path = ?');
  const selectMatch = db.prepare(
    'SELECT source, reviewed_at FROM spotify_matches WHERE song_id = ?'
  );
  const update = db.prepare(
    `INSERT INTO spotify_matches (song_id, status, track_id, source, candidate, checked_at)
     VALUES (?, 'review', ?, ?, ?, datetime('now'))
     ON CONFLICT (song_id) DO UPDATE SET status = 'review', track_id = excluded.track_id,
       candidate = excluded.candidate, checked_at = excluded.checked_at`
  );
  const moved = _.compact(
    _.map(songs, ({ file }) => {
      const row = selectSong.get(path.relative(baseDirectory, file));
      const trackId = row && frameValue(db, row.id, spotifyIdFrame);
      if (!trackId) {
        return null;
      }
      const match = selectMatch.get(row.id);
      const title = frameValue(db, row.id, 'TIT2');
      const spotifyTitle = frameValue(db, row.id, 'TXXX.sp_title');
      if ((match && match.reviewed_at) || !spotifyTitle) {
        return null;
      }
      const song = songFields(db, row);
      const live = liveMismatch(song, {
        name: spotifyTitle,
        album: frameValue(db, row.id, 'TXXX.sp_album')
      });
      if (sameTitle(title, spotifyTitle) && !live) {
        return null;
      }
      const candidate = {
        id: trackId,
        name: spotifyTitle,
        artists: frameValue(db, row.id, 'TXXX.sp_artist'),
        album: frameValue(db, row.id, 'TXXX.sp_album'),
        durationMs: Number(frameValue(db, row.id, 'TXXX.sp_duration_ms')) || null
      };
      return {
        songId: row.id,
        file,
        source: _.get(match, 'source') || null,
        song,
        candidate,
        reason: live ? 'live' : 'title'
      };
    })
  );
  if (!dryRun) {
    transaction(db, () =>
      moved.forEach(({ songId, candidate, source }) =>
        update.run(songId, candidate.id, source, JSON.stringify(candidate))
      )
    );
  }
  return moved;
};

// Spotify details of rejected candidates by track id, kept since a new lookup replaces the candidate
const rejectedCandidatesKey = 'review.rejectedCandidates';

// stores the details of candidates ({ id, name, artists, album, durationMs }) by track id
const rememberRejected = (db, candidates) => {
  const named = _.filter(candidates, candidate => candidate && candidate.id && candidate.name);
  if (named.length === 0) {
    return;
  }
  const known = getMeta(db, rejectedCandidatesKey) || {};
  _.each(named, ({ id, name, artists = null, album = null, durationMs = null }) => {
    known[id] = { name, artists, album, durationMs };
  });
  setMeta(db, rejectedCandidatesKey, known);
};

// takes a track off a song's rejected tracks, when it is accepted after all
const unreject = (db, songId, trackId) => {
  const row = db.prepare('SELECT rejected FROM spotify_matches WHERE song_id = ?').get(songId);
  if (!row || !row.rejected) {
    return;
  }
  const rejected = _.without(JSON.parse(row.rejected), trackId);
  db.prepare('UPDATE spotify_matches SET rejected = ? WHERE song_id = ?').run(
    rejected.length > 0 ? JSON.stringify(rejected) : null,
    songId
  );
};

const markReviewed = (db, songId, status, trackId) =>
  db
    .prepare(
      `UPDATE spotify_matches SET status = ?, track_id = ?, reviewed_at = datetime('now')
       WHERE song_id = ?`
    )
    .run(status, trackId, songId);

/**
 * Accepts review items: a linked one (already tagged with the candidate) only gets its similarity
 * (TXXX.sp_diff_percent, TXXX.sp_diff_details), others get the candidate's id, Spotify fields, and
 * similarity written like a match (album fields only for songs in albums by layouts, like matchSongs).
 * Returns { accepted, failed } items.
 */
const acceptReview = async ({
  db,
  config,
  client,
  items,
  layouts = [],
  now = new Date(),
  imageFetch = fetch
}) => {
  const unlinked = _.map(_.reject(items, 'linked'), item => ({
    item: { album: inAlbum(layouts, item.path) },
    candidate: item.candidate
  }));
  // without details (e.g. a network error) the id alone is written, sync --match fills the fields later
  let details = new Map();
  let detailsError = null;
  if (unlinked.length > 0) {
    try {
      details = await fetchDetails(client, _.map(unlinked, 'candidate.id'), config, new Map(), {
        singles: singleTracks(unlinked)
      });
    } catch (err) {
      detailsError = err.message;
    }
  }
  const covers = await spotifyCovers({
    config,
    results: _.compact(
      _.map(_.reject(items, 'linked'), item => {
        const objects = details.get(item.candidate.id);
        return objects && { file: item.file, album: inAlbum(layouts, item.path), objects };
      })
    ),
    download: coverDownloader(imageFetch)
  });
  const failed = [];
  const written = [];
  items.forEach(item => {
    // scored against the candidate as it was shown in review
    const similarity = similarityOf(item.song, item.candidate);
    const objects = !item.linked && details.get(item.candidate.id);
    let writes;
    if (item.linked) {
      writes = { custom: similarity, filled: [], kept: [] };
    } else if (objects) {
      const assignment = assignFields(objects, config, now, {
        album: inAlbum(layouts, item.path)
      });
      assignment.custom.push(...similarity);
      writes = plannedWrites(db, config, item.songId, assignment);
    } else {
      writes = idOnlyWrites(item.song, item.candidate);
    }
    const error = tryWrite(item.file, { ...writes, cover: covers.get(item.file) || null });
    if (error) {
      failed.push({ ...item, error });
      return;
    }
    written.push(item.file);
    // recorded for musicman undo, which puts the row back
    journaledMatch(db, item.songId, () => {
      // a match the page accepts may not have been looked up into spotify_matches yet
      db.prepare(
        `INSERT INTO spotify_matches (song_id, status, track_id, source, candidate, checked_at)
         VALUES (?, 'match', ?, 'review', ?, datetime('now')) ON CONFLICT (song_id) DO NOTHING`
      ).run(item.songId, item.candidate.id, JSON.stringify(item.candidate));
      markReviewed(db, item.songId, 'match', item.candidate.id);
      unreject(db, item.songId, item.candidate.id);
    });
  });
  if (written.length > 0) {
    await updateDatabase(db, { config, files: written, record: false });
  }
  return {
    accepted: _.reject(items, item => _.some(failed, { file: item.file })),
    failed,
    detailsError
  };
};

/**
 * Rejects review items: the candidate is remembered as rejected for the song, so it is never matched
 * again and, when it was pushed, removed from Spotify by the next push; a linked song also loses its
 * Spotify id and fields, and a linked single (layouts) its Spotify album cover, which the default
 * image (library.defaultCover) replaces. The songs are looked up again by the next sync --match.
 */
const rejectReview = async ({ db, config, items, layouts = [] }) => {
  const select = db.prepare('SELECT rejected FROM spotify_matches WHERE song_id = ?');
  const update = db.prepare(
    `UPDATE spotify_matches SET status = 'rejected', track_id = NULL, rejected = ?, reviewed_at = NULL
     WHERE song_id = ?`
  );
  const failed = [];
  const written = [];
  items.forEach(item => {
    if (item.linked) {
      const restore =
        !inAlbum(layouts, item.path) && coverState(embeddedCover(item.file), config) === 'spotify'
          ? defaultCoverFrame(config)
          : null;
      const result = rewriteTags(item.file, raw => ({
        ...raw,
        ...(restore ? { APIC: restore } : {}),
        TXXX: _.reject([].concat(raw.TXXX || []), ({ description }) => /^sp_/.test(description))
      }));
      if (result instanceof Error) {
        failed.push({ ...item, error: result.message });
        return;
      }
      written.push(item.file);
    }
    const before = _.get(select.get(item.songId), 'rejected');
    const rejected = _.uniq([...(before ? JSON.parse(before) : []), item.candidate.id]);
    journaledMatch(db, item.songId, () => update.run(JSON.stringify(rejected), item.songId));
    rememberRejected(db, [item.candidate]);
  });
  if (written.length > 0) {
    await updateDatabase(db, { config, files: written, record: false });
  }
  return { rejected: _.reject(items, item => _.some(failed, { file: item.file })), failed };
};

// Spotify track ids rejected in review, keyed by track id with the file of the song they were rejected for
const rejectedTracks = (db, config) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const rows = db
    .prepare(
      `SELECT s.path, m.rejected FROM spotify_matches m JOIN songs s ON s.id = m.song_id
       WHERE m.rejected IS NOT NULL`
    )
    .all();
  return new Map(
    _.flatMap(rows, ({ path: songPath, rejected }) =>
      JSON.parse(rejected).map(trackId => [trackId, path.join(baseDirectory, songPath)])
    )
  );
};

module.exports = {
  acceptReview,
  matchSongs,
  matchedItems,
  recheckMatches,
  rejectReview,
  rejectedTracks,
  rejectedCandidatesKey,
  rememberRejected,
  reviewItems,
  searchTracks,
  songFields,
  spotifyIdFrame
};
