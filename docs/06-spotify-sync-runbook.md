# Spotify sync runbook

How to keep the library and Spotify in step with the commands that exist today, what each direction covers,
and what is still planned. Design background is in `03-spotify-id.md`, the push and pull specs in
`05-spotify-push.md` and `04-spotify-pull.md`. Last updated 2026-12-11.

## What syncs today

| Direction | What | How | Status |
|---|---|---|---|
| Local to Spotify | Spotify ids and fields for local songs | `sync --match`, `sync --review` | Built, in use |
| Local to Spotify | Songs rated at least `sync.likedRating` (4.5) into Liked Songs | `sync --push` | Built, in use since 2026-10-21 |
| Local to Spotify | Songs matching a `sync.playlists` filter into that playlist | `sync --push` | Built, in use; `--prune` and its undo verified 2026-11-01 |
| Local to Spotify | Songs that are not on Spotify (Local Files) | `sync --export`, Local Files in the desktop app and the phone | Built, in use, see below |
| Spotify to local | Tracks in Liked Songs or a mapped playlist that are not in the library | `sync --pull`, `pnpm download`, `sync --import` | Built, in use: 894 tracks imported on 2026-11-02 |
| Spotify to local | Playlist or Liked changes made on Spotify to songs you already have | `sync --pull` | Built: multi value playlists become tags, others are listed to decide |

Every run that changes something is archived; `musicman logs` lists runs and `musicman logs latest` shows the
last one.

## Scope

`sync.scope` (a filter in view/search syntax) limits sync to some songs; the config sets `rating:4`. Songs
outside it are never pushed, pruned, tagged from Spotify, or downloaded, wherever they are on Spotify;
`sync --match` still links them (below). Leave it empty to sync every song.

## Before the first run

1. `musicman sync --login` once, in a browser; `musicman sync` shows who is logged in.
2. `musicman db --update` so the database has every song (sync reads songs from it).
3. Spotify bans apps that send too many requests, for hours (the first ban was 4.5 hours). Requests are
   paced to `spotify.requestsPerSecond` (5). When a ban is reached, `sync --match` stops and says when it
   lifts; run it again then, it continues where it stopped.

## Local to Spotify

### 1. Match songs to Spotify tracks

```sh
musicman sync --match --dry-run   # optional preview; its lookups are cached and reused by the real run
musicman sync --match             # writes TXXX.sp_* tags to the files
```

- Each song is one line: status (`MATCH`, `REVIEW`, `MISSING`, `REFRESH`, `FAILED`; `dry` in a dry run),
  source (beets, isrc, search), the Spotify track, and `+N fields ~N filled =N kept -N removed`. `-v` lists
  every field.
- A live recording only matches a live track, and a studio recording a studio track. A song is live when it
  is in a `live` folder, its MusicBrainz album type says live, or its album or title does ("(Live)",
  "Live at ..."); a track when its title or album does. This holds for ISRC lookups too, since a live file
  can carry its studio song's ISRC: the search then looks for the live track.
- Every song gets the `sp_` album fields (album, album artist, track and disc numbers, label, album image,
  ...), singles too. The standard album tags they fall back to (album, album artist, track, disc, publisher,
  copyright; `fallbackScope: album` in `spotify.fields`) are only filled for songs in album folders, by the
  beets path rule the song's folder matches (`$album` in it), so singles stay singles. `scope: album` is
  still available to keep a field off singles entirely.
- A first full run is about 6440 songs: roughly 45 to 60 minutes. Later runs only look up new songs, recheck
  misses after 30 days, and refresh fields older than `spotify.refreshDays` (30); `--refresh` refreshes all.
- Standard tags (artist, title, year, ...) are only filled when empty, never overwritten.
- Spotify fields that are neither mapped in `spotify.fields` nor in `spotify.ignore` are reported at the end.
- Every match gets `sp_diff_percent` (how similar the Spotify track is, 100 for the same title and length) and
  `sp_diff_details` (what cost points). With `sync.autoAcceptPercent` set (e.g. 95), probable matches at least that
  similar (a few seconds, capitalization, a remaster suffix, or up to 20s pass, another mix or version never does)
  are listed after the summary, least similar first, including ones waiting in review from earlier runs.
  `sync --match` then asks to accept them all; say no to pick the ones to leave out with fzf, which stay in review.
  A dry run only lists them, and without a terminal nothing is accepted.
