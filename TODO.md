# TODO

Tracks known issues, refactoring, and planned features, grouped by area; open items first in each section.
Check items off (`- [x]`) in the commit that resolves them; `/todo` and `/todo-pop` (from `~/.shell`) show
open/done counts and pick items. Every item has a priority, `(p1)` high, `(p2)` normal, or `(p3)` low, and a
category: bug, feature, refactor, docs, test, chore, or perf. `(due YYYY-MM-DD)` adds a date and an OVERDUE
flag. Feature specs live in `docs/`.

Reviewed: 2026-12-29

## 3. Library data

- [ ] **Suggest the finer calm moods.** (p3) [feature] (added 2026-12-04) Placid, Dreamy and Chill never win a vote: Essentia's five
      mood scores and danceability place them with Mellow (2026-12-04). Try more numbers in `featureFields`
      (`cli/lib/analyze/moods.js`): BPM, key mode, `es_styles` (Ambient, Downtempo), or the embeddings' own
      classifiers; measure with the leave-one-out check in the module doc before keeping any. BPM (scaled,
      weight 0.15) changed nothing on 2026-12-04, and weighting votes by how rare a mood is spread the
      suggestions but only 65% were right (90% now). Essentia's arousal/valence or acoustic/electronic
      models would need a new full analyze. The MTG-Jamendo mood/theme labels (`es_moodtheme_scores`,
      1.105.0) did no better on 190 songs: Placid 0.73, Dreamy 0.66, Chill 0.79 ROC-AUC against 0.76, 0.64,
      0.72 for the five mood scores. Measured again on 2026-12-30 (leave-one-out, 1,600 songs with moods): adding
      style scores (Ambient, Downtempo, Chillout, Dream Pop, New Age, ...), mood/theme scores (x0.5 to x4) or the
      key's mode never makes the calm moods win a vote (Mellow has 985 songs). A rule of their own (suggest the mood
      when a share of the 15 nearest have it) reaches 60-64% right for Placid at 14% of its songs, and at most 18%
      for Dreamy and Chill: the present numbers do not tell them apart. Left: Essentia's arousal/valence models,
      which need a full analyze.
- [x] **A busy MusicBrainz counts as "nothing linked".** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:54) `jsonFetcher`
      (`recommend/sources.js:70-78`) returns any error body with an `error` field as an answer once its two retries
      are spent, so a 503 rate limit looks like a 404: `spotifyLookup` (`metadata/musicbrainzIds.js`) then removes a
      Spotify id it could have replaced, and caches that for the run; `musicBrainzBySpotify` marks an artist `none`,
      not `failed`, so it is not asked again. Accept an error body only on a 404, throw on 429/5xx, do not cache
      rejections. Then look again at the ids the 1.156.0 repair removed (runs `20261229-202326-check` and
      `20261229-205025-check` hold their values) for ones MusicBrainz does link.
- [ ] **Look again at the MusicBrainz ids the 1.156.0 repair removed.** (p3) [chore] (added 2026-12-29) a busy
      MusicBrainz (503) counted as "nothing linked" then, so some Spotify ids may have been removed where MusicBrainz
      links a real id. The runs `20261229-202326-check` and `20261229-205025-check` hold every removed value
      (`tag_changes`); ask MusicBrainz again for those and write the ids it links. The script for it is
      `cli/scripts/mbid-relook.js 20261229-202326-check 20261229-205025-check` (dry run; `--write` writes, as a run
      `musicman undo` reverses), from the installed build. On 2026-12-30 MusicBrainz answered most requests with
      503 (busy): run it when it answers, and again for the files it lists as not asked.
- [x] **check musicbrainz-ids would delete MusicBrainz Disc Ids.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:54) `isIdDescription`
      (`/^musicbrainz[ _].*id$/i`) matches `MusicBrainz Disc Id`, whose value (28 characters from Picard) is not a
      UUID, so `repairIds` would remove it; the library holds none today (2026-12-29). Check only fields that hold
      UUIDs (an allow-list), or flag only parts matching the Spotify id pattern; a spec case for Disc Id.
