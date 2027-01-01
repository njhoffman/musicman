# musicman

An mp3 library manager for MPD, beets, and Spotify. It reads and writes ID3 tags (ratings, groupings,
multi value fields like `context` and `mood`), keeps a SQLite database of the library for fast searches,
syncs ratings and tags with Spotify Liked Songs and playlists, and has a rofi menu for the song playing in
MPD or Spotify.

```sh
musicman                                    # the song playing in MPD or Spotify (musicman status)
musicman status --watch                     # the same, redrawn every second until q
musicman rating:4.5 grouping:Dubstep        # view songs rated 4.5 and up in a grouping
musicman edit some/dir mood=+Upbeat         # add a value to a multi value field
musicman values mood context               # the values in use, with song counts
musicman play artist "Mazzy Star"           # play the results, then go back to what played (below)
musicman add title:CR78                     # add the results after the song playing
musicman add mood:Upbeat --to="Road Trip"   # add them to a Spotify playlist
musicman back                               # back to what played before, now
musicman sync --push                        # push Liked Songs and mapped playlists to Spotify
musicman sync --export                      # songs Spotify lacks, as Local Files to add (runbook)
musicman shuffle "Nick's Picks"             # play a playlist in a real random order (below)
musicman player next                        # skip in whichever player is active
musicman smart study --shuffle              # play a saved smart playlist (named search terms, below)
musicman save "Rainy day" --spotify --mpd   # save MPD's queue (what `player play` queued) as a playlist
musicman spotify repeat next                # step Spotify's repeat mode
musicman check                              # report library problems (below), changes nothing
musicman musixmatch                         # moods and themes of the songs' lyrics, to the mx_ fields
musicman charts gb                          # a country's top tracks, those in the library marked
musicman recommend mood:Mellow rating:4.5   # songs like these, added to the Spotify playlist Recommended
musicman discography Radiohead --fzf        # albums the library lacks, picked ones downloaded
musicman artists pictures Radiohead          # portraits and backgrounds of an artist, for sleeve and backdrop
musicman ui                                 # the web page at http://127.0.0.1:6660/ (below)
musicman scrobble                           # whether plays go to Last.fm, and the last ones
musicman report                             # the week: rated, imported, tags, plays, Spotify, what waits
musicman --help                             # the commands, filters and examples (or man musicman)
musicman help context                       # one field: what it holds, where it comes from, its forms
musicman player seek --help                 # one word a command takes (also musicman help player seek)
musicman help mood:Chill                    # one value of the data: playlist:, label:, smart:, run:, backup:
```

`musicman status` shows the song playing in MPD or Spotify (Spotify when both play): the player with its
volume, shuffle, and repeat, a progress bar, the song's rating, grouping, and multi value fields from the
library, the Spotify playlists that hold it (from the sync cache), where it plays from (the MPD queue
position, or the Spotify playlist, album, or artist), and its file. `musicman` without arguments shows it
while a player plays or is paused, and views the whole library otherwise. `--format json` prints the
same data for status bars; `--watch` (`-W`) redraws it every second until `q`, looking a song's tags up
again when the track changes or its file is written (a rating from the menu shows within a second). `status.icons: false` leaves out the Nerd Font icons.

