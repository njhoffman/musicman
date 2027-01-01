# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- `musicman artists`, and its `pictures` and `fetch`, no longer take minutes with the library database on a hard disk,
  other commands failing with "database is locked" meanwhile: the library's artists are saved together, and only those
  with something new.

## [1.173.0] - 2027-01-01

### Added

- A player bar on the library pages of `musicman ui`: what MPD or Spotify plays (on another device too), play and pause,
  skip, the place in the song, volume, shuffle and repeat, switching between the two, and going back to what played
  before.
- Play, Shuffle and Add to queue for a song, an album, an artist, the songs a search found, and picked songs. They do
  what `musicman play` and `musicman add` do: play in MPD with a way back, add to the player in use.
- The queue beside the list, where songs of MPD's queue can be played at once or removed.
- `musicman player queue --format json` gives each song of MPD's queue its `id`.

## [1.172.0] - 2027-01-01

### Added

- Edits in `musicman ui` go to Spotify right away, as from the menu: a song joins and leaves the playlists and Liked
  Songs its tags put it in, and rating a recommended song accepts it. An edit of more than 50 songs waits for the next
  sync, and so does what Spotify did not take. Needs `musicman sync --login`.
- The History page undoes runs that changed Spotify too, up to 500 changes there.

### Changed

- Undoing Spotify changes first saves the playlists it changes, not all of them, so it takes a moment instead of a
  request per playlist (`musicman undo` too).

## [1.171.0] - 2027-01-01

### Added

- Edit in `musicman ui`: a click rates a song, its picks, context and mood are added and taken out one by one, and Edit
  fields changes the rest. Songs are written as `musicman edit` writes them, so beets files a song that got its rating
  and grouping.
- Pick songs with their boxes (Shift for a range, `x` on a row) in the list, an album or an artist to change up to 2,000
  at once; the page shows before and after first.
- Undo after every edit, a History page with the runs of every command and their undo (not those that changed Spotify),
  and a song's own history with Put back.
- An artist's pictures can be banned, unbanned, looked up and added in the page.

### Changed

- Edits in the page are counted apart in the undo history (`history.keep`), so they push out no other run.

### Fixed

- The songs in the page stay where they were scrolled to when the library changes.
- Spotify artist ids are no longer listed among the filters of the page.

## [1.170.0] - 2027-01-01

### Added

- Browse the library in `musicman ui`: albums with a bar per song showing its rating, artists with their pictures, and
  all songs with the filters of `musicman search` (`mood:Chill rating:4.5`) and counts to click. A song opens beside the
  list with its cover, every tag, and a player to listen in the browser. Nothing can be edited there yet
  (`docs/17-web-interface.md` has the plan).
- The `musicman-ui` service keeps the page running at `http://127.0.0.1:6660/`; `just install` sets it up, and each new
  build restarts it.

### Changed

- `http://127.0.0.1:6660/` opens the library; the Spotify review and transfer lists moved to `/spotify.html`.

## [1.169.2] - 2027-01-01

### Fixed

- `prev` also starts the song again when Spotify refuses to go back on another device (a phone, a speaker), instead
  of failing.

## [1.169.1] - 2027-01-01

### Changed

- The suggested tags in song notifications, still in teal, come at the end of the song's own tags instead of on a
  line of their own.

### Fixed

- `prev`, in the menu and as a command, starts the song again when Spotify has no song to go back to. Before, the
  menu showed a playerctl error ("No player could handle this command").

## [1.169.0] - 2027-01-01

### Added

- Song notifications show the tags suggested for a library song, the ones on the menu's `suggested` line, on a
  line of their own in teal.

### Changed

- The menu opens faster on a song with mood and theme labels: the scan of the library's labels takes about
  half as long.

## [1.168.0] - 2026-12-31

### Added

- A dimmed heart when another release of a liked song plays, such as the album track of a single you liked: in
  the status bar line, the notifications and the menu (`bar.colors.heartDim` sets its color in the first
  two). Before, such a song showed its rating and tags but no heart, as if it had been unliked. `musicman
  status` and the menu's details list the playlists of the liked release apart.

### Changed

- The menu's heart is drawn in its color for a liked library song; before, it was faded with the rest of its
  button and hard to tell from a song not liked.

## [1.167.2] - 2026-12-30

### Fixed

- Smart Shuffle, kept as on once seen, ends when Spotify reports plain shuffle on. Before, it stayed on until
  shuffle was set through musicman, though it had been turned off in the app.

## [1.167.1] - 2026-12-30

### Fixed

- Notifications, status and the menu called every song of the shuffle playlist "added by Smart Shuffle", liked
  and library songs too, when the last `musicman shuffle` was from before its order was kept. Without a
  known order no song is marked now; the next `musicman shuffle` keeps one.

## [1.167.0] - 2026-12-30

### Added

- Host sync sends new songs: a song `db --update` adds on a computer started with `sync --hosts --init`
  (imported, downloaded or copied in) is uploaded to the bucket with the next push, and the other computer's
  pull downloads it and imports it with beets as is, then applies its tag changes in the same run. A song
  deleted on one computer still stays on the other.

## [1.166.0] - 2026-12-30

### Added

- `musicman sync --hosts --status --verbose` lists the changes from other hosts waiting to apply here, and
  `--forget` drops those given up (`--forget --all`, every one). A change waits at most `hostSync.pendingDays`
  (30) before it is given up; one of a field this host does not write is tried again only after its fields
  change.
- The notify daemon keeps the cover cache under 300 MB, once a day, removing the covers used longest ago.

### Changed

- The cover cache keeps each picture once, by its bytes: a song's tag writes add a link, not another copy
  (the cache held 1.6 GB, 4864 files).
- An artist whose lookup failed is asked again a day later, not on every `artists fetch`, and a picture whose
  address is gone (404) is passed over instead of failing the artist.

### Fixed

- A command that fails prints its message and exits 1, instead of "Unhandled Rejection" and a stack (the stack
  goes to the log; an error of the code itself still shows it). `musicman edit rating=5` with nothing playing
  says it needs a file or a song playing.
- `artists fetch` removes the picture files no artist uses any more (merged artists, changed addresses); a
  banned picture keeps its file.

## [1.165.1] - 2026-12-30

### Fixed

- MusicBrainz look-ups send a user agent with a contact part (`MUSICMAN_CONTACT`, else a generic address):
  MusicBrainz throttled every request of a client that does not name itself (503, 403), which made the 1.156.0
  repair take "busy" for "nothing linked", and failed youtube, discography and recommendation look-ups.
- `cli/scripts/mbid-relook.js` waits out a busy MusicBrainz once per file, then lists the files it could not ask
  instead of stopping.

## [1.165.0] - 2026-12-30

### Added

- `musicman db` shows the trash (the copies `check --fix` took out of the library), and `db --prune-trash` removes
  the folders of runs the history no longer holds, which undo cannot restore (`--dry-run` lists them).
- `cli/scripts/mbid-relook.js RUN_ID ... [--write]` asks MusicBrainz again for the ids `check --fix` runs
  removed and writes back those it links (an archived run that `musicman undo` reverses).

### Fixed

- A run's trash folder is deleted when the history drops the run: the copies stayed for ever, unreachable.
- A duplicate `check --fix` trashes is moved before beets forgets it, and moved back when beets fails: a failed
  move left the file in the library unknown to beets.
- An Essentia worker that holds a file over 15 minutes is stopped and the file counted as a crash (left out after
  three): a hung worker kept `analyze --idle` and its lock for ever.
- `musicman sort` and the menu's sorting import with the config of `sync --import` (`sync.importLyrics: false`
  fetches no lyrics) and a log: a file beets skipped, or left where it was, is failed instead of sorted.

## [1.164.0] - 2026-12-29

### Added

- `musicman values rating` counts the songs of each rating, the highest first, then the unrated; in fzf
  (`--fzf`, `-o oneline`) each picks exactly its rating (`rating:4.5-4.5`).
- `musicman playlist --yes` writes the playlist even when no song matched.

### Changed

- `musicman playlist` leaves the playlist as it was when no song matched, says so, and exits 1: a mistyped filter
  value (`context:Studdy`) emptied it.
- `musicman db` refuses more than one of `--update`, `--backup`, `--compact`, `--excluded`, `--readmit` and
  `--restore`: it ran the first and dropped the others without a word. `db --compact` is archived like the other
  runs that change the database.

### Fixed

- A switch before the command word no longer runs view: `musicman -o json stats` is `musicman stats -o json`.
- `musicman sort` exits 1 when beets failed on a song, and a `--dry-run` is no longer archived (nor backed up).
- Help: `musicman player bogus --help` and `musicman artists bogus --help` are errors (exit 2) instead of the
  command's help; `logs latest` no longer offers switches it ignores; `recommend list` and `recommend save` have a
  second example; the manpage's EXIT STATUS names 2; the help cache is renewed when the help layout or examples
  change.

## [1.163.0] - 2026-12-29

### Added

- `musicman youtube --clean` removes what failed and skipped downloads left in the download folder (mp3s beets
  skipped, unfinished albums of `musicman discography`); with `--dry-run` it only lists them.

### Fixed

- A yt-dlp look-up is stopped after 3 minutes and a download after 20, and cover and MusicBrainz requests give up
  after 30 seconds: a stalled connection held `youtube`, `discography` and `check --fix` for ever.
- `check --fix` no longer embeds a downloaded cover that is not an image (an error page served with a 200), which
  check then reported as broken.
- A failed YouTube download removes its partial files (`.part`, `.webm`, the thumbnail) instead of leaving them
  in the download folder.

## [1.162.1] - 2026-12-29

### Fixed

- Without playerctl installed, the notify daemon says so once instead of starting it again every 5 seconds
  with an error each time.
- The song playing when the notify daemon starts (every publish restarts it) is credited with what played of it
  before, so a restart late in a song no longer loses its Last.fm play.
- The notify daemon notices an MPD connection that died without a word (suspend, a network change), through TCP
  keepalive, and closes the old connection before it opens another; notifications and scrobbling stopped until a
  restart.
- The weekly digest is recorded as sent only once its notice was shown: one that failed at login, before the
  notification server was up, is tried again the next hour instead of lost for the week.
- `musicman.log` is moved to `musicman.log.1` past 10 MB, and the notify daemon writes on to the new file when it
  was moved; it grew without limit.
- A look at MPD asks for its status and its song in one command list on one connection: at a song change the
  two answers could be of different songs (the wrong length for a scrobble, the wrong time left in the bar).
- `hostSync.interval` is at most 1440 minutes: past about 35,000 the timer overflowed and ran host sync every
  millisecond.

## [1.162.0] - 2026-12-29

### Changed

- Host sync sends only the changes made by hand (ratings, moods, context, grouping, Spotify matches): the fields
  analyze, `sync --features` and the lookups fill in (`es_*`, `sp_*`, `rb_*`, `mx_*`, key, bpm, gain,
  `video_url`) are filled by each host for itself, so an analyze run on one computer no longer rewrites every
  file on the other. Entries of them an older build pushed are skipped.
- The notify daemon's first host sync waits two minutes after it starts, so a publish does not start one at
  once, and a `sync --hosts` that pulled and pushed nothing leaves no run report: the daemon's runs no longer
  push the reports of your own syncs out of `musicman logs`. Host syncs count apart from other runs in undo's
  `history.keep`, as menu presses do.

### Fixed

- Only one host sync runs at a time on a computer: a second (the daemon's, one by hand, the pull of
  `sync --push`) refuses while the first runs. Two at once could push the same batch, the later one holding
  fewer changes, so a change never reached the bucket.
- A change made to a song before `db --update` hashed it is sent with what the database knows of the song when
  it is pushed, or with its path, so the other computer can find it; it waited there for ever.
- A host sync pull reads the changes made here once, rather than searching the whole changes table for each
  change it pulls.
- On a database copied from another computer, that computer's own changes are no longer taken for changes made
  here, which reported its later changes as lost; `--init` on such a copy drops the changes the other computer
  waited to apply and its last pull.
- A newer change made here to a value beyond ASCII (`mood=+Énergique`) now wins over an older one pulled
  (`remove énergique`).

## [1.161.1] - 2026-12-29

### Fixed

- The notify daemon no longer ends when the library cannot be opened for the weekly digest (a newer schema, a
  busy database): it warns and tries again the next hour. With `report.notify` on, that crashed it at every
  start.
- `check musicbrainz-ids` takes only Spotify ids for wrong MusicBrainz ids: other values that are no UUID, a
  MusicBrainz Disc Id from Picard among them, are left alone where `check --fix` would have removed them.
- A MusicBrainz, ListenBrainz, Deezer or Last.fm answer of 429 or 5xx after its retries is a failure, never an
  answer that nothing is there: `check --fix` removed Spotify ids in MusicBrainz fields it could have replaced,
  and `musicman artists` marked an artist as having no MusicBrainz id, while MusicBrainz was only busy. A failed
  MusicBrainz question is asked again for the next file.

## [1.161.0] - 2026-12-29

### Fixed

- `musicman view`, `edit` and `playlist` refuse a word they would drop: a path that does not exist (a mistyped
  path used to edit the song playing, or write the whole library to the playlist), a second path, or a word
  that is no filter, assignment or rating (`artist:Daft Punk` unquoted dropped `Punk`).
- A single dash word that is no short switch is refused: `-dry-run` (did you mean `--dry-run`?) and run
  together short switches (`-rn`: give them one by one) were dropped, so `edit` wrote for real. A switch the
  command lacks is named in the form typed (`-n (--dry-run)`).
- `musicman edit` without an assignment or rating is refused (`field:value` is a filter); it rewrote every file
  it matched.
- `-i/--include` shows the fields it names, in that order, also fields the table and list views do not list;
  an unknown field is refused.

### Changed

- A bare number rates the song playing only when it is alone (`musicman 4.5`, switches aside); among other words
  it filters ratings, whether MPD plays or not, unless an assignment makes it an edit. `musicman 4 Rated/Jazz`
  rated the whole folder while a song played.

## [1.160.1] - 2026-12-29

### Fixed

- `musicman sync --hosts` goes on past a song whose file moved since the database last saw it, or whose write
  fails: it used to stop at that change on every run, so nothing after it was applied and `sync --push`
  refused. Such changes are kept and tried again at the next pull (`--status` counts them), where they used to
  be dropped for good when the write returned an error.

## [1.160.0] - 2026-12-29

### Added

- `musicman artists` takes pictures from fanart.tv too, with a key in `~/.config/musicman/fanart.env`
  (`FANART_API_KEY`, and `FANART_CLIENT_KEY` for a personal one): its artist thumbs as portraits and its HD
  backgrounds (1920x1080), at most `artistPictures.fanartLimit` (4) of each, the most liked first.
  `musicman artists fetch --refresh` adds them to artists looked up before. Without a key it is left out.

## [1.159.0] - 2026-12-29

### Added

- The notify daemon runs `musicman sync --hosts` at its start and every `hostSync.interval` minutes (15; 0
  turns it off), on a computer started for host sync, as a run of its own (`musicman logs`, `musicman undo`).
- `musicman db` shows host sync: the changes waiting to go, the last push and the last pull.

## [1.158.0] - 2026-12-29

### Changed

- `musicman sync --push` first pulls the other computers' changes on a computer started for host sync, so it
  never writes Liked Songs and playlists without their ratings; it refuses to push when that pull fails, and
  `--force` pushes anyway. A dry run only shows what the pull would apply.

## [1.157.0] - 2026-12-29

### Added

- `musicman sync --hosts` pulls: it reads the changes the other computers pushed since it last read, and
  applies them in time order through the edit path (tags written, the database updated, beets sorting songs
  made ready, all recorded for `musicman undo` in the `sync --hosts` run), then pushes this computer's own.
  A change loses to a newer one made here to the same field, the same value of a multi value field, or the
  song's Spotify match, and is listed. Changes for songs this computer does not have, or of fields it cannot
  write, wait and are tried on every run. Applied changes are never pushed back. `--dry-run` shows what a
  pull would apply; `--status` shows how far each host was read and what waits (`docs/10-host-sync.md`).

## [1.156.0] - 2026-12-29

### Added

- `musicman check` has a `musicbrainz-ids` check: files whose MusicBrainz fields (the MusicBrainz `UFID`,
  `TXXX:MusicBrainz ... Id`) hold Spotify ids, which beets' `spotify` match source writes there (309 songs,
  all from imports before musicman imported without autotagging). `check --fix` replaces each with the
  MusicBrainz id linked to that Spotify page, asking MusicBrainz once a second, or removes it when none is
  linked; the Spotify ids stay in the `sp_*` fields.

### Fixed

- A Spotify id in `MusicBrainz Release Track Id` is no longer taken as the song's MusicBrainz track id in the
  database, and host sync no longer sends one as a song's MusicBrainz id.

## [1.155.0] - 2026-12-12

### Added

- `musicman artists`: pictures of artists for sleeve and backdrop, several per artist, portraits and wide backgrounds
  (`docs/16-artist-pictures.md`). They come from the artist's own folder (`artist.jpg`, `fanart.jpg`, `extrafanart/`),
  TheAudioDB (by MusicBrainz id, found from the Spotify id when the tags lack it) and Spotify, and are kept under
  `~/.local/share/musicman/artists`. `artist fetch` looks up the library's artists (about an hour the first time),
  `artist pictures ARTIST` answers for one, looking it up first when it never was (an artist playing from Spotify
  that the library lacks), `artist ban` and `unban` take pictures out and back, `artist add` keeps files of your
  own. Other programs read them through the `artist_picture_files` view (`docs/09-contract.md`); the database moves
  to schema 22.

## [1.154.0] - 2026-12-12

### Added

- `musicman sync --hosts` pushes the changes made on this computer to the bucket the other computers read (`hostSync.bucket` and `hostSync.profile`, `docs/10-host-sync.md`); `--init` starts a computer, keeping its changes so far local, `--status` shows this computer's last push and what waits to go and each host in the bucket, `--dry-run` counts without sending. Pulling and applying the other computers' changes comes next.

## [1.153.0] - 2026-12-12

### Added

- Smart Shuffle is kept as on once `musicman status` or the menu has seen it, until shuffle is set through musicman (`musicman spotify shuffle`, `musicman player spotify shuffle`, the menu), which ends it; `musicman shuffle` and `musicman player back`, which play with shuffle off, end it too and say so. Status shows `shuffle smart`, and a song Smart Shuffle added to the shuffle playlist shows as "added by Smart Shuffle" in status and in its notification.
- Status warns when Spotify's plain shuffle plays a musicman shuffle: "Spotify's shuffle on: not this order".

### Fixed

- Smart Shuffle showed as plain shuffle or not at all: Spotify reports it with shuffle off, and status and the menu looked for it with shuffle on.

## [1.152.1] - 2026-12-12

### Fixed

- `musicman spotify shuffle off` and `musicman player spotify shuffle off` print the state they set: they read the app's state again until it shows the change (it lags a moment behind), where they printed "shuffle on" right after turning it off.

## [1.152.0] - 2026-12-12

### Added