- [x] **check --fix's trashed duplicates are never deleted.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:57) Copies go whole to
      `<db.backupDirectory>/trash/<runId>/` (`check/duplicates.js:398-405`); `pruneHistory` drops the run and its
      `file_changes`, so once pruned they can neither be restored nor found, and nothing deletes them. Delete
      `trash/<runId>` with its run, or `db --prune-trash`, and show the trash size in `db`.
- [x] **A hung Essentia worker blocks background analysis.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:57) A worker stuck on a file
      is never killed (`analyze/essentia.js:205-282`): `analyze --idle` stays alive holding `analyze.lock` and every
      later timer run says another analyze is running. A per-file timeout that kills the child and records the file as
      crashed, so `failures.js` skips it.
- [x] **Sorting through `beet import` ignores `sync.importLyrics` and the log.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:57)
      `beets/sort.js:100-127` runs `beet import -s -q -A` without `importConfigArgs(config)` or `-l`, so lyrics are
      fetched with `importLyrics: false`, and a file beets quietly skips counts as sorted. Use the import config and a
      log; a file still there or skipped in the log is failed.
- [x] **A duplicate leaves beets before its file is moved.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:57)
      `check/duplicates.js:598-611` runs `beet remove` and then the move; a failed move leaves the file in the library
      unknown to beets, with no undo record of the removal. Move first, then remove (moving back if that fails), or
      record the removal first.

## 4. Command line and output

- [ ] **Reading the whole library takes seconds.** (p3) [perf] (added 2027-01-01) `musicman search` with a filter all 7,456
      songs pass took 15 s (12.5 s of CPU, on a machine at load 14; `rating:5`, 1,707 songs, 5 s). `readStoredMetadata`
      (`cli/lib/db/read.js`) stats every file and runs one `song_tags` query per song, then every song is parsed.
      Profile it first; reading the tags of all songs in one query is the likely start. `ui` transfers, smart
      playlist counts, `view` and `stats` read the same way.
- [x] **A mistyped path edits the song playing instead.** (p1) [bug] (added 2026-12-29) (done 2026-12-29 22:12) `getTarget`
      (`parser/target.js:14-37`) takes a word as the target only when it exists, else the song MPD plays (edit, view,
      history) or the whole library (playlist); the typo stays an unchecked term. `musicman edit Rated/Jazz/typo.mp3
      mood=Chill` edits the playing song; `musicman playlist Rated/typo -w x` overwrites `x.m3u` with the library.
      Refuse leftover terms for view, edit and playlist that are not filters, assignments or ratings; at least a word
      with `/` or `.mp3` that does not exist.
- [x] **Single-dash words like `-dry-run` are ignored, so edit writes for real.** (p1) [bug] (added 2026-12-29) (done 2026-12-29 22:12) Only
      `/^--\w/` words are reported unknown (`parser/options/switches.js:49`): combined short forms (`-rn`, `-nN`) and
      single-dash long names (`-dry-run`, `-yes`) become terms that view, edit and playlist drop, so `edit DIR
      rating=5 -dry-run` writes. Refuse any `^-[A-Za-z]` word that is not a short form, suggesting the nearest switch;
      the refusal names the long form even for a short one (`-N`).
- [x] **A bare number with a target edits whenever MPD plays.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:12)
      `parser/command.js:10-13` picks edit for any numeric first word while MPD has a song: `musicman 4 Rated/Jazz`
      rates the folder 4, `musicman 4 mood:Chill` rates the playing song; with MPD stopped both are views, and
      `describe.js:59` says a bare number filters ratings. Pick edit only for `musicman 4` alone or an explicit
      `edit`.
- [x] **`edit` without an assignment rewrites every file.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:12) Nothing checks
      `options.assignments` (`commands/edit.js:20-75`): `musicman edit Rated/Rock genre:Rock` (`:` for `=`) asks, then
      rewrites every file with `updateTags({ TXXX: [] })` (new mtime, v2.4 tags to v2.3), records a run and says N
      files updated. Refuse: edit needs field=value or a rating; field:value is a filter.
- [x] **`-i/--include` cannot show fields outside the view's columns.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:12) Columns come
      from `views.table.tags` / `views.list.tags` and `--include` only narrows them (`output/emit.js:27-33`), so
      `search mood:Chill -i artist,title,year -o csv` drops year and `-i es_bpm` shows nothing, though the switch says
      it shows those fields. With `--include`, use its names (library tags and rating) as the columns, in order.
