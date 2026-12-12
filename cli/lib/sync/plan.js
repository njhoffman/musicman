const _ = require('lodash');
const path = require('path');

const { transaction } = require('../db/database.js');
const { excludedTracks } = require('../db/exclusions.js');
const { confirmedFiles, exportable, localTracks } = require('./localFiles.js');
const { isrcKey, isrcTrackLists } = require('./releases.js');
const { librarySongs } = require('./sameSong.js');
const { rejectedTracks, spotifyIdFrame } = require('./match.js');
const {
  conflictingTargets,
  exclusiveGroups,
  ignorePlaylistId,
  ignoredTracks,
  likedId,
  playlistTargets
} = require('./targets.js');

// Spotify track id of every stored song, keyed by absolute file path
const localSpotifyIds = (db, config) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const rows = db
    .prepare(
      `SELECT s.path, t.value FROM song_tags t JOIN songs s ON s.id = t.song_id WHERE t.frame_id = ?`
    )
    .all(spotifyIdFrame);
  return new Map(
    _.map(rows, ({ path: songPath, value }) => [path.join(baseDirectory, songPath), value])
  );
};

// track ids each target and the local tags agreed on at the last sync, keyed by target id
const syncedTracks = db =>
  _.mapValues(
    _.groupBy(db.prepare('SELECT playlist_id, track_id FROM spotify_synced').all(), 'playlist_id'),
    rows => new Set(_.map(rows, 'track_id'))
  );

/**
 * What it takes to bring each Spotify target (Liked Songs and mapped playlists, never another cached
 * playlist) and the library in line,
 * from the cache, the songs' targets (songTargets), and what the two agreed on at the last sync
 * (spotify_synced). For songs in the library:
 *   add: belongs in the target by its tags, is not in it, and was not removed on Spotify
 *   prune: in the target, no longer belongs by its tags, and was in sync before (a local change)
 *   spotifyAdded: in the target, does not belong by its tags, and was not in sync before (added on Spotify)
 * prune and spotifyAdded tracks carry every file linked to the track (files) besides the first (file);
 * a track counts as belonging when any of them does.
 *   spotifyRemoved: belongs by its tags, is not in the target, and was in sync before (removed on Spotify)
 *   inSync: track ids in the target that belong there
 *   conflict: would be add, but the copies of the song linked to the track belong in different
 *     playlists of an exclusive group (conflictingTargets), so it is added to none of them
 * and noId (songs that belong without a Spotify id, with match: their match status or null, and tags:
 * { artist, title, album, duration }), localFiles (localTracks of the noId songs Spotify has no track
 * for: added, pending, stray, with the songs confirmed by sync --export --confirm added), reject (tracks rejected in review for a song that musicman added, which push removes), and pull (tracks in the target not in the library, nor in sync.ignorePlaylist).
 * Songs marked outOfScope (outside sync.scope) are in none of these.
 *
 * A track in a target that is another release of a library song (the same ISRC, e.g. the single and
 * the album track) counts as that song's track (libraryId): it is not pulled, its targets reach the song
 * through spotifyAdded, and the song is not added next to it. prune keeps its own track_id, which push
 * removes. Tracks rejected in review or in sync.ignorePlaylist are never counted as another release.
 * One whose ISRC no song has, with the artist and title of a library song and its length within 10 s
 * (sameSong.js), is not pulled either: no live, remix or other version, by its name or its album.
 */