- The first artist's photo is saved to `spotify.artistImageDirectory` (`$XDG_CACHE_HOME/musicman/artists`) for
  offline use.

### 2. Review probable matches

```sh
musicman sync --review            # list them; linked ones are already on Spotify
musicman sync --review --accept   # pick matches to keep with fzf (writes the id and fields if needed)
musicman sync --review --reject   # pick wrong matches with fzf
musicman sync --reject FILE ...   # reject an accepted match found wrong later (folders, filters,
                                  # --fzf to pick, -n to list); more than one asks first
musicman sync --match --recheck   # move existing matches that fail the current title rules to review,
                                  # and look matches on compilations up again for their original album
```

- `sync --reject` with files, folders or filters takes accepted matches as review rejection takes probable
  ones: the song loses its Spotify id and fields, the track is never matched to it again, and the next push
  removes it where musicman pushed it. `musicman undo` restores the match.
- `--recheck` looks every match on a compilation or various artists release up again (not ones accepted in
  review). The same recording on a better release (the song's own album by name, then an album, then a
  single) replaces it as `MATCH ... (original album, was a compilation)`; a better release that is only a
  probable match is reported as `album version to check` and nothing changes, since rejecting a linked
  match in review would unlink the song.
- Every song in the library is matched and refreshed, also songs outside `sync.scope` and songs that belong
  in no Spotify target (unrated imports, groupings with no playlist); scope and targets only decide what
  `sync` pushes and pulls.

- Rejecting unlinks the song (its `sp_*` tags are removed) and remembers the track: the next `sync --push` removes
  it from every playlist it was pushed to, without `--prune`, it is never offered as a download, and the next
  `sync --match` looks the song up again without it.
- Accepted matches are never moved to review by `--recheck` again.
- The list starts with the similarity; `--accept` offers the most similar first, `--reject` the least similar.
  In the list, ctrl-l plays the song (mpv), ctrl-s plays the Spotify track in the desktop app (playerctl), and
  ctrl-x stops.

### 3. Push to Liked Songs and playlists

```sh
musicman sync                     # refreshes the Spotify cache and shows the plan per target
musicman sync --push --dry-run    # what would be added
musicman sync --push              # adds after a confirmation (--yes: without, as --pull)
```

- Before changing anything, every push saves Liked Songs and the mapped playlists as they were to
  `.musicman/spotify/<time>.json.gz` (gzip) in the music directory (backed up by `sync --backup`).

- `--prune` also removes tracks whose tags changed locally so they no longer belong. It never removes a
  track added on Spotify; those are pulled into tags instead (see the two-way section).
- The plan's `No id` column counts songs that belong in a target but have no Spotify id: unmatched, in
  review, or not on Spotify (the Local Files case).
- The plan's `Conflict` column counts tracks push does not add because the files linked to them disagree
  on a rating or grouping playlist (one copy at 4.0, another at 4.5; often a live file matched to the studio
  track). A song belongs in at most one playlist of such a group, so the track goes in none of the ones the
  copies disagree on, and stays wherever it already is, until the copies agree: give them one rating, or
  unlink the wrong copy (`sync --review --reject`). `musicman check --only=exclusive` lists them, and the
  menu's rating buttons skip such a playlist with a notification.

### 4. Audio features

```sh
musicman sync --features --dry-run  # how many songs ReccoBeats knows
musicman sync --features            # writes them after a confirmation (--yes: without)
```

Spotify's own audio features answer 403 to apps made after 2024-11-27, so they come from ReccoBeats, looked
up by Spotify track id (no key; the ids are sent to it). Its values are estimates, not Spotify's numbers.
`features.fields` picks among acousticness, danceability, energy, instrumentalness, key, liveness, loudness,
speechiness, tempo, and valence (all by default): tempo goes to `TBPM` (the `bpm` tag), key with its mode to
`TKEY` (`key`, e.g. `C#m`), the others to `rb_<field>` (0 to 1 with two decimals, loudness in dB), with
`rb_fetched_at`. All are library tags, so `view rb_energy:0.8` and the views can use them.

