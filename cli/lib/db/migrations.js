// schema migrations, applied in order; PRAGMA user_version is the number already applied
// 1: songs, song_tags, tags, meta
// 2: spotify_matches (lookup results per song), spotify_playlists and spotify_playlist_tracks (cache)
// 3: spotify_synced (the tracks each target and the local tags last agreed on)
// 4: spotify_matches.reviewed_at (a match accepted in review) and .rejected (track ids rejected in review)
// 5: history_runs, tag_changes, spotify_changes (what each run changed, for musicman undo)
// 6: match_changes (the spotify_matches rows review changed, for musicman undo)
// 7: spotify_playlist_tracks.isrc (other releases of a library song), cached playlists fetched again
// 8: file_changes (files a run moved, e.g. duplicates to the trash, for musicman undo)
// 9: excluded_songs (duplicate copies kept on disk but out of the library and Spotify)
// 10: spotify_track_files, a view other programs (sleeve) read: the library files tagged with a Spotify
//     track id. A contract, see docs/09-contract.md: keep its columns when the tables change.
// 11: songs.rated_at
// 12: songs.audio_hash (SHA-256 of the audio without its tags, lib/metadata/audioHash.js): names a song
//     across moves, tag writes, and computers (docs/10-host-sync.md); filled by db --update
// 13: changes, the change log of library fields and match decisions (lib/history/changes.js), kept apart
//     from the undo history so pruning it never loses what another computer has not pulled yet
// 14: analysis_failures, songs musicman analyze failed on (lib/analyze/failures.js): skipped after a few
//     failures until the file changes or analyze --refresh
// 15: spotify_track_isrcs, the ISRC Spotify gave for a track no synced playlist holds (lib/sync/releases.js),
//     so another release of a library song is looked up once; an empty isrc is a track without one
module.exports = [
  `
  CREATE TABLE songs (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    mb_track_id TEXT,
    mtime INTEGER NOT NULL,
    size INTEGER NOT NULL,
    duration REAL,
    rating REAL,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX songs_mb_track_id ON songs (mb_track_id);

  CREATE TABLE song_tags (
    song_id INTEGER NOT NULL REFERENCES songs (id) ON DELETE CASCADE,
    frame_id TEXT NOT NULL,
    value TEXT NOT NULL
  );
  CREATE INDEX song_tags_song_id ON song_tags (song_id);
  CREATE INDEX song_tags_frame_value ON song_tags (frame_id, value);

  CREATE TABLE tags (
    name TEXT PRIMARY KEY,
    frame_id TEXT NOT NULL,
    multi INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL
  );

  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  `,
  `
  CREATE TABLE spotify_matches (
    song_id INTEGER PRIMARY KEY REFERENCES songs (id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    track_id TEXT,
    source TEXT,
    candidate TEXT,
    checked_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE spotify_playlists (
    id TEXT PRIMARY KEY,
    name TEXT,
    snapshot_id TEXT,
    synced_at TEXT
  );

  CREATE TABLE spotify_playlist_tracks (
    playlist_id TEXT NOT NULL REFERENCES spotify_playlists (id) ON DELETE CASCADE,
    track_id TEXT,
    is_local INTEGER NOT NULL DEFAULT 0,
    name TEXT,
    artists TEXT,
    album TEXT,
    duration_ms INTEGER,
    added_at TEXT
  );
  CREATE INDEX spotify_playlist_tracks_playlist ON spotify_playlist_tracks (playlist_id);
  CREATE INDEX spotify_playlist_tracks_track ON spotify_playlist_tracks (track_id);
  `,
  `
  CREATE TABLE spotify_synced (
    playlist_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (playlist_id, track_id)
  );
  `,
  `
  ALTER TABLE spotify_matches ADD COLUMN reviewed_at TEXT;
  ALTER TABLE spotify_matches ADD COLUMN rejected TEXT;
  `,
  `
  CREATE TABLE history_runs (
    id TEXT PRIMARY KEY,
    command TEXT NOT NULL,
    args TEXT,
    started_at TEXT NOT NULL,
    spotify_snapshot TEXT,
    undoes TEXT,
    undone_by TEXT
  );

  CREATE TABLE tag_changes (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES history_runs (id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    frame TEXT NOT NULL,
    before TEXT,
    after_hash TEXT
  );
  CREATE INDEX tag_changes_run ON tag_changes (run_id);

  CREATE TABLE spotify_changes (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES history_runs (id) ON DELETE CASCADE,
    target_id TEXT NOT NULL,
    target_name TEXT,
    action TEXT NOT NULL,
    track_id TEXT NOT NULL
  );
  CREATE INDEX spotify_changes_run ON spotify_changes (run_id);
  `,
  `
  CREATE TABLE match_changes (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES history_runs (id) ON DELETE CASCADE,
    song_id INTEGER NOT NULL,
    path TEXT,
    before TEXT,
    after_hash TEXT
  );
  CREATE INDEX match_changes_run ON match_changes (run_id);
  `,
  `
  ALTER TABLE spotify_playlist_tracks ADD COLUMN isrc TEXT;
  UPDATE spotify_playlists SET snapshot_id = NULL;
  `,
  `
  CREATE TABLE file_changes (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES history_runs (id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    path TEXT NOT NULL,
    moved_to TEXT NOT NULL,
    beets INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX file_changes_run ON file_changes (run_id);
  `,
  `
  CREATE TABLE excluded_songs (
    path TEXT PRIMARY KEY,
    track_id TEXT,
    kept TEXT,
    reason TEXT,
    excluded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX excluded_songs_track ON excluded_songs (track_id);
  `,
  `
  CREATE VIEW spotify_track_files AS
    SELECT t.value AS track_id, s.path AS path, s.duration AS duration,
      EXISTS (SELECT 1 FROM excluded_songs e WHERE e.path = s.path) AS excluded
    FROM song_tags t JOIN songs s ON s.id = t.song_id
    WHERE t.frame_id = 'TXXX.sp_track_id';
  `,
  // when a song's rating last changed, stamped by db --update when it sees another rating than stored;
  // existing songs have none (unknown), the duplicates merge falls back to the file time for them
  `
  ALTER TABLE songs ADD COLUMN rated_at TEXT;
  `,
  `
  ALTER TABLE songs ADD COLUMN audio_hash TEXT;
  CREATE INDEX songs_audio_hash ON songs (audio_hash);
  `,
  `
  CREATE TABLE changes (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    host TEXT NOT NULL,
    song_hash TEXT,
    song_mbid TEXT,
    song_spotify TEXT,
    song_path TEXT,
    kind TEXT NOT NULL,
    field TEXT,
    value TEXT,
    previous TEXT,
    run_id TEXT,
    origin TEXT,
    pushed_at TEXT
  );
  CREATE INDEX changes_song_hash ON changes (song_hash);
  CREATE INDEX changes_unpushed ON changes (pushed_at) WHERE origin IS NULL;
  `,
  // mtime and size are the song's when it last failed: a changed file is tried again
  `
  CREATE TABLE analysis_failures (
    song_id INTEGER PRIMARY KEY REFERENCES songs (id) ON DELETE CASCADE,
    mtime INTEGER NOT NULL,
    size INTEGER NOT NULL,
    count INTEGER NOT NULL,
    error TEXT,
    failed_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  CREATE TABLE spotify_track_isrcs (
    track_id TEXT PRIMARY KEY,
    isrc TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // the YouTube video searches that gave a song no video_url: status review (candidates, JSON, to pick
  // from), none, or rejected (none of the candidates)
  `
  CREATE TABLE video_searches (
    song_id INTEGER PRIMARY KEY REFERENCES songs (id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    candidates TEXT NOT NULL DEFAULT '[]',
    searched_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // the songs looked up on Musixmatch: status analysis (of the lyrics, whose meaning is kept here, the rest
  // in the mx_ fields), track (without an analysis), or none; asked: its analysis was asked for
  `
  CREATE TABLE musixmatch (
    song_id INTEGER PRIMARY KEY REFERENCES songs (id) ON DELETE CASCADE,
    track_id INTEGER,
    status TEXT NOT NULL,
    meaning TEXT,
    asked INTEGER NOT NULL DEFAULT 0,
    looked_up_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // recommend: its Spotify playlists (kind recommended, accepted or added), the songs recommended or decided on
  // (status recommended, accepted or ignored), and the answers of its sources (JSON)
  `
  CREATE TABLE recommend_playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    owned INTEGER NOT NULL DEFAULT 1,
    added_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE recommendations (
    track_id TEXT PRIMARY KEY,
    artist TEXT,
    title TEXT,
    isrc TEXT,
    reason TEXT,
    status TEXT NOT NULL,
    recommended_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE recommend_cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // excluded_songs.audio_hash: unused (the audio of excluded files is kept in meta, db.excludedAudio), but
  // live databases reached this schema, so it stays
  `
  ALTER TABLE excluded_songs ADD COLUMN audio_hash TEXT;
  `,
  // recommend: what each run that added songs looked for songs like (its source: kind, the value as JSON,
  // a label), in which playlist; each song recommended keeps its source
  `
  CREATE TABLE recommend_sources (
    id INTEGER PRIMARY KEY,
    playlist_id TEXT NOT NULL,
    label TEXT NOT NULL,
    kind TEXT NOT NULL,
    value TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  ALTER TABLE recommendations ADD COLUMN source_id INTEGER REFERENCES recommend_sources (id);
  `,
  // plays: the Last.fm history (scrobble fetch), for the songs not heard in a while (shuffle forgotten);
  // played_at in seconds since 1970, as Last.fm gives it
  `
  CREATE TABLE plays (
    played_at INTEGER NOT NULL,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    album TEXT,
    mbid TEXT,
    PRIMARY KEY (played_at, artist, title)
  );
  CREATE INDEX plays_mbid ON plays (mbid) WHERE mbid IS NOT NULL;
  `,
  // artist pictures (musicman artists): the artists looked up, by their MusicBrainz and Spotify ids or their
  // name (name_key, compared without case or punctuation), when (checked_at) and how it went (status: found,
  // none or failed); their pictures, each a portrait or a background, from the artist's own folder (file), by
  // hand (manual), TheAudioDB or Spotify. A banned one is kept, so a later fetch does not bring it back.
  // artist_picture_files is the contract's view (docs/09-contract.md): the pictures not banned.
  `
  CREATE TABLE artists (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    mbid TEXT UNIQUE,
    spotify_id TEXT UNIQUE,
    in_library INTEGER NOT NULL DEFAULT 0,
    checked_at TEXT,
    status TEXT,
    error TEXT
  );
  CREATE INDEX artists_name_key ON artists (name_key);
  CREATE TABLE artist_pictures (
    id INTEGER PRIMARY KEY,
    artist_id INTEGER NOT NULL REFERENCES artists (id),
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    origin TEXT NOT NULL,
    file TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    banned INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (artist_id, origin)
  );
  CREATE VIEW artist_picture_files AS
    SELECT p.id AS id, a.id AS artist_id, a.name AS artist, a.mbid AS mbid, a.spotify_id AS spotify_id,
      p.kind AS kind, p.source AS source, p.file AS file, p.width AS width, p.height AS height
    FROM artist_pictures p JOIN artists a ON a.id = p.artist_id
    WHERE p.banned = 0;
  `,
  // host sync's pull (docs/10-host-sync.md): another computer's entries this one could not apply yet, for
  // a song it does not have (reason unknown-song) or of a kind it cannot apply (unsupported), tried again
  // on each sync --hosts; entry is the entry as the log holds it
  `
  CREATE TABLE host_sync_pending (
    entry_id TEXT PRIMARY KEY,
    host TEXT NOT NULL,
    at TEXT NOT NULL,
    entry TEXT NOT NULL,
    reason TEXT NOT NULL,
    added_at TEXT NOT NULL,
    tried_at TEXT
  );
  `
];