- Every word a command takes that completion offers has a help page of its own: its sub-actions (`musicman player seek --help`, `smart save`, `recommend label`) and literal operands (`shuffle liked`, `logs latest`), also as `musicman help player seek`.
- `musicman help KIND:WORD` prints a page for a value of the library's data: a field value (`mood:Chill`, `artist:Radiohead`, `rating:4.5`), a Spotify playlist (`playlist:NAME`), a recommend label (`label:NAME`), a smart playlist (`smart:NAME`), a run (`run:ID`), a database backup (`backup:NAME`), a chart country (`country:gb`), a change (`change:ID`). It reads the database read only and is never cached.
- The zsh completion names each group of data values for its page and describes each value: song counts for field values, playlists, labels and genres, the terms of smart playlists, the date and command of runs, the date of backups.
- The zsh completion describes the values a switch takes: `--format=json`, `--order=arc`, `--repeat=track`, `--only=drift` and the field lists of `-i`/`-x`.

### Changed

- The menu's smart and playlist buttons come after the song's tags and rating buttons.

### Fixed

- Field values completed after `field:` and switch values after `--genre=` keep the prefix typed: the value used to replace it (`musicman mood:Ch` became `musicman Chill`).

## [1.151.0] - 2026-12-12

### Added

- `views.table.separators.horizontal` draws a rule between rows (true for ─, or a character), and
  `views.list.headers.visible: false` prints the list view's values without field names

### Changed

- The table view shrinks its widest columns to fit the terminal, none below 10 characters (or its `minWidth`); when that is not enough it drops columns from the right, the one crossing the line truncated

### Fixed

- `status --watch` reads a song's tags again when its file is written, so a rating or tag set from the menu
  shows within a second, not on the next track

## [1.150.0] - 2026-12-12

### Added

- `musicman help FIELD` prints a page for each field (context, mood, sp_genres...): what it holds, whether it is multi value, where its values come from, its filter and assignment forms, and examples. The zsh completion describes every field name in its filter (`field:`) and assignment (`field=`) rows with the same one-line summary.

## [1.149.0] - 2026-12-12

### Added

- `sync --reject PATH | FILTER ...` rejects the accepted Spotify matches of songs found wrong later, as
  review rejection does (`--fzf` to pick, `--dry-run` to list, undoable)
- `sync --import` guesses the grouping of a download by an artist the library does not know from its Spotify
  genres: the grouping of the most library songs sharing one, listed as `(grouping by genres)`

### Fixed

- `sync --pull` leaves out another release of a library song whose ISRC no copy has: the same artist and
  title, within 10 s, and no live, remix or other version by its name or album

## [1.148.0] - 2026-12-12

### Added

- `sync --import` guesses the grouping of a download its playlists give none: the grouping most of its
  artist's library songs have, kept in the `playlist_grouping` hint and listed as `(grouping by artist)`
- With `report.notify: true` the notify daemon sends the week's digest as a notification on Monday from
  9:00, once a week (later when the machine was off that day)

### Fixed