- [x] **`values` refuses rating, which its completion offers first.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:44)
      `commands/values.js:19-31` accepts library tags only; rating is POPM, so `musicman values rating` fails while
      `completion/model.js:46` lists it. Count songs by rating step from the database (a useful view), or leave it out
      of the completion.
- [x] **`db` silently runs one of several action switches.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:44) `commands/db.js:316-372`
      checks backup, excluded, compact, readmit, update in order: `db --backup --update` only backs up. Refuse more
      than one; `db --compact` removes history but is not archived (`:404`).
- [x] **A switch before the command word runs view.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:44) `parser/command.js:15-26` looks
      only at the first word: `musicman -o json sync` views the playing song. Take the first word that is not a switch
      or its value, or refuse a command name elsewhere.
- [x] **Plain errors print as Unhandled Rejection with a stack.** (p3) [chore] (added 2026-12-29) (done 2026-12-30 00:19) Errors thrown by
      view, edit, db, history, playlist, sort, undo, logs, stats, values, search, analyze and menu reach `cli.js`'s
      `unhandledRejection` handler (`cli.js:156-158`): `musicman edit rating=5` with MPD stopped prints "Unhandled
      Rejection Error: No target specified" and a stack. Catch in `run()`, print the message (stack at debug), exit 1.
- [x] **`sort` exits 0 when beets fails, and a dry run is archived.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:44)
      `commands/sort.js:80-91` only warns on `result.failed`, and `archive: true` (`:105`) starts a run and a backup
      for `--dry-run`. Exit 1 on failures; archive unless dry run.
- [x] **Help-format v1 gaps.** (p3) [docs] (added 2026-12-29) (done 2026-12-29 23:44) `logs latest` usage says `[switches]` but its page lists
      none (`--format`, `--fzf`); `recommend list` and `recommend save` have switches but one example; `player bogus
      --help` (also smart, recommend, artists) prints the command's help and exits 0 instead of an error; the
      manpage's EXIT STATUS leaves out 2; the help cache key (`helpCache.js:21-29`) misses `helpLayout.js` and
      `helpExamples.js` (stale help in a checkout only).
- [x] **`playlist` empties the playlist when nothing matched.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:44) With no matches
      `commands/playlist.js:24-42` writes an empty `default.m3u` or `-w` file, so a filter value nobody has
      (`context:Studdy`) wipes it. Warn and leave the file, or need `--yes`.

## 5. Artwork

- [x] **fanart.tv as a source of artist pictures.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 21:08) more pictures per artist and
      1920x1080 backgrounds, by MusicBrainz id. Needs a project API key (registered by the user at fanart.tv, kept in
      `~/.config/musicman/fanart.env` like the Last.fm one); a personal key shows newer pictures sooner. A source
      in `cli/lib/artists/sources.js` beside TheAudioDB, left out without a key; `artist fetch --refresh` then
      adds its pictures to artists looked up already.
      Done in 1.160.0 with fakes only: no key was in place yet, so it is untried against fanart.tv.
- [ ] **Generate artwork when none can be found.** (p3) [feature] (added 2026-11-01) for singles still without a cover, generate one
      (e.g. artist and title over a color derived from the grouping), clearly marked as generated so a real cover
      can replace it later.
- [x] **The cover cache is never pruned and keeps copies (1.6 GB).** (p3) [perf] (added 2026-12-29) (done 2026-12-30 00:19)
      `menu/cover.js:61-90` keys saved embedded art by `file:mtimeMs`, so every tag write saves another copy:
      `~/.cache/musicman/covers` holds 4864 files, 1.6 GB (2026-12-29). Key by a hash of the image bytes and prune by
      age or size, from the daemon once a day.