- Songs with `rb_fetched_at` are skipped, and so are ids ReccoBeats did not know before; `--refresh` asks for all
  again. On 2026-11-03 it knew 83 of 100 sampled library tracks.
- The writes are recorded for `musicman undo`.

### 5. Analysing the files (Essentia)

```sh
musicman analyze --dry-run      # how many songs, and about how long
musicman analyze --limit 20     # a trial on the first 20
musicman analyze                # all songs not analysed yet; ctrl-c stops, the next run goes on
```

Or let it run on its own: `just install` sets up the `musicman-analyze.timer`, which runs `musicman analyze
--idle` every 15 minutes. That starts only when the 15 minute load average is under 1 (`analyze.idle.load`)
and the computer is on AC power, analyses with 2 workers (`analyze.idle.workers`) at idle CPU and IO
priority, and once the computer goes on battery, or other processes keep the 1 minute load over 2
(`busyLoad`, its own workers not counted) for 2 minutes (`busyMinutes`), finishes the files in progress and
stops; the next idle stretch goes on from there. A run that does not start leaves nothing in `musicman logs`
or undo, only a line in the journal (`journalctl --user -u musicman-analyze`). A manual `analyze` and the
background one never run at once: the second refuses (`systemctl --user stop musicman-analyze` stops the
background one), and the timer skips while a manual one runs.

For the songs ReccoBeats does not know (or that have no Spotify id), and for moods and styles, `analyze` analyses the
library's own files with Essentia (`cli/scripts/essentia-analyze.py`, run through `uv`, which builds its
environment on the first run; the models, about 23 MB, go to `~/.cache/musicman/essentia-models`).

- Tempo and key fill `TBPM` and `TKEY` only where they are empty, so ReccoBeats' values stay.
- Danceability (Essentia's scale, 0 to about 3) and the probabilities of five moods (happy, sad, relaxed,
  aggressive, party; 0 to 1, from 90 seconds in the middle of each track) go to `es_<field>` tags, never to
  `rb_*` ones, whose scales differ; `es_analyzed_at` marks a song done. All are library tags.
- `analyze.workers` processes (4) share the files; each file's tags are written as soon as it is analysed and
  recorded for `musicman undo`. About 4 seconds a file with 4 workers (2026-11-03): 7 to 9 hours for the
  whole library.
- A file that fails is listed as `FAILED` with the reason, also from the background run (in the journal):
  an error the script reports, or a worker that dies on it (`crashed on it (SIGSEGV, exit code 139)`:
  Essentia's decoder segfaults on some broken mp3s, e.g. one with a second stream appended). The dead
  worker is replaced, so the rest of the run goes on. After 3 failures of the same file the song is left out
  (`analyze` says how many and which) until the file changes (`db --update` sees a new size or time) or
  `analyze --refresh`; the failures are kept in the database (`analysis_failures`), never in the file.
- The moods are only probabilities: the `mood` tag stays yours.
- Styles: Essentia's `genre_discogs400` classifier scores each of the 400 Discogs styles (Blues Rock, Trip
  Hop, Boom Bap, ...) from the same 90 seconds. `es_styles` gets at most 3 of them (`analyze.styles.max`),
  each scoring at least 0.12 (`min`) and at least half (`relative`) of the song's best score; it is a multi
  value field, so `view es_styles:Shoegaze` and smart playlists can use it, and it is empty when no style is
  sure enough. `es_style_scores` keeps the 5 best with their scores (`Ambient=0.43; Downtempo=0.36; ...`).
  The scores are low (on a 44 song sample on 2026-11-28 the best was often under 0.3) and neighbouring
  styles get confused, so treat them as hints next to `grouping`, which stays the primary genre.
