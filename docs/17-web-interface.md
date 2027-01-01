# Web interface

`musicman ui` at `http://127.0.0.1:6660/`: what the command line does, where a page does it as well or better.
Agreed on 2027-01-01; built in phases, each a release. Status: phase 3.

## Decisions

- **One page, extended.** The library pages are part of `musicman ui`, beside the smart playlists
  (`/smart.html`) and the Spotify lists (`/spotify.html`).
- **Preact and htm, no build step.** Both are in one vendored file, `public/vendor/htm-preact.js` (htm 3.1.1's
  `preact/standalone.module.js`, unchanged). The older pages stay plain JavaScript.
- **A user service**, `musicman-ui`, on 127.0.0.1 only. Use from a phone needs a login first, and is not planned here.
- **MPD and Spotify play the music.** The player in a song's panel is for a listen; playing for real
  (phase 3) goes through the players, so the queue, `musicman back` and scrobbling keep working.
- **Hand-made playlists** (phase 4) are MPD playlists, with an optional copy on Spotify.

## Commands

| Command                                                                                                      | In the page                            | Phase |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ----- |
| `view` `search` `values` `stats`                                                                             | songs, filters with counts             | 1     |
| `artists`                                                                                                    | artist pages                           | 1     |
| `artists` ban, unban, add, fetch                                                                             | on the artist's page                   | 2     |
| `edit` `history` `undo` `logs`                                                                               | song panel, editing many, list of runs | 2     |
| `player` `play` `add` `back` `status` `spotify`                                                              | player bar and queue                   | 3     |
| `playlist` `smart` `save`                                                                                    | playlists                              | 4     |
| `triage` `shuffle` `recommend` `discography` `charts`                                                        | rating view, discover                  | 5     |
| `check` `sync` `report` `sort`                                                                               | maintenance, with the Spotify lists    | 5     |
| `analyze` `youtube` `musixmatch`, `db` update and backup                                                     | jobs to start and follow               | 5     |
| `db` restore and compact, `sync --login` and `--hosts`, `scrobble login`, `menu` `completion` `manpage` `ui` | no                                     |       |

## Phases

1. **Browse**: albums, artists, songs, covers and pictures; read-only.
2. **Edit**: ratings and tags through the write path of `musicman edit`, the beets sort included. Editing many songs
   shows before and after first. Each edit is one run for `musicman undo`. A rating can move a file, so the page
   follows a song by its id.
3. **Play**: a player bar, the queue, play and add for songs, albums and searches.
4. **Playlists**: smart, MPD and Spotify in one section; hand-made ones to reorder.
5. **Discover and maintenance**: the rest of the table.

## How phase 1 works

- **Index** (`ui/library.js`). The library is kept in memory, since reading it takes over a second of CPU. Each request
  asks SQLite whether anything changed (`PRAGMA data_version`, `total_changes()`), which costs nothing; then only songs
  whose row changed are read again. It shows what `musicman db --update` stored, not files changed since.
- **Search** uses the parser and filters of `musicman search`, so a query finds the same songs. Quotes keep a value with
  spaces together. Filters beside the list add their term to the query; `rating:` alone finds unrated songs.
- **Albums** are songs of one album artist (or artist) and album name. An album none of whose songs is in an album
  folder by the beets path rules counts as singles, shown with Include singles.
- **Images** (`ui/images.js`). Lists get small copies (96 and 320 pixels) made by ImageMagick, kept in
  `~/.cache/musicman/thumbs` up to 300 MB, pruned when the server starts. Without `magick` the originals are sent.
- **Changes** elsewhere show within 15 seconds: the page asks for `/api/library/version`.

## How phase 2 works

- **Writing** (`ui/edit.js`) uses the functions of `musicman edit`: the files are read again just before, only the fields
  assigned are written, songs that would not change are left alone, then the database is updated and beets files what is
  ready. Ratings go in half steps and are never taken away; undo does that.
- **Runs** are archived as `ui-edit`, one per edit, in the queue of the review actions: the journal records one run at a
  time. `pruneHistory` counts them apart from other commands.