const syncPlan = (db, config, songs) => {
  const ids = localSpotifyIds(db, config);
  // several files can share a track id (album and compilation copies, repeated downloads)
  const filesByTrack = _.groupBy([...ids.keys()], file => ids.get(file));
  const songByTrack = new Map(_.map(filesByTrack, (files, id) => [id, files[0]]));
  const synced = syncedTracks(db);
  // songs confirmed as added to Liked Songs, for when the cache could not list its local tracks
  const confirmedIn = confirmedFiles(config);
  // per track, the group playlists its copies disagree on (in sync.scope; outOfScope songs have none)
  const groups = exclusiveGroups(config);
  const targetsByFile = new Map(_.map(songs, ({ file, targets }) => [file, targets]));
  const conflicts = new Map(
    _.map(filesByTrack, (files, trackId) => [
      trackId,
      conflictingTargets(
        groups,
        _.map(files, file => targetsByFile.get(file) || [])
      )
    ])
  );
  const inConflict = (trackId, id) => (conflicts.get(trackId) || new Set()).has(id);
  // tracks rejected in review that no song is linked to any more, removed wherever they were pushed;
  // so are the tracks of songs taken out of the library (duplicate copies), in favor of the copy kept
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const excluded = excludedTracks(db);
  const rejected = new Map([
    ..._.map([...excluded], ([trackId, songPath]) => [trackId, path.join(baseDirectory, songPath)]),
    ...rejectedTracks(db, config)
  ]);
  const isRejected = trackId => rejected.has(trackId) && !songByTrack.has(trackId);
  // sync.ignorePlaylist is cached like a target but is none, its tracks are never pulled
  const ignoreId = ignorePlaylistId(config);
  const ignoredIds = ignoredTracks(db, config);
  // other cached playlists are no targets: one taken out of sync.playlists, a recommendation playlist
  const targetIds = new Set([likedId, ..._.map(playlistTargets(config), 'id')]);
  const playlists = _.filter(
    db.prepare('SELECT id, name, snapshot_id FROM spotify_playlists').all(),
    ({ id }) => targetIds.has(id) && id !== ignoreId
  );
  const tracksOf = db.prepare(
    `SELECT track_id, is_local, name, artists, album, isrc, duration_ms FROM spotify_playlist_tracks
     WHERE playlist_id = ?`
  );
  const releases = isrcTrackLists(db, config);
  // another release of a library song by artist, title and length (an ISRC no copy has), never pulled
  const isLibrarySong = librarySongs(db);
  // the match status of songs without a Spotify id: missing, review, rejected, or none (never looked up)
  // songs without a Spotify id: their match status (missing, review, rejected, or null when never
  // looked up) and the tags Spotify names a local file by
  const songOf = db.prepare(
    `SELECT s.id, s.duration, m.status FROM songs s LEFT JOIN spotify_matches m ON m.song_id = s.id
     WHERE s.path = ?`
  );
  const frameOf = db.prepare('SELECT value FROM song_tags WHERE song_id = ? AND frame_id = ?');
  const withoutId = _.memoize(file => {
    const row = songOf.get(path.relative(baseDirectory, file));
    if (!row) {
      return { match: null, tags: {} };
    }
    const frame = id => _.get(frameOf.get(row.id, id), 'value') || null;
    return {
      match: row.status || null,
      tags: {
        artist: frame('TPE1'),
        title: frame('TIT2'),
        album: frame('TALB'),
        duration: row.duration
      }
    };
  });
  // the library track a remote track stands for: itself, or the song it is another release of. Of
  // several copies of the recording (an album track and a compilation), the one that belongs in the
  // target (wanted: the track ids of its members), else one within sync.scope, else the lowest id
  const inScope = new Set(
    _.compact(_.map(_.reject(songs, 'outOfScope'), ({ file }) => ids.get(file)))
  );
  const libraryId = ({ track_id: trackId, isrc }, wanted) => {
    if (
      !trackId ||
      songByTrack.has(trackId) ||
      !isrc ||
      !releases.has(isrcKey(isrc)) ||
      rejected.has(trackId) ||
      ignoredIds.has(trackId)
    ) {
      return trackId;
    }
    const copies = releases.get(isrcKey(isrc));
    return (
      _.find(copies, id => wanted.has(id)) || _.find(copies, id => inScope.has(id)) || copies[0]
    );
  };

  const pushed = db.prepare(
    "SELECT 1 FROM spotify_changes WHERE target_id = ? AND track_id = ? AND action = 'add'"
  );

  return _.map(playlists, ({ id, name, snapshot_id: snapshotId }) => {
    // Liked Songs lists local tracks only when read through sync.likedPlaylistId, which gives a snapshot
    const listsLocal = id !== likedId || Boolean(snapshotId);
    const members = _.filter(songs, ({ targets }) => targets.includes(id));
    const memberTracks = new Set(_.compact(_.map(members, ({ file }) => ids.get(file))));
    const remote = _.map(tracksOf.all(id), track => ({
      ...track,
      libraryId: libraryId(track, memberTracks)
    }));
    const remoteIds = new Set(_.compact(_.map(remote, 'libraryId')));
    const before = synced[id] || new Set();
    // songs outside sync.scope are left alone wherever they are on Spotify
    const ignored = new Set(_.map(_.filter(songs, 'outOfScope'), 'file'));
    const memberFiles = new Set(_.map(members, 'file'));
    const noId = _.map(
      _.filter(members, ({ file }) => !ids.has(file)),
      member => ({ ...member, ...withoutId(member.file) })
    );

    const withId = _.map(
      _.filter(members, ({ file }) => ids.has(file)),
      song => ({ ...song, trackId: ids.get(song.file) })
    );
    const missing = _.filter(withId, ({ trackId }) => !remoteIds.has(trackId));
    const [spotifyRemoved, wanted] = _.partition(missing, ({ trackId }) => before.has(trackId));
    const [conflict, add] = _.partition(wanted, ({ trackId }) => inConflict(trackId, id));
    // a track is extra only when no copy of its song belongs, and every copy is in sync.scope
    const extra = _.map(
      _.filter(remote, ({ libraryId: trackId }) => {
        const files = (trackId && filesByTrack[trackId]) || [];
        return files.length > 0 && !files.some(file => memberFiles.has(file) || ignored.has(file));
      }),
      track => ({
        ...track,
        file: songByTrack.get(track.libraryId),
        files: filesByTrack[track.libraryId]
      })
    );
    const [prune, added] = _.partition(extra, ({ libraryId: trackId }) => before.has(trackId));
    // both releases of a song in one target add its tag once
    const spotifyAdded = _.uniqBy(added, 'libraryId');

    return {
      id,
      name: id === likedId ? 'Liked Songs' : name,
      remote: remote.length,
      local: members.length,
      add,
      conflict: _.uniqBy(conflict, 'trackId'),
      noId,
      listsLocal,
      localFiles: localTracks(
        _.filter(noId, exportable),
        remote,
        listsLocal ? new Set() : confirmedIn(id)
      ),
      prune,
      spotifyAdded,
      spotifyRemoved,
      inSync: _.uniq(
        _.map(
          _.filter(withId, ({ trackId }) => remoteIds.has(trackId)),
          'trackId'
        )
      ),
      reject: _.map(
        _.filter(
          remote,
          ({ track_id: trackId }) =>
            trackId &&
            isRejected(trackId) &&
            // a rejected one only where musicman put it, not one added by hand
            (excluded.has(trackId) || before.has(trackId) || pushed.get(id, trackId))
        ),
        track => ({ ...track, file: rejected.get(track.track_id) })
      ),
      pull: _.filter(
        remote,
        track =>
          !track.is_local &&
          track.track_id &&
          !songByTrack.has(track.libraryId) &&
          !isRejected(track.track_id) &&
          !ignoredIds.has(track.track_id) &&
          !isLibrarySong(track)
      )
    };
  });
};