The notify daemon (`musicman-notify`) also keeps a line for status bars in
`$XDG_RUNTIME_DIR/musicman/now-playing`, Polybar's color tags included: the player's icon, a pause glyph, the title
and artist, the time left, a heart when the song is in Liked Songs (dimmed when only
another release of it is, the one its file is linked to), and one star when its file is in the library.
The star is gray when unrated, a dim outline below 4.0, a bright outline at 4.0, filled at 4.5, and gold at 5.0.
The title is cut at `bar.titleLength` (40) and the title and artist together at `bar.maxLength` (60).
The polybar fork (3.7.2-nh.54 or later) cuts them further when the bar is short of room.
`bar.colors` and the lengths adjust it and `bar.enabled: false` turns it off; see
[the contract](docs/09-contract.md#now-playing) for the file.

`musicman report` lists what changed in the last 7 days (`--since 1m`, or a date, for another period): songs
rated and imported, tags changed by hand, the most played songs (the Last.fm plays `scrobble fetch` keeps),
what sync pushed and pulled, and what waits. With `report.notify: true` the notify daemon sends its first
lines as a notification on Monday from 9:00, once a week (later in the week when the machine was off).

`musicman player` controls whichever of MPD and the Spotify desktop app is active (the one playing,
Spotify when both play, else a paused one, else a stopped MPD), or the one named first
(`musicman player mpd next`). Without an action it prints the player's state in one line.

| Action                                                         | Does                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------ |
| `toggle`, `play`, `pause`, `stop`                              | playback                                                     |
| `next`, `prev`                                                 | skip                                                         |
| `seek -30`, `seek +30`, `seek 90`, `seek 1:30`                 | relative, or to a position                                   |
| `vol -5`, `vol +5`, `vol 40`                                   | relative, or a percent                                       |
| `shuffle on\|off\|toggle`, `repeat off\|playlist\|track\|next` | the player's modes (MPD: random, repeat, single)             |
| `shuffle albums\|ratings`, `repeat consume\|back` (MPD)       | whole albums in random order, or higher ratings sooner; played songs leave the queue, or back after this song |
| `queue [count]`                                                | the next tracks (10): MPD's queue, Spotify's (Web API)       |
| `play <terms>`, `add <terms>`                                  | play or add the songs `search` finds (below)                 |
| `back`                                                         | return to what played before the last `play <terms>`         |
| `playlist [name]`, `playlist --fzf`                           | play an MPD or Spotify playlist in its player (the other stops); without a name, list them |
| `video`                                                        | open the song's video in mpv, muted, at the song's place      |

`play` and `add` take `search` terms (`field:value`, `field value`, free text); see below. Everything else
controls Spotify through MPRIS, so only the desktop app on this machine.

Only one player plays at a time: when MPD or Spotify starts on this computer, whatever started it, the
notify daemon pauses the other.

### Playing search results: `play`, `add` and `back`

`musicman play <terms>` plays the songs `search` finds as a temporary playlist, then goes back to what
played before, your real list: the Spotify playlist, album or queue, or the MPD queue.

```sh
musicman shuffle context:Study mood:Upbeat rating:4.5   # the real list
musicman play artist:Radiohead rating:4.5               # a temporary playlist, then back by itself
musicman play artist:Portishead                         # in its place; still goes back to the real list
musicman play artist:Radiohead --fzf                    # pick the songs to play
musicman back                                           # back now, at the song and time it left
```

- The songs play in MPD, as every library song is a file there; Spotify is paused meanwhile.
  `musicman player spotify play <terms>` plays them on Spotify instead (those with a Spotify id, through
  the Web API: Premium and a Connect device); going back from there is always by hand.
- It goes back when the songs end, or with `musicman back`, the menu's `b`, or MPD stopped; not when it is
  paused. The notify daemon has to run for that. Starting something in Spotify yourself ends the
  temporary playlist instead: that is the real list now.
- `player.search` in the config sets how they play, and switches change it for one play:

  | Setting                      | Values                                      | Switches                   |
  | ---------------------------- | ------------------------------------------- | -------------------------- |
  | `order` (`straight`)         | `straight`, `shuffle` (random, each once)   | `--straight`, `--shuffle`  |
  | `repeat` (`off`)             | `off`, `playlist`, `track`, until `back`    | `--repeat=playlist`        |
  | `backWhenDone` (`true`)      | go back by itself when the songs end        | `--return`, `--stay`       |

- `--fzf` (play and add) lists the songs found in fzf and plays or adds only those picked: Tab marks
  several, Enter takes them, Esc changes nothing. Without terms it lists the whole library.
- `musicman add <terms>` adds the songs to the list that plays, after the current song. On Spotify, songs
  it does not have play in MPD when the current track ends, then Spotify goes on.
  `--to=PLAYLIST` (name or URL) adds them to one of your Spotify playlists instead.
- `musicman player play`, `add` and `back` are the same commands; `search --play` and `--add` play or add
  what they list.

What going back restores:

- MPD gets its queue, random, repeat, single, and consume back, at the song and time it was at. Songs
  whose files moved or went away since are left out, and when the song itself is one of them, the one
  after it plays.
- Spotify gets its playlist, album, artist, or Liked Songs back at the track and time (a local file
  restarts its context from the top), with shuffle and repeat as they were. A `musicman shuffle` played
  as a list returns as the shuffle playlist at its place in the order. Another list without a context
  (an earlier `player play`) returns as the track and the next 20 or so Spotify queued.
- A `play` while a side trip still plays keeps the point, so several side trips in a row return to
  where the first one started. Once something else plays (you picked a playlist in the app), the next
  `play` remembers that instead.
- From a temporary playlist in MPD, Spotify resumes where it was paused (or plays its list again, when it
  played something else since), and MPD gets its old queue back, stopped. With nothing playing before,
  only that.
- `musicman shuffle` starts a new main list and forgets the point; `player back` forgets it once it
  returns. The point lives in the library database (`player.back`).
- `player play --main <terms>` plays the songs as a new main list: nothing is remembered, and a back point
  is forgotten. `--shuffle` (play and add) plays them in random order, on MPD and Spotify alike.
- `player mpd play --files -` (and `add --files -`) plays the paths on stdin, under the MPD music
  directory, one per line; paths that are not there are left out.
- `player back --peek` prints the back point (player, artist, title, saved at; `--format json`) without
  going back, and exits 1 without one. The same four lines are in `$XDG_RUNTIME_DIR/musicman/back` while
  there is a back point (`player back --peek --path` prints the path), see
  [the contract](docs/09-contract.md#back).

### Smart playlists

Named search terms that play the library's songs matching them now, as `musicman play` does, kept in
`~/.config/musicman/smart.yml` (`$XDG_CONFIG_HOME`), one `name: terms` per line:

```sh
musicman smart save study context:Study mood:Upbeat rating:4.5
musicman smart save mazzy 'artist:Mazzy Star' ~mood:Sad
musicman smart                        # the list, with song counts (--format tsv|json)
musicman smart show study --limit 20  # its songs (--format tsv|json)
musicman smart study --main --shuffle # play it as the main list, in random order
musicman smart mazzy                  # play it as a side trip: player back returns
musicman smart rm mazzy
musicman smart save calm 'context:Mellow|Relax' rating:4.5 grouping:Indietronica --order=added --limit=50
musicman smart save calm 'context:Mellow|Relax' --spotify   # also keep it as a playlist on Spotify
musicman smart push                   # bring those up to date (sync --push does too)
```

Different fields all have to match. Within one, `a|b` finds songs with either value and, for a field with
several values (context, mood, picks), `a,b` songs with both; `~` in front leaves songs out. This works
wherever filters do, `sync.playlists` included; quote the `|` in a shell.

They can also be built step by step, with the count and list of songs they find at each step: on the Smart
playlists page of `musicman ui` (`/smart.html`), in the menu (`m`), or in the terminal with fzf:

```sh
musicman smart new                    # a new one
musicman smart edit study             # change one
musicman smart browse                 # list them to play, edit or remove
```

`--order` is `rating`, `added` (newest in the library first), `year`, `popularity`, `artist`, `title`, `album`
(`-rating` is the other way around), `random`, `arc`, or `none`. `arc` orders by energy (Essentia's
danceability and party, aggressive and relaxed moods, and the bpm where a file has one): rising from the
calmest to a peak at two thirds, then down again; songs not analysed come last. `--limit` keeps the first N songs of that order (0:
all). Saving a playlist again keeps the settings not given.

`--spotify` makes a private playlist of that name at the next `smart push` or `sync --push`, and each later one
makes it exactly the songs found then, so changes made to it on Spotify are lost. It is never emptied, songs
without a Spotify id are left out, and a name Spotify already has a playlist for is refused. `smart unlink` stops
it, leaving the playlist there. `musicman undo` reverses a push of it: the tracks it added go, the ones it
removed come back at the end.

In `smart.yml` such a playlist is a map:

```yaml
calm:
  filter: context:Mellow|Relax rating:4.5
  order: added
  limit: 50
  spotify: true # its URL once it is made
```

Names are letters, digits, `_ . -`, and not one of smart's own words (`list`, `show`, `save`, `rm`, `push`, `unlink`, `new`, `edit`, `browse`). `save` checks the fields of
`field:value` terms and replaces a playlist of that name in place; `save` and `rm` rewrite the file, so
comments in it are not kept. Playing one is `musicman play` with its terms.

`musicman check` reports library problems without changing anything: database drift, unreadable files,
frames a rewrite would lose, custom field names that differ by case or duplicate standard frames, leftover
Spotify id frames, multi value formatting, ratings off the half step scale, garbled text, and duplicate
songs, rare context, mood, and picks values, songs in two rating or grouping playlists, and singles that
belong on an album of the artist (`--only=singles`). It exits 1
when it finds something. `musicman check --fix` repairs field names, fields duplicating standard frames,
leftover Spotify ids, multi value formatting, case, drift, artwork and singles albums after one
confirmation, then repairs
duplicates by rules (album over single, Rated over Unrated) with fzf to pick and confirm: Singles copies
of album songs and identical numbered copies go to a trash folder, other copies leave the library and
Spotify with their files kept, and live copies are matched to their own tracks; everything is recorded
for `musicman undo`. [docs/08-check.md](docs/08-check.md)
lists the checks and repairs.

`musicman ui` serves a web page on 127.0.0.1 (`ui.port`, 6660); the `musicman-ui` service keeps it running. It opens on
the library: albums, artists with their pictures, and songs with the filters of `musicman search`.
Ratings, tags and other fields are edited there, one song or many at once, and its History page undoes the runs of every
command ([docs/17-web-interface.md](docs/17-web-interface.md)).
The bar at its foot controls MPD and Spotify, and songs, albums, artists and searches have Play, Shuffle and Add to
queue, which work as `musicman play` and `musicman add`.

Its Spotify page (`/spotify.html`) lists the Spotify
matches waiting for review, accepted in review, and rejected; picking a song shows the local file and the
Spotify track side by side with their differences marked, plays both (the file in the page, the track in
Spotify's embedded player, full length when the browser is logged in to Spotify, full length in the page
with Play here (Spotify Premium; the page becomes the Spotify Connect device "musicman ui"; logins from
before 1.47.0 need `musicman sync --login` again), or in the desktop app),
and accepts or rejects. Each action is a `ui` run in `musicman logs` that `musicman undo`, or the page's
History tab, undoes: tags and Spotify match together. It also lists, as of the last `sync`, the tracks in
mapped playlists missing from the library (with whether each is in the download manifest; Add to
downloads puts picked ones there, Download runs `pnpm download` with progress and Cancel, and Refresh
playlists fetches the playlists again first) and the songs that belong on Spotify but have no Spotify id.

The Not found tab lists the songs `sync --match` found no candidate for. Every song's panel can search
Spotify (on Not found as soon as the selection stops on a song): an empty query runs the queries of
`sync --match`, and each result shows its similarity to the song, a preview player, and Accept, which
links the song to it like accepting a review candidate.

Column headers sort the lists (Similar puts the least similar first, Length sorts by the difference of the
two lengths). Keys: `j`/`k` or the arrows move through the list, space plays the local file, `s` the Spotify track
(in the page, else in the desktop app), `a` accepts
and `r` rejects and moves on, `/` filters, Esc closes the song. The page checks every 15 seconds whether a
`sync` in a terminal changed a list (marked on its tab, with a Reload button), and shows a banner while
another musicman run that changes the library is going on, asking before each accept or reject.

Configuration: defaults in `common/config/defaultConfig.yml`, your overrides in `~/.musicmanrc.yml`.

## Documentation

| Topic                      | Document                                                           |
| -------------------------- | ------------------------------------------------------------------ |
| Project layout and testing | [docs/01-outline.md](docs/01-outline.md)                           |
| Library database           | [docs/02-database.md](docs/02-database.md)                         |
| Spotify track ids          | [docs/03-spotify-id.md](docs/03-spotify-id.md)                     |
| Pulling from Spotify       | [docs/04-spotify-pull.md](docs/04-spotify-pull.md)                 |
| Pushing to Spotify         | [docs/05-spotify-push.md](docs/05-spotify-push.md)                 |
| Sync runbook               | [docs/06-spotify-sync-runbook.md](docs/06-spotify-sync-runbook.md) |
| rofi menu                  | [docs/07-menu.md](docs/07-menu.md)                                 |
| Rating the unrated songs   | [docs/07-menu.md](docs/07-menu.md#triage) (`musicman triage`)       |
| Library checks             | [docs/08-check.md](docs/08-check.md)                               |
| Contract for other tools   | [docs/09-contract.md](docs/09-contract.md)                         |
| Syncing to other hosts     | [docs/10-host-sync.md](docs/10-host-sync.md)                       |
| Songs from YouTube         | [docs/11-youtube.md](docs/11-youtube.md)                           |
| Musixmatch and charts      | [docs/12-musixmatch.md](docs/12-musixmatch.md)                     |
| Recommended songs          | [docs/13-recommend.md](docs/13-recommend.md)                       |
| Missing albums             | [docs/14-discography.md](docs/14-discography.md)                   |
| Scrobbling to Last.fm      | [docs/15-scrobble.md](docs/15-scrobble.md)                         |
| Artist pictures            | [docs/16-artist-pictures.md](docs/16-artist-pictures.md)           |
| Web interface              | [docs/17-web-interface.md](docs/17-web-interface.md)               |
| Changes by version         | [CHANGELOG.md](CHANGELOG.md)                                       |
| Known issues and plans     | [TODO.md](TODO.md)                                                 |

`musicman COMMAND --help` (or `musicman help COMMAND`) and `man musicman` describe every command and switch,
with examples; every build has the manpage, linked into `~/.local/share/man`. Help wraps to
`$FZF_PREVIEW_COLUMNS`, `$COLUMNS` or the terminal (at most 100 columns), is colored on a terminal or with
`CLICOLOR_FORCE=1` (never with `NO_COLOR`), and is cached under `~/.cache/musicman/help/` on first use, so an
fzf-tab preview shows it at once. `musicman completion zsh` and `musicman completion bash` print the completions; every build writes them to
`~/.cache/zsh/completions/_musicman` and `~/.local/share/bash-completion/completions/musicman` when those
folders exist (over a file musicman wrote before only). Besides switches and their values they complete
field values, run ids, playlists, labels, artists, smart playlists, backups (`db --restore`), change ids
(`history --put-back`), library paths (`sync --keep-local`) and countries (`charts`). A command refuses a switch it
does not have; a word that starts with `--` goes after a `--`.

The library commands without a page of their own:

```sh
musicman view [target] [filters]           # a table of the songs (a file or folder; the library without one)
musicman view -i rating,mood -x album       # --include and --exclude pick the columns
musicman view --format=csv                  # or json, html, oneline; --norecursive stays in the folder
musicman stats [filters]                    # counts by rating, grouping, and the stats.multiFields
musicman playlist mood:Calm -w Calm/Evening # an m3u of the songs found within playlist.scope, under playlist.outputDirectory
musicman history <file>                     # its rating and tag changes, oldest first (the playing song without one)
musicman history <file> --put-back ID       # write the value that change replaced back
musicman history --since 7d --field rating   # what was rated this week, across the library (filters narrow it)
musicman db                                 # library counts; --update reads new and changed files
musicman db --compact                       # drop the change log of analyzed fields after history.changeDays
```

Development: `pnpm install`, then `pnpm test` and `pnpm lint` from the root; `cli/CLAUDE.md` describes
the code. `pnpm download` and `pnpm daemon:install` run from `cli/`.

## Spotify shuffle

Spotify's shuffle is not a uniform random permutation. Several separate behaviors add up to hearing the
same songs, often in the same order:

1. **It spreads artists out on purpose.** Since about 2014 Spotify has used a "balanced" shuffle that
   spaces tracks by the same artist or album evenly through the queue, because true random felt broken
   whenever two songs by one artist played back to back. The side effect is an order that is more
   predictable than real random.
2. **The shuffled order gets reused.** The client builds a shuffled queue once and keeps it for that
   playlist. Resuming the playlist, starting it again from the same device, or the app restoring its last
   session often brings the same order back. Turning shuffle off and on again usually forces a new one.
   This is the most likely cause of the same songs in the same order.
3. **Large playlists may only use part of the list.** Many people report that playlists of thousands of
   tracks keep drawing from the same subset; the usual explanation is that the client loads only part of
   the playlist into the shuffle pool. Spotify has never documented this, so treat it as likely but
   unconfirmed.
4. **Personalization, according to user reports.** The claim is that tracks you play, skip less, or have
   liked come up more often. Spotify has been vague about this. Smart Shuffle is a separate mode that also
   adds recommended songs: if its icon (shuffle with a sparkle) is on, you are not hearing plain shuffle.
5. **Downloaded and offline playback.** On a poor connection, shuffle may only pick from tracks already
   on the device.
6. **Some of it is perception.** Real randomness produces streaks and repeats more often than people
   expect. Exact repeats of the same order are not that, though; they point to 2.

Workarounds in the app: toggle shuffle off and on before playing, start the playlist from a random track
rather than the play button, or turn off Smart Shuffle. The most reliable fix is to randomize the actual
order of a playlist and play it with shuffle off, which avoids all of the client behavior above. That is
what `musicman shuffle` does.

### musicman shuffle

```sh
musicman shuffle liked                         # Liked Songs
musicman shuffle "Nick's Picks"                # one of your playlists, by name
musicman shuffle https://open.spotify.com/playlist/...
musicman shuffle rating:4.5 grouping:Dubstep   # library songs with a Spotify id, any view filters
musicman shuffle                               # the last source again, in a new order
musicman shuffle liked --dry-run               # count the tracks, write nothing
musicman shuffle recommended:LABEL             # one recommend run's songs (musicman recommend list)
musicman shuffle forgotten [FILTER ...]        # favourites not played in 6 months (musicman scrobble fetch)
musicman shuffle mood:Party --order arc        # in an energy arc instead of random (smart's arc)
```

It writes the source's tracks in a uniformly random order (every order equally likely, artists not
spread apart) to one playlist of your own, `musicman shuffle` (`shuffle.playlist`), created on the first
run and rewritten on every run. Your playlists keep their order and their dates added.

Then it starts the new order with Spotify's shuffle off, through the Web API on the active Spotify Connect
device (else this computer's desktop app). It starts the tracks as a list, up to the first 1000
(`shuffle.listSize`), rather than the playlist: right after a rewrite Spotify plays a playlist's previous
order for a minute or more, while a list plays exactly as sent. When the order is longer, the notify daemon
(`musicman-notify`) continues it: as the last listed track starts it queues the next one, and when that one
starts it moves playback to the playlist at that track, which is current by then. It follows the desktop
app through MPRIS, and with the app closed (the phone alone) asks the Web API every 30 seconds, only while
a shuffle waits for that handoff. Without the daemon (or its Spotify credentials, see
`pnpm daemon:install`) playback stops after the list; the playlist keeps the whole order. To see the
handoff happen, set `shuffle.listSize` to a few tracks and shuffle. Starting playback this way needs Premium and the playback scopes (`musicman sync --login` asks for
them); without them, or with no device, it opens the playlist in the desktop app instead and warns that
the old order may play first.

- Spotify's API cannot add local files, so tracks that are local files on Spotify are left out, and so
  are library songs without a Spotify id (`musicman sync --match`); the command says how many.
- Spotify makes playlists created through its API public, whatever musicman asks for, and ignores later
  changes. Since the same playlist is reused, choose "Remove from profile" on it in the app once.
- The shuffle playlist is not a `sync.playlists` target, so `sync` never touches it.
- In `musicman menu`, `o` (reshuffle) shuffles the playlist or Liked Songs that is playing, else the last
  source again.

### Shuffle and repeat

`musicman spotify` shows Spotify's shuffle and repeat; `musicman spotify shuffle on|off|toggle` and
`musicman spotify repeat off|playlist|track|next` change them (the same as `musicman player spotify
shuffle ...`, which also works for MPD). In `musicman menu`, `u` toggles shuffle and
`r` steps repeat through off, playlist, and track (more modes for MPD, see `docs/07-menu.md`). Both control the desktop app through MPRIS
(`playerctl`), so they need no Spotify permissions beyond the app itself. Smart Shuffle cannot be turned
on this way: neither MPRIS nor the Web API can set it (the Web API only reports it), so turn it on in the
app. Once `musicman status` or the menu has seen it, musicman keeps it as on until you set shuffle through
musicman (`musicman spotify shuffle off`, the menu's shuffle), or Spotify reports plain shuffle on, which
ends it; `musicman shuffle` and `musicman player back` end it too, as they play with shuffle off, and say
so. While it is on, status shows `shuffle smart`, and a song it added to the shuffle playlist shows as
"added by Smart Shuffle" in status and in its notification. Plain shuffle turned on in the app over a
musicman shuffle gets a warning in status: it plays that order in another one.