- Some styles are heard where they do not fit at any score: on the whole library (2026-12-04) Horrorcore
  went to Nas and Cypress Hill, Britcore to 2Pac and the Beastie Boys, Grime to Nas and OutKast. A higher
  `min` would have taken styles from about 800 more songs per 0.03 and kept most of these, so
  `analyze.styles.ignore` lists styles never picked instead (Horrorcore, Britcore, Grime, Speedcore by
  default); the next best style takes their place.
- `analyze --restyle` picks every song's styles again from `es_style_scores` with the current
  `analyze.styles` settings and writes `es_styles` where they change, in seconds and without Essentia;
  `--dry-run` says how many songs change and which styles go and come (`-Grime 78, +Boom Bap 12, ...`).
  The scores are kept rounded to 2 places, so a song right at a threshold may come out differently from
  its analysis.
- `analyze --suggest-moods` suggests a mood for every analysed song from the moods given by hand and
  writes it to `es_mood_suggested`, never to `mood`. The background analyze runs it after each run that
  analysed songs, and once a day when none are left, so new songs and new moods count. A song's nearest songs with a mood (by
  `es_mood_happy`, `sad`, `relaxed`, `aggressive`, `party` and `es_danceability`; `analyze.moods.neighbours`,
  15) vote, and a mood at least `minVotes` (0.7) of them have is suggested; only moods `minSongs` (40)
  songs have are learnt, so a mood is never suggested before that many songs have it by hand. The voters
  are the songs of the same genre (the grouping's part before the dot: `AlternativeMetal` of
  `AlternativeMetal.Artists`) when it has at least `neighbours` songs with a mood, else the whole
  library's (`analyze.moods.byGenre: false` always takes the whole library's): Essentia scores most rap
  as calm as folk, and with two thirds of the hand-given moods Mellow, 67 untagged AlternativeMetal
  songs were suggested Mellow across genres; by genre none were (41 Hardcore, 8 Intense), with the
  same 90% right on the tagged songs. Checked on the library (2026-12-04) by suggesting each tagged song's mood from
  the others: 72% got a suggestion and 91% of those were one of the song's moods. It tells calm, upbeat
  and aggressive apart (Mellow, Upbeat, Hardcore), not the finer calm moods: Placid, Dreamy and Chill
  sound like Mellow to Essentia. Run it again after giving more moods; `--dry-run` says what changes.
  The menu's song panel shows the song's suggestions on a dim `suggested` line; the tags submenu gives
  the song one.
- Moods and themes (`moodthemes` in `analyze.fields`): Essentia's MTG-Jamendo mood and theme classifier
  scores 56 labels from the same 90 seconds: moods (dark, melancholic, energetic, groovy, romantic, epic,
  meditative, ...) and themes (film, advertising, corporate, christmas, sport, ...). Every score goes to
  `es_moodtheme_scores` (`love=0.1037; energetic=0.0951; ...`, best first, 4 places) and the 5 best,
  unfiltered, to `es_moodthemes`, a multi value field. The scores are low (a song's best is often about
  0.1) and on scales of their own per label: `love`, `energetic` and `melodic` are in the 5 best of most
  songs whatever they sound like, so a label says most compared with how the other songs score on it.
  Checked on 190 songs with moods given by hand (2026-12-04): the labels most above their average for
  Hardcore songs were powerful, fast and heavy, for Intense epic, dark and action, for Upbeat fun, groovy
  and party, for Dreamy meditative and melancholic; they tell Hardcore or Mellow songs from the rest well
  (0.92 ROC-AUC), but not Placid, Dreamy and Chill from Mellow, no better than the five mood scores.
  Every score is kept so the labels can be filtered and compared later without analysing again. The
  menu's song panel shows the labels a song scores far above their library mean as `new` moods
  (`analyze.moodthemes`, `07-menu.md`).
- Songs analysed before styles or moodthemes were fields get them on their own (`analyze` says how many
  and which): only the embeddings and the classifiers, about 6 seconds a file against 13 to 20 for a
  full analysis, so about 6 hours for the whole library with 2 workers in the background.

## Spotify to local