- [x] **Artist picture files stay on disk when their rows go.** (p3) [bug] (added 2026-12-29) (done 2026-12-30 00:19) `mergeArtist` and
      `setBanned` (`artists/store.js:84-90`, `:160-166`) never delete files, and a source that changes an image's URL
      leaves the old file after `--refresh`; nothing under `artists/` unlinks. Delete the files musicman downloaded
      (never the artist's own) on merge and ban, or a prune of files no row names.
- [x] **Artists whose lookup keeps failing are asked again on every fetch.** (p3) [bug] (added 2026-12-29) (done 2026-12-30 00:19) One stale
      image URL (a 404 in `download`) marks the artist `failed` (`artists/fetch.js:96-104`), and `artistsToCheck`
      always takes failed ones, so every `artists fetch` asks all sources again, at TheAudioDB's 2.1 s a request, for
      ever. A 404 on one picture skips that picture; or back off by `checked_at` and a failure count.

## 7. Spotify sync

Docs: `docs/03-spotify-id.md`, `docs/05-spotify-push.md`.

- [ ] **Try the review listen keys in a real session.** (p3) [test] (added 2026-11-01) ctrl-l (mpv), ctrl-s (Spotify), and ctrl-x in the
      `sync --review` list have only run in tests; MPD is not paused while they play.
- [ ] **Warn when `analyze.idle.busyLoad` is not above `load`.** (p3) [bug] (added 2026-11-15) a background run starts while
      the 15 minute load is under `load`, then stops once other processes keep the 1 minute load over
      `busyLoad` for `busyMinutes`; with `busyLoad` at or below `load` (raising only `load`, as on charon
      2026-11-15) a run can stop itself two minutes after it starts, every 15 minutes. `validateConfig`
      (`common/config/validator.js`) should warn, or `idleSettings` raise `busyLoad` to `load + 1`.

## 8. Downloads and import

Docs: `docs/04-spotify-pull.md`, `docs/06-spotify-sync-runbook.md`.

- [x] **Spotify ids in the MusicBrainz UFID.** (p3) [bug] (added 2026-12-28) (done 2026-12-29 20:22) 306 files under `~/Music/Sorted` hold a
      Spotify track id (22 base62 characters, the same as their `TXXX:sp_track_id`) in the `UFID` frame owned by
      `http://musicbrainz.org`, where a MusicBrainz recording id (a UUID) belongs; 3 more hold something else that is
      not a UUID (found by sleeve, 2026-12-28; e.g. `Rated/Classical/Contemporary Instrumental/Artists/Michael Hedges/
      album/1981 - Breakfast In The Field/01 - Layover.mp3`). sleeve 0.108.0 now ignores a UFID that is not a UUID.
      Review 2026-12-29: the writer is beets, not `discography/download.js` (which takes `recording.id` from
      MusicBrainz): beets' `spotify` metadata source stores Spotify ids in its MusicBrainz fields, so the same
      songs also hold them in `TXXX:MusicBrainz Release Track Id` (309), `Album Id` and `Album Artist Id` (304) and
      `Artist Id` (291), beside real UUIDs in `Release Group Id` and `Work Id` from an earlier match. musicman
      reads them as MusicBrainz ids: `songs.mb_track_id` (309 rows), the `song.mbid` hint of 128 host sync
      changes, and `recommend/library.js`; `artists/library.js` already keeps UUIDs only. Read only UUIDs as
      MusicBrainz ids, repair the files (drop the Spotify ids from the MusicBrainz frames; the Spotify ids are in
      `sp_*` already), and stop new beets imports writing them.
      Done in 1.156.0: check `musicbrainz-ids`; `check --fix` puts the MusicBrainz id linked to each Spotify page
      in its place (about a quarter of a sample of 20 is linked) or removes it; the database and host sync
      keep UUIDs only. No cleanup after imports: musicman's have not autotagged since 2026-11-01 (`-A`), and
      the check finds what a `beet import` run by hand leaves.
- [ ] **Find the videos of all songs.** (p2) [chore] (added 2026-12-09) the search is done: all 7,456 songs were
      searched (2026-12-11, the last 15 on 2026-12-29); 3,432 have a video, 2,607 have none. Left: pick from the
      1,417 unsure ones with `musicman youtube --videos --review` (fzf, one song at a time). A few saved ones will be unofficial
      uploads. The written files are copied again by the next `sync --backup`.
- [x] **Some network calls and yt-dlp runs have no timeout; covers are not checked.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:30)
      `metadata/cover.js:146-156` (`check --fix` covers), `youtube/musicbrainz.js:82-83` and
      `youtube/import.js:110-112` (`execOutput`, also used by discography) can hang for ever; `downloadCover` embeds
      any 200 body, which check then reports as a broken cover. Add `AbortSignal.timeout`, an exec timeout, and refuse
      a body `imageInfo` cannot read.
