## SQLite integration

- Add the following config values with defaults: `
  - `db.path` defaults to directory of `mpd.baseDirectory` and name of `musicman.sqlite`.
  - `db.backupDirectory` defaults to directory of `mpd.baseDirectory` and subdir of `.musicman`
  - `db.backupInterval` defaults to `1 day`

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
  (`host`), the time, and the run. Never pruned with the undo history; `origin` and `pushed_at` are for host
  sync (`docs/10-host-sync.md`).

### Prerequisites

- ~~Track the test fixtures in `cli/test/data` so database tests run from a fresh clone.~~ Done.
- ~~Write progress output to stderr, only when it is a TTY, so it does not mix with command output.~~ Done.
- ~~Move tag, view, and legacy-key validation into `validator.js` with a single fatal/warning policy before
  adding the custom field definition check.~~ Done: errors are fatal and all reported together, unknown
  options are warnings.

### Database initialization

- On startup, if it doesn't exist, create a new sqlite database with the following tables:
  - songs
  - any other tables that make sense adding?
- Import the tags.json data into the database under a 'tags' table, and add all defined custom
fields (in my local config) to that table.
- take special care not to overwrite existing tags

### Database command

- Add a `db` command that without arguments shows stats about the db including last backup and sync.
  - Add a `--update` switch that will update the database from the mpd base directory. A path target
    can be used to limit the update to only that directory recursively, otherwise it will scan and
    update the entire mpd base directory.
  - Show a dynamic progress bar and percentage of the current update with other data like total
    files processed and database entries updated.
  - Leave a detailed log of all the files that were updated in the database with `debug` level,
    output summary with `info` level to log and to stdout with colors and pretty formatting.

- Update the `stats`, `view`, and `edit` command to use the database instead of the mpd base directory.
- add a 'search' command
  - specific fields can be searched by how this project uses them (rating:5.0, title:"some title") or how mpc does it
    (r(rating 5.0 title "some title")
  - if no fields are specified, take a search string as an argument for title and artist
  - if --add switch, append to playlist
  - if --play switch, create a new playlist with the results and play the new playlist right away
- Add appropriate tests and error handling for the database commands, including the `--update` switch.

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