/**
 * Stores what each target of a fresh plan and the local tags agree on as the last synced state. Tracks
 * the two still disagree on keep their previous state (prune and spotifyRemoved were in sync before,
 * add and spotifyAdded were not), so a change stays a change on the next sync until it is resolved.
 */
const recordSynced = (db, plan) => {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)'
  );
  transaction(db, () =>
    _.each(plan, target => {
      db.prepare('DELETE FROM spotify_synced WHERE playlist_id = ?').run(target.id);
      const keep = [
        ...target.inSync,
        ..._.map(target.prune, track => track.libraryId || track.track_id),
        ..._.map(target.spotifyRemoved, 'trackId'),
        // still to be removed
        ..._.map(target.reject, 'track_id')
      ];
      _.uniq(keep).forEach(trackId => insert.run(target.id, trackId));
    })
  );
};

/**
 * Records the changes made on Spotify that the library wins (membershipChanges' keep) as the last
 * synced state the other way round: a track added on Spotify as in sync, so the next plan prunes it,
 * and one taken out as never synced, so the next plan adds it back.
 */
const recordKept = (db, keep) => {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO spotify_synced (playlist_id, track_id) VALUES (?, ?)'
  );
  const remove = db.prepare('DELETE FROM spotify_synced WHERE playlist_id = ? AND track_id = ?');
  transaction(db, () =>
    _.each(keep, ({ targetId, trackId, change }) => {
      if (trackId) {
        (change === 'added' ? insert : remove).run(targetId, trackId);
      }
    })
  );
};

module.exports = { localSpotifyIds, recordKept, recordSynced, syncPlan, syncedTracks };