- [x] **Failed and skipped YouTube downloads stay in the download folder.** (p3) [chore] (added 2026-12-29) (done 2026-12-29 23:30) mp3s
      beets skipped and yt-dlp leftovers (`.part`, `.webm`, thumbnails) stay in `<downloadDirectory>/youtube`
      (`youtube/import.js:240-300`), and a discography release folder whose import keeps failing is never cleaned.
      Remove the partial files of failed items; list what is left with a `--clean`.

## 9. Playback, menu, and shuffle

Docs: `docs/07-menu.md`, README "Spotify shuffle".

- [x] **End the remembered Smart Shuffle when Spotify reports plain shuffle.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 20:29) Kept as on
      since 2026-12-12 though Spotify now reports plain shuffle on. `noteSmartShuffle` (cli/lib/status/smartShuffle.js)
      ignores every reading without `smart_shuffle`; one with `shuffle_state` true contradicts Smart Shuffle (which
      comes with it false) and now ends it, in status, the menu and the notify daemon (`noteShuffleReading`).
- [ ] **Try side trips, `player back` and smart playlists live.** (p2) [test] (added 2026-11-15) side trips, `back` (CLI and
      the menu's `b`), `--main`/`--shuffle`, `--files -` and `musicman smart` have run only against fakes, and
      fzx 0.116.0 builds on them: one side trip and back on MPD, one on Spotify (with someone listening, see
      the Connect drop-outs), `smart save` and `smart NAME --shuffle`, a menu tag press on a playlist tag
      (should be about a second now, `~/.local/state/musicman/logs/*-menu.json`).
- [ ] **See a shuffle continue past its list.** (p3) [test] (added 2026-11-03) the daemon's handoff (queue the next track, then move to
      the playlist) has run only in specs. Set `shuffle.listSize` to 3 or so (1.77.0), shuffle, and listen past
      the third track, once with the desktop app and once on the phone with the app closed
      (`journalctl --user -u musicman-notify` logs a failure).
- [x] **The heart ignores other releases of a liked song.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:13) With another release playing, the rating and tags showed but no heart
      and no playlists: Starcadian - Interspace is liked as the single (4sZ3hUbwzxGo2ERNoekmzI), and the
      Midnight Signals album track (0ViVqX6QDJKUD2sDKYDint, another ISRC, found by its tags) is not.
      `likeFacts` (cli/lib/notify/liked.js) and the playlists of `musicman status` ask only for the playing
      track's id. Now the release the file is linked to counts too: a dimmed heart in the bar,
      the notifications and the menu, and its playlists listed apart in the details and `musicman status`.

## 11. Research and other services

- [ ] **Mood analysis services.** (p3) [feature] (added 2026-11-01) evaluate APIs that tag songs with moods (to fill or suggest the
      `mood` tag and replace the blocked Spotify audio features): bridge.audio, SonoTeller, Cyanite.ai, Musiio, AIMS
      API. Compare coverage, price, whether they analyze uploaded audio or only catalogue ids, and rate limits.
- [ ] **Other music services.** (p3) [feature] (added 2026-11-01) support services besides Spotify (e.g. YouTube Music, SoundCloud) for
      matching, playlist sync, and playback, starting with which ones have a usable API.

## 15. Host sync

Docs: `docs/10-host-sync.md`.

Charon and minerva both keep the full library; a change log in S3 keeps them the same. In build order.

- [x] **`sync --hosts`: pull, apply, push.** (p2) [feature] (added 2026-11-14) (done 2026-12-29 20:30) the `log/<host>/` batches and `hosts/<host>.json`
      position (doc "S3 layout"), applying entries through the edit path as a `sync --hosts` run, conflicts as
      in the doc (newest wins per field, multi value adds and removes merge, pending entries for unknown
      songs), `--status`, `--dry-run`, `--init`; the `hostSync` config block.
      Decided 2026-12-12: S3 through `@aws-sdk/client-s3` (the `musicman-sync` profile); two releases, first
      `--init`, push and `--status`, then pull, apply, conflicts and `--dry-run` (tried live once minerva is
      set up). Its migration waits for no long run to be going. `--init` on charon records its 162,055
      changes as pushed without uploading them.
      Part 1 done 2026-12-12: `--init`, push, `--status` and a push's `--dry-run` (`cli/lib/hostSync/`),
      tried against the real bucket with `--status` only. Left: pull, apply through the edit path as a
      `sync --hosts` run, conflicts, pending entries for unknown songs, a pull's `--dry-run`.
      Part 2 done in 1.157.0 (`cli/lib/hostSync/pull.js`, migration: `host_sync_pending`), with fakes, a temp
      database and a real mp3; not tried live, which needs minerva set up and `--init` on both hosts.