```sh
musicman sync --pull --dry-run    # how many Spotify tracks are not in the library
musicman sync --pull              # writes manifest.json to sync.downloadDirectory
cd cli && pnpm download           # spotDL downloads the manifest; rerun to resume (--limit N for a trial),
                                  # or Download in musicman ui (Spotify to local tab)
musicman sync --import --dry-run  # how each download will be tagged
musicman sync --import            # tags, imports with beets into Unrated/_Singles, updates the database
```

- The manifest records, per track, the playlists it is in and the tags their filters imply, e.g.
  `grouping:IndieRock.Artists` or `context:Study`. Import writes those tags plus the Spotify fields, so the
  song already belongs in its playlists and the next push leaves it there.
- Downloads are named `<artists> - <title> [<track id>].mp3`; files without a track id or not in the
  manifest are reported and left alone. Imported tracks are marked in the manifest and skipped on reruns.
- If Spotify rate limits during import, downloads still get their id and playlist tags; `sync --match`
  fills the Spotify fields later.
- A track's grouping playlist is kept as a hint (`TXXX.playlist_grouping`), so downloads land in
  `Unrated/_Singles`. Rate them and run `musicman sort`: rated songs move into `Rated` by their grouping,
  or by the hint when they have none.
- Run `sync --match` first: songs not linked to their Spotify track yet show up in the manifest as tracks
  you do not have.
- spotDL downloads audio from YouTube, which is against YouTube's terms of service.

## Two-way: changes made on Spotify to songs you already have

After every sync that is not a dry run, musicman stores which tracks each target and the local tags agreed
on (`spotify_synced`). The next sync compares Spotify, that state, and the tags:

| On Spotify | Tags say it belongs | In sync last time | Meaning | Handled by |
|---|---|---|---|---|
| no | yes | no | new locally | `--push` adds it (`Add`) |
| yes | no | yes | tags changed locally | `--push --prune` removes it (`Prune`) |
| yes | no | no | added on Spotify | `--pull` adds the tag (`+Spotify`) |
| no | yes | yes | removed on Spotify | `--pull` removes the tag; push does not re-add it (`-Spotify`) |

```sh
musicman sync --pull --dry-run    # TAG lines: the tag changes; DECIDE lines: changes to decide yourself
musicman sync --pull              # applies the tag changes after a confirmation, and writes the manifest
```

- Playlists whose filter is one value of a multi value field (`context:Study`, `picks:Hot`) turn into tag
  changes (`TAG` lines). So do these changes to Liked Songs, the Rating playlists and the genre playlists:

  | Change on Spotify | Song | Pull |
  | --- | --- | --- |
  | Moved into one Rating playlist | any | that rating |
  | Taken out of Liked Songs | any | rating 4.0 |
  | Liked | unrated | rating `sync.likedRating` (4.5) |
  | Liked | rated lower | `KEEP`: the next push unlikes it |
  | Into another genre's playlist, out of its own (or it had none) | a single, rated or liked | grouping `<Genre>.Singles`, and beets moves the file |
  | Into another genre's playlist | an album track | `KEEP`: the next push takes it out again |

  The rest is listed as `DECIDE`: taken out of a Rating playlist only, out of Liked Songs and its Rating
  playlist together, a single in two genre playlists, an album track taken out of its genre's playlist,
  unrated songs. Change the rating or grouping with `musicman edit`, undo the change on Spotify, or keep
  the library with `sync --pull --keep-local="PATH|PATH"` (songs whose path contains one of them). They
  stay listed, and are neither pushed back nor pruned, until the two sides agree. `KEEP` changes are
  undone by the next `sync --push --prune`.
- When the library has several copies of one recording (the album track and a compilation copy, same
  ISRC), a Spotify track of that recording counts as the copy that belongs in the playlist.
- **First sync:** nothing is stored yet, so every track of a song you have that is on Spotify but not in its
  tags counts as added on Spotify. Run `sync --pull --dry-run` first and read the `TAG` lines; undo any on
  Spotify you do not want before running `sync --pull`.
- Songs that get a Spotify id later (`sync --match`) join the comparison from the next sync.

## Local songs that are not on Spotify