- `check` takes a copy named `(early version)` for another recording, not a copy of the album track
- `sync --pull` knows a song by every ISRC in its TSRC (beets lists all of a recording's), so another
  Spotify release of it is not downloaded again; `sync --import` counts the duplicates beets keeps out as
  skipped

## [1.147.0] - 2026-12-12

### Added

- `scrobble fetch` keeps the Last.fm plays in the library database (the first time all of them, resuming
  where it stopped; then only new ones), and `shuffle forgotten [FILTER ...]` shuffles the songs rated 4.5
  or more not played in `scrobble.forgotten` months (6)
- `--order arc` for smart playlists and `shuffle`: songs by energy (Essentia danceability, party, aggressive
  and relaxed moods, and bpm where set) rising to a peak at two thirds and falling again; `shuffle --order`
  completes only `arc`
- `musicman player video` and the menu's `v` button open the playing song's video (`video_url`) in mpv,
  muted, at the song's place; the button shows only for a song with a video, and closes the menu
- `musicman report [--since PERIOD]`: what changed in a period (7 days by default): songs rated and
  imported, tags changed by hand, the most played songs, what sync pushed and pulled, and what waits
  (unrated, matches to review, songs Spotify lacks, downloads); `--format json` for scripts

## [1.146.0] - 2026-12-12

### Added

- `--dry-run` on `save`, `playlist -w`, `history --put-back`, `smart save` and `rm`, `charts --spotify`, `db
  --compact` and `db --readmit`: each says what it would change and changes nothing
- `--format json` on `undo --list`, `recommend list`, `discography` (and `--suggest`), `charts`, `db` and
  `db --excluded`, `scrobble status`, and `player status` and `queue`
- Completion of the remaining operands: backup names after `db --restore`, change ids for `history
  --put-back` (of the file on the line), library paths for `sync --keep-local`, and country codes for
  `charts` (named in zsh); `charts` now refuses a code that is no country
- `undo --fzf`: pick the run to undo in fzf, with its dry run in the preview; it is undone after the usual
  confirmation
- `recommend label rm LABEL` takes a label's songs off the playlist of recommendations (recorded for undo)
  and forgets the label; `recommend label rename OLD NEW` renames one, joining a label that exists
- `history --since PERIOD [TARGET] [FILTER ...] [--field FIELDS]`: the changes across the library in a
  period (12h, 7d, 2w, 3m, or a date), with each song's path; the values analyze, sync and lyrics fill in
  are left out unless `--field` names them

## [1.145.0] - 2026-12-12

### Added

- `musicman player playlist NAME` plays an MPD or Spotify playlist by name or part of it (`player mpd
  playlist` when both have it), `--fzf` picks one, and without a name it lists them (`--format=json`); the
  menu's playlist button from the command line
- The rofi menu's `undo` button (`z`) undoes the newest press made in that menu, one further back with each
  press, after writing the presses still queued; shown once there is a press to undo
- `musicman triage [FILTER ...]` plays the unrated songs in random order in MPD as a side trip and opens the
  menu: each starts 30% in, a rating (or a genre for a song rated already) moves on to the next, and the
  status counts the songs left
- `musicman undo` reverses `smart push`, `save --spotify`, `charts --spotify` and `player add --to`: the
  tracks they added go and the ones they removed come back

### Fixed

- Test tools no longer pull in glob and minimatch versions with security advisories (pnpm overrides to glob
  14.0.6 and minimatch 11.0.8); pnpm audit is clean

## [1.144.1] - 2026-12-12

### Fixed

- `--format` completes only the formats each command prints (smart: tsv; status, check and spotify queue:
  default and json; back --peek: json), in zsh and bash
- Help, manpage and docs brought up to date: sync --push/--pull --yes, check --only lists its checks, switch
  descriptions name every command that takes them, errors print the usage of --help, docs/04 and 05 describe
  the 1.143.0 pull rules and KEEP lines, the menu diagram has the playlist button
- sync --pull groups rated or liked singles that beets filed under _Singles (they were treated as album
  tracks); --keep-local also keeps playlist tag changes (context:Study) off those songs; another release of
  a recording no copy belongs to counts as the copy within sync.scope, so its move is not dropped
- Undo of Spotify changes records each track put back as it goes, so a failure part way through leaves the
  playlist cache as Spotify has it
- The menu's playlist button leaves MPD's queue and Spotify alone when the MPD playlist is gone; menu
  notices escape &, < and > (Ambient & Instrumental)

## [1.144.0] - 2026-12-11

### Added

- The rofi menu has a `playlist` button (`n`): every MPD playlist and every Spotify playlist of yours in one
  list; an MPD one replaces MPD's queue and plays, a Spotify one plays on the active Spotify device, and the
  other player stops.

## [1.143.0] - 2026-12-11

### Added

- `sync --pull` turns more changes made on Spotify into tags: a move between Rating playlists sets the
  rating, unliking rates a song 4.0, liking an unrated song rates it 4.5, and a rated single moved to
  another genre's playlist gets that genre (beets moves the file). Songs liked though rated lower and album
  tracks put in another genre's playlist are undone by the next `sync --push --prune` (`KEEP` lines);
  `--keep-local=PATH` does the same for the songs you name.

### Fixed

- A Spotify track of a recording the library has several copies of (an album track and a compilation copy)
  counts as the copy that belongs in the playlist, so rated songs are no longer listed as taken out of Liked
  Songs and their playlists on Spotify.

## [1.142.0] - 2026-12-11

### Added

- `check --only=singles` reports singles whose album is a collection name off the `<Genre> Singles` scheme
  (`Handpicked Indie Rock`, `Unsorted Singles`, ...), named after the genre folder of the grouping in the
  beets layout (`Downbeat & Chillout Singles`); `check --fix` writes it. Singles keeping the title of their
  own album are left alone.
- `sync --pull` and `musicman db` start with how many albums of the artists with a directory of albums are
  not imported yet, from the MusicBrainz answers `musicman discography` kept (asking nothing), and how many
  artists were never looked up.

### Changed

- Faster start: a command loads only its own code (and help, manpage and completion only when asked for),
  and string-width and glob load on first use; `musicman --version` takes 0.12 s instead of 0.25-0.35 s, and
  one-shot commands like `player toggle` start about 0.1 s sooner.

### Fixed

- `check --only=exclusive` no longer says "not in the library" for a playlist track that is another release
  of a library song (same ISRC): it names the file and its rating, and the playlist its tags call for.
- A sync right after `musicman undo` of Spotify changes, or after `add --to`, no longer reads the playlist
  as it was before: both keep the playlist cache and its snapshot as they write, as push and the menu do,
  instead of refreshing while Spotify still answers the old snapshot.

## [1.141.0] - 2026-12-11

### Added

- `musicman completion bash`: commands, switches and their values, command words and settings, field names
  and values after `field:` and `field=` (read from the library database), run ids, playlists, labels and
  artists. Every build writes it to `~/.local/share/bash-completion/completions/musicman` when that folder
  exists, beside the zsh one.

## [1.140.0] - 2026-12-11

### Changed

- Every build writes its zsh completion to `~/.cache/zsh/completions/_musicman` when that folder exists, so
  completion descriptions follow the help; a file musicman did not write is left alone, and a build that
  cannot write it keeps the old one.

## [1.139.0] - 2026-12-11

### Changed

- --help follows one layout for every command (help-format v1): `NAME SUB - summary`, then Usage,
  Description, Commands, Arguments, Switches (short form first, `--name=VALUE`), Examples and See also;
  `musicman help COMMAND` shows the same, and an unknown command is an error. Help wraps to
  `$FZF_PREVIEW_COLUMNS` or `$COLUMNS`, colors with `CLICOLOR_FORCE=1` and not with `NO_COLOR`, and is
  cached on first use, so fzf-tab previews show it in about 30 ms. The manpage and the zsh completion
  describe commands, words and switches with the same text.

## [1.138.0] - 2026-12-11

### Added

- The change log is compacted: entries of fields analyze and sync fill in (`es_*`, `sp_*`, `mx_*`, `rb_*`,
  key, bpm, gain, video_url) older than `history.changeDays` (14) are removed by the background analyze once
  a day, and by `musicman db --compact`, which backs up first and shrinks the file. Changes made by hand are
  kept for good.

## [1.137.0] - 2026-12-11

### Added

- Every word a command takes (`recommend add|rm|list|check`, `smart show|save|...`, player actions, spotify
  settings and modes, ...) has a description: zsh completion shows it next to the word, and `--help` and the
  manpage list them under Words. `musicman spotify queue` now completes.
- `musicman recommend` keeps what each run looked for songs like (search, playing song, playlist, smart
  playlist, files, genre, queue) under a label: `--label TEXT`, else one made from the source. `recommend
  list` shows each playlist's labels and their songs; `recommend play LABEL...` plays them, `recommend save
  LABEL... --to PLAYLIST` copies them into a playlist of yours, `musicman shuffle recommended:LABEL`
  shuffles them. `--to PLAYLIST` fills another playlist of recommendations than Recommended. Labels complete
  in zsh. Adds schema 20 (`recommend_sources`).

### Changed

- zsh completion shows names with spaces or brackets (playlists, artists, tag values) in single quotes
  (`'[Rock] Folk-Rock'`) instead of backslashes; a typed prefix matches regardless of case.

### Fixed

- `discography --suggest --limit N` says how many artists there are in all (`8 of 397 artists ...`), not
  only the N listed.

## [1.136.0] - 2026-12-11

### Added

- `musicman discography --suggest` lists the artists with the most singles in the library (by lead artist,
  with the albums already held); with `--fzf`, the picked artists' missing albums are offered to download.
  `--limit N` keeps the first N.

## [1.135.0] - 2026-12-11

### Added

- `playlist.scope`: a filter every local playlist (`musicman playlist`, smart playlists) keeps to, as
  `sync.scope` does for Spotify; `rating:1-5` leaves out the copies `check --fix` unrated.
- A spec writes the three systemd units and has `systemd-analyze --user verify` check them, failing on any
  complaint about them.

### Changed

- Menu tag, rating and grouping presses on library songs are drawn at once and written from a queue
  (`menu-queue.jsonl`), one after the other, each still its own undo run; a killed menu's presses are
  written by the next menu or the notify daemon, and failures come as notifications.
- `musicman discography <Tab>` completes the artists in the Artists folders of the beets layout (the folder
  before `$albumartist` in each `grouping:*.Artists` path rule), falling back to the album artists of the
  library when there are none. Reload the completion (`musicman completion zsh`) to pick it up.

### Removed

- `common/config/musicrater.service`, a systemd template from the old name that nothing used.

## [1.134.0] - 2026-12-11

### Added

- `musicman history <file>` lists a song's rating, tag and match changes from the change log, also past the
  runs undo keeps (the playing song without a file); `--put-back ID` writes the value a change replaced
  back.
- Long runs without a terminal (a script, `musicman ui`, a service) log a progress line every 5%, or after a
  minute without one, where the terminal shows the progress bar.

### Changed

- The background analyze suggests moods again after a run that analysed songs, and once a day when none are
  left, so songs added later and moods given since are counted.
- `sync --push --yes` and `sync --pull --yes` apply without asking, as `--import --yes` does, so scripts and
  `musicman ui` can run them.
- `docs/02-database.md` lists every table and the `db` commands as they are, and the outline names
  `lib/config/`, `essentia-analyze.py` and the keeplrc plugin.
- `just install` writes the systemd units through `cli/scripts/install-daemon.js` (`--enable`), the same
  script as `pnpm daemon:install`, which now writes the `musicman-analyze` service and timer too and puts
  the units under `$XDG_CONFIG_HOME`.

### Removed

- The unused `library.basePath` option (a config that still sets it gets a warning), the stale
  `cli/CHANGELOG.md`, and `common`'s placeholder test script; the `analyze` and `hostSync` comments in the
  default config are whole again.

## [1.133.1] - 2026-12-11

### Changed

- Specs cover `sort` end to end and the whole `sync --import` path with a stand-in for beets; the notify
  daemon starts only when run, not when required.

### Fixed

- `musicman` and the notify daemon work again on databases at schema 19: 1.132.2 left out the migration the live database had already run (an unused column), and every build since refused it.


## [1.133.0] - 2026-12-11

### Added

- musicman run from a git checkout refuses to migrate a database outside the temporary folder (the live
  one), so the installed build keeps working; `MUSICMAN_MIGRATE=1` allows it.

### Changed

- The pre-commit hook checks what is staged, with prettier and eslint; unused tooling files are gone.
- The test suite runs in 28 s instead of 33 s, without assertions on timing.
- The Spotify docs describe the Local Files export and the download import as built, and say that songs
  outside `sync.scope` are still matched.
- Smaller corrections in the docs and the manpage, and the `view`, `stats` and `playlist` commands in the
  README.
- A sync fetches Liked Songs only when its snapshot changed (with `sync.likedPlaylistId`), and the snapshot
  saved before a push or an undo takes the lists the cache holds as they are on Spotify from it instead of
  fetching them again.
- Spotify snapshots are saved compressed (`.json.gz`, about a fifth of the size); the plain ones of older
  versions are compressed at the next push and still found by undo.

### Removed

- `pretty-error`, `rimraf` and `copy-dir`: unhandled errors print their plain stack. The 4 alerts left are
  in mocha and c8, which have no fixed release yet.

## [1.132.2] - 2026-12-11

### Fixed

- A duplicate taken out of the library stays out when its file is moved, and the copy kept is followed.
- A request to Spotify that timed out no longer adds the same tracks twice.
- A Spotify login file read while it is written, or damaged, no longer fails every command.
- `sync --features` asks again when ReccoBeats fails, and keeps what it found.
- `sync --export` works again after it was stopped.
- `sync --import` keeps the tracks added to the download list while it runs.
- Internet radio in MPD shows its station and song in `status`, the menu and notifications.
- Songs whose title starts with `-` get their notification.
- A tag just taken off stays in the open tags menu, to be put back.
- An empty value in the details editor of the menu takes the tag off.
- Commands whose output is closed early (`| head`) end quietly, or finish when they change something.
- An empty section in the config counts as absent, and `~` works in `mpd.baseDirectory` and
  `playlist.outputDirectory`.
- `musicman ui` finishes what it is doing before it stops.

## [1.132.1] - 2026-12-11

### Changed

- Permission settings of one computer are no longer part of the repository.
- Tests no longer run the real sleeve, or beets with the config of the user.

### Fixed

- `musicman logs` lists the runs at once: it read 1.5 GB of reports, which took a minute. A report now keeps
  the summary of a large result, not the whole of it.
- A rating that is none (`musicman 45`, `rating=abc`) is refused. It erased the rating.
- `field=value` keeps what follows a second `=` (a YouTube link) and quotes that are part of the value
  (`title=12" Mix`).
- The value of a switch is no longer taken for the target when a file is called that (`playlist title:E -w
  a`), and `-w "Folder/Name"` makes the folder.
- A switch without its value and an unknown `--format` are reported as one line, without a stack trace.
- `edit` and the menu write only the fields assigned. They wrote every field back, so a rating given while
  `edit` asked its question was lost.
- `edit`, the menu and `sync --pull` say so when a file cannot be written.
- `musicman youtube` takes words that look like a video id (`bruce springsteen`) for a search.
- `musicman ui` no longer stops on a malformed address or a file it cannot read, and closes the files of
  requests the browser gives up.
- The notify daemon no longer freezes when MPD drops its connection or stops answering.
- Spotify notifications and scrobbles go on when playerctl is ended by a signal.
- A file moved or removed while `analyze` or `youtube --videos` runs no longer ends the run.
- `db --update` keeps the rows of songs another command adds while it runs, and asks for `--force` before it
  removes more than half of the library (an unmounted music directory).
- `db --restore` works when the current database is damaged; its files are kept beside the backups.
- Commands wait for one another instead of failing with "database is locked".
- `musicman undo` can be run again for what it could not undo or held back, and restores the tags of files
  it moves back.
- `check --fix` keeps the rating of a numbered copy it trashes from an Unrated album.
- A match rejected in review is removed from Spotify only where musicman added it.
- The menu's push no longer adds a song whose other release is in the playlist already.
- `recommend check` leaves the like of a library song to its rating.
- The menu no longer waits more than a second or two for Spotify to answer before it opens.
- A rating or tag key pressed in the menu as the song changes is dropped. It changed the next song.
- The smart playlist builder keeps the draft when a filter cannot be searched for (`re:stacks`).
- Local builds are published one at a time, from master only, never back to an older commit, and one still
  running is kept.

## [1.132.0] - 2026-12-11

### Added

- `edit --dry-run` shows what the files would say without writing them.

### Fixed

- Only Liked Songs and the playlists of `sync.playlists` take part in `sync`. A playlist taken out of
  `sync.playlists` was emptied by `sync --push --prune`, and `sync --pull` queued the songs of the
  recommendation playlists for download.
- A tag write that is cut off (killed, disk full, power loss) no longer destroys the song: the new file is
  written beside it and replaces it once it is whole. A song another program changed meanwhile is left
  alone.
- A run that takes hours (`youtube --videos`, `analyze`) keeps its undo history when many others end
  meanwhile, and menu presses are counted apart from `history.keep`, so they no longer push out the other
  runs.
- A switch a command does not have, or a mistyped one such as `--dryrun`, is refused. It was ignored, so a
  run meant to be dry wrote files. Words that start with `--` go after a `--`. `youtube --videos --review
  --dry-run` only lists the songs to review.
- Menu: Escape with tags marked while another tag is being changed no longer leaves its spinner running,
  which drew the old tags over the next menu and kept the process alive.
- Menu: a `|` in a playlist name or a tag no longer makes the buttons run their neighbor.

## [1.131.2] - 2026-12-11

### Removed

- The `start`, `start:stats` and `profile` scripts of `cli`, which ran the repo's code on your library database.

## [1.131.1] - 2026-12-11

### Removed

- The `dev`, `test:watch` and `lint:watch` scripts, with `nodemon` and `chokidar-cli`.

### Fixed

- Dependencies are updated (glob to 15), which clears every critical and high security alert.

## [1.131.0] - 2026-12-11

### Changed

- The menu has one play order button (`p`) in place of shuffle, repeat and reshuffle: it shows what is on, and Enter
  lists every mode. `u`, `r` and `o` work as before, `H` and `L` on it step shuffle.
- The menu hides `back` with nothing to go back to, `save` with no MPD queue to save, and `ignore` for a song that is
  not a Spotify one outside the library.

## [1.130.0] - 2026-12-11

### Changed

- The menu's tags button says how many tags the song has: `9 tags`.
- A tag picked in the menu while another is still being written shows that it is busy too, and both are written in turn.
- A busy button in the menu is faded and cannot be picked again until it is done.

## [1.129.0] - 2026-12-10

### Added

- `musicman recommend --files` looks for songs like those whose paths it reads on stdin (fzx's music module uses it).

## [1.128.1] - 2026-12-10

### Changed

- The menu writes (instrumental) after the piano of a song without singing.

## [1.128.0] - 2026-12-10

### Added

- The title and artist in polybar's song segment are cut when they would push the bar's center, keeping the time left and
  the icons (polybar fork 3.7.2-nh.54 or later; an older one logs an error for each line).

## [1.127.0] - 2026-12-10

### Added

- The songs played in MPD, and the local files played in Spotify, are submitted to Last.fm by the notify daemon after
  `musicman scrobble login`; `musicman scrobble` shows the account's last plays. Settings: `scrobble` in the config.
- A manpage: `man musicman`, made by every local build; `musicman manpage` prints it.
- zsh completes artists after `discography`, playlists, smart playlists and genres after the switches of `recommend`,
  the actions of `player`, field names after `values`, and the values of `--only` and `--order`.

### Changed

- zsh shows a command's own description of its switches, as `--help` does.
- `--help` describes the switches several commands share for all of them.

## [1.126.0] - 2026-12-10

### Added

- `musicman discography ARTIST` lists the albums by an artist that the library lacks, with `--ep` and `--live` EPs and
  live albums too; without an artist, those of every artist with a directory of albums. `--fzf` picks some to download
  from YouTube Music and import as unrated albums.

### Changed

- Requests to MusicBrainz, ListenBrainz, Deezer and Last.fm name a generic client, no longer musicman's address.

## [1.125.1] - 2026-12-10

### Changed

- The timed lyrics icon of notifications is a muted blue.

## [1.125.0] - 2026-12-10

### Added

- Song notifications show a dim icon before the heart when the song has timed lyrics: a microphone for lyrics timed by
  word, a note for those timed by line (color: `bar.colors.lyrics`).

## [1.124.0] - 2026-12-10

### Added

- `musicman recommend` adds songs like the one playing, those of a search, a Spotify playlist or a smart playlist to
  the Spotify playlist Recommended, from ListenBrainz, Deezer, Spotify's genre playlists, and Last.fm with an API key.
  `--genre "trip hop"` takes a genre's songs, `--queue` those Spotify plays next (a radio), and `--new-artists` keeps to
  artists the library does not have. Songs you have, ignored, or were recommended before are left out.
- `musicman recommend add PLAYLIST` treats the songs of a playlist of yours (a copy of Discover Weekly, of a radio) as
  recommendations. Liking or rating one, in the menu or in Spotify, puts it in Liked Songs and in Accepted
  Recommendations; ignoring one takes it out of those playlists for good (docs/13-recommend.md).

## [1.123.0] - 2026-12-10

### Added

- Instrumentals are told apart from songs whose lyrics are missing: a new `instrumental` field (yes or no) that
  `musicman musixmatch` fills and you can set (`musicman edit instrumental=yes`, or in the menu's details). Without it,
  lyrics that only say Instrumental, then sleeve, decide. They show a piano in the polybar segment and in the menu.

## [1.122.0] - 2026-12-10

### Added

- Menu: a button whose change is going through (a tag, a rating, a genre, shuffle) shows a waiting animation until its
  new value is there, and pressing it again meanwhile does nothing. Needs the rofi fork.
- Menu: the suggested tags also come from the moods Musixmatch gives a song's lyrics (`mx_moods`), the ones fewest songs
  have first.

### Fixed

- Menu: Escape while a change was going through opened the menu again.

## [1.121.0] - 2026-12-10

### Added

- `analyze.moodthemes.synonyms`: mood labels that are a tag of the library by another name; the menu suggests that
  tag, and not to songs that have it. `relaxing` is `Relax` by default, so it is no longer suggested as a new mood.

## [1.120.0] - 2026-12-10

### Added

- Menu: Enter on shuffle or repeat opens a menu of its modes, when there are more than on and off.

### Changed

- Menu: the right side shows the playlist and, for timed lyrics, a microphone (by word) or a note (by line) with
  their source, in place of `playing` and the line under the progress bar.
- Menu: `H` and `L` no longer step onto reshuffle, which shuffled again at each press; it is in the Enter menu and
  on its own button.

### Fixed

- Menu: `H` and `L` needed two presses, since Spotify reports a mode a moment after it is set; the menu now shows
  the mode at once.
- Menu: lyrics sleeve finds late show at the next drawing instead of never.

## [1.119.0] - 2026-12-10

### Changed

- The menu stays open when the other player takes over, changing its color in place, instead of closing and opening
  again (needs rofi fork nh.59; an older one reopens it as before).

## [1.118.3] - 2026-12-10

### Changed

- docs/07-menu.md "rofi contract": what rofi fork nh.57 and nh.58 change for the menu (nothing it has to follow), and
  why the tags submenu keeps its own marking instead of rofi's `-multi-select`.

## [1.118.2] - 2026-12-10

### Fixed

- `musicman musixmatch` stopped at a song whose file holds several ISRCs; it now tries them in turn, and a song
  sleeve refuses to ask for no longer ends the run.

## [1.118.1] - 2026-12-10

### Fixed

- `musicman musixmatch` took Musixmatch's answer 400 to an ISRC it does not know for a failure, and four in a row
  stopped the run; it now looks the song up by name.

## [1.118.0] - 2026-12-10

### Added

- `musicman musixmatch` looks the library's songs up on Musixmatch and writes the moods and themes of their lyrics, their
  audience, genre and popularity to `mx_` fields, which filters and smart playlists take (needs sleeve 0.98).
  `musixmatch about` also prints what the lyrics mean.
- `musicman charts [country]` lists Musixmatch's top tracks (`charts artists`: artists) with those in the library
  marked, and `--spotify` saves the ones it lacks as a playlist.

## [1.117.1] - 2026-12-10

### Fixed

- `musicman smart --list --format tsv|json` gives a smart playlist's terms alone again, without its order and limit,
  which fzx would have saved as search terms. JSON has those in `description`, and `kept` for one on Spotify.

## [1.117.0] - 2026-12-10

### Added

- Smart playlists can be built step by step, with the songs they find shown on the way: on the Smart playlists page
  of `musicman ui`, in the menu (`m`), and in the terminal with `musicman smart new` and `musicman smart edit NAME`
  (`smart browse` lists them all).

## [1.116.0] - 2026-12-10

### Added

- Filters take `a|b` for songs with either value (`context:Mellow|Relax`), in every command and in `sync.playlists`.
- Smart playlists can have an order (`--order=added`) and a limit (`--limit=50`), and be kept on Spotify
  (`--spotify`, brought up to date by `musicman smart push` and `sync --push`).

## [1.115.0] - 2026-12-10

### Added

- `musicman save <name> [--spotify] [--mpd]`, and `s` in the menu, save MPD's queue, such as what `player play
  <terms>` queued, as a playlist.
- More MPD modes, in the menu and as `player shuffle albums|ratings` and `player repeat consume|back`: whole
  albums in random order, higher ratings sooner, played songs leaving the queue, and going back after this song.
- The menu says where the song plays from (the playlist, the album, or the terms of a temporary one), and whether
  its lyrics are word timed, line timed or plain.
- In the menu, the panel shows the highlighted button's whole caption when it is cut short, its modes, and the
  song `back` returns to.
- In the menu's details, `e` edits a tag.
- In the menu's tags, suggested ones no song has yet stand out in gold.

### Changed

- Menu keys: `h` `j` `k` `l` move everywhere, `H` and `L` step a button's value, `,` and `.` are previous and next,
  `<` and `>` seek 30 seconds. In submenus letters are keys too, `/` starts filtering, and pinned tags no longer
  need Alt (needs the rofi fork nh.56).

## [1.114.0] - 2026-12-10

### Added

- A button you pick in a menu that stays open flashes in the accent color, so you see it was taken (needs the
  rofi fork nh.54).

## [1.113.0] - 2026-12-09

### Changed

- The tags submenu has check boxes only while you select several: Enter adds or removes one tag right away
  again, Shift+Enter marks tags, and Enter then applies all the marked ones. Marked tags are green (`+`,
  will be added) or red (`−`, will be removed), apart from the ✓ and accent color of the tags the song has.
  Alt+i and Alt+n are free for pinned tags.

### Fixed

- `youtube --videos` takes no fan-made or unofficial videos, and Ctrl-o in its review plays the video.

## [1.112.0] - 2026-12-09

### Added

- `video_url`, a field for the url of a song's music video or live performance (not lyrics or audio-only
  videos): `musicman youtube` fills it for new imports, `musicman youtube --videos` finds it for the songs
  in the library, and `--videos --review` picks from the unsure ones in fzf.

## [1.111.1] - 2026-12-09

### Fixed

- The menu no longer fails with "ENOENT: no such file" on a playing song that a rating just filed under
  `Rated/`: songs without a Spotify id (YouTube imports) are followed too, and so is a song that moved
  before the menu was opened.

## [1.111.0] - 2026-12-09

### Added

- `musicman play --fzf` and `musicman add --fzf` pick the songs to play or add from those found, or from
  the whole library without terms.

## [1.110.0] - 2026-12-09

### Added

- On the rofi fork, the menu stays open through buttons and song changes and shows the new song in place
  (nh.43 or later), and the tags submenu has check boxes: Shift+Enter checks, Alt+i flips, Alt+n clears,
  Enter applies them all at once (nh.53 or later).

### Changed

- On rofi nh.53 or later, Enter in the tags submenu applies the checked tags instead of toggling one.

### Fixed

- Pinned tags without a key no longer get `f` or `b`, which rofi uses with Alt, so the tags submenu opens;
  a `menu.buttons` key rofi already uses, or one used twice, is reported when musicman starts.
- A menu with more keys than rofi can bind (19) says so instead of leaving keys dead.

## [1.109.0] - 2026-12-09

### Added

- `musicman play <terms>` plays search results as a temporary playlist in MPD and goes back to what played
  before when they end; `musicman back` goes back at once. `player.search` in the config sets the order
  (straight or shuffle), repeat, and whether it goes back by itself; `--straight`, `--shuffle`,
  `--repeat=MODE`, `--stay` and `--return` change it for one play.
- `musicman add <terms>` adds search results after the song playing, in MPD or Spotify; on Spotify, songs
  it does not have play in MPD after the current track. `--to=PLAYLIST` adds them to a Spotify playlist.
- The notify daemon keeps MPD and Spotify from playing together: when one starts, the other is paused.

### Changed

- `player play <terms>`, `smart NAME` and `search --play` play in MPD even when Spotify is in use, return by
  themselves, and set MPD's random and repeat for the temporary playlist (restored after). Name `spotify`
  to play there.
- `player add` and `search --add` add after the current song rather than at the end of the queue.
- A side trip started with nothing playing, or with Spotify paused, also has a way back.

## [1.108.0] - 2026-12-09

### Added

- Side trips between Spotify and MPD: `musicman player mpd play <terms>` while Spotify plays pauses it, and
  `player back` puts MPD's queue back and resumes Spotify in place (the same the other way round).
- `musicman player mpd play --return <terms>` goes back by itself when the songs end (or MPD is stopped);
  the notify daemon does it.

## [1.107.2] - 2026-12-08

### Changed

- docs/07-menu.md "rofi contract": the rofi arguments and exit codes the menu relies on, the Alt keys rofi
  already binds (a pinned tag key on one of them keeps the tags submenu from opening), and the rofi fork
  versions to avoid (nh.51 and nh.52 took `Alt+a`, `Alt+d` and `Alt+i`).

## [1.107.1] - 2026-12-05

### Fixed

- `musicman youtube`: a MusicBrainz lookup answered with 503 (its rate limit) is tried again twice, 1.5
  seconds apart, rather than leaving the album and year empty.

## [1.107.0] - 2026-12-05

### Added

- `musicman youtube` imports songs from YouTube as unsorted singles: the videos picked in fzx's youtube
  module (searching for the terms given), or the urls given. Each gets its artist and title from YouTube's
  song fields or the video title, its album and year from MusicBrainz when YouTube has none, the grouping
  hint of the artist's other songs, an mp3 of the best audio with the thumbnail as a square cover, and its
  video id (a video is imported once). beets imports them into `Unrated/_Singles`, and they are queued after
  the current MPD song, for a genre and a rating in the menu. `--dry-run` shows the tags only.
  [docs/11-youtube.md](docs/11-youtube.md)

## [1.106.0] - 2026-12-04

### Added

- The menu's song panel shows, after `new`, up to 2 moods no song has yet that the song's mood and
  theme labels suggest: labels scoring well above their mean over the library (`analyze.moodthemes`:
  `count`, `minZ`, `minSongs`, and `ignore` for themes such as film or advertising). The tags submenu
  lists them too, so pressing one gives the song that mood. They show once 100 songs have
  `es_moodtheme_scores`.

## [1.105.0] - 2026-12-04

### Added

- `analyze` scores the 56 labels of Essentia's MTG-Jamendo mood and theme classifier (dark,
  melancholic, energetic, groovy, ... and themes such as film or advertising) from the same embeddings
  as the styles: every score in `es_moodtheme_scores`, the 5 best in `es_moodthemes` (multi value). On
  by default (`moodthemes` in `analyze.fields`); songs analysed before get them alone in the background,
  about 6 seconds a file.

## [1.104.0] - 2026-12-04

### Changed

- `analyze --suggest-moods` lets only the songs of the same genre (the grouping's part before the dot)
  vote when it has at least `analyze.moods.neighbours` songs with a mood, else the whole library's;
  `analyze.moods.byGenre: false` keeps the old vote. Metal and rap songs were suggested Mellow from
  calm folk and downbeat songs: 67 untagged AlternativeMetal songs, none now. Run it again to rewrite
  the suggestions.

## [1.103.2] - 2026-12-04

### Fixed

- A Spotify track of a duplicate `check --fix` took out of the library (a trashed `_Singles` copy) is shown
  as the copy kept in the bar, the notifications and the menu, instead of "not in library"
- ISRCs Spotify gives in lower case match the library's (the player lookups and the sync plan compare them
  in upper case, without hyphens)

## [1.103.1] - 2026-12-04

### Fixed

- A status bar title cut right after a space no longer shows a gap before the ellipsis

## [1.103.0] - 2026-12-04

### Changed

- The status bar line cuts a title over 40 characters (`bar.titleLength`) before adding the artist, so a
  long title no longer pushes the artist out

## [1.102.0] - 2026-12-04

### Changed

- The menu shows the moods suggested for a song (`es_mood_suggested`) in the song panel, on a line under
  its tags, instead of in the tags submenu; moods the song already has are left out

## [1.101.0] - 2026-12-04

### Added

- The `recording` field (`TXXX.recording`) marks a copy as another recording than its album copy (an
  acoustic or early version): `check --fix` matches it again instead of unrating it as a duplicate, ISRC
  groups leave it out, and `sync --match` looks it up with its version (`Sparks (acoustic)`)

## [1.100.1] - 2026-12-04

### Changed

- The genre submenu of `musicman menu` lists the groupings in alphabetical order instead of most used first

## [1.100.0] - 2026-12-04

### Added

- `check --fix --trash-only` (`-T`) repairs only the duplicates that go to the trash (Singles and
  `Unrated/_Singles` copies of a song the library has), leaving unrates and re-matches for a later `--fix`

## [1.99.1] - 2026-12-04

### Fixed

- `sync --push` records the tracks it added and removed as in sync: it fetched the pushed playlists
  again, and Spotify answered with them as they were before the push, so a song regrouped right after
  showed as added on Spotify (+Spotify), where a `--pull` would have given it its old tag back
- A Spotify app that says it plays but is stuck (its position not moving) no longer hides MPD playing:
  the bar, the menu, `status` and the notifications show MPD

## [1.99.0] - 2026-12-04

### Added

- `analyze --suggest-moods` (`-U`): suggests a mood for each analysed song, learnt from the moods given by
  hand (the 15 songs nearest by Essentia's moods and danceability vote, 70% must agree), and writes it to
  `es_mood_suggested`; the `mood` tag is never written. Settings under `analyze.moods`
- The menu's tags submenu lists the song's suggested moods after the pinned tags, marked `(suggested)`

## [1.98.1] - 2026-12-04

### Fixed

- `check --fix --yes` repairs without asking, also without a terminal (scripts, cron), where it used to
  write nothing; `--pick` still asks with fzf

## [1.98.0] - 2026-12-04

### Added

- `check artwork` finds covers of their own smaller than `check.coverMinSize` (500 px on the shortest
  side; 1283 library files, mostly 200x200), and `check --fix` replaces each with the folder's cover
  image or the Spotify album image, the larger, only when it is larger. A song in an album folder gets
  the Spotify image most of its folder's songs are matched to, so a song matched to a single or a
  compilation never brings that cover into its album

## [1.97.1] - 2026-12-04

### Fixed

- Song notifications and `musicman menu` show the folder's cover (or Spotify's) for a song whose embedded
  cover is broken, instead of no art; also when the broken image was cached before
- `check artwork` finds broken embedded covers (62 library files held a JPEG that lost its first byte),
  and `check --fix` replaces each with the folder's cover image or the Spotify album image, the larger;
  `sync --match` counts a broken cover as replaceable by the Spotify one

### Changed

- Embedded covers are read from the ID3 tag alone, not the whole mp3 (`check artwork`, the menu,
  notifications, `sync --match`)

## [1.97.0] - 2026-12-04

### Added

- `analyze.styles.ignore`: styles never picked, the next best taking their place; Horrorcore, Britcore,
  Grime and Speedcore by default, which the whole library showed going to songs they do not fit (Nas,
  Cypress Hill, 2Pac, a piano piece) at any score
- `analyze --restyle` (`-S`): picks every song's styles again from `es_style_scores` with the current
  `analyze.styles` settings and writes `es_styles` where they change, in seconds and without Essentia
  (`--dry-run` lists the styles that go and come); a rounded score at a threshold keeps the song's
  current decision

## [1.96.6] - 2026-12-03

### Changed

- A song matches a Spotify local file, and a Spotify track found by neither id nor ISRC, with lengths
  within 5 seconds instead of 2 (`sync --export`, the menu, notifications, now playing): about one file
  in five differs from Spotify's length by more than 2 seconds

## [1.96.5] - 2026-12-03

### Fixed

- Song notifications, `musicman menu` and now playing find the library song of a Spotify track no
  synced playlist holds: the notification daemon fetches the ISRC of a track the library does not know
  from Spotify once, the first time it plays, and keeps it in the database (schema 15,
  `spotify_track_isrcs`); a track found by neither id nor ISRC matches a song with its title, artist
  and length (within 2 seconds)

## [1.96.4] - 2026-12-02

### Fixed

- Song notifications, `musicman menu` and now playing find the library song of a Spotify track from
  another release of it (a compilation or deluxe copy of the album track, with the same ISRC in the
  playlist cache), as sync already did, instead of calling it not in the library

## [1.96.3] - 2026-12-02

### Changed

- Song notifications: an unrated library song shows a small grey `?` right of the title, where a rating
  goes, instead of an `unrated` line under the artist and album

## [1.96.2] - 2026-12-02

### Fixed

- `musicman menu`: a tag in the song details no longer wraps between its icon and its name (or inside a
  name of several words); the details wrap only between tags

## [1.96.1] - 2026-11-28

### Fixed

- `analyze` reports a file its Essentia worker crashes on as `FAILED` with the reason, instead of counting it as left and retrying it every run without a word, and starts a new worker so the rest of the run goes on. After 3 failures of the same file the song is left out, and listed, until the file changes or `analyze --refresh`.

## [1.96.0] - 2026-11-28

### Added

- `analyze` writes the Discogs styles Essentia hears in each song: `es_styles`, a multi value field (at most 3 of the 400 Discogs styles, such as Blues Rock, Trip Hop or Shoegaze) for views and smart playlists, and `es_style_scores`, the 5 best with their scores. `analyze.styles` sets how sure a style has to be (`min`, `relative`) and how many a song gets (`max`). Songs analysed before get their styles on their own, in about a third of the time of a full analysis; `grouping` stays the primary genre.

## [1.95.3] - 2026-11-27

### Fixed

- Every test now shows up in test-progress: the `edit` and `logs` paging specs no longer replace stdout, which had swallowed their own result lines.

## [1.95.2] - 2026-11-27

### Changed

- `just test` runs the cli's mocha tests and the scripts' `node --test` tests through `~/.shell`'s test-progress when it is installed, so each run shows per-test results live and is kept in `~/.local/state/test-progress`; without it the recipe runs the same two steps directly.

## [1.95.1] - 2026-11-27

### Changed

- Tag chips (song notifications and the menu) have darker backgrounds and brighter text, so their labels read better.

## [1.95.0] - 2026-11-27

### Changed

- A rated song has no rated duplicate: `check --fix` keeps one copy with the rating and unrates the
  copies outside the Singles folders that lose (compilation, EP, and single release copies beside the
  album copy, Unrated album imports). They stay in the library and on disk for a complete discography,
  and `sync.scope` keeps them off Spotify. Copies under `Artists` tied with two ratings are picked; the
  one not picked is unrated.
- Numbered copies with the same audio (`Song.1.mp3` next to `Song.mp3`) go to the trash in any folder
  again, `Artists` folders too.
- The `duplicates` check only reports groups `--fix` acts on.

### Fixed

- Picking duplicates in one `check --pick` run no longer adds its counts to a later run in the same
  process (the totals shared the empty result's lists).

## [1.94.0] - 2026-11-27

### Changed

- `check --fix` never removes a copy outside a `Singles` or `_Singles` folder: album, EP, single
  release, and compilation copies under `Artists`, and `Unrated/` album imports, stay in the database
  (before, compilation, EP, and single release copies of an album song were excluded, and numbered
  copies with the same audio trashed wherever they were). A Singles copy goes to the trash beside any
  copy under `Artists`, not only an album copy.
- ISRC duplicates are only reported for groups with a Singles copy.

## [1.93.1] - 2026-11-27

### Fixed

- `check` no longer groups copies of one ISRC whose lengths are more than 15 seconds apart (an
  extended mix, or two tracks sharing a wrong ISRC like NIN's `Ghosts II` tracks).

## [1.93.0] - 2026-11-27

### Added

- `check` finds duplicates by ISRC (the file's `TSRC` or its Spotify track's `sp_isrc`), so the same
  recording on two releases is found even when the copies matched other Spotify tracks, have no
  MusicBrainz id, or differ in length by more than 2 seconds. Live, remix, and version copies are left
  out of these groups.

### Changed

- `check --fix` moves an `Unrated/_Singles` copy of a Rated song to the trash whatever Rated copy is
  kept; before, it only left the library and kept its file unless an album copy was kept. Unrated
  album tracks still only leave the library.

## [1.92.2] - 2026-11-27

### Changed

- Song notifications show the rating right of the title as just the number, after the Liked Songs
  heart; the star is gone (unrated songs show none, the body says `unrated`).

## [1.92.1] - 2026-11-27

### Fixed

- The heart and star next to a notification's rating showed as other symbols (a comma, a superscript):
  they are now drawn in `daemon.glyphFont`, a Nerd Font (FiraCode Nerd Font Mono by default, as
  polybar), instead of whichever font fallback found first. Cards in the notifyd center show the rating
  too, with notifyd 0.32.1.

## [1.92.0] - 2026-11-27

### Added

- Song notifications show the heart when the song is in Liked Songs, as polybar does: the bar's answer
  from Spotify (one request shared by the bar and the notification, waited for up to a second), else
  the Liked Songs cached at the last sync and the local likes.

### Changed

- The rating moved from the start of the notification title to the right end of its line, after the
  heart, in a quieter font, with the bar's Nerd Font star and colors (a gray star for unrated songs). It
  is sent as the `x-notifyd-title-end` hint, which needs notifyd 0.32.0; other notification servers
  leave it out.
- Song notifications are sent as app `musicman`, with the player (`mpd`, `spotify`) in the
  `x-musicman-player` hint, so notification server rules can match songs. `daemon.duration` is unset
  by default, leaving the display time to the server's rules.

## [1.91.0] - 2026-11-22

### Added

- Singles get their real cover once they are identified: `sync --match` and accepting a review match
  replace the default image (`library.defaultCover`, by default `~/.config/musicman/default-cover.jpg`) or
  a missing cover with the Spotify album cover, never artwork the file came with. Rejecting a linked single
  puts the default image back. `musicman check --fix` replaces the default image of singles matched
  already and gives unmatched singles without a cover the default image.
- `musicman status`, the song notifications and the rofi menu show the Spotify album of a single played
  from MPD; its album tag keeps grouping singles by genre.

## [1.90.1] - 2026-11-21

### Fixed

- `pnpm release` no longer releases another session's work: it releases the [Unreleased] entries
  already committed, leaves uncommitted ones under [Unreleased] in the working copy, and refuses to run
  while files are staged (the release commit holds package.json and CHANGELOG.md only).

### Added

- The host sync bucket: `musicman-sync` in us-east-2 (private, versioned, old versions kept 30 days),
  reached through the AWS profile `musicman-sync`, which can list the bucket and read and write its
  objects only (docs/10-host-sync.md).

## [1.90.0] - 2026-11-15

### Added

- Spotify Soloist counts as Spotify on this computer: the player, the notifications and the bar
  read and control the MPRIS player `soloist` (published by `~/.shell`'s `soloist-mpris` while
  Soloist is the active Connect device) alongside the desktop app and spotifyd.

## [1.89.1] - 2026-11-15

### Changed

- The database doc covers `songs.audio_hash` and the change log table, the README lists `player back` and
  `musicman smart`, and TODO.md is reviewed (host sync is now section 15).

## [1.89.0] - 2026-11-15

### Added

- The rofi menu's `b` (back) button: `musicman player back`, back to what played before the last side
  trip, its caption naming the song; disabled when there is nothing to go back to.

### Fixed

- Rofi menu presses on a tag with a Spotify playlist (Study, Drive, Nick's Picks, ...) took up to 18
  seconds: each add or remove left the cached playlist's snapshot behind, so the next one fetched the
  whole playlist again first (up to 30 pages). The cache now keeps the snapshot Spotify answers with.

## [1.88.0] - 2026-11-15

### Added

- An audio hash per song (`songs.audio_hash`, SHA-256 of the audio without its tags): `db --update`
  stores it for the files it reads, fills it in once for the songs already there (about 100 MB/s, so a
  few minutes for a large library on the first full update), and follows a moved file by it.
- A change log (`changes` table): every change of a library field (by field: `rating 4.5`, `mood +Calm`)
  and of a Spotify match decision, with the song's audio hash, this computer's name (`hostSync.name`,
  default the hostname), and the run. It is kept apart from the undo history and never pruned; host sync
  (docs/10-host-sync.md) will push and pull it.

## [1.87.0] - 2026-11-15

### Added

- `musicman analyze --idle` and the `musicman-analyze.timer` (set up by `just install`): every 15 minutes it
  analyses the songs left when the 15 minute load average is under 1 and the computer is on AC power, with
  2 workers at idle CPU and IO priority, and finishes the files in progress and stops on battery or once
  other processes keep the load up (`analyze.idle`). Runs that do not start are not archived. A lock keeps
  a manual `analyze` and the background one from running at once.

## [1.86.2] - 2026-11-15

### Changed

- `docs/09-contract.md` now pins what the fzx music module uses: the `smart --list` and `smart show` JSON
  shapes, `smart save` and `rm`, and the `player play`, `add`, `--files -`, and `back --peek` commands.

## [1.86.1] - 2026-11-15

### Fixed

- `musicman smart --format tsv` (and `smart show NAME --format tsv`) failed before smart ran ("Unknown
  format 'tsv'"): the cli's check of `--format` now takes the formats a command declares.

### Removed

- The rofi menu's volume buttons (`-` and `=`) and its `vol` line: they showed and changed the player's
  own volume, not the audio output's. `musicman player vol` still sets it.

## [1.86.0] - 2026-11-14

### Added

- Smart playlists: `musicman smart` keeps named search terms in `~/.config/musicman/smart.yml` and lists
  them with song counts, shows their songs, saves and removes them, and plays one (`smart NAME
  [--shuffle] [--main]`). `--format tsv|json` for other programs; zsh completes the names.
- `player play --main` plays songs as a new main list (no back point), and `--shuffle` (play and add)
  plays them in random order on MPD and Spotify.
- `player play --files -` and `add --files -` play the paths on stdin on MPD, in order, leaving out the
  ones that are not there.
- `player back --peek [--format json]` prints the back point without going back; it is also published
  to `$XDG_RUNTIME_DIR/musicman/back` while there is one (`--peek --path` prints the path).

### Changed

- The test suite writes runtime files (now-playing, the back point) to a temporary directory, never the
  session's `$XDG_RUNTIME_DIR`.

## [1.85.0] - 2026-11-14

### Added

- Side trips: `musicman player play <terms>` remembers what played before it, and `musicman player back`
  returns there. MPD gets its queue, modes, song, and time back (songs whose files moved are left out);
  Spotify its context (or the shuffle playlist for a `musicman shuffle` list) at the track and time,
  with shuffle and repeat. Several side trips in a row return to where the first started;
  `musicman shuffle` starts a new main list and forgets the point.

## [1.84.0] - 2026-11-14

### Added

- spotifyd counts as Spotify on this computer: the MPRIS player reads the desktop app and spotifyd
  (`playerctl -a -p spotify,spotifyd`), takes whichever plays (else the one paused), and sends commands to
  it; the song watcher follows both. Line 1 of the bar file names that MPRIS player (`spotify` or
  `spotifyd`), so the polybar module's clicks reach it.

## [1.83.0] - 2026-11-14

### Added

- `just install`: workspace dependencies (`pnpm install --frozen-lockfile`), a build of HEAD
  published as `~/.local/share/musicman/current` (`scripts/publish-local.sh`), and the
  `musicman-notify` user unit written, enabled and restarted. `just install-check` exits 1 when the
  current build or the enabled unit is missing. `~/.shell`'s `deploy --with repos` runs them on each
  host; the `musicman` command stays `~/.shell`'s wrapper around `current`.

## [1.82.0] - 2026-11-09

### Fixed

- Song notifications show the album cover as their image. It was sent as the app icon, which notification servers
  such as deadd show tiny or not at all.

### Changed

- The notification title shows the rating like the status bar star, with the number: `★ 4.5  Title` from 4.5 up,
  `☆ 4.0  Title` below, and no star for an unrated song.

## [1.81.0] - 2026-11-05

### Changed

- With `sync.likedPlaylistId` set, all of musicman sees local files in Liked Songs, not only the status bar heart. Sync
  caches them, and snapshots save them. `sync --export` and the plan's `Local files` column count what is really
  there, so `--confirm` is no longer needed, a song unliked in the app is staged again, and only songs liked since are
  staged. `status` and the menu details list Liked Songs for a local file, and the menu's like button shows its real
  state for a library song without a Spotify id. When Spotify refuses the playlist, musicman warns and uses
  `/me/tracks` and the confirmed songs as before.

## [1.80.0] - 2026-11-05

### Added

- `sync.likedPlaylistId`: the playlist the player reports while playing Liked Songs. Unlike `/me/tracks` it lists local
  files, so the status bar heart follows likes and unlikes of local files within 30 seconds. It is undocumented and
  could stop working.

### Fixed

- The status bar heart shows for local files in Liked Songs, read from `sync.likedPlaylistId`, or without it from the
  songs `sync --export --confirm` recorded. Spotify's `/me/tracks` never lists them, so they had no heart.

## [1.79.1] - 2026-11-05

### Changed

- The status bar line ends with the heart and the star, after the time left. The heart is now a Nerd Font glyph the
  size of the other icons, colored by `bar.colors.heart`.

## [1.79.0] - 2026-11-05

### Added

- The notify daemon publishes a now playing line for status bars in `$XDG_RUNTIME_DIR/musicman/now-playing`: an icon
  for MPD or Spotify, a heart when the song is in Liked Songs (MPD songs too, through the file's Spotify id), one star
  for a song in the library (gray when unrated, a dim outline below 4.0, an outline at 4.0, filled at 4.5, gold at
  5.0), a pause glyph, the title and artist, and the time left. Ratings show within 5 seconds and likes within 30.
  `bar.enabled`, `bar.maxLength`, and `bar.colors` configure it.

## [1.78.2] - 2026-11-03

### Changed

- `--help` shows switches and their values in cooler, subtler colors.

## [1.78.1] - 2026-11-03

### Changed

- `--help` is in color: headings, command names, switches, and the values they take. Piped output has no color.
- Help wraps to the terminal's width, with long descriptions continuing in their own column.

### Fixed

- `<command> --help` describes a switch for that command: `analyze --help` no longer says `--refresh` fetches
  Spotify fields, and `db`, `sync`, `undo`, `check`, and the other commands sharing a switch say what it does for
  them.

## [1.78.0] - 2026-11-03

### Added

- Opening the database for a schema migration first saves a copy as `musicman-before-schema-<n>.sqlite` next to
  the backups, and does not migrate if the copy cannot be written. The copies are kept until you delete them.

### Fixed

- Two musicman processes migrating the database at the same moment no longer fail: the second skips the steps
  the first applied.

## [1.77.0] - 2026-11-03

### Added

- `shuffle.listSize` (1000): how many tracks `musicman shuffle` starts as a list before the notify daemon
  hands off to the playlist; set a few to see the handoff within minutes.
- The notify daemon continues a shuffle played on the phone with the desktop app closed: while a shuffle
  waits for its handoff and the app plays nothing, it asks the Web API what plays every 30 seconds.

## [1.76.0] - 2026-11-03

### Added

- `musicman analyze` analyses the library's own files with Essentia, through `uv`: tempo and key fill `TBPM`
  and `TKEY` where empty, and danceability and the probabilities of five moods (happy, sad, relaxed,
  aggressive, party) go to `es_<field>` tags. It skips analysed songs, so a run stopped with ctrl-c goes on
  next time; `--limit N` for a trial, `--refresh` for all, `--yes` without asking. `analyze.workers` (4) and
  `analyze.fields` configure it.

## [1.75.0] - 2026-11-03

### Added

- `musicman spotify queue` shows the track Spotify plays and the next few, on whichever device plays (Web API,
  with the `sync --login` token). `--format json` prints them for other programs, as `docs/09-contract.md`
  describes: sleeve uses it to fetch the lyrics of the next Spotify track ahead of time.

## [1.74.0] - 2026-11-03

### Added

- `keeplrc`, a beets plugin in `cli/share/beets`, keeps the timed (LRC) lyrics sleeve writes from being written
  over by beets, which writes its own, older copy of the lyrics whenever it writes a file (`modify`, `write`,
  `replaygain`, ...). Load it from the installed build: `pluginpath:
  [~/.local/share/musicman/current/cli/share/beets]` and `keeplrc` in `plugins` of the beets config. Never run
  `beet scrub` on library files, which deletes the tags before any plugin can keep them.
- Specs check that musicman's own tag writes keep `USLT` and `SYLT`.

## [1.73.0] - 2026-11-03

### Added

- `musicman sync --features` writes audio features from ReccoBeats, looked up by Spotify track id, since
  Spotify's own answer 403: tempo to `TBPM` (`bpm`), key to `TKEY` (`key`, e.g. `C#m`), and acousticness,
  danceability, energy, instrumentalness, liveness, loudness, speechiness, and valence to `rb_<field>` tags,
  after a confirmation (`--yes`: without). `features.fields` picks which; songs already fetched are skipped
  (`--refresh` fetches all again). The new tags are library tags, so filters and views can use them.

## [1.72.0] - 2026-11-03

### Added

- `sync --backup` deletes the dated folders of `.musicman-removed` older than `backup.keepRemovedDays` (180;
  0 keeps them for good).
- `pnpm download` deletes the files spotDL left in `~/.spotdl/temp` more than a day ago (the YouTube audio of
  stopped downloads).
- A pre-commit hook refuses staged `.js` files that Prettier would change (`pnpm format` fixes them).

### Fixed

- `pnpm daemon:install` wrote a versioned pnpm store path for node into the service, which a node upgrade
  removes; it takes the node on PATH outside the store (`~/.local/share/pnpm/bin/node`). Run it again.

### Changed

- The 14 files written before the Prettier reflow are formatted.

## [1.71.1] - 2026-11-03

### Fixed

- Several commits in a row left the notify daemon stopped: each publish restarted it, which tripped systemd's
  start limit. A publish now waits a few seconds and restarts the daemon only if its build is still the
  current one, clearing a failed state first.

## [1.71.0] - 2026-11-03

### Added

- `musicman db --restore` lists the database backups (automatic and named `musicman-*.sqlite`), and
  `db --restore <name>` replaces the library database with one, after saving the current database first. It
  refuses while another musicman run is going and copies with a newer schema; `--yes` (`-Q`) restores
  without asking.
- `sync --backup` keeps the backup copy an update replaces in `.musicman-replaced/<run time>/`, for the last
  `backup.keepReplaced` backup runs (2; 0 overwrites as before), so a bad tag write that reached the backup can
  be recovered.

### Changed

- `musicman undo` restores the frames of a file that did not change since the run and keeps the ones that did
  (listed as kept; `--force` restores them too). Before, one changed frame held back the whole file. The
  History tab of `musicman ui` offers Undo for such a run as well as Undo anyway.
- `db --update` follows a moved song without a MusicBrainz id by its Spotify track id, else by artist, title,
  and length when one song matches, so its undo history moves with it instead of reading as removed and added.

## [1.70.1] - 2026-11-03

### Changed

- Publishing a commit as the local build (the post-commit hook) restarts the `musicman-notify` daemon when it
  runs, so it runs the new build; `MUSICMAN_RESTART_DAEMON=0` leaves it alone. A republish of the same build
  does not restart it.

## [1.70.0] - 2026-11-03

### Added

- A `musicman shuffle` longer than the tracks it starts (at most 1000) keeps playing: the notify daemon
  queues the next track as the last listed one starts, then moves playback to the shuffle playlist at that
  track. It needs the daemon's Spotify credentials: run `pnpm daemon:install` again from a shell that has
  them, then restart the daemon.
- `musicman ui` imports the downloads: Import N downloaded runs `musicman sync --import --yes` in the
  background, its output in the page. `sync --import --yes` (`-Q`) imports without asking.
- A first N box next to Download in `musicman ui` downloads only the first N queued tracks, for a trial.

### Changed

- The notify daemon's service runs the installed build (`~/.local/share/musicman/current`), not the repo:
  run `pnpm daemon:install` again. The install writes the Spotify credentials of its shell to
  `~/.config/musicman/spotify.env` (mode 600), which the service loads.
- A download and an import never run at the same time, from the page or a terminal: the import would take a
  file still being written.

## [1.69.0] - 2026-11-03

### Changed

- An edit with a field that is not a library tag (or rating), e.g. `contxt=Study`, stops with an error naming
  the fields; before, it wrote nothing and said nothing.
- Reading tags from files reads only the tag, not the whole mp3: `stats --files` on the full library takes 34
  seconds instead of 2 minutes 19, and `view --files`, `edit`, and `db --update` read faster too.

## [1.68.0] - 2026-11-03

### Changed

- A filter with a field that is not a library tag (or rating) is an error: in `stats.filters`, `sync.playlists`,
  and `menu.buttons` musicman refuses to start until it is fixed, and on the command line the command stops
  (`search` and `player` still take such a term as text). Before, the term was ignored, so a typo matched every
  song, and a push would have added the whole library to that playlist.

### Removed

- The default `stats.filters` entry "Singles rated 4.0+" (`rating:4.0 grouping:Singles`): `grouping` is not a
  default library tag, so it only ever counted `rating:4.0`. Configs with `grouping` can add it to their own
  `stats.filters`.

### Fixed

- Reading many files from disk (`stats --files`, `view --files`) kept every mp3 in memory: 3.2 GB for the whole
  library, now 726 MB.
- `check --fix` reads only the tag of each file it plans to change, not the whole file (about 7 times faster).

## [1.67.0] - 2026-11-03

### Added

- Spotify local files (songs added with `sync --export`) are recognized while they play, in the desktop app
  or on another device: `musicman menu`, `musicman status`, and the song notifications find the library song
  by title, artist, and length. In the menu its tags and rating are written to the file, with nothing pushed;
  a local file with no library song shows as not in the library.

### Fixed

- The sync plan's `Local files` column still counted Liked Songs at 0 after `sync --export --confirm`; the
  plan now counts the confirmed songs too, the same way the export does.

## [1.66.0] - 2026-11-03

### Added

- `musicman ui` downloads the queued Spotify tracks: Download in the Spotify to local tab runs the download
  script in the background with progress and its last output lines, and Cancel stops it. The download goes
  on when the page or the server closes.
- `pnpm download` runs are archived as `download` runs (`musicman logs`), and a second download refuses to
  start while one runs, from the page or a terminal.

### Fixed

- A download stopped with ctrl-c left the track being converted cut short under its final name, which the
  next run skipped as downloaded and `sync --import` imported. Untagged downloads are now deleted after a
  stop and before every run, and the ffmpeg conversions spotDL leaves running are stopped too.

## [1.65.1] - 2026-11-03

### Changed

- Developer docs brought in line with the code: `cli/CLAUDE.md` rewritten, `docs/01-outline.md` shows the
  current layout; the root `CONTEXT.md` session notes are removed.

### Removed

- Stale tracked files: old test output, session notes (`cli/SESSION_SUMMARY.md`, `cli/CONTEXT.md`), and
  `docs/scratch.md`.

## [1.65.0] - 2026-11-02

### Fixed

- `sync --export` counted Liked Songs at 0 of its local files forever and staged them again on every run:
  the Web API never lists local files in Liked Songs. After dragging the staged songs in, `sync --export
  --confirm` (`-y`) records them as added, and later exports stage only songs liked since.

## [1.64.0] - 2026-11-02

### Added

- `musicman menu` and `musicman player` control Spotify playing on another device (a phone, a speaker) through
  the Web API when the desktop app is not running; the title names the device. The Web API is asked only when
  neither the desktop app nor MPD is playing. With the desktop app open it mirrors the other device and
  controls it as before.

## [1.63.0] - 2026-11-02

### Added

- `musicman menu` details (`i`): Enter on a line copies its value (the file path, the Spotify link, a tag's
  values) to the clipboard with `wl-copy` under Wayland, else `xclip`, and goes back to the main menu.

## [1.62.1] - 2026-11-02

### Fixed

- `sync --export` stuck on a playlist whose songs never appear in the desktop app's Local Files: `.mp3` files
  holding MPEG layer II (MP2) audio, which Spotify does not list. The export reads each file's first audio
  frames, leaves such songs out of `files/`, `stage/`, and the playlists' counts, and lists them in the output
  and the checklist (2 of the 623 songs).

## [1.62.0] - 2026-11-02

### Changed

- The database records when each song's rating last changed (`rated_at`, schema 11): `db --update` stamps it
  whenever it reads another rating than it stored, whoever wrote it (the menu, the page, `edit`, another
  tool). The duplicates repair gives the kept copy the rating set last by that time, rather than the rating of
  the copy whose file is newest, which any tag write (artwork, Spotify fields) made newer. Ratings from before
  this version have no time; between those the file time still decides.
- The database moves to schema 11 the first time this version opens it; older versions refuse it afterwards,
  so update the notify daemon along with the cli.

## [1.61.0] - 2026-11-02

### Added

- `musicman values [field ...]` lists the values of library fields with the number of songs that have each,
  most used first, from the library database (about a second, where `stats` scans every file); without
  fields it lists `menu.tagFields`. `--format json` is part of the contract for other programs
  (docs/09-contract.md): fzx's music module offers the values in its tag editor.

## [1.60.0] - 2026-11-02

### Added

- `db --excluded` (`-K`) lists the songs taken out of the library (duplicate copies whose files stay, and
  trashed ones, marked), with the reason and the copy kept instead; `db --readmit [path]` (`-G`) lets one back
  in, read into the database again, or picks several with fzf from a directory (the whole library without a
  path). Readmits are recorded, so `musicman undo` excludes them again. Until now only `musicman undo` could
  bring a song back, and only while its run was in the kept history.

## [1.59.0] - 2026-11-02

### Added

- `sync --match --recheck` also moves matches that pair a live song with a studio track, or a studio song with
  a live track, to review (they stay linked until accepted or rejected): links made before 1.56.0, when
  matching did not tell them apart. The summary says how many moved for that reason.

## [1.58.2] - 2026-11-02

### Fixed

- The `sync --export` checklist (`README.md`) is dated in the local time zone, not a day ahead in the evening.

## [1.58.1] - 2026-11-02

### Fixed

- A progress line with wide characters (a CJK song name while copying to the phone) wrapped and left its rule
  on screen: the status line is now cut by its width on screen, two columns for CJK, and emoji are no longer
  split in half.

## [1.58.0] - 2026-11-02

### Added

- `sync --export` mirrors the exported songs to the phone set in `sync.phone` (a KDE Connect device and a folder
  in its storage, `Music/musicman` by default): it mounts the phone over KDE Connect's SFTP plugin, copies the
  songs new or changed since the last copy (with a progress bar), removes the ones it copied that left the
  export, and unmounts. Files it did not copy are never touched; a failed copy stops it, and the next run goes
  on from there.

## [1.57.2] - 2026-11-02

### Changed

- The sync runbook points to the `~/.shell` spotify recipe for desktop playback of local files: the apt client
  only loads ffmpeg 4.x, and the recipe builds and links a minimal ffmpeg 4.4 for it.

## [1.57.1] - 2026-11-02

### Fixed

- `sync --export` has the short alias `-e`; `--help` listed it as `--export, undefined`.

## [1.57.0] - 2026-11-02

### Added

- `sync --export` brings the songs Spotify has no track for to their playlists as Local Files: `files/` in
  `sync.uploadDirectory` holds each once (hard links, synced to the phone, where Spotify plays them), and
  `stage/` the songs still missing from one playlist at a time, to drag into it in the desktop app. Each run
  checks the playlists' local tracks (by artist, title, and length), stages the next playlist, and writes a
  `README.md` checklist. The plan shows a `Local files` column (added of needed per playlist). The workflow is
  in `docs/06-spotify-sync-runbook.md`.

## [1.56.1] - 2026-11-02

### Changed

- The contract lets sleeve replace the plain lyrics beets writes on import with synced ones; synced lyrics already in a
  file still stay unless sleeve is told to replace them.

### Fixed

- `sync --pull` counted a song without a Spotify id once for every target it belongs in (4542 for 913 songs),
  and always told to run `sync --match` first. It now counts each song once and says what they are: not
  looked up yet, not found on Spotify, in review, or rejected; only songs never looked up still warn that the
  manifest may list songs you have. The plan's total counts each song once too.

## [1.56.0] - 2026-11-02

### Changed

- `sync --match` matches a live recording only to a live track and a studio recording only to a studio
  track, ISRC lookups included (a live file can carry its studio song's ISRC), so a live copy whose studio
  match was rejected now finds its own live track. A song is live by its `live` folder, MusicBrainz album
  type, album, or title; a track by its title or album.

### Fixed

- `check --fix` no longer lists a live or remix copy as "re-match" on every run once its match is rejected
  and it is linked to no track; a copy matched without a Spotify id tag (by its match or review row) is
  cleared too, and an excluded copy's Spotify track is taken from its match when it has no tag.

## [1.55.1] - 2026-11-02

### Added

- The contract (`docs/09-contract.md`) says who writes the lyrics in the library's tags: sleeve writes `USLT` and
  `SYLT` only, and musicman never changes them on its own, carrying both over when it rewrites a tag.

## [1.55.0] - 2026-11-02

### Added

- A contract for programs that build on musicman, starting with sleeve (synced lyrics): `paths.json` in
  `$XDG_STATE_HOME/musicman/` says where MPD, the library and its database are, rewritten by the cli and the
  notify daemon when the config changes; the database's new `spotify_track_files` view lists the library files
  for each Spotify track id. Both are described in `docs/09-contract.md`.

### Changed

- `sync` shows a progress bar while it refreshes the Spotify playlists (playlists done, ETA, and the
  tracks fetched of the one being fetched), also after `--push`.
- The database moves to schema 10 (the view) the first time this version opens it; older versions refuse it
  afterwards, so update the notify daemon along with the cli.

## [1.54.0] - 2026-11-02

### Added

- `check --pick` (`-k`) goes through the duplicate groups no rule decides one at a time in fzf, with
  each copy's length, size, audio CRC, rating, and title; the copy picked is kept right away, `skip`
  leaves a group for later, `stop` ends.
- The Duplicates tab of `musicman ui` lists only the groups to pick on request, shows each copy's size,
  audio CRC, and rating, and moves on to the next group after a repair.

### Changed

- `check` lists every finding and every planned change; its `--all` switch is gone (`sort --all` stays).
- `check --fix` repairs every duplicate group the rules decide after one confirmation, without fzf; the
  groups that need a pick are left for `check --pick` or the page.
- Identical copies that tie are decided by the file name closest to the ID3 title, then to the Spotify
  artist and title; the others go to the trash from a Singles folder, or leave the library elsewhere.

## [1.53.0] - 2026-11-02

### Changed

- `check --fix` deletes fewer duplicate files. Only a single in a `Singles` or `_Singles` folder whose
  album copy (under `Artists`) is kept, and a numbered copy with the same audio, go to the trash. Other
  copies (compilations, EPs, `single` releases, copies not picked) leave the library and the Spotify
  playlists, but their files stay: they are listed as excluded, so `db --update`, the commands reading
  the library, and the drift check skip them, and `sync --push` removes their Spotify tracks. Numbered
  copies with other audio are picked instead of trashed. `musicman undo` lets excluded songs back in.

## [1.52.0] - 2026-11-02

### Added

- `check --fix` repairs duplicates: an album copy is kept over EPs, singles, and compilations, a Rated
  copy over `Unrated/` imports, and a file over its numbered copies (`Song.1.mp3`); a live or remix
  copy, or one with a version in its title, keeps its file and has its wrong Spotify match cleared. The
  kept copy gets the removed copies' context, picks, and mood values and the newer rating. Copies no rule
  decides are picked in fzf, and the plan is confirmed in fzf. Removed copies leave beets and go to
  `<db.backupDirectory>/trash/`; `musicman undo` moves them back and imports them into beets again.
- `musicman ui` has a Duplicates tab: every copy to play, the copy to keep picked in the page, and
  repairs of one group or every decided group, undone from the History tab.

### Changed

- `check --fix` names the checks it found problems in that have no automatic repair.
- `musicman undo` lists and undoes moved files (`N moved` in `undo --list`).

## [1.51.0] - 2026-11-02

### Changed

- `sync` treats a Spotify track with the same ISRC as a library song (the single and the album
  release of one recording) as that song: `sync --pull` no longer lists it for download, its
  playlists reach the song's tags as changes made on Spotify, and `--push` does not add the
  library's release next to it. The first sync after upgrading fetches every playlist again to
  cache the ISRCs.

## [1.50.2] - 2026-11-02

### Changed

- The status line of long commands (progress bars) has a dim rule above it, so it stands apart from
  the log lines scrolling above it.

## [1.50.1] - 2026-11-02

### Changed

- `sync --match` (and `--recheck`) match and refresh every song in the library, also songs outside
  `sync.scope` (1.50.0 still left those out); `sync.scope` only decides what is pushed and pulled.

## [1.50.0] - 2026-11-02

### Added

- `check` has an `artwork` check: songs without an embedded cover, and whether Spotify has their album
  image. `check --fix` downloads the Spotify album cover (once per album) and embeds it as the front
  cover in the same tag write as the other repairs, so `musicman undo` removes it again.
- `sync --match --recheck` also looks matches on a compilation or various artists release up again: the
  same recording on the song's own album (by name), else an album, else a single, replaces the match;
  a better release that is only probable is reported as an album version to check.
- `sync.importLyrics: false` leaves the beets lyrics plugin (most of an import's time) out of
  `sync --import`, through a copy of the beets config with `lyrics.auto` off, and says how to fetch the
  lyrics afterwards.
- `sync --import` finishes an interrupted import first: downloads beets moved before it was stopped are
  added to the database, marked imported in the manifest (so `pnpm download` does not fetch them again),
  and their undo history is pointed at the library. Imports from before 1.49.1 are fixed the same way.

### Changed

- `sync --match` matches and refreshes every song in `sync.scope`, not only songs that belong in Liked
  Songs or a mapped playlist, so unrated imports get their Spotify fields refreshed too.
- Matching prefers the original release: among Spotify tracks that are the same recording, the song's
  own album, then an album, a single, a compilation, and a various artists release; ISRC lookups
  consider 10 results instead of 5.
- Singles get the `sp_` album fields (album artist, label, track and disc numbers, cover, ...) like songs
  in albums; only the standard album tags they fall back to stay limited to album folders
  (`fallbackScope: album`), so singles stay singles for beets and MPD.

- `sync --import` shows progress bars for tagging, the beets import (counted by the downloads beets
  has moved out of the download folder, with an ETA; elapsed time only when beets copies), and the
  database update. A real import writes the per-file TAG lines to the run log only; a dry run still
  lists them.
- `sync --import` removes the Spotify popularity spotDL writes to POPM (the rating frame, without an
  email) on purpose, unless a rating playlist sets the rating, and counts it in the summary (`popm`).
  The popularity stays in `sp_popularity`.

### Fixed

- The `sync --import` beets progress bar never showed (the beets `import.move` setting was not read),
  only the elapsed time.

## [1.49.1] - 2026-11-01

### Fixed

- `musicman undo` finds files that moved after a run instead of reporting them missing: when
  `db --update` (also run by `sort`) recognizes a moved song by its MusicBrainz track id, the run
  history follows it to the new path, and `sync --import` points the tags it wrote to each download at
  the file beets moved into the library (found by its Spotify track id). Songs without a MusicBrainz id
  are not followed yet.

## [1.49.0] - 2026-11-01

### Changed

- `check` and `check --fix` show a progress bar with rate and ETA while reading tags, planning repairs,
  and writing, instead of plain counters, and color the report and the repair plan: check names, `ok`
  and problem counts, change kinds (rename, remove, move, rewritten values), what is left for you, and
  muted paths. Output stays plain without a terminal and with `--format=json`.

## [1.48.0] - 2026-11-02

### Added

- `musicman ui` History tab: the page's accepts, rejects, and undos with what undoing each puts back,
  and Undo (Undo anyway when something changed since).
- `musicman ui` Spotify to local list: whether each track is in the download manifest (queued,
  downloaded, imported), Add to downloads for one track or every one not queued, and Refresh playlists
  to fetch the Spotify playlists again as `sync` does first.

### Changed

- Accepting and rejecting in review (`sync --review`, `musicman ui`) records the Spotify match rows it
  changes, and `musicman undo` puts them back (`MATCH` lines; `--force` for rows changed since), so an
  undone accept waits for review again instead of staying in Accepted. A reject that changed no tags can
  now be undone too. Database migration 6 adds the `match_changes` table.
- `sync --pull` writes the download manifest whole through a temporary file, so `pnpm download` never
  reads half of one.

- `musicman ui` keeps the transfer lists (Spotify to local, Local to Spotify) until the database
  changes, so going back to them no longer reads the whole library again; their Reload button
  computes them again.

## [1.47.0] - 2026-11-01

### Added

- `musicman ui`: Play here plays the full Spotify track in the page with the Spotify Web Playback SDK
  (Premium), loaded on first use and shown in Spotify Connect as "musicman ui" while the page is open.
  `musicman sync --login` asks for the permissions it needs (`streaming`, `user-read-email`,
  `user-read-private`), so a login from before needs to be repeated.
- `musicman ui`: `s` plays the Spotify version of the selected song (the candidate, the linked or only
  rejected track, or the previewed or first search result) in the page, or in the desktop app when the
  page cannot play it, and pauses or resumes it when pressed again. The local file and Spotify in the
  page pause each other.

## [1.46.0] - 2026-11-01

### Added

- `musicman ui`: a Not found tab with the songs `sync --match` found no candidate for, and a Spotify
  search in the panel of every song (run on its own on Not found once the selection stops): the query
  of `sync --match` or your own words, each result with its similarity, a preview, and Accept, which
  links the song to it as accepting a review candidate does. Tracks rejected for the song are marked.

## [1.45.0] - 2026-11-01

### Added

- `musicman ui`: column headers sort the lists, ascending, descending, then back to the default order
  (Similar least similar first, Length by the difference of the two lengths).
- `musicman ui`: keyboard review: `j`/`k` or the arrows move, space plays the local file, `a` accepts and
  `r` rejects and then selects the next song, `/` filters, Esc closes the song.
- `musicman ui`: a Reload button on each list, and every 15 seconds the page checks whether the lists
  changed since they were loaded (a `sync` in a terminal) and marks them.
- `musicman ui`: a banner while another musicman run is going on (`sync --match`, `--pull`, an import),
  and a question before each accept or reject while it runs.

### Changed

- `musicman ui`: the tabs are a tablist (arrow keys, Home, End), and screen readers hear which song is
  selected.
- Run reports record the pid of the run, so a run that crashed no longer counts as going on.

### Fixed

- `pnpm download`: one track spotDL cannot look up failed its whole batch; the tracks of a failed batch are
  now tried one by one, and the tracks still missing are listed with their URLs at the end.

## [1.44.0] - 2026-11-01

### Added

- `edit` and the menu file a song in `Unrated` away with beets as soon as a change gives it a rating and a
  grouping (or the grouping hint of a download), and show where it went; the menu reads the song, and
  pushes it to Spotify, from its new path.
- `musicman sort` lists the songs still waiting in `Unrated` with what each needs and its grouping hint
  (the first 10, `--all` for every one).

## [1.43.0] - 2026-11-01

### Added

- `musicman sort` moves a rated song without a grouping when it has the grouping hint `sync --import`
  left: it writes the hint to TIT1 (recorded for `musicman undo`) and beets moves the song.
- `pnpm download --limit N` downloads only the first N pending manifest tracks, e.g. for a trial run.

### Fixed

- `pnpm download` saved files to `musicman/download` in the music directory instead of
  `.musicman/download`: spotDL drops the leading dot of every directory in its output template, so it now
  runs inside the download directory with a file name template.

### Changed

- `sync --import` has beets import downloads as is (`import -s -q -A`) instead of autotagging them: the
  tags already describe the manifest's exact Spotify track, while beets' matches picked other releases of
  a song and wrote Spotify ids into the MusicBrainz fields. It is also much faster.
- The `sync --import` summary is aligned and colored like the backup summary, and also counts grouping
  hints, ratings, and playlist tags given, the database changes, and the manifest tracks left to import.
- `sync --import` keeps the grouping of a download's Spotify playlist in `TXXX.playlist_grouping` instead
  of TIT1, so beets files every download under `Unrated/_Singles` until it is rated, rather than putting
  unrated songs with a grouping straight into `Rated/`.

## [1.42.0] - 2026-11-01

### Changed

- `sync --push` no longer adds a track to a rating or grouping playlist when the files linked to it
  disagree on which one it belongs in (e.g. one copy rated 4.0, another 4.5): it goes in none of those
  playlists and stays where it already is until the copies agree. The plan's new `Conflict` column and a
  warning count them (`check --only=exclusive` lists them). The menu's immediate push does the same and
  says so in a notification.

## [1.41.1] - 2026-11-01

### Fixed

- Tag writes (`edit`, the menu, `check --fix`, sync) no longer drop the second of two frames node-id3
  holds once, e.g. a comment next to an `iTunNORM` COMM frame: the dropped frames are copied back and the
  frame node-id3 reads stays the one it reads. `check` reports such frames where a rewrite cannot keep
  them (tags other than plain ID3v2.3).
- `check --fix` shows long and multi line values (lyrics, album notes) on one line, cut to 80 characters.
- `musicman check` names the same spelling `check --fix` renames to (a configured tag id or a `check.names`
  entry first); it suggested the most used one even when the fix picked another.
- `check --fix` removes a multi value field left with no items (written as `''` or `,`); `check` reported
  it on every run and the fix never changed it.
- A custom field in the config that is only spelled differently (e.g. `TXXX.replaygain_track_gain` to
  `TXXX.REPLAYGAIN_TRACK_GAIN`, same single or multi value) updates its stored definition instead of
  stopping every command with "Custom field definitions changed".

## [1.41.0] - 2026-11-01

### Added

- `musicman check --fix` repairs what the checks find, after showing every change and asking once: renames
  custom field spellings to one (a configured tag id or a `check.names` entry, else the most used), removes
  custom fields with the same text as the standard frame they duplicate (or moves them into an empty one),
  removes leftover `spotify_track_id` frames, writes multi value fields without empty, padded, or repeated
  items and in their most used casing, and updates the database for drifted files. Each file is rewritten
  once; the run is archived so `musicman undo` restores the tags. `--dry-run` only shows the changes, and
  what needs a decision (two spellings with different values, a differing standard frame, a custom grouping)
  is listed and left alone.
- `check` reports `rare` values: context, mood, and picks values at most `check.rareCount` (3) songs use,
  with a common value one edit away (two from eight letters) as a suggestion.
- `check` reports `exclusive` problems: songs and Spotify tracks in more than one rating or grouping
  playlist (the `sync.playlists` filtering one single value field), saying which playlist the tags call
  for, or which copies of the song disagree.

## [1.40.3] - 2026-11-01

### Changed

- Development tooling only, nothing changes for users: tests run on mocha 12, chai 6, sinon 22, and
  sinon-chai 4, with coverage from c8 instead of nyc; the mocha config is down to the settings used, with no
  retries and a 20 s timeout. One Prettier config at the root formats every package. Commit messages are
  checked against conventional commits by a `commit-msg` hook. The private workspace packages no longer
  carry their own version, and the unused `todos` script is gone.

## [1.40.2] - 2026-11-01

### Removed

- The `server.port` and `websocket.port` options of the removed placeholders; a config that still sets
  them gets an unknown option warning.

### Added

- README section for `musicman ui`.

## [1.40.1] - 2026-11-01

### Fixed

- `musicman ui` only answers its own page. Before, a web page open in the browser could accept or reject
  matches with a plain text POST to 127.0.0.1:6660, and a DNS rebinding site could read the lists and
  stream library files. Requests must now name 127.0.0.1 or localhost at the server's port as their Host,
  and requests that change something must be JSON from the page's own origin.
- The zsh completion test waits for each completion to finish before typing the next line; it failed
  most runs when the keys were typed ahead.

### Removed

- The unused `server/` and `client/` placeholders (a 2019 Express server and React app that no longer
  started). `musicman ui` serves the page from the cli.

## [1.40.0] - 2026-11-01

### Added

- `musicman ui` serves a management page on `127.0.0.1` (`ui.port`, 6660) until ctrl-c. It lists the
  Spotify matches waiting for review, those accepted in review, and the tracks rejected for a song; picking
  one shows the local file and the Spotify track side by side with their differences marked, plays the
  file in the page and the track in Spotify's embedded player (full tracks when the browser is logged in
  to Spotify, else previews) or the desktop app, and accepts or rejects. Accepted matches can be rejected
  and rejected tracks accepted after all. Each action is an archived `ui` run whose tag changes
  `musicman undo` restores, like `sync --review`. It also lists, as of the last sync, the tracks in mapped Spotify playlists missing from the
  library and the songs that belong on Spotify but have no Spotify id.
- Rejecting a match keeps the candidate's title, artists, album, and length, so the rejected list can
  show it after the song is looked up again; older rejections are looked up on Spotify once.

### Changed

- Accepting a track takes it off the song's rejected tracks.

## [1.39.0] - 2026-11-01

### Added

- zsh completion of tag values after `field:` and `field=` (one more after each comma, and after `+` or
  `-` in an assignment), rating steps after `rating:`, run ids for `undo` and `logs`, `liked` and the
  cached Spotify playlist names for `shuffle`, and `shuffle on|off|toggle` and `repeat
  off|playlist|track|next` for `spotify`. Values and playlist names are read from the library database
  with the `sqlite3` command when Tab is pressed (no node startup); without `sqlite3` only the field names
  complete.

### Fixed

- Unquoted `~field:` exclusions complete in zsh. The script also completes the `-tilde-` context: field
  names and values for `musicman`, the usual home directories for every other command.

Generate the script again (`musicman completion zsh > ~/.zsh/completions/_musicman`) to get these.

## [1.38.0] - 2026-11-01

### Added

- `musicman status` names the source of a `musicman shuffle` as where the song plays from (`shuffle
  "Liked Songs"`), both while the shuffled tracks play as a list without a Spotify context and when the
  shuffle playlist itself plays. `shuffle` keeps the shuffled track ids in the database for this.

## [1.37.1] - 2026-11-01

### Changed

- Include and exclude filters (`field:value`, `~field:value`) share one matcher; what they match is
  unchanged.

## [1.37.0] - 2026-11-01

### Changed

- Spotify album metadata only goes to songs organized in albums. `sync --match` tells albums from
  singles by the beets path rule the song's folder matches (an album rule has `$album`). Singles no longer
  get album artist, track and disc numbers, total tracks, label, UPC, copyright, album popularity, album
  image, or album genres, and lose those frames on their next field refresh (`sync --match --refresh` for
  all of them now). Every song keeps `sp_album`, `sp_album_id`, `sp_album_type`, and the release date
  with its year fallback, but singles no longer get the `album` tag filled from Spotify. Downloads
  tagged by `sync --import` count as singles until beets sorts them into an album folder.
- `spotify.fields` entries take `scope: album` (field only on songs in albums) and `fallbackScope: album`
  (field on every song, fallback only on songs in albums).
- `sync --match` shows album fields it removed (`-N removed`, and the names with `--verbose`).

## [1.36.0] - 2026-11-01

### Added

- `musicman check [target]` reports library problems without changing anything: database drift,
  unreadable files, frames a tag rewrite would lose, custom field names that differ only by case or
  punctuation, custom fields duplicating standard frames, leftover `spotify_track_id` frames, multi value
  formatting and case variants, ratings off the half step scale, garbled text, and duplicate songs (by
  Spotify id, MusicBrainz id, or artist, title, and length). `--only` picks checks, `--all` lists every
  finding, `--format=json` prints them for scripts; it exits 1 when something is found.

## [1.35.0] - 2026-11-01

### Added

- `musicman player` controls whichever of MPD and the Spotify desktop app is active, or the one named
  first: play, pause, stop, skip, seek (relative or to a position), volume (relative or a percent),
  shuffle, repeat, the upcoming queue, and playing or queueing `search` results (`player play
  context:Study`), on Spotify by the songs' Spotify ids.
- Song change notifications for the Spotify desktop app as well as MPD (`musicman-notify`): the rating as
  stars, the title, artist and album, the song's tags colored per field, and the cover; Spotify songs
  without a library match say so. Each notification replaces the last one.

### Changed

- Notifications fire only when a new track starts, not on pause or seek, and the daemon reconnects when
  MPD restarts instead of exiting. `daemon.icon` (the cover) is on by default, and `daemon.fields`
  defaults to context, mood, and picks.

## [1.34.0] - 2026-11-01

### Added

- `musicman menu` has a details screen (`i`): the file (path, size, modified) and every tag with a value,
  or the Spotify track for songs not in the library, with its Spotify link and the playlists it is in.
- A tags submenu (`e`) lists every picks, context, and mood value used on at least `menu.tagMinSongs` songs
  (5), the song's own values, and `menu.extraTags` for new ones; `menu.tagFields` picks the fields.
  Pressing a tag adds or removes it and keeps the submenu open. Typing filters the submenus.

### Changed

- The menu's tag buttons moved from the main screen to the tags submenu: `menu.buttons` are pinned first
  there and pressed with Alt and their key (`Alt+a`). The song's tags still show in the info box, as
  colored chips.
- The grouping button is captioned `genre` (the song's grouping when it has one).
- The menu opens with `next` selected, so Enter right away skips the song.
- Seek buttons move 30 seconds instead of 10.
- The menu always controls the player that plays (Spotify when both do); the `Tab` switch is gone.
- New look: wider panel, larger cover, a progress bar, colored stars and icons, buttons in two rows of
  nine, and the selected button framed instead of filled.

## [1.33.0] - 2026-11-01

### Added

- `musicman menu` has a grouping button (`g`): a second menu of the groupings used in the library sets
  the song's grouping, or moves a Spotify song not in the library between grouping playlists.
- The menu follows the song: when another track starts while it is open, it opens again with the new one.
- The menu's shuffle (`u`) and repeat (`r`) buttons work for MPD (random, repeat, single).

### Changed

- The menu's reshuffle button (`o`) shuffles the Spotify playlist or Liked Songs that is playing, and only
  falls back to the last `musicman shuffle` source for albums, artists, and track lists.

### Fixed

- The menu's like button shows whether Spotify has the track in Liked Songs now, not as of the last sync,
  so liking a song already liked in the app no longer records an add that undo would remove.

## [1.32.1] - 2026-11-01

### Changed

- A copy of `.musicmanrc.yml` in the repository root is ignored by git; the user config is
  `~/.musicmanrc.yml`.

## [1.32.0] - 2026-11-01

### Added

- `musicman status`: the now playing screen for MPD or Spotify, with the player's volume, shuffle, and
  repeat, a progress bar, the song's rating, grouping, and multi value fields, the Spotify playlists that
  hold it, where it plays from (MPD queue position, or the Spotify playlist, album, or artist), and its
  file. `--watch` (`-W`) redraws it every second until `q`; `--format json` prints it as data;
  `status.icons: false` drops the Nerd Font icons.

### Changed

- `musicman` without arguments shows `musicman status` while MPD or Spotify plays or is paused, including
  Spotify songs, instead of the tag list of the MPD song; with nothing playing it still views the current
  directory. `musicman view` still lists the playing MPD song's tags.
- Commands that never act on the playing song (`sync`, `sort`, `logs`, `undo`, `search`, `menu`,
  `shuffle`, `spotify`, `status`) no longer wait for MPD to report it, up to 2 seconds when MPD is down.

## [1.31.0] - 2026-11-01

### Added

- `musicman shuffle` plays a Spotify source in a uniformly random order: Liked Songs (`liked`), one of your
  playlists by name, a playlist URL, or library filters (`rating:4.5 grouping:Dubstep`). It writes the
  tracks in random order to your own playlist `musicman shuffle` (`shuffle.playlist`, created on first
  use, rewritten each run) and plays the first tracks of that order (up to 1000) with Spotify's shuffle
  off on the active device, so Spotify's artist spreading and reused queue orders no longer apply. Your
  playlists are never reordered. Without a source it shuffles the last one again; `--dry-run` only counts
  the tracks. Playback needs Premium; `sync --login` now also asks for the playback scopes.
- `musicman spotify` shows Spotify's shuffle and repeat, and sets them: `shuffle on|off|toggle`,
  `repeat off|playlist|track|next`.
- `musicman menu` has shuffle (`u`), repeat (`r`), and reshuffle (`o`, the last `musicman shuffle`
  source) buttons for Spotify, drawn disabled for MPD.
- A README with an overview, links to the docs, and why Spotify's shuffle repeats itself.

### Fixed

- Spotify API calls that succeed with a plain text body (player commands) no longer fail with a JSON
  parse error.

## [1.30.0] - 2026-10-31

### Added

- `stats` counts the songs matching each `stats.filters` entry (name and filter, in the view/search filter syntax)
  in a Filters section, with the share of the scanned files; also in `--format` output. The defaults count songs
  rated 4.0+, 4.5+, 5.0, and singles rated 4.0+ (`grouping:Singles`), replacing a `type:singles` filter on a
  tag that does not exist. Each entry needs a name and a filter.

### Changed

- The table view option `views.table.seperators` is now spelled `views.table.separators`; a config that still
  uses the old key fails validation with a message naming the new one.
- Confirmation prompts (`edit` on several files, `sync`, `sort`, `undo`) use `@inquirer/confirm`; the answer
  still defaults to no, and Ctrl+C or a closed input now answers no instead of erroring.

### Removed

- The unused `library.tagId` option; musicman always reads and writes ID3v2.3 frames. A config that still sets
  it gets an unknown option warning.

### Fixed

- MPD replies keep values that contain a colon: for a song at `Artist/Live: 1999/...` or titled `Intro: Part 1`
  the value was cut at the second colon, so commands run on the playing song and the notify daemon read the
  wrong file.

## [1.29.0] - 2026-10-28

### Added

- `musicman menu` opens a rofi menu for the song playing in MPD or Spotify (`docs/07-menu.md`), bound to
  `$mod+Shift+m` in i3: prev, play/pause, next, seek and volume with the same layout for both players, the
  source shown in the title and accent color, and the cover beside the song's details. `Tab` switches player.
- Menu buttons from `menu.buttons` (e.g. `context:Study`, `picks:Hot`) and `menu.ratings` (4, 4.5, 5) tag or
  rate the playing song: MPD songs locally, Spotify songs in the library locally and pushed to Spotify right
  away, other Spotify songs by adding them to the matching `sync.playlists` entry. Like and ignore buttons
  for Spotify songs not in the library. Each press is its own run, so `musicman undo` takes back one.
- `sync.ignorePlaylist`: tracks in this Spotify playlist are never listed to pull or download, and never
  matched to a song.
- A Spotify song pulled from a rating playlist (`rating:4.5-4.5`) gets that rating on `sync --import`.

## [1.28.1] - 2026-10-28

### Fixed

- Rating filters compare ratings as numbers, so `rating:4-4` and `rating:3.5-4` include songs rated 4.0;
  before, a whole-number upper bound left them out.

## [1.28.0] - 2026-10-27

### Added

- `musicman completion zsh` prints a zsh completion script: commands, each command's switches and aliases,
  `--format` values, field names for `field:value`, `~field:value`, `field=value`, and `-i`/`-x` lists,
  paths, and `latest` for `undo` and `logs`. Field names are those of `library.tags` when the script is
  generated. Install it as `_musicman` in a directory on `$fpath`, or `source <(musicman completion zsh)`.
  Completion needs `musicman` to be a function or an executable, not an alias.

## [1.27.1] - 2026-10-27

### Fixed

- `--include=<fields>`, `--exclude=<fields>` and `--write=<name>` work like `-i`, `-x` and `-w`; before, the
  `=` form was not read as a switch. `--help` shows their value.

## [1.27.0] - 2026-10-27

### Added

- `sync --backup` shows progress while it lists the library and the backup and while it compares them, and
  measures the copy progress in MB, so its rate and ETA follow the bytes copied.

### Fixed

- A Spotify match whose title has another number (`17 Ghosts II` and `16 Ghosts II`) costs 10 points per
  differing number, so it falls below an auto-accept threshold of 95; years such as "Remastered 2009" and
  leading zeros do not count.

## [1.26.1] - 2026-10-27

### Changed

- The `sync --backup` summary is a table: per action (copy, update, rename, hold, move) its count, size, and
  what it means, counts right aligned, zeros dimmed, and the actions with files in their list color. The file
  lists show each file's size.

## [1.26.0] - 2026-10-27

### Added

- `sync --push` shows progress bars while it saves the Spotify snapshot and while it adds and removes tracks,
  then a table of tracks added and removed per playlist with a total. `--verbose` also lists every song added
  or removed.

### Fixed

- The sync plan table header is no longer shifted right of its columns: the log badge now goes on a
  "Sync plan" title line above the table.

## [1.25.1] - 2026-10-27

### Fixed

- `sync --backup` to a case-insensitive share (SMB) no longer moves files aside when a library folder or file
  differs from its backup copy only in capitalization (`lil kiiwi (Deluxe)` and `(deluxe)`): the backup copy is
  renamed to the library's capitalization instead. Before, each run copied those files into the existing folder
  and then moved them into `.musicman-removed`, so they went missing from the backup every other run.
- The warning about copies that did not keep their modified time no longer names a file that changed while
  it was being copied, such as `musicman.log` written by the backup run itself.

## [1.25.0] - 2026-10-26

### Changed

- `sync --match` lists the matches at least `sync.autoAcceptPercent` similar, new ones and ones waiting in
  review from earlier runs, and accepts them after asking: all of them, or all but the ones you pick to leave
  out with fzf, which stay in review. They are no longer accepted without being shown.
- The `sync --match` summary is aligned: counts right aligned with notes after them, zeros dimmed, and the
  counts waiting on a decision (to auto-accept, to review) highlighted. Recently checked songs are split into
  waiting for review and not found.

## [1.24.4] - 2026-10-26

### Fixed

- `sync --backup` to an SMB (CIFS) share no longer copies the whole library on every run: the share
  replaced the modification time set on each copy when it closed the file, so every file looked changed
  the next time. The time is now set after the copy is renamed into place, and a warning names the copies
  whose time still did not stay. The first backup after this copies everything once more.

## [1.24.3] - 2026-10-26

### Changed

- The sync plan table keeps each count clearly under its own header (right aligned, wider gutter), dims
  zeros, and puts the counts the command acts on in bold: Add for `--push` (and Prune with `--prune`),
  +Spotify, -Spotify and Pull for `--pull`, in the table and the totals line.

## [1.24.2] - 2026-10-26

### Fixed

- Adding or removing a value of a multi value field (`musicman edit picks=+Hot`, `sync --pull`) no longer
  wipes the field: the whole value was written as `undefined`.
- A song with several files linked to one Spotify track (an album and a compilation copy, a repeated
  download) no longer shows that track as to prune when only one copy has the playlist's tag, and
  `sync --pull` tags every copy.

## [1.24.1] - 2026-10-24

### Changed

- CHANGELOG.md follows Keep a Changelog: entries are written by hand under `[Unreleased]`, and `pnpm release`
  moves them into the new version's section. Older versions were converted, and the tags that had no section
  now have one.
- `pnpm release` uses `commit-and-tag-version` instead of the deprecated `standard-version`, and stops before
  bumping the version when `[Unreleased]` has no entries.

## [1.24.0] - 2026-10-24

### Added

- Record tag and Spotify changes of each run and undo them with musicman undo

## [1.23.1] - 2026-10-24

### Fixed

- Score songs from live albums below studio Spotify matches

## [1.23.0] - 2026-10-24

### Added

- Score Spotify match similarity, auto-accept close matches, and play both versions in review

## [1.22.1] - 2026-10-22

### Fixed

- Retry Spotify token requests and show review picks in aligned columns

## [1.22.0] - 2026-10-22

### Added

- Recheck existing Spotify matches and accept or reject them in review

## [1.21.3] - 2026-10-21

### Fixed

- Send Spotify matches of another mix, edit, or version to review

## [1.21.2] - 2026-10-21

### Fixed

- Reject words sync and sort do not take instead of ignoring them

## [1.21.1] - 2026-10-21

### Fixed

- Reject a first word that is not a command instead of viewing the library

## [1.21.0] - 2026-10-21

### Added

- Publish a local build of every commit for the musicman alias

## [1.20.0] - 2026-10-21

### Added

- View and playlist use the whole library when no directory is given

## [1.19.0] - 2026-10-21

### Added

- Limit sync to songs matching sync.scope and add sync --backup --force

## [1.18.0] - 2026-10-21

### Added

- Add sync --backup and save Spotify lists before every push
- Back up the database automatically once a week

### Fixed

- Keep ID3 frames node-id3 cannot read when writing tags
- Write tags to files with an empty UFID frame and cap search query length

## [1.17.0] - 2026-10-21

### Added

- Sync playlist changes made on Spotify back into tags

## [1.16.0] - 2026-10-21

### Added

- Add the spotDL download script and sync --import
- Cache sync --match lookups in dry runs and save results per chunk
- Color the sync --match and db --update status lines
- Scan the whole library recursively with stats when no target is given
- Stop sync --match at long Spotify rate limits and add --verbose

### Fixed

- Archive runs stopped by a closed terminal as interrupted
- Pace the Spotify playlist refresh and push requests like the lookups

## [1.15.0] - 2026-10-21

### Added

- Add --format (oneline, csv, json, html) and --fzf to list output
- Add logs command to view archived runs
- Archive runs that change something and keep progress as a footer
- Write Spotify fields as sp_ tags with verbose sync --match output

## [1.14.0] - 2026-10-20

### Added

- Add --help and --version
- Add sort command to move rated songs out of Unrated with beets
- Show colored level badges on terminal log lines
- Write a download manifest with sync --pull

### Fixed

- Report no matches in edit before building the confirmation prompt

## [1.13.0] - 2026-10-20

### Changed

- **Breaking:** Numeric output.verbosity and logger.file.level values are no longer accepted; use a level name.

### Fixed

- Use log level names for output.verbosity and logger.file.level
- Use process.stdout.columns instead of term-size
- Write playlist paths relative to the MPD music directory

## [1.12.0] - 2026-10-20

### Added

- Add sync config, Spotify tables, and beets Spotify id reader
- Find Spotify track ids for songs with sync --match
- Push Liked Songs and playlist changes with sync --push
- Refresh the Spotify playlist cache and report the sync plan

### Fixed

- Keep a successful Spotify login when the user lookup fails

## [1.11.0] - 2026-10-20

### Added

- Add Spotify login and API client for sync

## [1.10.0] - 2026-10-20

### Added

- Write log messages to a log file

### Fixed

- Match songs without a multi value field for empty filters

## [1.9.0] - 2026-10-20

### Added

- Add search command with --add and --play
- Back up the library database before writes and with db --backup

### Fixed

- Escape backslashes in MPD arguments and add command lists

## [1.8.0] - 2026-10-20

### Added

- Read stats, view, and edit metadata from the library database

### Fixed

- Stop truncating piped output on large results

## [1.7.0] - 2026-10-20

### Added

- Add database config with defaults in the mpd base directory
- Add sqlite library database with db and db --update commands

### Fixed

- Parse playlist write switch and long form switches
- Reject when reading duration or size fails in full metadata reads

## [1.6.1] - 2026-10-20

### Fixed

- Write file reading progress to stderr only in a terminal

## [1.6.0] - 2026-10-20

### Added

- Add populated tag counts to stats command

### Fixed

- Continue without current song when MPD is not running
- Map year to ID3v2.3 TYER frame
- Render stats for configured multi fields instead of fixed indexes

## [1.5.0] - 2026-10-20

### Fixed

- Run notify daemon as systemd user service instead of forever

## [1.4.1] - 2026-10-20

### Fixed

- Render output columns with cli-table3 instead of columnify fork

## [1.4.0] - 2026-10-20

### Added

- Configure views per output format
- Read and write metadata using library.tags

### Changed

- **Breaking:** Tags no longer controls which metadata is read or written, only tags listed in library.tags are. library.tags only supports text (T***) and custom (TXXX.*) frames.
- **Breaking:** Output.table, output.vertical, and tags[].tableOrder are no longer supported; use views.table and views.list instead.

## [1.3.0] - 2026-10-20

### Added

- Add comprehensive configuration management system
- Add comprehensive configuration validation and library management

### Fixed

- Resolve all failing unit tests

## [1.2.0] - 2025-07-27

### Changed

- Consistent ID3 tag names in tags.json

## [1.1.1] - 2025-07-27

Maintenance release with no user-facing changes.

## [1.1.0] - 2025-01-27

### Added

- Development guidelines (CLAUDE.md) and a changelog policy in the project outline

### Changed

- Updated CLI and root dependencies to their latest patch and minor versions

### Fixed

- Address security vulnerabilities by updating outdated dependencies

## [1.0.24] - 2025-07-25

### Added

- Duration and file size in full metadata
- Formatted stats output

### Fixed

- Current playing song as the default target

## [1.0.23] - 2021-10-23

### Fixed

- Paths with glob special characters

## [1.0.22] - 2021-09-28

### Changed

- Quieter output

## [1.0.21] - 2021-08-01

Maintenance release with no user-facing changes.

## [1.0.20] - 2021-03-28

### Added

- Logging in playlist stats

### Fixed

- Buffer overflow when iterating large playlists

## [1.0.19] - 2020-05-09

Maintenance release with no user-facing changes.

## [1.0.18] - 2020-05-09

Maintenance release with no user-facing changes.

## [1.0.17] - 2020-04-13

### Changed

- Notification daemon updates

## [1.0.16] - 2020-02-17

### Added

- Confirmation before editing more than one file
- YAML config files

## [1.0.15] - 2020-02-15

Maintenance release with no user-facing changes.

## [1.0.14] - 2020-02-10

### Added

- Notification daemon for song changes
- Client player layout (mock data)

## [1.0.13] - 2020-02-09

Maintenance release with no user-facing changes.

## [1.0.12] - 2020-02-09

### Added

- First version of the stats command

## [1.0.11] - 2020-02-01

Maintenance release with no user-facing changes.

## [1.0.10] - 2020-01-27

### Changed

- Clearer output of the differences an edit makes

## [1.0.9] - 2020-01-27

Maintenance release with no user-facing changes.

## [1.0.8] - 2020-01-27

Maintenance release with no user-facing changes.

## [1.0.7] - 2020-01-27

### Added

- Aggregate assignment to multi value fields
- Better vertical output

### Fixed

- Uninitialized multi value fields no longer show undefined values

## [1.0.6] - 2020-01-24

Maintenance release with no user-facing changes.

## [1.0.5] - 2020-01-23

Maintenance release with no user-facing changes.

## [1.0.4] - 2020-01-23

### Added

- CLI field assignment operator for editing tags

### Changed

- CLI parser rewritten, with tests for the parser and the view, edit, and playlist commands

## [1.0.3] - 2019-11-11

### Added

- MPD integration in the server, with MPD events pushed to the client over websockets

## [1.0.2] - 2019-11-10

### Added

- Material UI in the client

## [1.0.1] - 2019-11-09

### Added

- Initial server with music-metadata handlers and the first routes
- React client scaffold

[Unreleased]: https://github.com/njhoffman/musicman/compare/v1.173.0...HEAD
[1.173.0]: https://github.com/njhoffman/musicman/compare/v1.172.0...v1.173.0
[1.172.0]: https://github.com/njhoffman/musicman/compare/v1.171.0...v1.172.0
[1.171.0]: https://github.com/njhoffman/musicman/compare/v1.170.0...v1.171.0
[1.170.0]: https://github.com/njhoffman/musicman/compare/v1.169.2...v1.170.0
[1.169.2]: https://github.com/njhoffman/musicman/compare/v1.169.1...v1.169.2
[1.169.1]: https://github.com/njhoffman/musicman/compare/v1.169.0...v1.169.1
[1.169.0]: https://github.com/njhoffman/musicman/compare/v1.168.0...v1.169.0
[1.168.0]: https://github.com/njhoffman/musicman/compare/v1.167.2...v1.168.0
[1.167.2]: https://github.com/njhoffman/musicman/compare/v1.167.1...v1.167.2
[1.167.1]: https://github.com/njhoffman/musicman/compare/v1.167.0...v1.167.1
[1.167.0]: https://github.com/njhoffman/musicman/compare/v1.166.0...v1.167.0
[1.166.0]: https://github.com/njhoffman/musicman/compare/v1.165.1...v1.166.0
[1.165.1]: https://github.com/njhoffman/musicman/compare/v1.165.0...v1.165.1
[1.165.0]: https://github.com/njhoffman/musicman/compare/v1.164.0...v1.165.0
[1.164.0]: https://github.com/njhoffman/musicman/compare/v1.163.0...v1.164.0
[1.163.0]: https://github.com/njhoffman/musicman/compare/v1.162.1...v1.163.0
[1.162.1]: https://github.com/njhoffman/musicman/compare/v1.162.0...v1.162.1
[1.162.0]: https://github.com/njhoffman/musicman/compare/v1.161.1...v1.162.0
[1.161.1]: https://github.com/njhoffman/musicman/compare/v1.161.0...v1.161.1
[1.161.0]: https://github.com/njhoffman/musicman/compare/v1.160.1...v1.161.0
[1.160.1]: https://github.com/njhoffman/musicman/compare/v1.160.0...v1.160.1
[1.160.0]: https://github.com/njhoffman/musicman/compare/v1.159.0...v1.160.0
[1.159.0]: https://github.com/njhoffman/musicman/compare/v1.158.0...v1.159.0
[1.158.0]: https://github.com/njhoffman/musicman/compare/v1.157.0...v1.158.0
[1.157.0]: https://github.com/njhoffman/musicman/compare/v1.156.0...v1.157.0
[1.156.0]: https://github.com/njhoffman/musicman/compare/v1.155.0...v1.156.0
[1.155.0]: https://github.com/njhoffman/musicman/compare/v1.154.0...v1.155.0
[1.154.0]: https://github.com/njhoffman/musicman/compare/v1.153.0...v1.154.0
[1.153.0]: https://github.com/njhoffman/musicman/compare/v1.152.1...v1.153.0
[1.152.1]: https://github.com/njhoffman/musicman/compare/v1.152.0...v1.152.1
[1.152.0]: https://github.com/njhoffman/musicman/compare/v1.151.0...v1.152.0
[1.151.0]: https://github.com/njhoffman/musicman/compare/v1.150.0...v1.151.0
[1.150.0]: https://github.com/njhoffman/musicman/compare/v1.149.0...v1.150.0
[1.149.0]: https://github.com/njhoffman/musicman/compare/v1.148.0...v1.149.0
[1.148.0]: https://github.com/njhoffman/musicman/compare/v1.147.0...v1.148.0
[1.147.0]: https://github.com/njhoffman/musicman/compare/v1.146.0...v1.147.0
[1.146.0]: https://github.com/njhoffman/musicman/compare/v1.145.0...v1.146.0
[1.145.0]: https://github.com/njhoffman/musicman/compare/v1.144.1...v1.145.0
[1.144.1]: https://github.com/njhoffman/musicman/compare/v1.144.0...v1.144.1
[1.144.0]: https://github.com/njhoffman/musicman/compare/v1.143.0...v1.144.0
[1.143.0]: https://github.com/njhoffman/musicman/compare/v1.142.0...v1.143.0
[1.142.0]: https://github.com/njhoffman/musicman/compare/v1.141.0...v1.142.0
[1.141.0]: https://github.com/njhoffman/musicman/compare/v1.140.0...v1.141.0
[1.140.0]: https://github.com/njhoffman/musicman/compare/v1.139.0...v1.140.0
[1.139.0]: https://github.com/njhoffman/musicman/compare/v1.138.0...v1.139.0
[1.138.0]: https://github.com/njhoffman/musicman/compare/v1.137.0...v1.138.0
[1.137.0]: https://github.com/njhoffman/musicman/compare/v1.136.0...v1.137.0
[1.136.0]: https://github.com/njhoffman/musicman/compare/v1.135.0...v1.136.0
[1.135.0]: https://github.com/njhoffman/musicman/compare/v1.134.0...v1.135.0
[1.134.0]: https://github.com/njhoffman/musicman/compare/v1.133.1...v1.134.0
[1.133.1]: https://github.com/njhoffman/musicman/compare/v1.133.0...v1.133.1
[1.133.0]: https://github.com/njhoffman/musicman/compare/v1.132.2...v1.133.0
[1.132.2]: https://github.com/njhoffman/musicman/compare/v1.132.1...v1.132.2
[1.132.1]: https://github.com/njhoffman/musicman/compare/v1.132.0...v1.132.1
[1.132.0]: https://github.com/njhoffman/musicman/compare/v1.131.2...v1.132.0
[1.131.2]: https://github.com/njhoffman/musicman/compare/v1.131.1...v1.131.2
[1.131.1]: https://github.com/njhoffman/musicman/compare/v1.131.0...v1.131.1
[1.131.0]: https://github.com/njhoffman/musicman/compare/v1.130.0...v1.131.0
[1.130.0]: https://github.com/njhoffman/musicman/compare/v1.129.0...v1.130.0
[1.129.0]: https://github.com/njhoffman/musicman/compare/v1.128.1...v1.129.0
[1.128.1]: https://github.com/njhoffman/musicman/compare/v1.128.0...v1.128.1
[1.128.0]: https://github.com/njhoffman/musicman/compare/v1.127.0...v1.128.0
[1.127.0]: https://github.com/njhoffman/musicman/compare/v1.126.0...v1.127.0
[1.126.0]: https://github.com/njhoffman/musicman/compare/v1.125.1...v1.126.0
[1.125.1]: https://github.com/njhoffman/musicman/compare/v1.125.0...v1.125.1
[1.125.0]: https://github.com/njhoffman/musicman/compare/v1.124.0...v1.125.0
[1.124.0]: https://github.com/njhoffman/musicman/compare/v1.123.0...v1.124.0
[1.123.0]: https://github.com/njhoffman/musicman/compare/v1.122.0...v1.123.0
[1.122.0]: https://github.com/njhoffman/musicman/compare/v1.121.0...v1.122.0
[1.121.0]: https://github.com/njhoffman/musicman/compare/v1.120.0...v1.121.0
[1.120.0]: https://github.com/njhoffman/musicman/compare/v1.119.0...v1.120.0
[1.119.0]: https://github.com/njhoffman/musicman/compare/v1.118.3...v1.119.0
[1.118.3]: https://github.com/njhoffman/musicman/compare/v1.118.2...v1.118.3
[1.118.2]: https://github.com/njhoffman/musicman/compare/v1.118.1...v1.118.2
[1.118.1]: https://github.com/njhoffman/musicman/compare/v1.118.0...v1.118.1
[1.118.0]: https://github.com/njhoffman/musicman/compare/v1.117.1...v1.118.0
[1.117.1]: https://github.com/njhoffman/musicman/compare/v1.117.0...v1.117.1
[1.117.0]: https://github.com/njhoffman/musicman/compare/v1.116.0...v1.117.0
[1.116.0]: https://github.com/njhoffman/musicman/compare/v1.115.0...v1.116.0
[1.115.0]: https://github.com/njhoffman/musicman/compare/v1.114.0...v1.115.0
[1.114.0]: https://github.com/njhoffman/musicman/compare/v1.113.0...v1.114.0
[1.113.0]: https://github.com/njhoffman/musicman/compare/v1.112.0...v1.113.0
[1.112.0]: https://github.com/njhoffman/musicman/compare/v1.111.1...v1.112.0
[1.111.1]: https://github.com/njhoffman/musicman/compare/v1.111.0...v1.111.1
[1.111.0]: https://github.com/njhoffman/musicman/compare/v1.110.0...v1.111.0
[1.110.0]: https://github.com/njhoffman/musicman/compare/v1.109.0...v1.110.0
[1.109.0]: https://github.com/njhoffman/musicman/compare/v1.108.0...v1.109.0
[1.108.0]: https://github.com/njhoffman/musicman/compare/v1.107.2...v1.108.0
[1.107.2]: https://github.com/njhoffman/musicman/compare/v1.107.1...v1.107.2
[1.107.1]: https://github.com/njhoffman/musicman/compare/v1.107.0...v1.107.1
[1.107.0]: https://github.com/njhoffman/musicman/compare/v1.106.0...v1.107.0
[1.106.0]: https://github.com/njhoffman/musicman/compare/v1.105.0...v1.106.0
[1.105.0]: https://github.com/njhoffman/musicman/compare/v1.104.0...v1.105.0
[1.104.0]: https://github.com/njhoffman/musicman/compare/v1.103.2...v1.104.0
[1.103.2]: https://github.com/njhoffman/musicman/compare/v1.103.1...v1.103.2
[1.103.1]: https://github.com/njhoffman/musicman/compare/v1.103.0...v1.103.1
[1.103.0]: https://github.com/njhoffman/musicman/compare/v1.102.0...v1.103.0
[1.102.0]: https://github.com/njhoffman/musicman/compare/v1.101.0...v1.102.0
[1.101.0]: https://github.com/njhoffman/musicman/compare/v1.100.1...v1.101.0
[1.100.1]: https://github.com/njhoffman/musicman/compare/v1.100.0...v1.100.1
[1.100.0]: https://github.com/njhoffman/musicman/compare/v1.99.1...v1.100.0
[1.99.1]: https://github.com/njhoffman/musicman/compare/v1.99.0...v1.99.1
[1.99.0]: https://github.com/njhoffman/musicman/compare/v1.98.1...v1.99.0
[1.98.1]: https://github.com/njhoffman/musicman/compare/v1.98.0...v1.98.1
[1.98.0]: https://github.com/njhoffman/musicman/compare/v1.97.1...v1.98.0
[1.97.1]: https://github.com/njhoffman/musicman/compare/v1.97.0...v1.97.1
[1.97.0]: https://github.com/njhoffman/musicman/compare/v1.96.6...v1.97.0
[1.96.6]: https://github.com/njhoffman/musicman/compare/v1.96.5...v1.96.6
[1.96.5]: https://github.com/njhoffman/musicman/compare/v1.96.4...v1.96.5
[1.96.4]: https://github.com/njhoffman/musicman/compare/v1.96.3...v1.96.4
[1.96.3]: https://github.com/njhoffman/musicman/compare/v1.96.2...v1.96.3
[1.96.2]: https://github.com/njhoffman/musicman/compare/v1.96.1...v1.96.2
[1.96.1]: https://github.com/njhoffman/musicman/compare/v1.96.0...v1.96.1
[1.96.0]: https://github.com/njhoffman/musicman/compare/v1.95.3...v1.96.0
[1.95.3]: https://github.com/njhoffman/musicman/compare/v1.95.2...v1.95.3
[1.95.2]: https://github.com/njhoffman/musicman/compare/v1.95.1...v1.95.2
[1.95.1]: https://github.com/njhoffman/musicman/compare/v1.95.0...v1.95.1
[1.95.0]: https://github.com/njhoffman/musicman/compare/v1.94.0...v1.95.0
[1.94.0]: https://github.com/njhoffman/musicman/compare/v1.93.1...v1.94.0
[1.93.1]: https://github.com/njhoffman/musicman/compare/v1.93.0...v1.93.1
[1.93.0]: https://github.com/njhoffman/musicman/compare/v1.92.2...v1.93.0
[1.92.2]: https://github.com/njhoffman/musicman/compare/v1.92.1...v1.92.2
[1.92.1]: https://github.com/njhoffman/musicman/compare/v1.92.0...v1.92.1
[1.92.0]: https://github.com/njhoffman/musicman/compare/v1.91.0...v1.92.0
[1.91.0]: https://github.com/njhoffman/musicman/compare/v1.90.1...v1.91.0
[1.90.1]: https://github.com/njhoffman/musicman/compare/v1.90.0...v1.90.1
[1.90.0]: https://github.com/njhoffman/musicman/compare/v1.89.1...v1.90.0
[1.89.1]: https://github.com/njhoffman/musicman/compare/v1.89.0...v1.89.1
[1.89.0]: https://github.com/njhoffman/musicman/compare/v1.88.0...v1.89.0
[1.88.0]: https://github.com/njhoffman/musicman/compare/v1.87.0...v1.88.0
[1.87.0]: https://github.com/njhoffman/musicman/compare/v1.86.2...v1.87.0
[1.86.2]: https://github.com/njhoffman/musicman/compare/v1.86.1...v1.86.2
[1.86.1]: https://github.com/njhoffman/musicman/compare/v1.86.0...v1.86.1
[1.86.0]: https://github.com/njhoffman/musicman/compare/v1.85.0...v1.86.0
[1.85.0]: https://github.com/njhoffman/musicman/compare/v1.82.0...v1.85.0
[1.82.0]: https://github.com/njhoffman/musicman/compare/v1.81.0...v1.82.0
[1.81.0]: https://github.com/njhoffman/musicman/compare/v1.80.0...v1.81.0
[1.80.0]: https://github.com/njhoffman/musicman/compare/v1.79.1...v1.80.0
[1.79.1]: https://github.com/njhoffman/musicman/compare/v1.79.0...v1.79.1
[1.79.0]: https://github.com/njhoffman/musicman/compare/v1.78.2...v1.79.0
[1.78.2]: https://github.com/njhoffman/musicman/compare/v1.78.1...v1.78.2
[1.78.1]: https://github.com/njhoffman/musicman/compare/v1.78.0...v1.78.1
[1.78.0]: https://github.com/njhoffman/musicman/compare/v1.77.0...v1.78.0
[1.77.0]: https://github.com/njhoffman/musicman/compare/v1.76.0...v1.77.0
[1.76.0]: https://github.com/njhoffman/musicman/compare/v1.75.0...v1.76.0
[1.75.0]: https://github.com/njhoffman/musicman/compare/v1.74.0...v1.75.0
[1.74.0]: https://github.com/njhoffman/musicman/compare/v1.73.0...v1.74.0
[1.73.0]: https://github.com/njhoffman/musicman/compare/v1.72.0...v1.73.0
[1.72.0]: https://github.com/njhoffman/musicman/compare/v1.71.1...v1.72.0
[1.71.1]: https://github.com/njhoffman/musicman/compare/v1.71.0...v1.71.1
[1.71.0]: https://github.com/njhoffman/musicman/compare/v1.70.1...v1.71.0
[1.70.1]: https://github.com/njhoffman/musicman/compare/v1.70.0...v1.70.1
[1.70.0]: https://github.com/njhoffman/musicman/compare/v1.69.0...v1.70.0
[1.69.0]: https://github.com/njhoffman/musicman/compare/v1.68.0...v1.69.0
[1.68.0]: https://github.com/njhoffman/musicman/compare/v1.67.0...v1.68.0
[1.67.0]: https://github.com/njhoffman/musicman/compare/v1.66.0...v1.67.0
[1.66.0]: https://github.com/njhoffman/musicman/compare/v1.65.1...v1.66.0
[1.65.1]: https://github.com/njhoffman/musicman/compare/v1.65.0...v1.65.1
[1.65.0]: https://github.com/njhoffman/musicman/compare/v1.64.0...v1.65.0
[1.64.0]: https://github.com/njhoffman/musicman/compare/v1.63.0...v1.64.0
[1.63.0]: https://github.com/njhoffman/musicman/compare/v1.62.1...v1.63.0
[1.62.1]: https://github.com/njhoffman/musicman/compare/v1.62.0...v1.62.1
[1.62.0]: https://github.com/njhoffman/musicman/compare/v1.61.0...v1.62.0
[1.61.0]: https://github.com/njhoffman/musicman/compare/v1.60.0...v1.61.0
[1.60.0]: https://github.com/njhoffman/musicman/compare/v1.59.0...v1.60.0
[1.59.0]: https://github.com/njhoffman/musicman/compare/v1.58.2...v1.59.0
[1.58.2]: https://github.com/njhoffman/musicman/compare/v1.58.1...v1.58.2
[1.58.1]: https://github.com/njhoffman/musicman/compare/v1.58.0...v1.58.1
[1.58.0]: https://github.com/njhoffman/musicman/compare/v1.57.2...v1.58.0
[1.57.2]: https://github.com/njhoffman/musicman/compare/v1.57.1...v1.57.2
[1.57.1]: https://github.com/njhoffman/musicman/compare/v1.57.0...v1.57.1
[1.57.0]: https://github.com/njhoffman/musicman/compare/v1.56.1...v1.57.0
[1.56.1]: https://github.com/njhoffman/musicman/compare/v1.56.0...v1.56.1
[1.56.0]: https://github.com/njhoffman/musicman/compare/v1.55.1...v1.56.0
[1.55.1]: https://github.com/njhoffman/musicman/compare/v1.55.0...v1.55.1
[1.55.0]: https://github.com/njhoffman/musicman/compare/v1.54.0...v1.55.0
[1.54.0]: https://github.com/njhoffman/musicman/compare/v1.53.0...v1.54.0
[1.53.0]: https://github.com/njhoffman/musicman/compare/v1.52.0...v1.53.0
[1.52.0]: https://github.com/njhoffman/musicman/compare/v1.51.0...v1.52.0
[1.51.0]: https://github.com/njhoffman/musicman/compare/v1.50.2...v1.51.0
[1.50.2]: https://github.com/njhoffman/musicman/compare/v1.50.1...v1.50.2
[1.50.1]: https://github.com/njhoffman/musicman/compare/v1.50.0...v1.50.1
[1.50.0]: https://github.com/njhoffman/musicman/compare/v1.49.1...v1.50.0
[1.49.1]: https://github.com/njhoffman/musicman/compare/v1.49.0...v1.49.1
[1.49.0]: https://github.com/njhoffman/musicman/compare/v1.44.0...v1.49.0
[1.44.0]: https://github.com/njhoffman/musicman/compare/v1.43.0...v1.44.0
[1.43.0]: https://github.com/njhoffman/musicman/compare/v1.42.0...v1.43.0
[1.42.0]: https://github.com/njhoffman/musicman/compare/v1.41.1...v1.42.0
[1.41.1]: https://github.com/njhoffman/musicman/compare/v1.41.0...v1.41.1
[1.41.0]: https://github.com/njhoffman/musicman/compare/v1.40.3...v1.41.0
[1.40.3]: https://github.com/njhoffman/musicman/compare/v1.40.2...v1.40.3
[1.40.2]: https://github.com/njhoffman/musicman/compare/v1.40.1...v1.40.2
[1.40.1]: https://github.com/njhoffman/musicman/compare/v1.40.0...v1.40.1
[1.40.0]: https://github.com/njhoffman/musicman/compare/v1.39.0...v1.40.0
[1.39.0]: https://github.com/njhoffman/musicman/compare/v1.38.0...v1.39.0
[1.38.0]: https://github.com/njhoffman/musicman/compare/v1.37.1...v1.38.0
[1.37.1]: https://github.com/njhoffman/musicman/compare/v1.37.0...v1.37.1
[1.37.0]: https://github.com/njhoffman/musicman/compare/v1.36.0...v1.37.0
[1.36.0]: https://github.com/njhoffman/musicman/compare/v1.35.0...v1.36.0
[1.35.0]: https://github.com/njhoffman/musicman/compare/v1.34.0...v1.35.0
[1.34.0]: https://github.com/njhoffman/musicman/compare/v1.33.0...v1.34.0
[1.33.0]: https://github.com/njhoffman/musicman/compare/v1.32.1...v1.33.0
[1.32.1]: https://github.com/njhoffman/musicman/compare/v1.32.0...v1.32.1
[1.32.0]: https://github.com/njhoffman/musicman/compare/v1.31.0...v1.32.0
[1.31.0]: https://github.com/njhoffman/musicman/compare/v1.30.0...v1.31.0
[1.30.0]: https://github.com/njhoffman/musicman/compare/v1.29.0...v1.30.0
[1.29.0]: https://github.com/njhoffman/musicman/compare/v1.28.1...v1.29.0
[1.28.1]: https://github.com/njhoffman/musicman/compare/v1.28.0...v1.28.1
[1.28.0]: https://github.com/njhoffman/musicman/compare/v1.27.1...v1.28.0
[1.27.1]: https://github.com/njhoffman/musicman/compare/v1.27.0...v1.27.1
[1.27.0]: https://github.com/njhoffman/musicman/compare/v1.26.1...v1.27.0
[1.26.1]: https://github.com/njhoffman/musicman/compare/v1.26.0...v1.26.1
[1.26.0]: https://github.com/njhoffman/musicman/compare/v1.25.1...v1.26.0
[1.25.1]: https://github.com/njhoffman/musicman/compare/v1.25.0...v1.25.1
[1.25.0]: https://github.com/njhoffman/musicman/compare/v1.24.4...v1.25.0
[1.24.4]: https://github.com/njhoffman/musicman/compare/v1.24.3...v1.24.4
[1.24.3]: https://github.com/njhoffman/musicman/compare/v1.24.2...v1.24.3
[1.24.2]: https://github.com/njhoffman/musicman/compare/v1.24.1...v1.24.2
[1.24.1]: https://github.com/njhoffman/musicman/compare/v1.24.0...v1.24.1
[1.24.0]: https://github.com/njhoffman/musicman/compare/v1.23.1...v1.24.0
[1.23.1]: https://github.com/njhoffman/musicman/compare/v1.23.0...v1.23.1
[1.23.0]: https://github.com/njhoffman/musicman/compare/v1.22.1...v1.23.0
[1.22.1]: https://github.com/njhoffman/musicman/compare/v1.22.0...v1.22.1
[1.22.0]: https://github.com/njhoffman/musicman/compare/v1.21.3...v1.22.0
[1.21.3]: https://github.com/njhoffman/musicman/compare/v1.21.2...v1.21.3
[1.21.2]: https://github.com/njhoffman/musicman/compare/v1.21.1...v1.21.2
[1.21.1]: https://github.com/njhoffman/musicman/compare/v1.21.0...v1.21.1
[1.21.0]: https://github.com/njhoffman/musicman/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/njhoffman/musicman/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/njhoffman/musicman/compare/v1.18.0...v1.19.0
[1.18.0]: https://github.com/njhoffman/musicman/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/njhoffman/musicman/compare/v1.16.0...v1.17.0
[1.16.0]: https://github.com/njhoffman/musicman/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/njhoffman/musicman/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/njhoffman/musicman/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/njhoffman/musicman/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/njhoffman/musicman/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/njhoffman/musicman/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/njhoffman/musicman/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/njhoffman/musicman/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/njhoffman/musicman/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/njhoffman/musicman/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/njhoffman/musicman/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/njhoffman/musicman/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/njhoffman/musicman/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/njhoffman/musicman/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/njhoffman/musicman/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/njhoffman/musicman/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/njhoffman/musicman/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/njhoffman/musicman/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/njhoffman/musicman/compare/v1.0.24...v1.1.0
[1.0.24]: https://github.com/njhoffman/musicman/compare/v1.0.23...v1.0.24
[1.0.23]: https://github.com/njhoffman/musicman/compare/v1.0.22...v1.0.23
[1.0.22]: https://github.com/njhoffman/musicman/compare/v1.0.21...v1.0.22
[1.0.21]: https://github.com/njhoffman/musicman/compare/v1.0.20...v1.0.21
[1.0.20]: https://github.com/njhoffman/musicman/compare/v1.0.19...v1.0.20
[1.0.19]: https://github.com/njhoffman/musicman/compare/v1.0.18...v1.0.19
[1.0.18]: https://github.com/njhoffman/musicman/compare/v1.0.17...v1.0.18
[1.0.17]: https://github.com/njhoffman/musicman/compare/v1.0.16...v1.0.17
[1.0.16]: https://github.com/njhoffman/musicman/compare/v1.0.15...v1.0.16
[1.0.15]: https://github.com/njhoffman/musicman/compare/v1.0.14...v1.0.15
[1.0.14]: https://github.com/njhoffman/musicman/compare/v1.0.13...v1.0.14
[1.0.13]: https://github.com/njhoffman/musicman/compare/v1.0.12...v1.0.13
[1.0.12]: https://github.com/njhoffman/musicman/compare/v1.0.11...v1.0.12
[1.0.11]: https://github.com/njhoffman/musicman/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/njhoffman/musicman/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/njhoffman/musicman/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/njhoffman/musicman/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/njhoffman/musicman/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/njhoffman/musicman/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/njhoffman/musicman/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/njhoffman/musicman/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/njhoffman/musicman/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/njhoffman/musicman/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/njhoffman/musicman/releases/tag/v1.0.1