- [x] **Imports travel through S3.** (p2) [feature] (added 2026-11-14) (done 2026-12-30 03:47) import uploads each new song's audio as
      `audio/<hash>.mp3` and writes an `add` entry; applying one downloads and imports it like `sync --import`.
      `hostSync.audio: lan` instead leaves it to `--fetch <host>` over the LAN. Built for S3 only (every song
      `db --update` adds; beets imports it as is); deletes do not travel (decided 2026-12-30).
- [x] **`sync --push` pulls first.** (p2) [feature] (added 2026-11-14) (done 2026-12-29 20:53) with `hostSync` set, a Spotify push runs a host pull
      first and refuses when it fails (`--force`), so a host never pushes playlists without the other's ratings.
- [x] **Daemon runs host sync.** (p3) [feature] (added 2026-11-14) (done 2026-12-29 21:04) the notify daemon runs `sync --hosts` at start and every
      `hostSync.interval`, and `musicman db` shows unpushed entries and the last pull.
- [ ] **Set up minerva.** (p2) [chore] (added 2026-11-14) copy the `musicman-sync` profile (`~/.aws/credentials` and
      `~/.aws/config`) from charon, rsync the library over the LAN, copy charon's database once on the same
      build (matches and history come along), `sync --hosts --init` on both; then rate a song on each and
      check both hosts end up with both ratings. minerva's library goes on `/mnt/data/Music/Sorted` (ext4, 5.4 TB
      free; its root disk has 41 GB for 51 GB of songs), so its `mpd.baseDirectory`, MPD's `music_directory`
      and beets' `directory` point there (decided 2026-12-30).
- [ ] **Deletes travel between hosts.** (p3) [feature] (added 2026-12-30) a song removed on one computer (a
      duplicate `check` trashed, a song deleted by hand) stays on the other: `add-song` travels, `delete` does
      not (doc "Change log entries"). A `delete` entry would move the other host's copy to its own trash,
      undoable there, never removing it outright; guard against a library that is not mounted.
- [x] **A missing or moved file stops host sync for good.** (p1) [bug] (added 2026-12-29) (done 2026-12-29 21:57) `editWrite`
      (`hostSync/command.js:48`) reads the tag with `readTagBuffer`, which throws ENOENT when the database path is
      stale (beets moved the song, no `db --update` since); `applyPull` (`pull.js:275`) does not catch it, so
      `pullChanges` rejects before `hostSync.pulled` moves on. Every later run throws at the same entry: the daemon
      warns every 15 minutes and `sync --push` refuses without `--force`. A malformed `match` value (`JSON.parse` in
      `applyMatch`, `pull.js:232`) stops it the same way. Catch per song, and keep the entries (next item).
- [x] **Host sync drops the entries whose write failed.** (p1) [bug] (added 2026-12-29) (done 2026-12-29 21:57) A song whose write returns an
      Error (read-only file, `replaceFile`'s changed-meanwhile, EACCES on CIFS) is in `failed`, but its entries stay
      in `plan.apply`: they are deleted from `host_sync_pending` and `hostSync.pulled` moves past them
      (`pull.js:276-296`, `:328`), so the other host's change is never applied and the hosts stay different. Keep them
      pending with reason `failed`, count it in `--status`; an Error with `written: true` counts as applied. Test the
      failure paths (`pull.spec.js` checks only the report).
- [x] **Host sync sends the fields analyze and Spotify sync fill in.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 23:04) `es_*`, `sp_*`,
      `rb_*`, `mx_*`, `video_url` are library tags, so push sends their rows and `writableFields` (`pull.js:120`)
      applies them: one background analyze on charon (about 10 entries a song) makes minerva rewrite every mp3, update
      the db and run the beets sort. `compactChanges` (`history/changes.js:148-166`) meanwhile deletes those rows
      after 14 days whether pushed or not, and a host without a field (no `features.fields`) keeps them `unsupported`
      for ever. Decide one policy: leave `isFilledField` fields out of push and pull (each host fills its own), or
      compact only pushed rows.
