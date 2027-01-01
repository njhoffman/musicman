## Contract for other programs

What musicman keeps stable for programs that build on it without reading `~/.musicmanrc.yml` or its internal
tables. The first user is [sleeve](https://github.com/njhoffman/sleeve) (synced lyrics), which finds the
library file for the track Spotify plays so it can use the file's own lyrics and measured length.

Changing anything below is a breaking change for those programs: add fields and columns freely, but remove
or change one only with a new `version` (paths.json) or a new view name, and say so in the CHANGELOG.

### now-playing

`$XDG_RUNTIME_DIR/musicman/now-playing` (`/run/user/<uid>/musicman/now-playing` without `XDG_RUNTIME_DIR`), written
by the notify daemon while it runs and replaced atomically (`cli/lib/notify/barPublisher.js`), so read it after a
`moved_to` event, not `modify`. The daemon removes it when it stops. Line 1 is the active player, `spotify` or `mpd`;
line 2 is the text to show (the song, its time left, a piano for an instrumental, the heart, dimmed when only another release of the song is liked, and the star), with Polybar `%{F...}` color tags and any `%{` from a song name defused.
The title and artist are between `%{S}` and `%{S-}`, which lets the polybar fork (3.7.2-nh.54 or later) cut them when
the bar is short of room; other readers drop the tags. Both lines are
empty when nothing plays or is paused.

### back

`$XDG_RUNTIME_DIR/musicman/back` (`/run/user/<uid>/musicman/back` without `XDG_RUNTIME_DIR`), present while
`musicman player back` has somewhere to return to (`cli/lib/player/backFile.js`): written when `player play`
saves a back point, removed when `player back` restores it or `player play --main` or `musicman shuffle`
forgets it, replaced atomically. Four lines: the player (`mpd` or `spotify`), the artist, the title, and
when it was saved (ISO 8601). `musicman player back --peek` prints the same lines (or, with `--format json`,
`{ "source", "artist", "title", "savedAt" }`) and writes the file again, which a reboot clears; it exits 1
without a back point. `musicman player back --peek --path` prints the path.

### musicman smart

`~/.config/musicman/smart.yml` (`$XDG_CONFIG_HOME/musicman/smart.yml`) maps names to search terms (a string
of terms, values with spaces quoted, or a list of terms). Machine output, one row per line, tab separated,
no header, tabs and line breaks in values turned into spaces:

- `musicman smart --list --format tsv`: NAME, TERMS (as one string), SONGS (how many songs match), SPOTIFY
  (how many of them have a Spotify id), in the file's order.
- `musicman smart show NAME --format tsv [--limit N]`: ARTIST, TITLE, RATING (empty when unrated), FILE
  (relative to the MPD music directory), in library order.

`--format json` prints one JSON value; terms come as an array, ready to pass on as arguments:

- `musicman smart --list --format json`: `[{ "name", "terms": [...], "text", "songs", "spotify" }]`, `text`
  being the terms as one string (the tsv TERMS). Also `description` (the terms, order and limit in words), `kept`
  (whether it is kept on Spotify), and `order` and `limit` when it has them.
- `musicman smart show NAME --format json [--limit N]`: `{ "name", "terms": [...], "songs", "spotify",
  "tracks": [{ "artist", "title", "rating", "file" }] }`, `rating` a string, empty when unrated.

A name that is not there exits 1. `musicman smart save NAME TERMS...` adds or replaces one, `musicman smart
rm NAME...` removes them (each exits 1 for a bad name, an unknown field, or an unknown playlist).

### musicman recommend, musicman discography

Used by the fzx music module: `musicman recommend --files` (paths under the MPD music directory on stdin, one per
line), `musicman recommend --smart NAME` and `musicman discography ARTIST --fzf`.

### musicman player

Used by the fzx music module; the arguments and their meaning stay as they are:

- `musicman player [mpd|spotify] play [--main] [--shuffle] [--straight] [--repeat=MODE] [--stay] TERMS...` and `player [mpd|spotify] add
  [--shuffle] TERMS...`: search terms as `musicman search` takes them.
- `musicman player mpd play --files -` and `player mpd add --files -`: paths under the MPD music
  directory on stdin, one per line (the same switches apply; order and repeat are `player.search`'s
  without them, so pass `--straight` for the order given).
- `play` without a player goes to MPD (with `--main`, to the player in use) as a temporary playlist that
  returns by itself; `add` goes after the current song of the player in use (`player add --files -` too).
- `musicman player back`, `player back --peek [--format json]`, and `player back --peek --path` (prints
  the path of [back](#back)).

### paths.json

`$XDG_STATE_HOME/musicman/paths.json` (`~/.local/state/musicman/paths.json` without `XDG_STATE_HOME`),
written by the cli and the notify daemon each time they load the config, only when something changed, and
replaced atomically (`cli/lib/utils/paths.js`).

```json
{
  "version": 1,
  "mpd": { "host": "localhost", "port": 6600, "baseDirectory": "/home/nicholas/Music/Sorted" },
  "db": { "path": "/home/nicholas/Music/Sorted/musicman.sqlite" }
}
```

| Field               | Meaning                                                                              |
| ------------------- | ------------------------------------------------------------------------------------ |
| `version`           | 1; raised only when a field is removed or changes meaning                            |
| `mpd.host`, `.port` | MPD as musicman reaches it                                                           |
| `mpd.baseDirectory` | the library and MPD's music directory, absolute; MPD's file paths are relative to it |
| `db.path`           | the library database, absolute, or `null` when there is no library                   |

### spotify_track_files

A view in the library database (schema 10): the library files tagged with a Spotify track id
(`TXXX:sp_track_id`). Open the database read-only (`node:sqlite` `{ readOnly: true }`); musicman writes it in
WAL mode, so readers never block it.

| Column     | Type    | Meaning                                                                           |
| ---------- | ------- | --------------------------------------------------------------------------------- |
| `track_id` | TEXT    | the Spotify track id                                                              |
| `path`     | TEXT    | the file, relative to `mpd.baseDirectory`                                         |
| `duration` | REAL    | the audio's length in seconds, measured when the library was scanned; may be null |
| `excluded` | INTEGER | 1 for a duplicate copy kept on disk but out of the library (`musicman check`)     |

Several files can share a track id (duplicates); prefer `excluded = 0`:

```sql
SELECT path, duration FROM spotify_track_files WHERE track_id = ? ORDER BY excluded, path LIMIT 1
```

A database older than schema 10 has no view; readers should treat that as "no library" and suggest updating
musicman, not fall back to the tables, which may change.

### artist_picture_files

A view in the library database (schema 22): pictures of artists, from `musicman artists`
([docs/16-artist-pictures.md](16-artist-pictures.md)). Banned pictures are left out. Open the database
read-only, as for `spotify_track_files`.

| Column       | Type    | Meaning                                                                           |
| ------------ | ------- | --------------------------------------------------------------------------------- |
| `id`         | INTEGER | the picture's number (the one `musicman artists ban` takes)                        |
| `artist_id`  | INTEGER | the artist's number                                                               |
| `artist`     | TEXT    | the artist's name                                                                 |
| `mbid`       | TEXT    | the artist's MusicBrainz id, or null                                              |
| `spotify_id` | TEXT    | the artist's Spotify id, or null                                                  |
| `kind`       | TEXT    | `portrait` (placed like a cover) or `background` (wide, about 16:9)               |
| `source`     | TEXT    | `file` (the artist's own folder), `manual`, `theaudiodb`, `fanarttv` or `spotify` |
| `file`       | TEXT    | the picture, absolute: JPEG, PNG or WebP                                          |
| `width`      | INTEGER | in pixels, or null when its header could not be read                              |
| `height`     | INTEGER | in pixels, or null                                                                |

Find an artist by its Spotify id first (what Spotify says plays), else its MusicBrainz id, else its name:

```sql
SELECT file, kind, width, height FROM artist_picture_files WHERE spotify_id = ? ORDER BY kind, id
```

An artist with no rows was either never looked up or has no pictures. `musicman artists pictures ARTIST
--format=json` tells them apart and looks a never-looked-up artist up first (a few seconds): ARTIST is a Spotify
artist id, `spotify:artist:ID`, a MusicBrainz id or a name. It prints:

```json
{
  "artist": { "id": 12, "name": "Radiohead", "mbid": "a74b...", "spotifyId": "4Z8W...", "checkedAt": "2026-12-12T21:15:51.399Z", "status": "found" },
  "pictures": [{ "id": 1, "kind": "portrait", "source": "theaudiodb", "file": "/home/.../artists/12/theaudiodb-2c17324dad.jpg", "width": 700, "height": 700 }]
}
```

`status` is `found`, `none` (looked up, no pictures anywhere) or `failed` (a source did not answer; asked again
next time); `checkedAt` is null for an artist never looked up. The command exits non-zero when no artist matches.

### musicman values

`musicman values [field ...] --format json` prints the values of library fields with the number of songs that
have each, from the library database (no file scan; about a second). Without fields it lists `menu.tagFields`.
The second user is [fzx](https://github.com/njhoffman/fzx), whose music module offers the values in its tag
editor before writing them with `musicman edit`.

```json
{
  "mood": [
    { "value": "Mellow", "count": 960 },
    { "value": "Upbeat", "count": 324 }
  ]
}
```

- Keys are the fields' names as `library.tags` spells them (a field given as `Mood` is listed as `mood`), in the
  order given.
- Each list is most used first, then by value. Comma-joined values count as their parts, once per song.
- An unknown field is an error (exit status 1, nothing on stdout).

### musicman spotify queue

`musicman spotify queue --format json` prints the track Spotify plays and the next few, on whichever device
plays (`GET /me/player/queue`, with the user token from `musicman sync --login`; musicman refreshes and keeps
it, so other programs never hold one). sleeve runs it when a Spotify track starts and looks up the lyrics for
the next track ahead, as it does for MPD's queue.

```json
{
  "version": 1,
  "playing": {
    "id": "68Ipi52o5m2zBeQVn9Tezf",
    "title": "California",
    "artists": ["The Lagoons"],
    "album": "California",
    "durationMs": 258004,
    "isrc": "USA2P1912345"
  },
  "queue": [
    {
      "id": "08OTqB3xjsLa5EZb9Fu2Lw",
      "title": "Next",
      "artists": ["A", "B"],
      "album": null,
      "durationMs": 201000,
      "isrc": null
    }
  ]
}
```

| Field                         | Meaning                                                               |
| ----------------------------- | --------------------------------------------------------------------- |
| `version`                     | 1; raised only when a field is removed or changes meaning             |
| `playing`                     | the track playing (or paused), `null` when nothing does               |
| `queue`                       | what plays after it, next first, at most 5; tracks only (no episodes) |
| `id`                          | the Spotify track id                                                  |
| `artists`                     | the track's artists, in Spotify's order                               |
| `album`, `durationMs`, `isrc` | as Spotify gives them, `null` when it does not                        |

- Without Spotify credentials or a login, or when the Web API refuses, it is an error (exit status 1, nothing
  on stdout).
- Without `--format json` it prints the same as lines, for people.

### Lyrics in the library's tags

sleeve writes synced lyrics into the library's mp3 files; musicman writes the other frames of the same tags.
Each keeps to its own frames, so neither undoes the other.

What musicman keeps:

- It never sets, clears or edits `USLT` or `SYLT` on its own. Its tag writes (`cli/lib/metadata/write.js`,
  node-id3 0.2) rewrite the whole tag but carry both frames over as they were: node-id3 parses them, holding one
  `USLT` and any number of `SYLT`.
- Two exceptions, both leaving lyrics that are there alone: `check --fix` moves a custom lyrics field into an
  empty `USLT` (never over one with text), and `check --fix --only=duplicates` keeps the kept copy's tag, so the lyrics of
  the copies it takes out go with them.
- It notices a file sleeve changed by its mtime and size, like any other change, and reads it again on the next
  `db --update`; the `USLT` text lands in its database with the rest.

What sleeve keeps:

- It writes `USLT` and `SYLT` only, and changes no other frame, byte for byte, nor the tag's version.
- One `USLT` per file: it replaces the one there rather than adding a second, which a node-id3 rewrite would drop
  (node-id3 keeps a repeated frame only from an ID3v2.3 tag). `SYLT` frames may be several (one per language or
  content type).
- Synced lyrics it finds replace unsynced text in `USLT` (beets' lyrics plugin fills it with plain lyrics on import,
  `sync.importLyrics`) and an empty `USLT` (most of the library's). A `USLT` already holding synced lyrics (LRC
  text) is not replaced unless asked (`--force`), and no text is replaced by unsynced lyrics.
- It writes a file in place only if its mtime and size are what they were when sleeve read it, through a temporary
  file renamed over it, so a musicman write in between is never lost, only retried. It never touches the mtime
  afterwards: musicman needs the change to see it.
- It reads musicman's database only as the sections above allow, and never writes it.

What beets keeps, with musicman's `keeplrc` plugin:

- beets writes every field of its own library whenever it writes a file (import with `import.write`, `modify`,
  `write`, `replaygain`, `ftintitle`, `lyrics --force`, ...), and its copy of the lyrics is the plain text it
  fetched on import, or nothing, since sleeve writes the file directly. `keeplrc`
  (`cli/share/beets/keeplrc.py`) reads the file's lyrics just before each beets write: when they are LRC and
  beets would write anything else, it takes the lyrics out of that write and sets beets' copy to the file's.
  The other fields are written as usual. `SYLT` frames beets does not know, and mutagen carries them over.
- It is loaded from the installed build: in `~/.config/beets/config.yaml`,
  `pluginpath: [~/.local/share/musicman/current/cli/share/beets]` and `keeplrc` in `plugins`.
- `beet scrub` deletes the tags before it writes, which no plugin can undo: never scrub library files.
- musicman runs only `beet import -s -q -A`, `beet update -m` and `beet remove` on library files.
- `cli/lib/beets/lyrics.spec.js` checks musicman's writes and, where beets is installed, the plugin.