- **Many songs**: at most 2,000 in an edit, and in a run undone here. The preview comes from the database, and from the
  files that changed since.
- **Spotify** (`ui/spotifyEdits.js`) gets an edit right away through `pushSong`, as from the menu, with a request or two
  per change at 5 a second. Edits of more than 50 songs are left to the next sync. A failure leaves the tags written and
  is told in the page; the next sync does the rest.
- **Undo** takes any run that is over, its Spotify changes too (up to 500, when logged in). What changed since is kept, and the page says so;
  `musicman undo --force` restores that too. A file beets moved stays in its new place.
- **Pictures** (`ui/artistPictures.js`) go through `musicman artists`. A ban is not a run, it is taken back with Unban.

| Route                                                | Does                                       |
| ---------------------------------------------------- | ------------------------------------------ |
| `/api/library/fields`                                | the fields to edit, with values to suggest |
| POST `/api/library/preview`, `/edit`                 | `{ ids, changes }`: compares, writes       |
| `/api/library/songs/ID/history`                      | a song's changes; POST `/CHANGE/put-back`  |
| `/api/library/runs`, `/ID`                           | the runs; one with its changes             |
| POST `/api/history/ID/undo`                          | undoes a run                               |
| POST `/api/pictures/ID/ban`, `/unban`                | bans a picture, or takes that back         |
| POST `/api/library/artists/KEY/look-up`, `/pictures` | looks for pictures; adds one (base64)      |

## How phase 3 works

- **Commands** (`ui/player.js`) run `musicman player` with the songs given, so the page has its rules: Play goes to MPD
  as a side trip (whatever plays is remembered, and returned to when the songs end), Add to queue to the player in use.
  Play keeps the order of the list; `player.search.order` is for searches typed in a terminal. They run one at a time.
- **The bar** asks every 2 seconds while its tab is visible, and moves the time on by itself in between. Spotify on
  another device is asked through the Web API, at most every 15 seconds or after a command.
- **The player shown** is the one that plays, else of two paused ones the one that played last. A command names it, so
  it never reaches the other one.
- **The queue** is MPD's next 200 songs, by MPD's own ids, or the about 20 Spotify tells. Spotify has no way to remove
  one or jump to it. At most 50 songs are added to Spotify's queue at a time, a request each.

| Route                                       | Does                                                              |
| ------------------------------------------- | ----------------------------------------------------------------- |
| `/api/player`                               | both players, the one in use, and the way back                    |
| `/api/player/queue?source=`                 | what comes next in `mpd` or `spotify`                             |
| POST `/api/player/control`                  | `{ source, remote, action, value }`: toggle, next, seek, vol, ... |
| POST `/api/player/play`, `/add`             | `{ ids, label, shuffle }`: plays songs, or adds them              |
| POST `/api/player/back`                     | goes back to what played before                                   |
| POST `/api/player/queue/ID/jump`, `/remove` | plays a song of MPD's queue, or takes it out                      |

## Routes of phase 1

| Route                          | Answer                                             |
| ------------------------------ | -------------------------------------------------- |
| `/api/library/version`         | a text that changes when the lists do              |
| `/api/library/songs?q=`        | the songs of a query, and the counts of its values |
| `/api/library/songs/ID`        | every field of a song                              |
| `/api/library/albums`, `/KEY`  | albums; one with its tracks                        |
| `/api/library/artists`, `/KEY` | artists; one with pictures, albums and songs       |
| `/api/songs/ID/cover?size=`    | a cover, the original without a size               |
| `/api/pictures/ID?size=`       | an artist picture that is not banned               |

## The service

`just install` (or `pnpm daemon:install` in `cli/`) writes `musicman-ui.service`; each published build restarts it when it
runs. Downloads and imports started from the page go on through a restart (`KillMode=process`).

```
systemctl --user status musicman-ui
journalctl --user -u musicman-ui
```

Any program of yours on this computer can reach the page, a Spotify token included (`/api/spotify/token`); other sites in
the browser cannot (the Host and Origin checks in `ui/server.js`).