- [x] **Host sync scans the whole changes table for each entry.** (p2) [perf] (added 2026-12-29) (done 2026-12-29 23:04) `SELECT 1 FROM
      changes WHERE origin = ?` (`pull.js:151`) has no index on `origin`, and `newerHere`'s `(song_hash = ? OR
      song_path = ?)` (`:127`) cannot use `changes_song_hash` (no `song_path` index): two full scans of 162k+ rows per
      entry. Add `changes_origin` (partial, origin not null) and a `song_path` index or a UNION, or load the applied
      origins once per pull.
- [x] **Host sync has no lock across processes.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 23:04) The daemon guards only its own runs
      (`notify/hostSync.js:73-100`). A manual `sync --hosts` or `sync --push` (pullFirst) at the same time can push
      the same first id twice, the later `put` holding fewer rows, so an entry never reaches the bucket
      (`push.js:141-150`); and two processes can apply the same entries to the same file and run beets on it. Every
      publish restarts the daemon, killing a run mid `afterEdit`, and the new daemon starts one at once. Take a lock
      (flock, or skip when `runningRuns` shows a sync), delay the first tick a minute or two, and consider
      `KillMode=mixed`.
- [x] **Host sync entries without an audio hash can never be applied.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 23:04) `songIdentity`
      gives `hash: null` for a song not in the database yet or not hashed (rating a fresh download before `db
      --update`); `entryOf` drops the path, so it goes out as `song: {}` and waits as `unknown-song` on the other host
      for ever (`history/changes.js:66-85`, `push.js:27-45`). Fill a missing hash and ids from `songs` by `song_path`
      at push time; hold back rows still without one and show them in `--status`.
- [x] **The daemon's host sync pushes out the user's sync reports and undo history.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 23:04)
      Every tick is an archived `sync` run (`commands/sync.js:1742`), 96 a day, even when nothing moved: `pruneRuns`
      keeps 200 `sync` runs, so reports of `sync --push`, `--pull` and `--import` go after about two days, each tick
      calls `autoBackup`, and pulls that apply count against `history.keep` (50), pushing the user's own edits out of
      `musicman undo`. Archive a hosts run only when it pulled or pushed something, or name it `sync-hosts` with its
      own keep, and count it apart in `pruneHistory` as menu presses are.
- [x] **Host sync's waiting entries never expire and cannot be listed.** (p3) [feature] (added 2026-12-29) (done 2026-12-30 00:19) Every pull
      parses all `host_sync_pending` rows and looks each song up again (`pull.js:85-89`, `:284-292`); no limit on
      tries or age, `--status` only counts by reason, nothing drops them, and `ON CONFLICT` never updates the stored
      entry. A try or age limit to a given-up state, `--status --verbose` listing them, a way to drop them, and
      `unsupported` ones re-checked only after a config change.
- [x] **Host sync on a copied database reports the other host's rows as lost.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:04) After
      minerva's `--init` on a copy of charon's database, `newerHere` (`pull.js:127`) counts charon's own rows in the
      copy as changes made here, so charon's later changes are listed as lost (the end state is right); `initHost`
      keeps charon's pending rows and `lastPull`. Add `host = <this host>` to `newerHere`; clear those on a copy.
- [x] **Host sync misses conflicts on non-ASCII values.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:04) `lower(value) = lower(?)`
      (`pull.js:135`) folds ASCII only, while `songAssignments` and `mergeAssignments` use `_.toLower`: a newer local
      `mood=+Energique` with an accent does not beat an older remote remove of it. Compare in JS, or store a folded
      value.
- [x] **A large `hostSync.interval` runs host sync every millisecond.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:14) Above 35791
      minutes `setInterval` overflows and fires every 1 ms (`notify/hostSync.js:66`); the validator sets no maximum
      (`common/config/validator.js`). Add `max: 1440` and clamp in `intervalOf`.

## 19. Notify daemon

The `musicman-notify` service: `cli/lib/notify-daemon.js`, `cli/lib/notify/`.

- [x] **The weekly digest can crash the daemon.** (p2) [bug] (added 2026-12-29) (done 2026-12-29 22:54) `digestWeek` opens the library before
      its `try` (`notify-daemon.js:189-191`); `openLibrary` throws on a changed field definition, a newer schema or
      SQLITE_BUSY, the rejection is unhandled, and the handler exits 1: with `report.notify` on, the service
      crash-loops at start and notifications, scrobbling and host sync all stop. Open inside the `try`, or catch both
      calls.
- [x] **Without playerctl the daemon restarts it every 5 seconds.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:14) On ENOENT
      `notify/notification.js:422-435` logs an error and `close` restarts it after 5 s for ever (17,000 lines a day).
      Stop after ENOENT, or back off and log once.
- [x] **A daemon restart can lose the scrobble of the song playing.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:14) After a restart
      (every publish) the song playing counts from that moment (`scrobble/scrobbler.js:142-169`): restarted at 3:00 of
      a 4:00 song, it never reaches half. Credit `min(position, needed)` on the first look, or save the play in
      progress on SIGTERM.
- [x] **The MPD idle watcher misses a silently dropped connection.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:14) No TCP keepalive
      (`common/mpd/MpdClient.js:26-40`): a half-open connection to a remote MPD (suspend, network change) never
      closes, and notifications, scrobbling, `backWhenDone` and `oneAtATime` stop until a restart while the polling
      bar hides it; after an `error` the old socket is not destroyed (`notify/notification.js:348-375`).
      `setKeepAlive(true, 30000)`, destroy the socket, optionally a periodic ping.
- [x] **The weekly digest is marked sent when its notice failed.** (p3) [bug] (added 2026-12-29) (done 2026-12-29 23:14)
      `report/weekly.js:55-62` ignores the `notify-send` error and `:80-81` sets `report.notified` anyway: on a Monday
      login before the notification server is up, that week's digest is lost. Set the meta only on success; maybe
      `After=graphical-session.target` in the unit.
- [x] **`musicman.log` grows without limit.** (p3) [chore] (added 2026-12-29) (done 2026-12-29 23:14) Every run and the daemon append to it
      at debug level (39.7 MB, `utils/logger.js:158-167`), and the daemon keeps its descriptor, so an outside
      logrotate leaves it writing to a deleted file. Rotate past a size, reopen in the daemon when the file was moved,
      maybe info level for the daemon.
- [x] **One MPD state read is two connections that can disagree.** (p3) [perf] (added 2026-12-29) (done 2026-12-29 23:14)
      `player/players.js:169-175` sends `status` then `currentsong`, each on a new connection: about 8 connections per
      MPD event in the daemon, and at a track change `elapsed`/`duration` can be one song's and `file` the next's
      (wrong scrobble length, bar time). Send both as one command list.

## 20. Web interface

Spec: `docs/17-web-interface.md`.

- [x] **Browse the library in the page.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 09:31) Phase 1: songs with filters and counts, albums,
      artists, covers and artist pictures in `musicman ui`, read-only, and the page as a user service.
- [x] **Edit tags and ratings in the page.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 09:52) Phase 2: one song or many, a before/after
      preview for many, each edit one run to undo, the history of a song; paths that change when beets sorts.
- [x] **Control the players from the page.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 10:14) Phase 3: a bar for MPD and Spotify, the
      queue, play and add songs, albums and searches, going back.
- [ ] **Playlists in the page.** (p2) [feature] (added 2027-01-01) Phase 4: smart, MPD and Spotify playlists in one section,
      and hand-made ones to reorder, kept as MPD playlists with an optional copy on Spotify.
- [ ] **Discover and maintenance in the page.** (p3) [feature] (added 2027-01-01) Phase 5: rating unrated songs, shuffle,
      recommend, discography, charts; check, sync, report, sort; analyze, youtube, musixmatch and db jobs.

## Completed

### 6. Database (completed 2026-11-15)

Docs: `docs/02-database.md`.

### 14. Management page (completed 2026-11-03)

`musicman ui`: `cli/lib/ui/`.
