## SQLite integration

The library database: an index of the mp3 files, the Spotify sync state, and the undo and change history.

- `db.path`: the database file, by default `musicman.sqlite` in the directory of `mpd.baseDirectory`.
- `db.backupDirectory`: backups and copies made before a migration, by default `.musicman` there.
- `db.backupInterval`: how often a command that changes the library backs the database up first (`1 day`).

### Design decisions (agreed 2026-10-20)

- **Driver**: Node's built-in `node:sqlite` (`DatabaseSync`), no native dependency.
- **Files are the source of truth**: the database is an index of the mp3 files. `db --update` reads files
  into the database; `edit` writes the file first, then updates the database row from the file it wrote.
  Tags changed outside musicman (beets, other taggers) are picked up by the next `db --update`.
- **Song identity**: path relative to `mpd.baseDirectory` is the key. The MusicBrainz track id
  (`TXXX.MusicBrainz Release Track Id`, present on nearly all rated files) is stored too, so a file moved by
  beets is re-linked to its existing row (rating history, play data) instead of becoming a new song.
  In the library 4,822 of 6,445 songs (75%) have this id; moved songs without it are removed and re-added,
  which keeps their tags (they are in the file) but resets `added_at`.
- **Incremental updates**: `db --update` skips files whose mtime and size match the stored values. A full
  first scan of ~6,400 files takes about 90s; later updates only read changed files.
- **Concurrency**: WAL journal mode so the notify daemon and the cli can read and write at the same time.
- **Migrations**: schema version stored in `PRAGMA user_version`, migrations applied in order on open.

### Schema

- `songs`: `id`, `path` (unique, relative), `mb_track_id`, `mtime`, `size`, `duration`, `rating`,
  `rated_at` (when `db --update` last saw the rating change, UTC; empty for ratings older than schema 11),
  `audio_hash` (SHA-256 of the audio without its tags, `cli/lib/metadata/audioHash.js`: the same after tag
  writes, moves, and on another computer; filled by `db --update`, once for older songs), `added_at`,
  `updated_at`.
- `song_tags`: `song_id`, `frame_id`, `value`. One row per populated frame, including every custom TXXX
  field (`TXXX.<description>`), not just `library.tags`, so `stats` accounting and `search` work on any
  field. Multi value fields (`multi: true`, e.g. context, mood) get one row per value so `search mood:Happy`
  is an exact match instead of a substring match.
- `video_searches`: songs `youtube --videos` found no sure video for: `status` (`review`, `none`, `rejected`)
  and the `candidates` to review (JSON).
- `musixmatch`: songs looked up on Musixmatch (docs/12-musixmatch.md): `track_id`, `status` (`analysis`, `track`,
  `none`), what the lyrics mean (`meaning`), and whether their analysis was asked for, when.
- `tags`: tag definitions (`frame_id`, `name`, `multi`, `source` = `tags.json` or `config`). Imported from
  tags.json and the user config on startup without overwriting existing rows; a changed definition of an
  existing custom field is a fatal error.
- `meta`: key/value for last update, last backup, and scan totals shown by `db`.
- `changes`: the change log (schema 13, `cli/lib/history/changes.js`): every change of a library field (by
  field name: `set`, or `add` / `remove` for one value of a multi value field) and of a Spotify match
  decision (`match`), with the song's audio hash, MusicBrainz and Spotify ids and path, the computer
  (`host`), the time, and the run. Not pruned with the undo history; entries of filled-in fields (`es_*`,
  `sp_*`, `mx_*`, key, bpm, ...) older than `history.changeDays` are removed (`db --compact`, and the
  background analyze once a day). `origin` and `pushed_at` are for host sync (`docs/10-host-sync.md`).

- `spotify_matches`: the Spotify track of each song (`sync --match`): `status`, `track_id`, `source`, the best
  `candidate` of an unsure match, when it was checked and reviewed, and the track ids `rejected` in review.
- `spotify_playlists`, `spotify_playlist_tracks`: the cache of Liked Songs and the mapped playlists, with each
  list's `snapshot_id` and its tracks in order (`isrc` finds other releases of a library song).
- `spotify_synced`: the tracks each target and the local tags last agreed on, which tells a change made on
  Spotify from one made in the library.
- `spotify_track_isrcs`: the ISRC of tracks no synced playlist holds, looked up once.
- `excluded_songs`: duplicate copies kept on disk but out of the library and Spotify (`check --fix`), with
  the copy `kept` and the `reason`. `audio_hash` (schema 19) is unused: the audio of excluded files is kept in
  `meta` (`db.excludedAudio`).
- `history_runs`, `tag_changes`, `spotify_changes`, `match_changes`, `file_changes`: what each archived run
  changed, for `musicman undo` (the last 50 runs): frames as they were, tracks added and removed, match rows,
  and files moved. `history_runs.spotify_snapshot` is the Spotify snapshot saved before a push.
- `analysis_failures`: songs `musicman analyze` failed on, left out after a few failures until the file
  changes.
- `recommendations`, `recommend_playlists`, `recommend_sources` (what each run looked for songs like, its
  label), `recommend_cache`: `musicman recommend`
  (`docs/13-recommend.md`).
- The view `spotify_track_files` (schema 10): the library files with a Spotify track id, read by other
  programs (`docs/09-contract.md`).

### Commands

- `musicman db`: the counts, last update and last backup.
- `musicman db --update [target]`: reads the files changed since the last update (by mtime and size) into
  the database, the whole library or the folder given, with a progress bar and a log of every file at
  `debug`. A file that moved is followed by its audio hash or MusicBrainz id. When most of the library is
  gone (an unmounted share) it stops and says so; `--force` removes the songs anyway.
- `musicman db --excluded`, `--readmit [path]`: the copies taken out of the library, and putting one back.
- `view`, `stats`, `search`, `playlist`, `values` and the menu read the database; `edit` writes the file
  first and then updates its row.

### Backups and restore

- Commands that change the library back the database up first, once per `db.backupInterval`
  (`db.autoBackup`), to `db.backupDirectory` as `musicman-<time>.sqlite`, keeping the last `db.backupCount`;
  `musicman db --backup` makes one now.
- `musicman db --restore` lists the copies there (the automatic ones and any `musicman-*.sqlite` named by hand)
  with their schema version; `db --restore <name>` (a part of the name will do) replaces the library database
  with one after a confirmation (`--yes`: without). The current database is saved first as
  `musicman-before-restore-<time>.sqlite`, so a restore can be taken back the same way, and the old `-wal` and
  `-shm` files are removed. It refuses while another musicman run is going (`musicman ui` included) and copies
  with a newer schema than the build; an older one is migrated the next time the database is opened.
- Before opening the database migrates it to a newer schema, it saves a copy as
  `musicman-before-schema-<new schema>.sqlite` in `db.backupDirectory`, with the time added when that name is
  taken. These are kept, not counted in `db.backupCount`, so delete old ones by hand. `db --restore` lists them.
  If the copy cannot be written (a full disk), the database is not migrated and the command fails with the reason.
- Undo history recorded after the copy is lost with it (the run reports in `musicman logs` stay), and files
  changed since are not in it: run `musicman db --update` afterwards.