The Web API cannot upload audio or add local files to playlists, so songs Spotify has no track for (`sync
--match` found none, or every candidate was rejected in review) reach their playlists as Local Files, added by
hand in the desktop app. Spotify names a local file by its ID3 tags: a playlist entry is
`spotify:local:<artist>:<album>:<title>:<seconds>`, and any device with a file carrying those tags plays it.

```sh
musicman sync --export --dry-run   # what would be exported and staged
musicman sync --export
```

`sync --export` refreshes the playlists, finds which of these songs each playlist already holds as a local
track (artist and title agree, lengths within 5 seconds), and keeps `sync.uploadDirectory`
(`.musicman/upload` by default) in line:

- `files/`: every such song once, as a hard link to the library file (a copy on another filesystem), named
  `Artist - Title.mp3`. Spotify plays them from here: add it as a Local Files source in the desktop app.
  Songs that get a Spotify id or leave every playlist are removed; a library file replaced by a write through
  a temporary file is linked again.
- The phone (`sync.phone`, below): the same songs mirrored into a folder of its storage, where Spotify on the
  phone plays them with "Show audio files from this device" on.
- `stage/`: the songs still missing from one playlist, in plan order with Liked Songs last. Add it as a
  second source, then for each run: turn the `files` source off (the desktop app shows a file in two sources
  once, so Local Files then lists only `stage/`), select all in Local Files, drag them into the playlist, turn
  `files` back on, and run `sync --export` again for the next playlist.
- Liked Songs: `/me/tracks` never lists local files, but the playlist the player reports while playing Liked Songs
  does, and it follows likes and unlikes in the app. Play something from Liked Songs, take the id from `context.uri`
  of `GET /me/player`, and set `sync.likedPlaylistId`; `sync --export` then counts Liked Songs like any playlist. It
  is undocumented, so when Spotify refuses it musicman warns and goes back to `/me/tracks`.
- Without `sync.likedPlaylistId` Liked Songs cannot be checked, so after dragging the staged songs in run
  `sync --export --confirm` (`-e -y`). It records exactly the songs `stage/` held as added (in `export.json`,
  `confirmed`), so later exports and the plan's `Local files` column count them, and stage only songs liked since. A
  song unliked in the app afterwards is not noticed. `--confirm` is only for Liked Songs, not a playlist, which
  `sync --export` counts through the Web API.
- `README.md`: a checklist per playlist (added and still missing), with local tracks in a playlist that are
  none of the songs, e.g. after a title or artist was changed in the library: drag the song in again and
  remove the old entry by hand.
- `export.json`: the names given, so a song keeps its file name (only files listed there are ever removed),
  and the Liked Songs confirmed with `--confirm` (used only without `sync.likedPlaylistId`).

The plan's `Local files` column shows, per playlist, the songs added as local tracks of those that need one.

### The phone

With `sync.phone` set, `sync --export` also mirrors `files/` to the phone through KDE Connect (paired, on the
same network, file access allowed in its app):

```yaml
sync:
  phone:
    device: Galaxy Z Fold7      # its KDE Connect name or id (kdeconnect-cli -l)
    directory: Music/musicman   # in its shared storage, the default
```

It mounts the phone's storage over KDE Connect's SFTP plugin (and unmounts it afterwards when it was not
mounted before), copies the songs that are new or changed since they were copied (by size and modification
time, recorded in `export.json`), each through a `.part` name so an interrupted copy leaves no half song, and
removes the songs it copied before that left the export. Files in the folder it did not copy are left alone.
A copy that fails (the phone full, the connection gone) stops the mirror and is picked up by the next run;
an unreachable phone is a warning, the rest of the export goes on. The first copy of ~620 songs takes about
15 minutes over Wi-Fi. `--dry-run` says what it would copy and remove as of the last copy, without the
phone.

Notes:

- The Linux desktop client plays local files only with the ffmpeg libraries it was built for: the apt
  `spotify-client` 1.2.63 loads `libavcodec.so.54` to `.58` (ffmpeg 4.x and older), so on a system with a
  newer ffmpeg it lists local files but shows them as unplayable. The `~/.shell` spotify recipe builds a
  minimal ffmpeg 4.4 and links it into the client's directory (`recipe install -f spotify --variant ffmpeg`;
  `spotify.update` keeps it in place across client upgrades, with spicetify). The phone plays its own copies
  regardless.
- A song with an unresolved duplicate copy is exported twice (`Song (2).mp3`); pick one first (`check --pick`).
- Spotify's Local Files list MP3 (MPEG layer III) only: a `.mp3` file holding MPEG layer II audio (MP2) never
  shows up there, so the export leaves such songs out (found by their first audio frames) and lists them in the
  output and the checklist. Converting them to MP3 brings them back on the next export.

## Backing up the library files

```sh
musicman sync --backup --dry-run  # what would be copied, updated, held back, and moved aside
musicman sync --backup            # mirrors mpd.baseDirectory to backup.directory after a confirmation
```

- Files only in the backup are moved to `<backup>/.musicman-removed/<date>/`; dated folders older than
  `backup.keepRemovedDays` (180) are deleted, 0 keeps them for good.
- The backup copy an update replaces is moved to `<backup>/.musicman-replaced/<run time>/` first, so a bad tag
  write that reached the backup can be recovered; the folders of the last `backup.keepReplaced` runs (2) are
  kept, older ones deleted (0 keeps none). A run updating most of the library (3480 files, 27 GB on 2026-11-01)
  keeps that much more on the backup share.
- A file is held back when its backup copy has tag frames with data that the library copy lacks (this is how
  frames lost on 2026-10-21 were found and restored); `--force` takes the library version anyway.

## Undoing a run

Every run that changes something records the tag frames it replaced and the Spotify tracks it added or removed,
and accepting or rejecting in review (`sync --review`, `musicman ui`) also the Spotify match rows it changed
(the last `history.keep` runs, 50, and as many menu presses; a run still going is always kept). The History
tab of `musicman ui` lists and undoes the page's own runs.

```sh
musicman undo                     # list recent runs with changes (also --list)
musicman undo latest --dry-run    # what undoing the newest run would restore and reverse
musicman undo <run id>            # undo one run, after confirming; an id prefix works too
musicman undo --fzf               # pick the run in fzf, its dry run in the preview
```

- Frames changed again since the run are kept: the file's other frames are restored (`RESTORE ... kept`), and a
  file whose frames all changed is held back (`CHANGED`); `--force` restores them anyway. Files moved or
  deleted since (e.g. by `sort` or a beets import) are listed as `MISSING`. A song moved by `db --update` keeps
  its history: it is recognized by MusicBrainz track id, else Spotify track id, else artist, title, and length
  when only one song matches.
- `check --fix` runs are recorded too, so `musicman undo` takes back a repair.
- Spotify match rows are put back as they were (`MATCH` lines), so an undone accept waits for review again and
  an undone reject leaves the rejected tracks; a row changed since (e.g. by `sync --match`) is held back the
  same way. Accepts and rejects from before 1.48.0 restore only their tags.
- Spotify changes are reversed after saving Liked Songs and playlists as they are: tracks the run added are
  removed, tracks it removed are added back at their old playlist position. Liked Songs added back get a new date.
- Undoing a push does not change tags, so the next `sync --push` adds those tracks again unless the tags change.
- An undo is a run of its own, so it can be undone too; a run can only be undone once.
- Changes beets makes itself (`sort`, the beets step of `sync --import`) are not recorded.

## When something goes wrong

- **Rate limited:** the run says when the ban lifts; rerun then. `musicman logs latest` shows what was done.
- **Interrupted (Ctrl-C, closed terminal):** results are saved every 50 songs; rerun the same command.
- **A match is wrong:** `musicman edit "<file>" sp_track_id=<right id>` and `musicman sync --match --refresh`.
- **Config errors after editing `~/.musicmanrc.yml`:** `pnpm config:check` in `cli/`. Respelling a custom
  field's frame id (`TXXX.replaygain_track_gain` to `TXXX.REPLAYGAIN_TRACK_GAIN`) is picked up as is; any
  other change to a stored custom field (another name, single to multi value) needs a rebuild: back up
  `musicman.sqlite`, delete it, and run `musicman db --update`.
