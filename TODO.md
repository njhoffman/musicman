# TODO

Tracks known issues, refactoring, and planned features, grouped by area; open items first in each section.
Check items off (`- [x]`) in the commit that resolves them; `/todo` and `/todo-pop` (from `~/.shell`) show
open/done counts and pick items. Every item has a priority, `(p1)` high, `(p2)` normal, or `(p3)` low, and a
category: bug, feature, refactor, docs, test, chore, or perf. `(due YYYY-MM-DD)` adds a date and an OVERDUE
flag. Feature specs live in `docs/`.

Reviewed: 2026-12-29

## 3. Library data

- [x] **Try recommend with a Last.fm key.** (p3) [test] (added 2026-12-10) (done 2026-12-10 21:11) the Last.fm source (`cli/lib/recommend/sources.js`) is
      written from its documented answers; API keys need a Pro account since 2026-12-01, so it never ran live.
- [x] **Recommend command.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 20:21) `musicman recommend`: similar songs in a Spotify
      playlist, playlists of recommendations, accepting and ignoring them.

- [x] **Mood suggestions go stale.** (p3) [feature] (added 2026-12-04) (done 2026-12-11 14:40) `es_mood_suggested` is written only by `analyze
      --suggest-moods`, so songs the background analyze adds later get none, and new hand-given moods teach
      nothing until it runs again. Run it after each idle analyze run that analysed songs (seconds to plan; it
      writes only the songs whose suggestion changes), or from the daemon once a day.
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
- [x] **Show mood/theme labels the library does not use yet.** (p2) [feature] (done 2026-12-04 19:59) Once the background analyze
      has filled `es_moodtheme_scores` (about 6 hours with 2 idle workers), rank each song's labels by how
      far above the library's average for that label it scores, leave out the themes (advertising,
      background, children, christmas, commercial, corporate, documentary, film, game, holiday, movie,
      soundtrack, sport, trailer, travel; a setting), and show the best two that are not one of the song's
      or the library's moods on the menu panel's `suggested` line. Needs the per-label means and spreads
      from the database (cheap: one pass over the scores).
- [x] **Run `check --fix` on the library.** (p2) [chore] (done 2026-11-01 20:13) 2026-11-01: trial on Bigbeat & Dubstep (97 files,
      `20261101-192452-check`), then the library (5934 files, `20261101-195235-check`); a dry run after finds
      nothing to repair. Left for a decision: 784 cases (613 `Comment` vs COMM, 393 of them where COMM holds
      only iTunNORM; LABEL, AlbumArtist, COMPOSER, ISRC; 4 name groups with differing values).
- [x] **One ReplayGain spelling.** (p3) [chore] (done 2026-11-01 20:13) uppercase, as beets' mediafile creates new frames (it
      matches existing ones in any case): the `gain` tag id is `TXXX.REPLAYGAIN_TRACK_GAIN` in
      `~/.musicmanrc.yml` (2026-11-01), so `check --fix` renames all four ReplayGain fields to uppercase.
- [x] **Keep sleeve's timed lyrics from beets.** (p2) [bug] (done 2026-11-03 11:46) beets writes its stale copy of the lyrics with any
      file write (`modify`, `write`, `replaygain`, ...), over the LRC sleeve put in `USLT`. The `keeplrc` beets
      plugin (`cli/share/beets/keeplrc.py`, 2026-11-03) keeps LRC lyrics out of those writes; musicman's own
      writes were checked to keep `USLT` and `SYLT` (`lib/beets/lyrics.spec.js`).
- [x] **Copies of a song in two rating playlists.** (p2) [chore] (done 2026-11-03 17:24) `check --only=exclusive` (2026-11-01): 82
      songs whose linked files disagree on a rating or grouping playlist (e.g. 311 - Beautiful Disaster on
      Transistor at 5.0 and on Live at 4.5). Push no longer adds such tracks (1.42.0, `Conflict` column), but
      the ones already in two playlists stay there. Decide per song: one rating for both, or unlink the copy
      matched to the wrong recording (often a live file matched to the studio track), then remove the
      track from the playlist it no longer belongs in. Done 2026-11-03: the last 23 songs decided one by one;
      15 duplicate files trashed, 3 wrong recordings unlinked, 31 Spotify changes; the check reports none.
- [x] **`check --only=exclusive` says "not in the library" for songs it has.** (p3) [bug] (added 2026-11-03) (done 2026-12-11 16:40) a playlist track that is
      another release of a library song (same ISRC) is reported as not in the library: on 2026-11-03 Nas - If I
      Ruled the World, Incubus - Talk Shows on Mute, and Goldfrapp - Ooh La La all have rated files. Name the file
      and its rating, since that decides which playlist the track belongs in. `cli/lib/check/playlists.js` links
      tracks to files by track id only (`pathsByTrack`); the ISRC lookup the player and notifications use since
      1.96.5 (`trackIsrc`, `releaseTrack` in `cli/lib/sync/releases.js`) could link them (checked 2026-12-04).
- [x] **`sync` can read a playlist as it was just before a change.** (p3) [bug] (added 2026-11-03) (done 2026-12-11 16:43) on 2026-11-03 the first
      `sync --dry-run` after removing tracks through the Web API still showed the old playlists, and the next one
      was right (twice). Cause found 2026-12-04: right after a write, Spotify answers a playlist's `snapshot_id`
      from before it for a while, so the unchanged-snapshot check skips the fetch. The push (1.99.1) and the menu
      now keep the cache from their own writes; `musicman undo` of a push and any other Web API write still rely on
      the next refresh, so a sync right after one can act on the old playlist (e.g. a `--pull` taking a tag off
      for a stale `-Spotify`). Have undo keep the cache too (`recordChange`, `noteSnapshot`).
- [x] **Rare values found by `check`.** (p3) [chore] (added 2026-11-01) (done 2026-12-12 04:25) on 2026-12-12: mood:Hope, Love, Solitude (1 each,
      new), Bluesy (2), Dark, Folksy, Groovy (3 each), and picks:Jeremy (1); keep, merge, or rename each. Kept all: some come from new suggested tags; merge later if they stay rare.
- [x] **`check` duplicates miss copies that share only an ISRC.** (p2) [bug] (done 2026-11-27 12:47) `Unrated/_Singles/Coldplay -
      Clocks.mp3` and its album copy shared only an ISRC. An ISRC rule (TSRC and `sp_isrc` pooled, other
      recordings left out) finds 65 new groups on the 2026-11-27 library; `_Singles` losers to any Rated
      copy now go to the trash.
- [x] **Other recordings named only by their release.** (p3) [bug] (added 2026-11-27) (done 2026-12-12 04:27) `otherRecording` reads version words
      from the file name only (`versionWords`, `cli/lib/check/duplicates.js:49`), so Coldplay `Lost@` (live)
      and Boards of Canada's Peel Session `Happy Cycling` were taken for copies of their album tracks, and
      `And She Was (early version)` slips through (`early` is not a version word). The manual `recording`
      field (1.101.0) covers them once set: set it on those three now, and add `early`. Folder names are no
      safe signal (`Live Through This`); maybe the beets `albumtype`/MusicBrainz secondary types, or
      Spotify's ISRC differing from TSRC. Also from the 13 copies cleared on 2026-12-04: 7 are matched again
      (check Aquarius is not "Version 3" from Balance 026); Coldplay Sparks, Careful Where You Stand and
      Radiohead Just still wait in `sync --review`; the Cypress Hill pair is matched by ISRC but keeps its
      `recording` field: clear it if they are the album recordings.
      Done 2026-12-12: `early` is a version word; `recording` set to live (Coldplay `Lost@`), Peel Session
      (Boards of Canada `Happy Cycling`) and early (`And She Was`). The Cypress Hill pair keeps its field: its
      ISRCs and lengths (+5 s) differ from the album's. Sparks, Careful Where You Stand and Just still wait in
      `sync --review`.
- [x] **Reject a match that was accepted.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:04) the Boards of Canada single
      `1998 - Aquarius/01 - Aquarius.mp3` is matched (by search) to `Aquarius (Version 3)` from Hernan
      Cattaneo's Balance 026, a wrong match; `sync --review --reject` only takes matches waiting for review.
      Add a way to reject a confirmed match by path (`sync --reject PATH`, or `--review` over matched songs),
      clearing its sp_ fields as review rejection does.
- [x] **Review the 105 Artists copies let back in.** (p2) [chore] (done 2026-12-04 10:06) 1.94.0 readmitted the 91 Artists copies
      earlier `check --fix` runs excluded (70 compilation, 15 single release, 6 EP); 1.95.0's
      `check --fix` unrates them (rating moved to the kept copy). The 14 numbered copies with the same
      audio (`Mickey Mouse Operation/*.1.mp3`) stay in the trash. List and plan:
      `~/.cache/musicman-review/`. 26 rated ties under Artists are left to `check --pick`; some are other
      recordings to skip (`Right Where It Belongs V.2`, `Lost@`, the `Acoustic` EP).
      Done 2026-12-04: 61 `_Singles` copies trashed (`check --fix --trash-only`, 1.100.0); 10 copies marked
      as other recordings with `TXXX.recording` (1.101.0: Coldplay Acoustic EP, Radiohead Drill EP and 4
      singles, 2 Cypress Hill compilation tracks) and re-matched; the other 81 unrated, every one with the
      same rating as its kept copy; pushed (211 track changes). Review: `~/.cache/musicman-review/unrates-2026-12-04.md`.
- [x] **Grouping-only playlists include unrated duplicate copies.** (p3) [bug] (added 2026-11-27) (done 2026-12-11 14:50) Copies unrated by
      `check --fix` stay in the library, so local playlists filtered on grouping alone
      (`grouping:IndieRock.Artists`) list a compilation copy beside its album copy. Spotify sync is safe
      (`sync.scope: rating:4`). Add a rating term to those filters, or a scope for local playlists.
- [x] **`check --fix`.** (p2) [feature] (done 2026-11-01 12:54) `musicman check --fix` (docs/08-check.md): names, standard,
      spotify-id, multi, case, and drift, after one confirmation, recorded for `musicman undo`.
- [x] **Clean up duplicate TXXX fields.** (p2) [chore] (done 2026-11-01 12:54) `check --fix` renames each name to its most used
      spelling (the configured tag id or a `check.names` entry first); running it is the item above.
- [x] **`check` command (report).** (p2) [feature] (done 2026-11-01 03:35) `musicman check` reports every planned check without
      changing anything (`docs/08-check.md`); repairs are the open `check --fix` item.
- [x] **Clean up context and mood values.** (p2) [chore] (done 2026-10-28 22:58) fixed `mood:Ubpeat`, moved values between context, mood,
      and picks, removed `mood:Dirt`, renamed `mood:Very Mellow` to `Placid`.
- [x] **Remove and rename recommend labels.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:25) `recommend rm LABEL` and `recommend
      rename OLD NEW`: labels can be listed, played and saved, so Recommended only grows.
- [x] **A tag write that is cut off destroys the mp3.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:12) `node-id3` reads the
      file, then truncates and writes it in place (`cli/lib/metadata/write.js:104`); a kill, full disk or
      power loss in between leaves part of it (reproduced with a file size limit: 129 KB became 40 KB, only
      an Error returned). `keepingFrames` writes twice, holding the unknown frames in memory, and nothing
      notices a file sleeve or beets changed since it was read. Write a temporary file beside it, fsync,
      check mtime and size, rename.
- [x] **A rating out of range or not a number erases the rating.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26) `musicman
      45` (for 4.5), `musicman 8` or `rating=abc` writes 0 (`cli/lib/parser/options/assignments.js:11`,
      `toRating` in `metadata/write.js`); with several files, to all of them. Refuse anything but half steps
      from 0 to `rating.max`, and escape the dot of the pattern (`4:5` passes).
- [x] **`edit` and the menu report success when the write failed.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26) Both drop
      the Errors `saveMetadata` returns (`cli/lib/commands/edit.js:44`, `commands/menu.js:68`): a read only
      file keeps its tags, exit 0. Log each, set the exit code, throw in the menu.
- [x] **`edit` writes every library field back.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26) `mergeAssignments`
      (`cli/lib/metadata/write.js:87`) returns all the fields read before the question, so a rating or tag
      set while it waits is reverted, and POPM's play counter is reset. Write the assigned fields only,
      reading the file again for `+` and `-`.
- [x] **One file moved by beets ends a whole analyze or `--videos` run.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      `updateDatabase({ files })` stats its list unguarded (`cli/lib/db/update.js:113`): rating a song in
      the menu between flushes moves it, and the ENOENT ends the run. Count a file that is gone as failed
      (and follow `moved`).
- [x] **`check --fix` can trash a numbered copy without keeping its rating.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      An unrated `Song.mp3` and a rated `Song.1.mp3` with the same audio in an Unrated album give no copy to
      keep (`planGroup`, `cli/lib/check/duplicates.js`), and the rating is merged only into one. Keep the
      original.
- [x] **`recommend check` likes library songs whatever their rating.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      A recommended library song rated 4.0 after it came in is added to Liked Songs (`likedRating` 4.5) and
      shows as DECIDE from then on (`cli/lib/recommend/decide.js`, `checkPlaylists`). Pass `like: false` for
      a song of the library, as the menu does.

## 4. Command line and output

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
- [x] **Long runs show no progress without a terminal.** (p3) [feature] (added 2026-12-04) (done 2026-12-11 14:37) `logger.progress` draws only on a
      TTY, so `analyze --suggest-moods` (4751 files, about 1.5 hours on 2026-12-04), `--restyle`, and `check
      --fix` run from a script, `musicman ui`, or a background job print nothing between their first and last
      lines. Without a TTY, log a plain progress line every 5% or every minute.
- [x] **CLI startup costs over a second before any work.** (p3) [perf] (added 2026-11-05) (done 2026-12-11 16:39) `musicman --version` took 1.1s of CPU and 1.6-2.4s
      of wall time on the installed build under heavy load; again 2026-12-04 at a load of 3: 1.0 to 1.8 s wall,
      0.8 to 1.5 s CPU, so it is not the load. Every one-shot use (`player toggle` from a key or bar click, `status`) lags by
      that much. Profile with `node --cpu-prof` and lazy-load the heavy requires in `cli/lib/cli.js`.
- [x] **`check --fix` for duplicates.** (p2) [feature] (done 2026-11-02 15:20) rules (other recordings cleared, Rated over
      Unrated, file over numbered copies, album > EP > single > compilation), merged multi values and newer
      rating, fzf picks and confirmation, trash with beets removal, undo (file_changes, migration 8), and
      the Duplicates tab of `musicman ui`. 2026-11-02 plan on the library: 271 groups, 183 copies removed,
      47 matches cleared, 47 groups to pick.
- [x] **Live copies keep their studio match.** (p2) [bug] (done 2026-11-02 18:46) the fix rejected the studio match, but the live
      file's ISRC (beets wrote the studio one) matched the next studio edition, and the plan listed copies
      linked to nothing as "re-match" forever. 1.56.0: live songs only match live tracks, unlinked copies
      leave the group.
- [x] **`match recheck` for live files on studio tracks.** (p3) [feature] (done 2026-11-02 22:05) Done in 1.59.0 (31 live files on
      studio tracks and 1 the other way on the 2026-11-02 library). matches made before 1.56.0 that
      link a live file to a studio track stay until a duplicates fix clears them; `sync match recheck` only
      compares titles. It could send live/studio disagreements to review too (live folder or album against
      `sp_album`).
- [x] **Manage excluded songs.** (p3) [feature] (done 2026-11-02 22:10) Done in 1.60.0: `db --excluded` and `db --readmit [path]`
      (CLI only; a page list was left out). songs `check --fix` took out of the library (table
      `excluded_songs`, files kept) can only come back through `musicman undo`. A command or a page list
      to show them and let one back in (e.g. `db --include <path>`) would help once the undo history is
      pruned (`history.keep`).
- [x] **Rating conflicts use the file time.** (p3) [bug] (done 2026-11-02 22:13) Done in 1.62.0 with `songs.rated_at` (migration 11)
      rather than the undo history, which keeps only 50 runs. `check --fix` gives the kept duplicate the rating of
      the newest copy by mtime, but any tag write (an artwork repair, a sync --match refresh) makes a file
      newer without a new rating. The POPM change times in the undo history (`tag_changes`) would tell when
      each rating was set, for runs still kept (`history.keep`).
- [x] **`check --fix` reads the candidate files a second time.** (p3) [perf] (done 2026-11-03 00:53) the report reads every file, then
      `planFixes` (`check/fix.js`) reads each candidate again; on a messy library that is most of it. Keeping
      the raw frames of candidates from the first pass (without APIC images) would skip the second read. Done
      differently: the second read takes the tag alone (`readTagRaw`), 7 times faster cold, nothing kept.
- [x] **Progress bar and colored output for `check`.** (p2) [feature] (done 2026-11-01 23:43) `progressBar` with ETA per phase; report
      and plan colored like the sync plan (`output/check.js`).
- [x] **Complete tag values and run ids in zsh.** (p3) [feature] (done 2026-11-01 04:22) node needed 0.35-1.9 s per Tab, so the script
      reads values with the `sqlite3` command (about 20 ms) and globs the runs directory, both paths fixed at
      generation like the field names.
- [x] **Complete `spotify` and `shuffle` arguments in zsh.** (p3) [feature] (done 2026-11-01 04:22) `spotify` declares its setting
      `pairs`; `shuffle` completes `liked`, the cached `spotify_playlists` names, and filters.
- [x] **Unquoted `~field:` exclusions do not complete in zsh.** (p3) [feature] (done 2026-11-01 04:22) the script is `#compdef musicman
      -tilde-`: fields for musicman, `_tilde` for other commands. Another plugin binding `-tilde-` later wins.
- [x] **Smarter terminal fitting.** (p3) [feature] (added 2026-10-20) (done 2026-12-12 05:29) for the table view: shrink the widest columns instead of dropping
      the rightmost ones.
- [x] **List headers and table row separators.** (p3) [feature] (added 2026-11-01) (done 2026-12-12 05:29) honor `views.list.headers.visible` (the list view
      ignores it; the table view honors `views.table.headers.visible`) and implement
      `views.table.separators.horizontal`, or remove both options.
- [x] **Divider above the status line.** (p3) [feature] (done 2026-11-02 14:15) draw a dim full width rule above the footer progress line so
      it stands apart from the log lines scrolling above it (redrawn with the footer, cut to the terminal width).
- [x] **Now playing screen.** (p2) [feature] (done 2026-11-01 01:05) `musicman status` (and bare `musicman` while a player plays or is
      paused): Nerd Font icons, a progress bar, the library fields, and for Spotify the cached playlists holding the
      track; `--watch` redraws it, `--format json` for status bars.
- [x] **`status` command.** (p2) [feature] (done 2026-11-01 01:05) the active player and its modes, the song with its rating and tags, and
      where it plays from: the MPD queue position, or the Spotify context from `GET /me/player`.
- [x] **`status --watch` misses tag changes until the track changes.** (p3) [feature] (added 2026-11-01) (done 2026-12-12 05:27) watch mode reads a song's tags
      and Spotify context once per track, so a rating set from the menu while it is open shows on the next track.
      Re-read them when the file's mtime changes, or every few seconds.
- [x] **Show the playing track list of `musicman shuffle` in status.** (p3) [feature] (done 2026-11-01 04:12) `shuffle` stores its order
      (meta `shuffle.order`); status shows `shuffle "<source>"` for a track in it played without a context, or
      when the shuffle playlist plays.
- [x] **Duration and size in `stats`.** (p3) [feature] (done 2026-11-01 01:05) checked 2026-11-01: `total_duration` and `total_size` are
      filled from the database and from `--files` reads alike (20 min, 21 MB for `Rap-R&B/Singles` both ways), so
      no switch is needed.
- [x] **`--dry-run` on the remaining writing commands.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:06) `save`, `playlist -w`,
      `history --put-back`, `smart save` and `rm`, `charts --spotify`, `db --compact` and `--readmit`.
- [x] **`--format json` on the remaining listings.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:10) `undo --list`, `recommend list`,
      `discography` (and `--suggest`), `charts`, `db` stats and `--excluded`, `scrobble status`, `player
      queue` and `player status` (status bars and scripts read these). Give each its `formats` in helpText.
- [x] **Complete the remaining operands.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:15) `db --restore NAME` (backup names),
      `history --put-back ID` (change ids of the song), `sync --keep-local PATH` (library paths), `charts
      COUNTRY` (country codes).
- [x] **A weekly digest.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:47) `musicman report [--since 7d]`: songs rated and imported,
      tags changed, most played (scrobbles), Spotify changes pulled and pushed, and what waits (unrated,
      review, manifest); optional as a notification from the daemon on Mondays.
- [x] **`--format` completed values commands reject.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:04) helpText `formats`
      per command feeds zsh, bash and a spec; smart completes tsv.
- [x] **Unknown and unsupported switches are ignored, so `--dry-run` writes.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:15)
      `edit t.mp3 title=X --dry-run` changes the file, and `check --fix --dryrun --yes` (a typo) would
      repair for real: `cli/lib/parser/options/switches.js` takes every switch for every command, and a
      mistyped one is a search term. Refuse a switch the command does not list and any other `--word`
      (before a `--`); `youtube --videos --review` must honor the dry run; give `edit` a real one that shows
      its table of differences.
- [x] **`musicman logs` reads 1.5 GB of run reports.** (p1) [perf] (added 2026-12-11) (done 2026-12-11 12:22) `listRuns`
      (`cli/lib/utils/runs.js:118`) parses every report; 64.7 s and 2 GB of memory for 770 of them on
      2026-12-11, once per cursor move in `logs --fzf`. The sync reports hold the whole plan (up to 34 MB).
      Store counts, parse only the run asked for, and shrink or prune the old ones.
- [x] **`field=value` is cut at a second `=`, and loses its double quotes.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26)
      `cli/lib/parser/options/assignments.js:7`: `video_url=https://www.youtube.com/watch?v=ID` writes
      `.../watch?v`, `title=12" Mix` writes `12 Mix`. Split at the first `=`, and strip only a pair of
      quotes around the value.
- [x] **A switch's value that is also a file name becomes the target.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26)
      `getTarget` (`cli/lib/parser/target.js:15`) looks through the raw arguments: where a folder `a`
      exists, `playlist title:E -w a` writes over `default.m3u`. Parse the switches first. Also make the
      folder of a `-w "Folder/Name"` that does not exist, as documented.
- [x] **Command line mistakes show as "Unhandled Rejection".** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:26) `view -i` (no
      value) and `view --format=xml` (`cli/lib/cli.js`, switches parsed outside the `try`). Have
      `parseSwitches` say which switch needs a value.
- [x] **Closing a pipe early is an unhandled error.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) `musicman view DIR
      --format=csv | head -1` prints `write EPIPE`, and a command that writes stops halfway with its report
      left running. Exit quietly, or go on without output when the run is archived.
- [x] **An empty section in `~/.musicmanrc.yml` crashes every command.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46)
      A bare `logger:` is null and replaces the defaults (`buildConfig`, `common/config/index.js`). Take it
      for absent, and expand `~` in `mpd.baseDirectory` and `playlist.outputDirectory`.

## 5. Artwork

- [x] **Fetch missing artwork for singles.** (p2) [feature] (done 2026-11-02 12:38) `check` `artwork`: `check --fix` embeds the Spotify album
      cover (every song without one, not only singles). beets fetchart cannot cover singletons, so songs not on
      Spotify stay left for you.
- [x] **Covers of identified singles.** (p2) [feature] (done 2026-11-22 03:46) singles kept the default image (`library.defaultCover`,
      1326 files, 914 of them matched) after being matched on Spotify. Done 2026-11-22: `sync --match` and
      review accept embed the Spotify album cover over the default image (or none), marked as from Spotify,
      artwork a file came with is kept; rejecting a linked single puts the default image back; `check --fix`
      does the backlog and gives unmatched singles without a cover the default image; status, notifications
      and the menu show `sp_album` for singles played from MPD. The album tag stays the genre group.
- [x] **Name the singles albums `<Genre> Singles`.** (p3) [chore] (added 2026-11-22) (done 2026-12-11 17:44) the album tag of singles groups them by genre
      but is named inconsistently: "Handpicked Indie-Rock", "Handpicked Indie Rock", "Indietronica &
      Trip-Hop" (69 files), "Unsorted Singles". Rename to one scheme, e.g. "Pop-Rock Singles", from the
      grouping (`grouping:PopRock.Singles`), with a `check` that reports singles off the scheme and a fix
      that writes it; keep `album:Unsorted Singles` working in the beets path rules or rename it too.
- [x] **Cover checks read whole mp3 files.** (p2) [perf] (done 2026-12-04 00:32) `embeddedCover` reads the file in full on each call.
      `embeddedCover` (`cli/lib/metadata/cover.js:60`) gives node-id3 the path, which `readFileSync`s the
      whole mp3 (the problem `readTagBuffer` solved for `readMetadata`, see the Completed "Read only the
      tag" item). The `artwork` check (`cli/lib/check/library.js:457`) calls it, synchronously, for every
      matched single that has a cover. That is every one of the ~914 matched singles, on every `musicman
      check` run, even after the backlog fix, because a Spotify cover still has to be read to tell it from
      the default image. `spotifyCovers` and `rejectReview` (`cli/lib/sync/match.js:201`, `:833`) do the
      same per match. Fix: `NodeId3.read(readTagBuffer(file), { include: ['APIC'] })`, with null for a file
      without a tag.
- [x] **Artist pictures, several per artist, for sleeve and backdrop.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 15:19) presets that show
      the artist instead of the album cover, or beside it, with a picture picked at random from several. musicman
      owns the pictures, as it does covers: a picture belongs to the artist, not the song, so fetching it on every
      song load would need a cache keyed by artist (names, aliases, featured artists), which is library work.
      Decided 2026-12-12 (with backdrop's session):
      - Both library artists and Spotify-only ones: a batch fetch for the library (a `check`, or a step of
        `sync`), and an on-demand command (e.g. `musicman artists pictures NAME --json`) that answers from the
        cache or fetches now, for an artist playing from Spotify that the library does not have. The next song
        by that artist finds them cached.
      - Both kinds: wide backgrounds (16:9, for full-screen looks and maybe backdrop wallpapers) and portraits
        (placed like the cover); the index says which each one is, with its size.
      - Sources, checked for current APIs and terms before building: fanart.tv (several pictures per artist,
        1920x1080 backgrounds; needs an API key and the artist's MusicBrainz ID), TheAudioDB (thumb, banner,
        a few backgrounds; keyed), Spotify (one photo in sizes, already cached in `spotify.artistImageDirectory`
        for credited artists: the fallback), and the user's own files, which win: `artist.jpg`, `fanart.jpg` and
        `extrafanart/` in the artist's folder (Kodi's layout). Last.fm gives no real artist images.
      - A ban for a bad picture (kept across fetches), and pictures added by hand.
      - A promise in `docs/09-contract.md`: where the pictures and their index live, the index's form (artist
        key, kind, size, source), and the on-demand command; sleeve reads only that.
      Then, in the other projects (their TODOs once the contract exists): sleeve serves `/art/artist` beside
      `/art/current`, picks one at random per song (or rotates through them on a long one), samples its colors
      like the cover's, and its page gets looks for it (e.g. `background: artist`, the artist behind the cover);
      backdrop's presets choose those looks, and its automatic preset can prefer the artist picture when the cover
      is missing or poor.
      Decided 2026-12-12 before building: fanart.tv left out until there is a key (below); the index in the database
      (`artists`, `artist_pictures`, the `artist_picture_files` view) rather than an index.json; the library
      fetch its own command (`musicman artists fetch`), not a step of sync; the MusicBrainz id of a Spotify-only
      artist from MusicBrainz's link to its Spotify page, not a name search. Done: `musicman artists` (pictures,
      fetch, ban, unban, add), docs/16-artist-pictures.md, the contract section. sleeve's and backdrop's parts
      go in their TODOs.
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

- [x] **A push does not record what it added or removed.** (p2) [bug] (done 2026-12-04 04:33) after `sync --push` the cache refresh
      (`refreshCache` in `cli/lib/sync/cache.js`) found the pushed playlists unchanged (Spotify answers the
      playlist's `snapshot_id` from before the writes for a while), so `recordSynced` stored the old state: on
      2026-12-04, 30 tracks added to Bigbeat & Dubstep were not recorded, and 3 of them regrouped right after
      showed as +Spotify (a `--pull` would have tagged them back) instead of Prune. Fixed by hand that day.
- [x] **Use the Liked Songs playlist view everywhere.** (p2) [feature] (done 2026-11-05 16:16) `sync.likedPlaylistId` (the playlist the player
      reports while playing Liked Songs) lists local files and follows the app in both directions, tested 2026-11-05.
      Sync's cache and snapshots read it (`fetchLiked` in `cli/lib/sync/cache.js`), so the plan, `sync --export`, status,
      the menu, and the bar heart see local likes; `--confirm` remains only as the fallback without it.
- [x] **Prefer the original album over compilations.** (p2) [feature] (done 2026-11-02 12:38) `releaseRank` among same-recording candidates
      (own album by name, album, single, compilation, various artists); `sync --match --recheck` looks compilation
      matches up again. Probable album versions are only reported (a review reject would unlink the song).
- [x] **`sync --push` export.** (p2) [feature] (done 2026-11-02 20:29) `sync --export` (1.57.0): `files/` with every song Spotify lacks
      (for the phone and the desktop app), `stage/` with one playlist's songs to drag at a time, and a
      `README.md` checklist. Tried 2026-11-02: the desktop app lists all sources as one Local Files list and
      a local entry plays from any file with the same tags, so one subfolder per playlist was dropped.
- [x] **Verify pushed local files.** (p2) [feature] (done 2026-11-02 20:29) each `sync` matches the playlists' local tracks to the
      exported songs (artist, title, length within 2 s): the `Local files` column, the checklist, and the local
      tracks that are none of the songs. Completed songs stay in `files/`, which is what plays them.
- [x] **Desktop playback of local files.** (p2) [chore] (done 2026-11-02 20:54) the apt `spotify-client` 1.2.63 only loads ffmpeg 4.x
      (`libavcodec.so.54`-`.58`); the system has `.61`. Done 2026-11-02 in `~/.shell` 0.58.0: the spotify
      recipe builds a minimal ffmpeg 4.4.5 into `~/.local/lib/spotify-ffmpeg` and links it into
      `/usr/share/spotify` (the client's RUNPATH is `$ORIGIN`); `spotify.update` keeps it across upgrades.
- [ ] **Try the review listen keys in a real session.** (p3) [test] (added 2026-11-01) ctrl-l (mpv), ctrl-s (Spotify), and ctrl-x in the
      `sync --review` list have only run in tests; MPD is not paused while they play.
- [x] **Spotify artist metadata for every credited artist.** (p3) [feature] (done 2026-11-02 22:47) `fetchDetails` only fetches
      `artists[0]`, so genres, popularity, and photos of featured or second artists are never stored. Decide whether
      the extra artist requests are worth it and how multi value fields would hold them.
- [x] **Spotify audio features.** (p3) [feature] (done 2026-11-03 11:39) populate acousticness, danceability, energy, instrumentalness,
      key, liveness, loudness, mode, speechiness, tempo, time_signature, valence. Blocked: `/audio-features`
      and `/audio-analysis` return 403 for this app (checked 2026-10-20); needs another source (see section 11).
      Done 2026-11-03: `sync --features` from ReccoBeats by Spotify track id (`lib/sync/features.js`), tempo to
      TBPM, key to TKEY, the rest to `rb_*`; still 403 from Spotify that day.
- [x] **Audio features for the songs ReccoBeats lacks.** (p3) [feature] (done 2026-11-03 14:47) about 17% of sampled tracks are unknown to
      it, and ~1600 songs have no Spotify id. Analyse the files themselves with Essentia (its music extractor, e.g.
      through the beets xtractor plugin), which also gives mood probabilities (happy, sad, party, relaxed,
      aggressive) for the mood analysis item. Needs the standalone extractor binary and models (beets runs on
      Python 3.14, which Essentia does not support yet), and hours for a first pass. Done 2026-11-03:
      `musicman analyze` (Essentia has Python 3.14 wheels after all, run through `uv`): tempo and key where
      empty, `es_danceability` and five `es_mood_*` probabilities, resumable, about 7 to 9 hours for the library.
- [x] **Analyse in the background while idle.** (p2) [feature] (done 2026-11-15 01:32) `musicman analyze --idle` and the
      `musicman-analyze.timer` (`just install`, every 15 minutes): starts when the 15 minute load is under 1 and
      on AC power, 2 workers at idle priority, finishes the files in progress and stops on battery or when
      other processes keep the load up (`cli/lib/analyze/idle.js`); a lock keeps manual and background runs apart.
- [ ] **Warn when `analyze.idle.busyLoad` is not above `load`.** (p3) [bug] (added 2026-11-15) a background run starts while
      the 15 minute load is under `load`, then stops once other processes keep the 1 minute load over
      `busyLoad` for `busyMinutes`; with `busyLoad` at or below `load` (raising only `load`, as on charon
      2026-11-15) a run can stop itself two minutes after it starts, every 15 minutes. `validateConfig`
      (`common/config/validator.js`) should warn, or `idleSettings` raise `busyLoad` to `load + 1`.
- [x] **A file the analysis worker dies on is retried forever, silently.** (p2) [bug] (done 2026-11-28 07:16) `analyze` counts a
      file as left, not failed, when its worker exits without a result line (`cli/lib/analyze/essentia.js`
      `runAnalysis`: the file it was given is never reported), and the worker's stderr goes only to the
      debug log (`onLog` in `cli/lib/commands/analyze.js`). So `musicman-analyze.timer` retried "Ball and
      Biscuit" every 15 minutes from 2026-11-26 with "Analysed 0 songs; 1 left" and no reason. The file has
      3.8 MB of a second stream appended after its ID3v1 tag. Report the file in progress as failed when its
      worker closes, log worker stderr at warn, and skip a file that failed N times until --refresh.
      Done 2026-11-28: the crash is reported with its signal (uv exits 139 for SIGSEGV) and the worker
      replaced; failures go to `analysis_failures` (3, then left out until the file changes). Worker stderr
      stays in the debug log: it is TensorFlow start-up noise, and a segfault prints nothing there.
- [x] **Re-pick styles from their scores.** (p3) [feature] (done 2026-12-04 00:06) changing `analyze.styles` (min, relative, max)
      only affects songs analysed afterwards. `es_style_scores` keeps the 5 best, so `analyze --restyle` (or
      part of `check --fix`) could rewrite `es_styles` from it in seconds instead of rerunning Essentia.
- [x] **Suggest `mood` values from the Essentia moods.** (p3) [feature] (done 2026-12-04 02:08) once `analyze` has run, offer `mood` values
      for songs whose `es_mood_*` probabilities are high (e.g. relaxed above 0.8 and no mood yet), to accept in
      the page or a picker, never written on their own.
- [x] **`--yes` does not answer the pull's and push's questions.** (p3) [feature] (added 2026-11-28) (done 2026-12-11 14:41) `sync --pull --yes` still asks
      "Apply the playlist changes made on Spotify to the tags of N songs?" (`cli/lib/commands/sync.js:286`)
      and cancels without a terminal, and the same goes for the push's "Add N tracks ..." (`sync.js:179`).
      `switches.yes` only reaches `importConfirm` (`sync.js:865`) and `--features`. Pass the same
      `switches.yes ? async () => true : confirm` to the tag and push steps, so a scripted or `musicman ui`
      run can apply them; keep the dry run as the place to read the plan first.
- [x] **Spotify credentials.** (p1) [feature] (done 2026-11-01 01:05) from the environment or `spotify.*`; `sync --login` saves OAuth tokens
      to `$XDG_STATE_HOME/musicman/spotify-token.json` (mode 0600).
- [x] **Sync config.** (p1) [feature] (done 2026-11-01 01:05) `sync.likedRating`, `sync.playlists`, `sync.uploadDirectory`,
      `sync.downloadDirectory`, `sync.spotdlCommand`, `sync.beetsConfig`.
- [x] **`sync` command and cache.** (p1) [feature] (done 2026-11-01 01:05) refreshes Liked Songs and mapped playlists (unchanged snapshots
      skipped) and reports songs to add, songs without a Spotify id, tracks to prune, and tracks to pull.
- [x] **Spotify track ids.** (p1) [feature] (done 2026-11-01 01:05) `sync --match`: beets ids, then ISRC, then scored artist/title search.
- [x] **Spotify fields.** (p2) [feature] (done 2026-11-01 01:05) `sync --match` writes the `spotify.fields` mapping as `TXXX.sp_*` tags.
- [x] **Liked Songs.** (p1) [feature] (done 2026-11-01 01:05) `sync --push` saves songs rated at least `sync.likedRating`.
- [x] **Grouping playlists.** (p1) [feature] (done 2026-11-01 01:05) `sync --push` adds songs matching each `sync.playlists` filter; adds were
      verified by the push of 2026-10-21, removes by the prune test of 2026-11-01.
- [x] **Pull Spotify-side changes to songs already in the library.** (p1) [feature] (done 2026-11-01 01:05) three way plan with
      `spotify_synced`; `sync --pull` applies filter tag changes made on Spotify.
- [x] **Verify `sync --push` against Spotify.** (p2) [test] (done 2026-10-26 17:47) 7757 tracks added on 2026-10-21.
- [x] **Verify `sync --push --prune` and its undo.** (p2) [test] (done 2026-11-01 20:13) 2026-11-01: a deliberate `edit context=-Relax`
      pruned one track from Relax (position 58) after the snapshot, and `musicman undo` of the push put it back at
      position 58.
- [x] **Duplicate files sharing a Spotify id show up as prune.** (p1) [bug] (done 2026-10-26 17:47) a track is extra only when no copy of
      its song belongs.
- [x] **Multi value writes stored `undefined`.** (p1) [bug] (done 2026-10-26 17:47) `writeFiles` joins arrays with commas.
- [x] **Restore playlist tags lost on 2026-10-21.** (p1) [bug] (done 2026-10-26 17:47) restored from the database backup of 2026-10-20
      (run `20261026-174457-repair`).
- [x] **Run `sync --pull` for the repaired tags.** (p1) [chore] (done 2026-10-26 20:32) done 2026-10-26.
- [x] **Decide the 9 Spotify changes `sync --pull` left.** (p2) [chore] (done 2026-10-27 00:43) done 2026-10-26.
- [x] **Stricter Spotify version matching.** (p2) [bug] (done 2026-11-01 01:05) matches need the same title and suffix words.
- [x] **Recheck existing matches and review with accept and reject.** (p1) [feature] (done 2026-11-01 01:05) `sync --match --recheck`,
      `sync --review --accept` / `--reject`.
- [x] **Match similarity percent.** (p2) [feature] (done 2026-11-01 01:05) `matchSimilarity`, written as `TXXX.sp_diff_percent`.
- [x] **Auto-accept close matches.** (p2) [feature] (done 2026-11-01 01:05) `sync.autoAcceptPercent`.
- [x] **Live recordings score as studio matches.** (p1) [bug] (done 2026-11-01 01:05) live albums now count as a version marker.
- [x] **Changed numbers in a title cost more similarity.** (p2) [bug] (done 2026-11-01 01:05) -10 per differing number (1.27.0).
- [x] **Icon for linked in the review list.** (p3) [feature] (done 2026-11-01 01:05) nerd font link icon and a unicode arrow.
- [x] **Listen to both versions in review.** (p3) [feature] (done 2026-11-01 01:05) ctrl-l, ctrl-s, ctrl-x in the review list.
- [x] **Spotify artist metadata on tracks.** (p2) [feature] (done 2026-11-01 01:05) popularity, followers, genres, and photo of the first
      artist; photos cached in `spotify.artistImageDirectory`.
- [x] **Spotify album metadata on tracks.** (p2) [feature] (done 2026-11-01 01:05) `sp_album_popularity` and `sp_album_image`.
- [x] **Ungrouped rated singles were taken for album tracks by `sync --pull`.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:04)
      beets files them under `Unrated/_Singles`, which `isSingle` did not match, so a genre playlist add was
      kept off and pruned again. Fixed in `cli/lib/sync/membership.js`.
- [x] **`--keep-local` let playlist tag changes through.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:04) a `context:Study`
      add to a kept path still wrote the tag; now it is a KEEP like the rest.
- [x] **A move of another release could be dropped by sync.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 00:04) of several
      copies of a recording, the lowest id stood for it even outside `sync.scope`; an in-scope copy comes first.
- [x] **A `sync.playlists` entry taken out empties its playlist on `sync --push --prune`.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:12)
      `syncPlan` (`cli/lib/sync/plan.js:94`) makes a target of every `spotify_playlists` row, so a playlist
      without a mapping has no members and every track musicman synced to it is pruned; the snapshot before
      a push leaves it out. Build the targets from Liked Songs and `playlistTargets(config)` only.
- [x] **`sync --pull` queues the songs of recommendation playlists.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:12)
      The same loop takes playlists `recommend` cached (Recommended, 20 tracks, none in the library) for
      sync targets: their tracks go to the manifest and on to spotDL, their library songs show as DECIDE for
      good. Same fix as the item above.
- [x] **Rejecting a review match removes a track musicman never added.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      The next `sync --push` unlikes it and takes it out of every cached playlist
      (`cli/lib/sync/plan.js:74`), also when it was added by hand; docs/06 says "when it was pushed". Count
      it only when `spotify_changes` or `spotify_synced` says musicman added it.
- [x] **The Spotify docs call built features planned.** (p2) [docs] (added 2026-12-11) (done 2026-12-11 12:54) docs/06 has the Local
      Files export and the full import as planned or pending, docs/04 "has not yet run end to end", docs/06
      and docs/05 say songs outside `sync.scope` are never matched (they are), docs/09 names `check
      --duplicates` (`check --fix --only=duplicates`), and docs/10 gives `sync --hosts` commands that are
      not built.
- [x] **A timed out POST to Spotify is sent again.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) `cli/lib/spotify/api.js:74`
      retries any method, so tracks Spotify did add come twice (no exact duplicates on 2026-12-11). Retry a
      POST only after a 429, or read the playlist first.
- [x] **One failed ReccoBeats request loses the whole `sync --features` run.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46)
      Tags are written only after all lookups (`cli/lib/sync/features.js:66`). Retry, and write per batch.
- [x] **`sync --export` stays broken after it was stopped.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) Links are made in
      `stage/` before `export.json` is written, and the next run fails on them with EEXIST (`applyExport`,
      `cli/lib/sync/localFiles.js`). Remove a target before linking it.
- [x] **`sync --import` overwrites tracks added to the manifest meanwhile.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46)
      It writes back the manifest it read at its start, so what a pull or the page adds during a long import
      is gone. Read it again, and set only `importedAt`.
- [x] **The Spotify token file is written in place.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) A reader during another
      process's refresh, or after a crash, sees an empty file and fails with a JSON error until `sync
      --login` (`cli/lib/spotify/auth.js:114`). Write and rename, and take a broken file for not logged in.
- [x] **Each sync fetches all of Liked Songs, each push every playlist.** (p3) [perf] (added 2026-12-11) (done 2026-12-11 12:58)
      `fetchLiked` never compares the `snapshot_id` it gets (38 pages), and `saveSnapshot` refetches what
      `refreshCache` just did. Mind the stale snapshot ids right after a write ("`sync` can read a playlist
      as it was just before a change").
- [x] **Push snapshots are never deleted.** (p3) [chore] (added 2026-12-11) (done 2026-12-11 12:58) 138 MB in `.musicman/spotify`,
      9.5 MB per push, copied by `sync --backup`. Compress them, or keep those of the runs in the history.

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
- [x] **Import songs Spotify does not have from YouTube.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 03:38)
      `musicman youtube` (`docs/11-youtube.md`): picked in fzx's youtube module, tagged from YouTube, the
      video title and MusicBrainz, imported with beets into `Unrated/_Singles` and queued in MPD.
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
- [x] **Check the first real `musicman youtube` imports.** (p2) [test] (added 2026-12-05) (done 2026-12-12 04:57) the download, tags, square cover and
      MusicBrainz lookup were checked into a scratch folder, the rest with fakes: on the first real videos,
      check beets' path, the database row, the MPD queue position, and sorting from the menu with the hint.
      Checked 2026-12-12 on Radiohead `The Numbers` (2026-12-09): hint IndieRock.Singles, queued after the song
      playing, rated 5.0 in the menu, which set the grouping; beets moved it to `Rated/Rock/Indie-Rock/Singles` and
      the row and its history followed. Its video_url came from `youtube --videos`, which came out after it.
- [x] **Download and import the current manifest.** (p2) [test] (added 2026-10-21) (done 2026-12-12 04:33) the pull, download, import chain was
      verified on 2026-11-02 (1281 pulled, 894 imported); spotDL 4.6.0 downloads again since 2026-11-03. The
      manifest was rewritten on 2026-12-12 with 31 tracks and 5 downloaded mp3s wait to be imported: run
      `pnpm download` (a first N trial first), then `sync --import`, and check tags, database and undo.
      Done 2026-12-12: 16 of 28 downloaded (12 not on YouTube Music), 16 imported, 15 added; the Beastie Boys
      track was another release of an excluded copy (TSRC listed its ISRC: fixed), trashed again.
- [x] **Other releases of library songs in Liked Songs.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:00) George Michael `Freedom! '90`
      (2010 against the library's 2015 remaster), Koni `No Other` and Nine Inch Nails `Head Like A Hole` are
      liked as releases whose ISRCs no library copy has; every pull lists them, spotDL downloads them and
      beets keeps them out as duplicates (their files wait in the download folder). Add them to the ignore
      playlist, or have the pull match a missing track by artist and title against the library.
      Done 2026-12-12: Freedom and Koni count as the library songs (their downloads trashed); the liked Head Like
      A Hole is from NIN's live album, so it is still pulled, and beets keeps it out as a duplicate of the studio
      song by artist and title (its download waits in the folder).
- [x] **Second Spotify versions of a library song are pulled again on every sync.** (p2) [bug] (done 2026-11-02 14:30) the plan
      counts a track with the ISRC of a library song (`sp_isrc`) as that song: not pulled, its playlists
      reach the song as +Spotify, and push does not add the library's release next to it. The playlist
      cache stores ISRCs (migration 7 fetches every playlist again). On the 2026-11-02 library: 201 of
      520 pull tracks dropped, 21 songs gain context/picks tags, 12 grouping/rating decisions listed.
      Matching by artist and title was rejected: it caught live versions, remixes, and remasters.
- [x] **Download and import: what is left.** (p2) [feature] (added 2026-11-01) (done 2026-12-12 04:25) albums come in through `discography --fzf`
      (MusicBrainz, YouTube Music, beets `import -q -A`) and songs through `musicman youtube`; spotDL downloads
      of manifest tracks run as `pnpm download`, which `musicman ui` starts detached (`lib/ui/download.js`).
      Left, to decide first:
      - a Spotify search (artists, albums) that adds picks to the manifest, or drop it now that `discography`
        and `youtube` cover albums and songs
      - whether a command starts spotDL itself (long, resumable, against YouTube's terms); if it does, keep
        the manifest as the record of what to fetch, and clear `~/.spotdl/temp` files older than a day first
      - files that did not come from Spotify go through the `sync --match` lookup (beets id, ISRC, search)
      Decided 2026-12-12: no Spotify search into the manifest and no command that starts spotDL (`pnpm download`,
      or `musicman ui`); `sync --match` already looks up every song, whatever it came from.
- [x] **Guess the grouping of spotDL downloads.** (p2) [feature] (added 2026-11-01) (done 2026-12-12 04:25) YouTube imports get an artist-based
      grouping hint (`sortedGroupings`, `cli/lib/youtube/import.js:39`); spotDL imports only get their
      playlist's grouping (`cli/lib/sync/import.js:51`). Use the same guess for them (then songs whose Spotify
      artist genres overlap), kept in `TXXX.playlist_grouping` like the others, never in the grouping tag.
- [x] **Grouping guess from Spotify artist genres.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:06) `sync --import` guesses a
      download's grouping from its artist's library songs only; for a new artist, use the library songs whose
      Spotify artist genres overlap (if the Web API still returns artist genres).
- [x] **Assign the guessed grouping once a song is rated.** (p2) [feature] (added 2026-11-01) (done 2026-12-12 00:04) check whether beets can route imports into
      `Unrated` by the absence of a rating instead of the absence of a grouping (a path query on a rating field, e.g.
      through the types or mpdstats plugin). If it can, write the guessed grouping on import and let the rating
      decide the folder; otherwise keep the guess out of the tag.
      Done since 1.43.0/1.44.0: the hint is kept in `TXXX.playlist_grouping`, and `sort`, `edit` and the menu write it to TIT1 once the song is rated.
- [x] **`download --missing`.** (p2) [feature] (added 2026-11-01) (done 2026-12-11 17:47) scan the library for albums of wanted artists that are not in it and
      suggest them (`musicman discography` does, since 1.126.0; left is the notice at the start). An artist with their own folder (`.../Artists/<artist>/`) means their full catalogue is wanted.
      Cache the Spotify discographies so the check is quick, and say at the start of the command how much is
      missing, e.g. "notice: 28 albums across 15 artists are not imported yet".
- [x] **Stale spotDL temp files.** (p3) [chore] (done 2026-11-03 11:25) a stopped download leaves the YouTube source it fetched in
      `~/.spotdl/temp` (`.webm`, a few MB each, some from 2024 on 2026-11-03); the download script could delete
      those older than a day before it runs.
- [x] **`sync --pull` manifest.** (p2) [feature] (done 2026-11-01 01:05) `manifest.json` in `sync.downloadDirectory` with each Spotify-only
      track's URL, targets, and implied tags.
- [x] **spotDL download script.** (p2) [feature] (done 2026-11-01 01:05) `pnpm download` (in `cli/`); reruns skip downloaded and imported
      tracks.
- [x] **`sync --import`.** (p2) [feature] (done 2026-11-01 01:05) matches downloads to the manifest by track id, tags them, and imports them
      with beets into `Sorted/Unrated/_Singles`.
- [x] **`musicman youtube` takes any 11 letter word for a video id.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:26)
      `youtube bruce springsteen` looks up the video `springsteen` and drops the rest
      (`cli/lib/youtube/links.js:6`). Take bare ids only when every term is an id or url.

## 9. Playback, menu, and shuffle

Docs: `docs/07-menu.md`, README "Spotify shuffle".

- [x] **End the remembered Smart Shuffle when Spotify reports plain shuffle.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 20:29) Kept as on
      since 2026-12-12 though Spotify now reports plain shuffle on. `noteSmartShuffle` (cli/lib/status/smartShuffle.js)
      ignores every reading without `smart_shuffle`; one with `shuffle_state` true contradicts Smart Shuffle (which
      comes with it false) and now ends it, in status, the menu and the notify daemon (`noteShuffleReading`).
- [x] **Tags submenu: a pinned key rofi already binds.** (p1) [bug] (added 2026-12-08) (done 2026-12-09 20:58) A pinned button is bound as
      `Alt+<key>`, and rofi already binds `Alt+b` and `Alt+f` (and the Alt keys listed in docs/07-menu.md "rofi
      contract"), so it exits 65 before drawing and the submenu fails with "rofi exited with code 65" (checked
      2026-12-08 on rofi nh.53: `-kb-custom-1 Alt+f` exits 65, `Alt+s` works). `buttonKeys` hands out `f` to the
      fourth pinned button without a key and `b` to the tenth, and `menu.buttons[].key` is not validated. Drop `b`
      and `f` from `buttonKeys`; have the validator reject a key whose `Alt+` form rofi binds by default; spec it in
      `actions.spec.js` and `validator.spec.js`. (`~/.musicmanrc.yml` pins a, s and d today, which are free again
      from nh.53.)
- [x] **Menu: at most 19 keys.** (p3) [chore] (added 2026-12-08) (done 2026-12-09 20:58) rofi has `kb-custom-1` to `kb-custom-19`; a 20th
      `-kb-custom-20` is ignored without an error, so its key does nothing. `runRofi` should throw past 19, as
      backdrop's `keyArgsFor` does (`MAX_KEYS`), and a spec should count the main menu's keys with every button.
- [x] **Menu on the rofi fork, gated by version.** (p2) [feature] (added 2026-12-08) (done 2026-12-09 20:58) The fork (njhoffman/rofi, branch
      `next`, installed here and on charon; `rofi -version` ends in `+nh.N`) can change an open menu. Read `+nh.N` once
      per menu, as backdrop does (`FORK_SINCE`, `readRofiFork` in `src/commands/MenuCommand.js`), keep today's menu on
      upstream rofi, and add a table to `docs/07-menu.md` of each fork feature used with the `nh.N` that added it (the
      contract; `~/.config/rofi/FORK.md` is the model). The fork's man pages and `~/git/rofi/CHANGELOG.md` are the
      source.
- [x] **Menu: follow the song in place.** (p2) [feature] (added 2026-12-08) (done 2026-12-09 20:58) "Following the song" closes and reopens the
      menu on each new track, since rofi could not update an open one. On the fork, `-persist` and `-control-socket`
      (nh.10; `prompt`, `message`, `rows`, `theme` from nh.11) redraw it: a track change sends the new rows and panel
      over the socket, `rows` keeps the highlight by `info` (nh.32). Needs the version gate above.
- [x] **Menu: tags submenu with multi-select.** (p3) [feature] (added 2026-12-08) (done 2026-12-09 20:58) `e` toggles one tag per press and reads
      the song again. With the fork's `-multi-select`, the song's tags come checked (`\0selected\x1ftrue`, nh.51),
      Shift+Return toggles, `kb-select-none` / `kb-select-invert` clear or flip the shown ones, and Enter applies them
      all at once (one `pushSong`). The select keys have no default from nh.53 (pass them; Alt+a/d/i defaults in
      nh.51-52 clashed with the pinned buttons' `Alt+<key>`, so require nh.53).

- [x] **A stuck Spotify app hides MPD.** (p2) [bug] (done 2026-12-04 04:33) the desktop app reported Playing with its position
      stuck at 0 (2026-12-04) while MPD played, and the bar, menu and `status` showed the Spotify track, since
      a playing Spotify comes first. Treat Playing without the position moving as paused when picking.
- [x] **Side trips and `player back`.** (p2) [feature] (done 2026-11-14 22:52) `player play <terms>` remembers what played
      (`cli/lib/player/back.js`, meta `player.back`), `player back` restores it: MPD queue, modes,
      song and time; Spotify context or shuffle playlist at the track; chained side trips return to the main list.
- [x] **Menu key for `player back`.** (p2) [feature] (done 2026-11-15 02:51) the rofi menu has no way back from a side trip; add a
      button (`b`, next to reshuffle in `cli/lib/menu/menu.js` modes), disabled without a back point.
- [x] **Menu keys, modes, save, edit and lyrics line.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 11:05) hjkl and H/L, `,` `.` `<` `>`,
      Spotify and MPD modes, saving a temporary playlist, where the song plays from, lyrics timing, editing details,
      new suggestions in gold. See `docs/07-menu.md`.
- [x] **Menu: queue tag presses, redraw at once.** (p3) [perf] (added 2026-11-15) (done 2026-12-11 14:56) after the playlist snapshot fix (2026-11-15)
      a press still waits for the tag write, the Spotify push (two requests) and a beets move, about 0.5 to 1
      second. Draw the change from memory at once and run each press (still its own undo run) from a queue
      kept in `~/.local/state/musicman/menu-queue.jsonl` until done, so a killed menu loses nothing (the next
      menu or the notify daemon runs what is left); the menu process stays until the queue is empty, and
      failures and notices come as notifications. Decide after using the snapshot fix for a while.
- [ ] **Try side trips, `player back` and smart playlists live.** (p2) [test] (added 2026-11-15) side trips, `back` (CLI and
      the menu's `b`), `--main`/`--shuffle`, `--files -` and `musicman smart` have run only against fakes, and
      fzx 0.116.0 builds on them: one side trip and back on MPD, one on Spotify (with someone listening, see
      the Connect drop-outs), `smart save` and `smart NAME --shuffle`, a menu tag press on a playlist tag
      (should be about a second now, `~/.local/state/musicman/logs/*-menu.json`).
- [x] **Return from a side trip when it ends.** (p3) [feature] (added 2026-11-14) (done 2026-12-09 19:41) `player back` is manual; the notify daemon
      could restore the back point when the side trip's last song finishes (MPD stops at the end of the
      queue, a Spotify list runs out), like `shuffleHandoff` continues a shuffle. Opt-in, `player.backWhenDone`.
      Done for MPD side trips, as `player mpd play --return` (a switch per play, not a config key).
- [x] **Search results as a temporary playlist.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 20:30) `musicman play`, `add` and
      `back`, `player.search` settings, one player at a time (`cli/lib/notify/oneAtATime.js`), songs Spotify
      lacks as a detour (`cli/lib/notify/detour.js`), `add --to`.
- [x] **Side trips from Spotify to MPD.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 19:41) a YouTube import exists only in MPD, so playing one
      while Spotify plays takes both players: `player mpd play` (`cli/lib/commands/player.js`) does not pause
      Spotify, and `captureBack` (`cli/lib/player/back.js`) looks only at MPD, so with MPD stopped there is no
      back point. Pause the other player, save it as the point, and have `player back` stop MPD and resume it.
- [x] **fzx: `player play --shuffle` and `--main`.** (p2) [feature] (done 2026-11-14 23:21) `player play` plays search results in
      library order; `--shuffle` randomizes them (MPD and Spotify alike, without `musicman shuffle`, which is
      Spotify only), and `--main` plays them as a new main list: no back point saved, the old one forgotten.
      The fzx music:smart mode plays presets with both (`~/git/fzx/TODO.md`, "music: smart playlists").
- [x] **fzx: smart playlist presets (`musicman smart`).** (p2) [feature] (done 2026-11-14 23:21) named filter sets in
      `~/.config/musicman/smart.yml` (name: terms), written by musicman and editable by hand: `smart --list`
      (NAME TERMS SONGS SPOTIFY, `--format tsv|json`), `smart show NAME [--limit N]` (the songs),
      `smart save NAME TERMS...` (validated as filters), `smart rm NAME`, and `smart NAME` plays it
      (`player play` rules). zsh completion of the names; the rofi menu could list them too.
- [x] **fzx: `player back --peek`.** (p3) [feature] (done 2026-11-14 23:21) prints the back point (source, artist, title, saved at;
      `--format json`) without restoring it, exit 1 when there is none, for the fzx header and status bars.
- [x] **fzx: `player play --files -` and `add --files -`.** (p2) [feature] (done 2026-11-14 23:21) play (or add) exact files instead
      of search terms: paths relative to the MPD music dir, one per line on stdin, in the given order, with the
      same back-point rules as `play <terms>` (`--main`, `--shuffle` apply too). fzx's library modes (artists,
      albums, stored playlists, picked songs) hold exact values, and `field:value` matches substrings
      (`albumartist:Yes` also takes "Yesterday's"; stored playlists and picked songs have no term form), so
      their side trips need files. MPD only (`player mpd play --files -`); with `spotify`, or when the
      current player is Spotify without `mpd`, refuse with a message rather than look the files up on Spotify.
      Unknown paths: skip them with a warning, exit 1 only when none are left.
- [x] **fzx: back point published to a runtime file.** (p2) [feature] (done 2026-11-14 23:21) the fzx header shows the back point in
      every music mode and redraws on each reload; starting the CLI (over a second, "CLI startup") for each
      is too slow. Write the back point to `$XDG_RUNTIME_DIR/musicman/back` (the `--peek` fields, one per
      line or JSON) whenever `player play` saves one, and remove the file when `player back` restores it or
      `--main`/`musicman shuffle` forgets it, as the notify daemon publishes `now-playing`. fzx reads the
      file directly (absent: no back point) and falls back to `--peek` only when the file's directory is
      missing; `player back --peek --path` prints the path so fzx does not hardcode it.
- [x] **fzx: `smart --format tsv` is refused before smart runs.** (p1) [bug] (done 2026-11-15 00:38) `musicman smart --format tsv`
      (and `smart show NAME --format tsv`) fails with "Unknown format 'tsv', use one of: default, oneline,
      csv, json, html": `cli/lib/cli.js:70` calls `outputFormat()` (`cli/lib/output/formats.js`, no `tsv`) on
      every command's switches to decide whether logs go to stderr, so the global list rejects a format only
      `smart` knows. smart.spec.js calls the command directly and misses it; an integration test through
      `cli.js` would catch it. Fix: let the stderr check accept any non-default `--format` (or add `tsv` to
      the list and refuse it in the commands that do not print it). The fzx music:smart mode reads tsv.
- [x] **Now playing line for status bars.** (p2) [feature] (done 2026-11-05 15:07) the notify daemon publishes a Polybar line (player icon,
      Liked Songs heart, library star, time left) to `$XDG_RUNTIME_DIR/musicman/now-playing`
      (`cli/lib/notify/barPublisher.js`, `cli/lib/status/bar.js`); the `now-playing` Polybar module replaces the separate
      MPD and Spotify segments.
- [x] **Menu: Spotify local files are not recognized.** (p2) [feature] (done 2026-11-03 00:34) a local file playing in Spotify (desktop
      app or phone) has no track id (`https://open.spotify.com/local/<artist>/<album>/<title>/<seconds>` over MPRIS,
      `is_local` without an id in the Web API), so the menu shows nothing playing and no song buttons. Match the
      URL's artist, title, and length to a library song, as `isLocalTrackOf` does for the export. Done:
      `libraryFileForPlaying` (`lib/player/library.js`), used by the menu, `status`, and the notifications.
- [x] **Menu: control Spotify on other devices.** (p3) [feature] (done 2026-11-02 23:45) `spotifyConnectPlayer` (Web API) when neither the
      desktop app nor MPD plays. With the desktop app open, it mirrors the phone over MPRIS and playerctl
      controls it (tested 2026-11-03), so the Web API player covers the app being closed.
- [x] **Keep playing past the first 1000 shuffled tracks.** (p3) [feature] (done 2026-11-03 01:13) `musicman shuffle` starts at most 1000
      tracks as a list (a rewritten playlist plays its previous order for a minute or more), so playback stops after
      them although the playlist holds the rest. Options: start the playlist at track 1001 once the list ends
      (needs a watcher), or queue the next tracks from the notify daemon. Done: the daemon queues the next
      track as the last listed one starts, then moves playback to the playlist there (`notify/shuffleHandoff.js`).
      It follows Spotify through MPRIS, so only while the desktop app runs (also when it mirrors the phone).
- [ ] **See a shuffle continue past its list.** (p3) [test] (added 2026-11-03) the daemon's handoff (queue the next track, then move to
      the playlist) has run only in specs. Set `shuffle.listSize` to 3 or so (1.77.0), shuffle, and listen past
      the third track, once with the desktop app and once on the phone with the app closed
      (`journalctl --user -u musicman-notify` logs a failure).
- [x] **Smart Shuffle: remember it, and say which songs it adds.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 07:18) Spotify's
      Smart Shuffle adds recommendations to the playlist playing, and `status` showed them as from the reshuffled
      Liked Songs (2026-12-12: Evalyn "Blue Honey", not liked). Neither the Web API nor MPRIS can turn Smart Shuffle
      on (the API's shuffle is on or off, and off ends Smart Shuffle); `GET /me/player` is said to carry a
      read-only `smart_shuffle` (undocumented: check it first). The user's wish: once it is seen on, musicman keeps
      it as on (in `meta`) until the user turns shuffle off with the CLI (`musicman spotify shuffle off`,
      `player spotify shuffle off`), which clears it; the user changes it only through the CLI from then on.
      While it is kept on, nothing in musicman turns Spotify's shuffle off by itself (`musicman shuffle` starts
      with shuffle off today, and the menu's buttons), and `status`, the menu and the notifications show
      "Smart Shuffle" and mark a track outside the shuffle playlist as added by Spotify. Plain shuffle turned on
      in the app (not Smart Shuffle) still gets a warning: the order musicman wrote is lost. The shuffle order is
      kept in `meta` (`shuffle.order`), so a track outside it is one Spotify added. Decided 2026-12-12:
      `musicman shuffle` and `player back` (which turn shuffle off before they play) still run, forget Smart
      Shuffle, and say it ended and how to turn it on again in the app.
- [x] **`spotify shuffle off` prints the state from before.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:47) it reads the state again
      after the change through MPRIS, which the app has not updated yet: "shuffle on" printed right after
      turning it off. Wait for the change to show (a short poll), or print the mode set.
- [x] **Continue shuffles played on the phone alone.** (p3) [feature] (done 2026-11-03 15:07) the handoff follows Spotify through MPRIS, so
      it needs the desktop app running (it mirrors the phone); with the app closed the shuffle stops after its
      list. Done: the daemon asks `GET /me/player` every 30 seconds while a shuffle waits for its handoff and
      the desktop app plays nothing (`pollHandoff` in `notify/shuffleHandoff.js`); no calls otherwise.
- [x] **Menu: unbound letters filter the main menu unseen.** (p3) [bug] (done 2026-11-02 22:47) Cannot reproduce, 2026-11-02: on rofi
      2.0.0 a theme whose `inputbar` has no `entry` drops typed text, so `f`, `z`, ... filter nothing on the main
      menu (tested with xdotool). Binding the free keys is not possible anyway: the main menu fills all 19
      `kb-custom` slots; rebinding them to a no-op action (`kb-toggle-case-sensitivity`) would work if needed.
- [x] **Menu details: copy a line.** (p3) [feature] (done 2026-11-02 22:47) Enter on a line of the details screen (`i`) copies its value
      (the Spotify link, the file path) with `wl-copy` or `xclip`, then goes back.
- [x] **Playback controls for MPD and Spotify.** (p2) [feature] (done 2026-11-01 03:24) one set of mpc style commands (play, pause, next,
      previous, seek, volume, queue) that acts on whichever player is active, plus musicman features such as playing
      a search result or a filter. `musicman spotify` covers shuffle and repeat; the Web API player scopes are
      granted now, and `shuffle`'s device choice (`playDevice` in `lib/commands/shuffle.js`) can be reused.
- [x] **Own song change notifications.** (p2) [feature] (done 2026-11-01 03:24) replace the mpDris2 notifications (unreliable now) by extending
      `lib/notify/notification.js`: show the source (Spotify or MPD), the rating when there is one, context and mood
      labels, and the album cover; watch Spotify through MPRIS PropertiesChanged as well as MPD.
- [x] **Menu: details, genre, and tags submenus.** (p2) [feature] (done 2026-11-01 01:12) the details screen (`i`), the grouping button
      renamed genre, and a tags submenu (`e`) of every picks, context, and mood value replace the tag buttons on the
      main screen; `menu.tagFields`, `menu.tagMinSongs`, and `menu.extraTags` configure it. Opens on next, seek 30s,
      no player switch, new look.
- [x] **Reshuffle the playing playlist.** (p3) [feature] (done 2026-11-01 01:22) the menu's reshuffle button repeats the last
      `musicman shuffle` source, because MPRIS does not say which playlist is playing. `GET /me/player` gives the
      context (`user-read-playback-state` is granted), so it could shuffle what is playing instead.
- [x] **Menu: MPD random and repeat.** (p3) [feature] (done 2026-11-01 01:22) the menu's shuffle and repeat buttons are disabled for MPD; MPD
      has `random`, `repeat`, and `single`, so `mpdPlayer` (`cli/lib/menu/players.js`) could offer the same shuffle
      and repeat functions and report them from `status`.
- [x] **Menu: Liked Songs state comes from the cache.** (p3) [bug] (done 2026-11-01 01:22) the like button of a Spotify song not in the
      library is highlighted from the cached Liked Songs, refreshed by sync runs; a song liked in the app since shows
      as not liked until then, and undo of a second press would remove it. One `GET /me/library/contains` (or
      `/me/tracks/contains`) request per drawn song would make it current.
- [x] **Song notifications use the player as app-name.** (p2) [bug] (done 2026-11-27 05:29) `buildNotification`
      (`cli/lib/notify/notification.js`) sends `--app-name=${notice.source}`, the player name (`MPD` or
      `Spotify`, `cli/lib/player/players.js`), so the deadd rule for `musicman` never matches and deadd's
      `Spotify` rule (timeout 3000) shortens song notifications. Send `--app-name=musicman` and put the
      player in a hint (`--hint=string:x-musicman-player:mpd`) or the category (`x-musicman.song`), so
      notification daemon rules (deadd today, notifyd next) can match songs. Also drop or relax the explicit
      `--expire-time` (`daemon.duration`) so the daemon's per-app timeout decides.
- [x] **Menu: grouping buttons.** (p3) [feature] (done 2026-11-01 01:22) `menu.buttons` only takes one value of a multi value field
      (context, mood, picks); grouping is single valued, so setting it would need a picker submenu.
- [x] **Menu: redraw when the song changes.** (p3) [feature] (done 2026-11-01 01:22) the menu shows the song as it was when drawn; a song that
      ends while it is open stays shown until the next press. rofi has no timer, so this would need closing and
      reopening it from a player event (MPD idle, MPRIS PropertiesChanged).
- [x] **Lyrics.** (p3) [feature] (done 2026-11-02 16:46) fetch lyrics for the playing song (embedded USLT first, then an online source) and
      show them like Spotify's mini player, scrolling along with the playback position when the lyrics are synced
      (LRC). Moved to sleeve (`~/ghq/github.com/njhoffman/sleeve`), which reads the playing song itself and
      finds library files for Spotify tracks through musicman's contract (docs/09-contract.md, 1.55.0).
- [x] **`musicman shuffle` and Spotify shuffle and repeat.** (p2) [feature] (done 2026-11-01 01:05) 1.31.0: a source in uniformly random
      order written to one reused playlist and started as a track list through the Web API; `musicman spotify`
      and the menu's `u`, `r`, and `o` buttons. Spotify keeps API-created playlists public (documented in the
      README).
- [x] **Like or ignore the Spotify song that is playing.** (p2) [feature] (done 2026-11-01 01:05) `musicman menu` likes Spotify songs not in
      the library and adds them to `sync.ignorePlaylist`.
- [x] **rofi menu for the playing song.** (p2) [feature] (done 2026-11-01 01:05) `musicman menu`: playback controls for MPD and Spotify,
      tag and rating buttons from `menu.buttons` and `menu.ratings`.
- [x] **Triage the unrated songs from the menu.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:50) 1154 songs have no rating. A menu
      mode (or `musicman triage [FILTER ...]`) plays them one at a time from the chorus (`es_` sections, else
      30%), with the rating, like, genre and ignore buttons; a press rates and moves to the next, and the
      header counts what is left. Grouping hints (`TXXX.playlist_grouping`) preselect the genre.
- [x] **Play a named playlist from the command line.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:41) the menu's playlist button
      (1.144.0) has no CLI twin: `musicman player playlist NAME` (MPD or Spotify, completed from both lists,
      `--fzf` to pick) through the same `playlistService`.
- [x] **Rediscover forgotten favourites.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:33) a `shuffle` source `forgotten` (and a
      smart preset): songs rated 4.5 or more that no scrobble has played in N months (`scrobble.forgotten`,
      default 6), so the shuffle playlist leans on what has not been heard lately.
- [x] **Energy arc order.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:39) `--order arc` for smart playlists and shuffle: songs
      ordered by Essentia energy and bpm to rise to a peak at two thirds and fall again (warm-up, peak,
      cool-down), instead of random or by field.
- [x] **Watch the video of the playing song.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:43) 3419 songs have `video_url`: a menu
      button and `musicman player video` open it in mpv, muted and seeked to the song's position.
- [x] **The playlist button cleared MPD's queue for a playlist that was gone.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 00:04)
      it now checks the playlist with `listplaylist` before pausing Spotify and clearing the queue.
- [x] **Menu notices with `&` were dropped by dunst.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 00:04) notices are
      escaped for markup (`[Electronica] Ambient & Instrumental`).
- [x] **Tags menu: Escape with marks while a tag is busy leaves the spinner running.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:17)
      `chooseSeveral` (`cli/lib/menu/menu.js:863`) drops the session without closing it, so its timer goes
      on sending the old tag rows to the menus opened after it and keeps the process alive. New in 1.130.0.
      `await session.close()` there, and a spec with the real `panelView`.
- [x] **A `|` in a hint or row id makes menu buttons run their neighbor.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:18)
      A live menu's first rows are joined with `|` (`cli/lib/menu/rofi.js`, `liveRows`) but only captions
      have it replaced; a playlist named `Chill | Vibes` in the play order hint adds a row and shifts every
      button after it. Replace it in the whole row, or use a control character as the separator.
- [x] **The menu's push adds a second release of a song already there.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      `pushSong` (`cli/lib/sync/song.js:131`) asks `cachedIn` for the library's track id only, so another
      release (same ISRC) in the playlist is not seen; `syncPlan` does see it. 383 such pairs on 2026-12-11,
      from whatever cause. Compare by ISRC.
- [x] **The menu waits for Spotify's Web API before it opens.** (p2) [perf] (added 2026-12-11) (done 2026-12-11 12:39) `draw` awaits
      where the song plays from, the reshuffle source and the like, each with its retries: 24.4 s to the
      first drawing with a client whose requests fail, and an answer slower than 1.5 s is asked for again
      (`keepAnswer`, `cli/lib/commands/menu.js:188`). Cap them at about a second, date an answer from when
      it came, and keep playlist names.
- [x] **A key pressed as the song changes rates the next song.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:39) While
      `liveMenu` redraws, rofi shows the old song but the pick is looked up in the new drawing
      (`cli/lib/menu/menu.js`). Drop the picks of song buttons made before the new drawing is up; keep
      playback keys.
- [x] **The smart playlist builder loses its draft on a colon in free text.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:39)
      `re:stacks` as a word throws from `service.preview` outside the loop's `try`
      (`cli/lib/smart/builder.js:186`). Tell the error and go back to the draft.
- [x] **Taking a rare tag off removes it from the open tags menu.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) A tag
      fewer than `menu.tagMinSongs` songs have is listed only while the song has it (`tagList`,
      `cli/lib/menu/actions.js`), so a mistaken press cannot be taken back with another. Keep what the menu
      showed when it opened.
- [x] **Clearing a value in the details editor does nothing.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) docs/07 says
      empty removes the tag; `edit` in `cli/lib/menu/menu.js` ignores it. Remove it (not the rating or
      `instrumental`).

## 11. Research and other services

- [x] **Smart playlists on Spotify.** (p3) [feature] (added 2026-11-01) (done 2026-12-11 11:09) generate playlists from the library's own metadata (context,
      mood, picks, rating, grouping, Spotify genres and popularity) instead of only fixed filters, and push them like
      the mapped playlists. First look into services or libraries that build better smart playlists from that kind
      of metadata.
- [ ] **Mood analysis services.** (p3) [feature] (added 2026-11-01) evaluate APIs that tag songs with moods (to fill or suggest the
      `mood` tag and replace the blocked Spotify audio features): bridge.audio, SonoTeller, Cyanite.ai, Musiio, AIMS
      API. Compare coverage, price, whether they analyze uploaded audio or only catalogue ids, and rate limits.
- [x] **Discography command.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 20:56) what an artist released that the library lacks (albums; EPs and
      live albums on request), or for every artist with a directory of albums; `--fzf` picks some to download from YouTube and
      import as unrated artist albums.
- [x] **Musixmatch metadata.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 12:06) track, artist, album and chart metadata (no lyrics or
      translations), and `track.lyrics.analysis.get`. sleeve has the API key, the client and the daily call counts
      (`src/core/providers/musixmatch.ts`), so `sleeve musixmatch` makes the calls and `musicman musixmatch` and `charts` use them.
      Artist and album records held nothing new.
- [x] **Smart playlist creator.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 11:28) combine filters into playlists that follow the library, e.g.
      `rating:4.5`, context includes Mellow or Relax, grouping Indietronica (`smart.yml` presets today).
- [x] **Genre analysis services.** (p3) [feature] (done 2026-11-28 06:45) finer genres than Spotify's artist genres, per song: the
      websites considered (Every Noise at Once, Chosic, PitchPlus, SubmitHub) have no usable API, so
      `analyze` writes Essentia's Discogs-400 styles instead (`es_styles`, `es_style_scores`; 2026-11-28).
      Discogs release styles share its vocabulary, if a second opinion is wanted later.
- [ ] **Other music services.** (p3) [feature] (added 2026-11-01) support services besides Spotify (e.g. YouTube Music, SoundCloud) for
      matching, playlist sync, and playback, starting with which ones have a usable API.

## 12. Tooling

- [x] **`pnpm release` commits every change in the work tree.** (p2) [chore] (done 2026-11-21 20:23) `.versionrc.json` has
      `"commitAll": true`, so a release takes in what another session is still editing (on 2026-11-15 the
      Soloist work, its CHANGELOG entry included; 1.88.0 and 1.89.0 were released by hand to keep it out).
      Done 2026-11-21, not as first planned: `commitAll` commits the index only (`git commit` without paths),
      and turning it off would drop CHANGELOG.md from the commit. The leaks were the shared [Unreleased]
      section and staged files: the release now takes HEAD's [Unreleased] entries, keeps uncommitted ones
      under [Unreleased] in the working copy, and refuses to run while anything is staged.
- [x] **Test the systemd units `just install` writes.** (p3) [test] (added 2026-11-15) (done 2026-12-11 14:51) the `musicman-notify` service and the
      `musicman-analyze` service and timer are printf lines in the Justfile with no test; a typo shows only
      when systemd refuses them. Run `systemd-analyze --user verify` on them in `install-check`, or write them
      from a script with a spec.
- [x] **Drop the `profile` script.** (p3) [chore] (added 2026-11-15) (done 2026-12-11 11:09) `cli/package.json`'s `profile` runs `ndb`, which is not
      installed; `node --cpu-prof lib/cli.js` (or `--prof`) does the same without it.
- [x] **Remove `common/config/musicrater.service`.** (p3) [chore] (added 2026-11-15) (done 2026-12-11 14:51) a leftover systemd template from the old
      name (`ExecStart=/var/www/myapp/app.js`, user nobody); nothing uses it, the units come from `just install`.
- [x] **cli dev scripts run repo code on the live database.** (p2) [chore] (added 2026-11-27) (done 2026-12-11 10:55) `start`, `start:stats` (`dev` is
      gone since 1.131.1). In `cli/package.json` they (`node lib/cli.js`, `node lib/cli.js stats`)
      load `~/.musicmanrc.yml` (`loadConfig` has no other path), so `db.path` is opened from the working tree.
      On a branch with a new migration that migrates the live database and breaks the installed build.
      `cli/CLAUDE.md` lists `pnpm start` as a command right above its rule against exactly this. Nothing
      in `openDatabase` (`cli/lib/db/database.js:78`) guards it. Fix: drop the two scripts. Or point them at a
      sandbox config, which needs a config path override (e.g. `MUSICMAN_CONFIG`) in
      `common/config/index.js`.
- [x] **Two installers write `musicman-notify.service`.** (p3) [refactor] (added 2026-11-27) (done 2026-12-11 14:44) `just install` and `pnpm
      daemon:install` each have their own copy of the unit text. `just install` writes the unit with
      `printf` and `command -v node`, then restarts the service. `cli/scripts/install-daemon.js` writes the
      same unit through `unitText`, picks the node with `stableNode` (which skips pnpm store paths), and is
      the only one that writes `~/.config/musicman/spotify.env`. `docs/07-menu.md` and the README describe
      only `daemon:install`. Each run of `just install` overwrites the unit without the store check, and
      new credentials need the other command. Fix: have the Justfile call the script, or move all three
      units into the script; the latter also covers "Test the systemd units" above, since `unitText` has a
      spec (`cli/lib/notify/installDaemon.spec.js`).
- [x] **Stale `cli/CHANGELOG.md` and `common`'s test script.** (p3) [chore] (added 2026-11-27) (done 2026-12-11 14:42) leftovers from before the
      workspace setup. `cli/CHANGELOG.md` is a tracked standard-version stub (1.1.1 and 1.2.0, 2025-07-27);
      `pnpm release` only writes the root one. `cli/CLAUDE.md` line 4 ("history in `CHANGELOG.md`"), read
      from `cli/`, points at the stub. `common/package.json`'s `test` is the npm placeholder (`echo "Error:
      no test specified" && exit 1`), so `pnpm -r test` fails even though the root `test` only runs the
      cli filter (common's specs live in `cli/lib/config/` and `cli/test/unit/config.js`). Delete the
      stub, and drop the script or point it at those specs.
- [x] **`defaultConfig.yml`: split comment and unused `library.basePath`.** (p3) [chore] (added 2026-11-27) (done 2026-12-11 14:42) two config defects.
      The `hostSync` block (added in 239a1a0) went in between the two halves of the `analyze` comment
      (`common/config/defaultConfig.yml:194-201`). The `analyze` text now stops at "Each worker is a
      process of its own", and the `hostSync` block starts with an orphaned "keeping the library the same
      on several computers". Separately, `library.basePath: "/home/nicholas/Music"` (line 363, schema in
      `validator.js:205`) is read nowhere; `mpd.baseDirectory` is the library root. Fix the comments and
      drop `basePath` (a warning for user configs that still set it).
- [x] **Docs index, outline, and database schema lag the code.** (p3) [docs] (added 2026-11-27) (done 2026-12-11 14:43) three docs are out of date.
      The README Documentation table stops at `docs/09-contract.md` and leaves out
      `docs/10-host-sync.md`. The `docs/01-outline.md` layout has no `lib/analyze/`, `lib/smart/`,
      `lib/config/` (the config specs) or `scripts/essentia-analyze.py`, and gives `share/` as only the
      rofi theme (`share/beets/keeplrc.py` is there too). `docs/02-database.md` "Schema" lists 5 of the 15
      tables (none of `spotify_matches`, `spotify_playlists`, `tag_changes`, `history_runs`,
      `excluded_songs`, ...), and its "Prerequisites" and "Database initialization" sections are planning
      notes from 2026-10-20 ("any other tables that make sense adding?").
- [x] **Specs that stub stdout swallow their own TAP lines.** (p3) [test] (done 2026-11-27 21:51) 10 tests missing from
      test-progress. `cli/lib/commands/edit.spec.js` (7 tests) and the paging tests in
      `cli/lib/commands/logs.spec.js:105-112` (3) replace `process.stdout.write` in `beforeEach` and restore
      it in `afterEach`. Mocha writes a test's result line before `afterEach` runs, so under
      `--reporter tap` the stub captures it. test-progress then counts them as "not run" (1394 of 1404
      on 2026-11-27). Fix: restore inside each test (try/finally, as `logs.spec.js:84-91` does), or stub
      only around the call under test.
- [x] **Dependabot alerts.** (p2) [chore] (added 2026-12-12) (done 2026-12-12 00:58) GitHub reports 26 vulnerable dependencies on master (1
      critical, 7 high, 15 moderate, 3 low). Check which are reachable (runtime vs dev, the ui server), update
      or override them, and run the full suite.
      Found: 22 of the 26 were from the lockfile GitHub had before the 2026-12-12 push; the other 4 (glob,
      minimatch) came through mocha and c8 only, and are overridden in pnpm-workspace.yaml.
- [x] **Publishing a build has no lock.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:40) Each commit starts
      `scripts/publish-local.sh` in the background, so of two close commits the slower one wins `current`,
      maybe the older; it also publishes from any branch. Pruning keeps 30 builds (16 hours' worth on
      2026-12-11) and can delete one a running `ui` or `analyze` still loads files from. Use `flock`, move
      `current` only forward on master, and keep builds that are in use.
- [x] **A personal permission file is tracked.** (p2) [chore] (added 2026-12-11) (done 2026-12-11 12:39) `cli/.claude/settings.local.json`
      (from 2025-07) allows `rm:*` and `node:*`, and `cli/.claude/preferences.json` is boilerplate for other
      tools. Remove both from git and ignore `.claude/settings.local.json`.
- [x] **`pnpm test` runs the real sleeve and beets.** (p2) [test] (added 2026-12-11) (done 2026-12-11 12:39) `notify/barPublisher.spec.js`
      does not inject `instrumental` (11 calls of `sleeve now`), and `beets/lyrics.spec.js` runs `beet
      version` with the user's config. Inject the first, give the second a temporary `BEETSDIR`.
- [x] **Cover the risky commands.** (p2) [test] (added 2026-12-11) (done 2026-12-11 13:03) 93.5% of statements are covered, but
      `commands/sort.js` 31%, `ui.js` 33%, `cli.js` 48%, `menu.js` 56%, `sync.js` 58% (export, phone, match,
      import, review) and `notify-daemon.js` 0% (it runs when required). Start with `sort` and `sync
      --import`, which move files; put `run()` behind `require.main === module`.
- [x] **Slow and timing based tests.** (p3) [test] (added 2026-12-11) (done 2026-12-11 12:52) `commands/sync.spec.js:175` waits 7.5
      s for real retries, `notify/notification.spec.js:482` asserts under 150 ms, `ui/app.spec.js` waits for
      real debounces. Pass the delays in.
- [x] **Dead tooling files, and hooks that check too little.** (p3) [chore] (added 2026-12-11) (done 2026-12-11 12:51) `.huskyrc.js`,
      `.bin/prePushVersion.sh` (bumps and pushes by itself), `common/config/.eslintrc` and `.eslintignore`
      are read by nothing. The pre-commit hook formats the working copy rather than what is staged, and
      nothing runs eslint.
- [x] **The last 7 security alerts (moderate).** (p3) [chore] (added 2026-12-11) (done 2026-12-11 12:52) `rimraf` and `copy-dir`
      (`cli/test/utils.js`) can be `fs.rmSync` and `fs.cpSync`; `pretty-error` can be Node's own error
      output; c8's wait for a release. None is reachable (checked 2026-12-11).
- [x] **Smaller errors in the docs.** (p3) [docs] (added 2026-12-11) (done 2026-12-11 12:54) README and the manpage say bare
      `musicman` lists the current directory (it is the whole library); docs/07 names `forkSince`, a README
      section "Side trips", and ignore as disabled; `cli/CLAUDE.md` lacks `lib/youtube/`; `pnpm download`
      and `daemon:install` run from `cli/` only; `view`, `stats`, `playlist`, `--recursive`, `--include`,
      `--exclude` and `--write` are in no doc.

## 15. Host sync

Docs: `docs/10-host-sync.md`.

Charon and minerva both keep the full library; a change log in S3 keeps them the same. In build order.

- [x] **Audio hash per song.** (p2) [feature] (done 2026-11-15 02:36) `songs.audio_hash` (migration), SHA-256 of the audio without
      the ID3v2 and ID3v1 tags, filled by `db --update` for new and changed files; a hash index. The identity
      every entry uses (paths change on moves); also lets `check` find true duplicates.
- [x] **Change log written by every change.** (p2) [feature] (done 2026-11-15 02:36) a `changes` table (id, at, song hash and hints,
      kind, field, value, previous, pushed) filled from `journaledWrite`, `journaledMatch`, `recordFileMove`
      and import (`cli/lib/history/journal.js`), so nothing that edits can skip it; undo writes the entries
      that restore old values. Useful with one host too: a full history of every tag change.
      Done 2026-11-15 for tag edits (by library field) and match decisions; imports and removed
      duplicates are logged with "Imports travel through S3".
- [x] **S3 bucket and credentials.** (p2) [chore] (done 2026-11-21 20:23) check the AWS plan (`aws freetier get-account-plan-state`;
      the free plan's S3 tier is 5 GB), a private versioned bucket in the selected Region, an IAM policy
      scoped to it, a `musicman-sync` profile on both hosts.
      Done 2026-11-21 on charon (paid plan): bucket `musicman-sync` in us-east-2, IAM user `musicman-sync`;
      minerva's profile is copied with "Set up minerva".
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
- [x] **Compact the change log once every host has an entry.** (p3) [perf] (added 2026-11-15) (done 2026-12-11 15:55) `changes` is never pruned; the
      background analyze alone adds about 10 entries per song (some 70,000 for the library). Once push and
      pull exist, entries every host has applied (by `hosts/<host>.json` positions) can be dropped or folded
      into the latest value per song and field, keeping a recent window for history.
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
- [x] **The digest as a Monday notification.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 04:29) the musicman-notify daemon sends a
      short `musicman report` (rated, imported, waiting) as a notification once a week (`report.notify`, off by
      default), the rest a click away (`musicman report` in a terminal).
- [x] **MPD closing a connection mid command freezes the notify daemon.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:27)
      Nothing rejects a pending command when the socket ends, and only the connect has a time limit
      (`mpdCommand`, `cli/lib/player/players.js`), so the bar, notification or scrobble queue waiting for it
      stops until a restart, with nothing logged. Reject the queued handlers on close, and time each command
      out.
- [x] **playerctl ended by a signal is never started again.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:27) `cli/lib/notify/notification.js:419`
      takes `code === null` for a stop, so Spotify notifications and scrobbles end until the daemon
      restarts. Return only when `stopped`.
- [x] **Internet radio breaks `status` and notifications.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) A stream url in
      MPD's queue is joined to the music directory and read as a file (ENOENT), and a new title on the same
      station is not noticed (`cli/lib/player/players.js`, `status/nowPlaying.js`). Mark it as a stream
      without a file, with its title in `trackKey`.
- [x] **A title starting with `-` gets no notification.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:46) notify-send takes it
      for options (`cli/lib/notify/notification.js:126`, and `notifyError`, `notifyNotice` in
      `menu/menu.js`). Put `--` before it.

## Completed

### 18. Completion data (completed 2026-12-12)

- [x] **Completion data, the help-format v1 addendum.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 06:39) The
  "Completion data" rule now in `~/.claude/CLAUDE.md`'s --help format (settled with the fzf-tab
  session on 2026-12-12; fzf-tab's list and preview show it):
  - Every item `musicman`'s zsh completion offers has a description and something to preview:
    subcommands their line-1 summary and their help, switches their Switches entry, and literal
    values (fields, tags, modes, names from the tool's data) a one-line summary in the list and a
    page of their own, `musicman help TOPIC`: help-format v1 (line 1 `musicman TOPIC - summary`, Usage,
    Description, Examples), fast and side-effect free, an unknown topic exits non-zero.
  - The data lives in the same spec as the help, man page and completions; a test fails when an
    item lacks its summary or its page.
  - Subcommands and switches in separate completion groups (zsh tags), never one mixed group.
  - Where `musicman` has fields: the forms exact and the same everywhere, `FIELD:VALUE` filters
    (`~FIELD:VALUE` excludes), `FIELD=VALUE`, `FIELD=+VALUE` and `FIELD=-VALUE` assign.
  - Every Examples entry a whole command starting with `musicman`, copyable as typed (quoted values
    quoted), its explanation line under it at indent 6: fzf-tab's examples group (shell 0.232.0)
    offers them as completions filtered by the words typed, the explanation as the description.
  Done in 1.150.0: fields (cli/lib/fields/catalog.js, `musicman help FIELD`, described filter and
  assignment rows). Left: other literal values (recommend labels, smart playlist names, sources
  such as `liked`), the subcommand/switch group split, and the examples checked against it.

### 1. Bugs (completed 2026-11-03)

- [x] **Unknown fields in filters are ignored silently.** (p3) [bug] (done 2026-11-03 00:53) `parseFilters`
      (`cli/lib/parser/options/filters.js`) skips a `field:value` whose field is not a configured tag, so a typo in
      `stats.filters` or `sync.playlists` matches every song. Now a config error (`filterProblems` in
      `common/config/validator.js`, also for `menu.buttons`), and refused on the command line except by `search`
      and `player`, which take such a term as text.
- [x] **Unknown fields in assignments are ignored silently.** (p3) [bug] (done 2026-11-03 01:00) `musicman edit contxt=Study` writes nothing
      and says nothing (`parseAssignments` skips fields that are not library tags); refused like filters now.
- [x] **Memory use when reading many files.** (p3) [bug] (done 2026-11-03 00:53) `stats --files` peaked at 3.2 GB on 7363 files: node-id3
      reads each whole file and gives the UFID identifier as a slice of it, which kept every mp3 in memory.
      `toRawTags` copies buffers out; 726 MB on 2026-11-03.
- [x] **Read only the tag when reading files.** (p3) [perf] (done 2026-11-03 01:00) `readMetadata` (`metadata/read.js`) gives node-id3 the
      path, so it reads each whole mp3 (2m19s for `stats --files`); reading the tag alone (`readTagBuffer`, as
      `check --fix` does now) was 7 times faster cold with the same frames. Done: `readTagBufferAsync`
      (`metadata/tagBuffer.js`), same frames for all 7363 files; `stats --files` 2m19s to 34s.
- [x] **`-i`/`--include` and `-x`/`--exclude` do nothing.** (p2) [bug] (done 2026-11-01 01:05) Stale: checked 2026-11-01, `view` applies
      them to the table, the single file list, and `--format` columns (`commands/view.js`, `songColumns`).
- [x] **MPD responses cut values at the second colon.** (p2) [bug] (done 2026-10-31 23:44) `common/mpd/utils.js` `parseMpdReply` splits on
      the first `: ` only, shared by the client and the menu.
- [x] **`stats.filters` is never used.** (p3) [bug] (done 2026-10-31 23:38) `stats` shows a Filters section; the defaults no longer filter on
      a `type` tag that does not exist.
- [x] **`--include=`, `--exclude=` and `--write=` are not parsed.** (p2) [bug] (done 2026-10-27 20:21) they now have a `value` key.
- [x] **Rating ranges compared as strings.** (p2) [bug] (done 2026-10-28 22:58) `filterRating` compares numbers, so `rating:4-4` matches.
- [x] **`edit` asks for confirmation before checking for zero matches.** (p3) [bug] (done 2026-10-20 10:45) zero matches return first.
- [x] **Playlist paths use string replace.** (p2) [bug] (done 2026-10-20 07:20) `commands/playlist.js` uses `path.relative`.
- [x] **`term-size` spawns `resize`.** (p3) [bug] (done 2026-10-20 07:20) replaced by `process.stdout.columns` with a fallback.
- [x] **`pnpm lint` fails with 103 errors.** (p2) [bug] (done 2026-10-20 07:52) fixed by the ESLint migration.
- [x] **Logging levels use different scales.** (p3) [bug] (done 2026-10-20 07:22) `output.verbosity` and `logger.file.level` take level
      names; the unused `logger.stdout.level` was removed.
- [x] **Logger ignores `logger.colors`.** (p3) [bug] (done 2026-10-20 10:47) terminal lines start with a level badge in the level's colors.

### 2. Code quality (completed 2026-11-03)

- [x] **Combine `filterInclude` and `filterExclude`.** (p3) [refactor] (done 2026-11-01 04:10) one `matchesFilters` negates the test of each
      value, so a multi value exclude still means none of the values is present.
- [x] **Skip the MPD lookup for commands without targets.** (p3) [perf] (done 2026-11-01 01:05) `cli/lib/cli.js` asks MPD for the playing
      song before parsing every command, so `shuffle`, `spotify`, `sync`, `logs`, and `undo` wait for it too, up to
      the 2 s connect timeout when MPD is down. Done: commands with `targetArgs: false` skip it.
- [x] **Make the notify daemon testable.** (p3) [refactor] (done 2026-10-31 23:34) `lib/notify/notification.js` builds and sends
      notifications; `notify-daemon.js` only loads config.
- [x] **Rename `seperators` to `separators`.** (p3) [refactor] (done 2026-10-31 23:23) with a legacy-key error.
- [x] **Replace `bluebird`.** (p3) [refactor] (done 2026-10-31 23:29) native promises and `utils/promise.js` `mapLimit`.
- [x] **Replace `prompt-confirm`.** (p3) [refactor] (done 2026-10-31 23:25) `utils/confirm.js` on `@inquirer/confirm`.
- [x] **Vendored MPD client.** (p3) [refactor] (done 2026-10-31 23:44) evaluated 2026-10-31 and kept: `mpd2` adds a fixed ~100 ms idle check
      to every connect (175 ms vs 53 ms here), which `menu` pays per command, and it renames reply keys.
- [x] **Move TODO comments out of the code.** (p3) [chore] (done 2026-11-01 01:05) moved into this file.
- [x] **`library.tagId` is not used.** (p3) [chore] (done 2026-10-31 23:35) removed; musicman stays on ID3v2.3 (beets `id3v23: true`,
      node-id3). Revisit v2.4 only together with beets `id3v23: false` and a v2.4-capable writer.

### 6. Database (completed 2026-11-15)

Docs: `docs/02-database.md`.

- [x] **Back up before a schema migration.** (p2) [feature] (done 2026-11-03 17:24) opening the database migrates it, and the interval of
      the automatic backups can skip right over a migration: on 2026-11-03 the newest copy (2026-11-02 01:12) is
      schema 5 while the database is schema 11, so restoring it loses every change since. Done: `openDatabase`
      writes `musicman-before-schema-<n>.sqlite` next to the backups first, and does not migrate without it.
- [x] **Backups.** (p2) [feature] (done 2026-11-01 01:05) the database is backed up to `db.backupDirectory` every `db.backupInterval`
      (before writes, `db --backup` on demand, `db.backupCount` kept).
- [x] **`search` command.** (p2) [feature] (done 2026-11-01 01:05) field syntax (`rating:5.0 title:"some title"`) and mpc style
      (`rating 5.0 title "some title"`); free text searches title and artist; exact matches on multi-value fields.
- [x] **`search --add` and `--play`.** (p2) [feature] (done 2026-11-01 01:05) append results to the MPD queue, or replace it and play.
- [x] **Faster `search`.** (p2) [perf] (done 2026-11-01 01:05) a SQL prefilter narrows candidates, about 200-500ms instead of 1-2s.
- [x] **Log file.** (p2) [feature] (done 2026-11-01 01:05) `logger.file.name` at `logger.file.level`; per-file `db --update` actions go to
      the log only.
- [x] **Database tests and error handling.** (p2) [test] (done 2026-10-20 06:05) for backups, `search`, and the database-backed commands.
- [x] **`db --update` drops rows of songs that exist.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35) It lists the files,
      then reads the rows: a song another process adds in between is removed with its match. Two updates
      finding the same new file crash on the unique path, and an unmounted or empty music directory removes
      every song without asking. Read the rows first, check the file before each removal, look the path up
      in the transaction, and refuse to remove a large share without a switch.
- [x] **`db --restore` fails when the current database is corrupt.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35)
      It saves the current one with `VACUUM INTO` first, which throws on a damaged file
      (`cli/lib/db/restore.js:104`). Move the file aside then, and go on.
- [x] **"database is locked" without waiting.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:35) `journal_mode = WAL` runs
      before `busy_timeout` (`cli/lib/db/database.js:87`), so 6 to 9 of 200 opens failed with 3 processes, 0
      the other way around; and `transaction` uses plain `BEGIN`, which fails at once when it reads first.
      Set the timeout first, and use `BEGIN IMMEDIATE`.
- [x] **Exclusions do not follow a moved file.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:45) An excluded copy beets moves
      comes back as a new song, and `excluded_songs.kept` goes stale when the kept one moves
      (`cli/lib/db/update.js:281`). Update `kept` there, and know excluded files by their audio hash.
- [x] **Guard the live database from repo code.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 13:00) The scripts that ran it
      are gone (1.131.2), but `node lib/cli.js` from the working tree still opens and migrates it. Have
      `openDatabase` refuse to migrate an existing database from a git checkout, unless it is in the
      temporary folder.

### 10. Undo, history, and backups (completed 2026-11-03)

- [x] **Prune `.musicman-removed` on the backup.** (p3) [feature] (done 2026-11-03 11:25) `sync --backup` moves files deleted from the library
      there and never deletes them (folders since 2026-10-21); keep the last N dated folders, as
      `backup.keepReplaced` does for `.musicman-replaced`, or report its size so it can be cleared by hand.
- [x] **Follow moved songs without a MusicBrainz id in the undo history.** (p3) [feature] (done 2026-11-03 01:31) `db --update` relinks a
      moved song (and its history) only by MusicBrainz track id; 1622 of 6454 songs (2026-11-01) have none, so
      their moves read as a removal plus an addition and undo reports them missing. A fallback key such as
      `sp_track_id`, or duration plus artist and title for songs with a single match, would cover most. Done:
      `findMoved` (`db/update.js`) falls back to both, each only when one song matches.
- [x] **Follow moved files in the undo history.** (p2) [feature] (done 2026-11-01 23:44) `relinkHistory` (`history/relink.js`) from the
      `db --update` move branch and after `sync --import` (download path to library path by `sp_track_id`).
- [x] **Keep replaced files in `sync --backup`.** (p2) [feature] (done 2026-11-03 01:31) move the backup copy of an updated file to
      `.musicman-removed/<date>/` (or a versions folder) before overwriting it, like deleted files, so a bad tag
      write that reached the backup can still be recovered. Done: `.musicman-replaced/<run time>/`, the last
      `backup.keepReplaced` runs (2) kept.
- [x] **Undo the frames that did not change since.** (p3) [feature] (done 2026-11-03 01:31) `planUndo` (`cli/lib/history/undo.js`)
      already compares per frame, but one changed frame marks the whole file `changed`, so undo restores none of
      it without `--force`, and `--force` restores the changed frames too. E.g. 2026-11-01: undo of
      `20261027-005126-edit` (`context=-Relax`) was refused because that write also normalized `TXXX.Mood`
      (dropped a trailing comma) and a later edit changed Mood again. Restore the unchanged frames (Context
      here), skip and list the changed ones, and keep `--force` for those. Done, also in the History tab.
- [x] **Restore the database from a backup.** (p3) [feature] (done 2026-11-03 01:31) `db --restore [<backup>]` to list and restore the
      automatic database backups. Done, named copies (`musicman-*.sqlite`) included; the current database is
      saved first.
- [x] **Record `check --fix` changes.** (p3) [feature] (done 2026-11-03 01:31) once `check --fix` exists it writes through
      `lib/metadata/write.js` and is recorded automatically; make sure its run archives (the `archive` flag) so
      `undo` covers it. Checked 2026-11-03: it archives with `--fix` and writes through `journaledWrite`; a spec
      undoes a fix run.
- [x] **Tag change journal and `undo`.** (p1) [feature] (done 2026-11-01 01:05) `tag_changes` (schema 5) through `lib/history/journal.js`;
      `musicman undo [<run> | --list] [--dry-run] [--force]`.
- [x] **Spotify change journal and undo.** (p1) [feature] (done 2026-11-01 01:05) `spotify_changes` and the snapshot before each push;
      undo puts removed tracks back at their old position.
- [x] **`sync --backup`.** (p1) [feature] (done 2026-11-01 01:05) mirrors the library to `/mnt/nfs/Music`, confirming first, deletions
      opt-in, refusing to overwrite a backup file whose tag has frames the library copy lacks.
- [x] **Progress feedback for `sync --backup`.** (p2) [feature] (done 2026-11-01 01:05) status line while comparing, bytes with rate and
      ETA while copying (1.27.0).
- [x] **Undo the last menu press.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:45) every press is its own run (docs/07-menu.md),
      so a key (`z`; `u` is shuffle) can run `undo latest` for presses made in this menu session, with a notice naming what it
      put back. Pairs with the instant rating and tag buttons.
- [x] **Undo for the other Spotify writes.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:54) `smart push`, `save --spotify`, `charts
      --spotify`, `recommend save`/`add`/`rm` leave no undoable run (README says so for smart push). Journal
      them through `recordSpotify` like push, so `undo` can reverse a wrong playlist write.
      Found: `recommend save` already recorded its adds, and `recommend add`/`rm` only change the local
      list; `player add --to` did not record and does now.
- [x] **Pick a run to undo in fzf.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:16) `undo --fzf`: the runs `logs --fzf` shows, the
      picked one planned and undone after the usual confirmation, instead of copying an id.
- [x] **Changes across the library.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 01:28) `history` covers one file; `history --since 7d
      [FILTER ...] [--field rating]` would list the values changed in a period (from the change log), e.g.
      what was rated this week.
- [x] **Undo of Spotify changes cached its snapshot before its rows.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:04) a
      failure part way through left the cache claiming Spotify's snapshot with the old tracks, so a retry
      added tracks twice. Each request is now recorded as it goes.
- [x] **A long run loses its undo history once 50 newer runs end.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:13) `pruneHistory`
      (`cli/lib/history/journal.js:285`) keeps the newest 50 runs, also dropping one still going; its later
      changes then fail their foreign key and only log. Each menu press is a run, and `youtube --videos` and
      `analyze` take hours. Never prune a run that is going (`runningRuns`), insert its row again when it is
      gone, and do not count menu presses against `history.keep`.
- [x] **A partial undo is marked done and cannot be tried again.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:35) `recordUndo`
      (`cli/lib/history/undo.js:433`) does not look at what failed or was held back, and tags of a trashed
      copy are planned as missing before its file moves back. Plan the tags after the moves, mark the run
      undone only when all of it was, and let `--force` retry.
- [x] **`musicman history <song>`.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 14:36) The `changes` table holds every
      rating and tag change since it was added, by song, never pruned (about 92 of the database's 216 MB),
      and nothing shows it. List a song's changes (when, from, to, which run) and put one back, also past
      the 50 runs undo keeps.

### 12. Tooling (completed 2026-11-03)

- [x] **Format the files Prettier flags.** (p3) [chore] (done 2026-11-03 11:25) `pnpm format:check` lists 15 files (e.g.
      `commands/db.js`, `commands/sync.js`, `sync/plan.js`, `sync/localFiles.js`, `docs/*.md`) written before
      the `.prettierrc` reflow, so every change to them has to leave the rest alone. One `pnpm format` commit,
      then a check in the pre-commit hook (staged files only) keeps it clean.
- [x] **The notify daemon runs node from the pnpm store.** (p3) [bug] (done 2026-11-03 11:25) `pnpm daemon:install` writes `process.execPath`
      into the unit, a versioned store path (`.../pnpm/store/v11/links/@/node/24.22.0/...`); a node upgrade or a
      store prune removes it and the service fails to start. Resolve a stable node path at install (the pnpm
      `node` shim on PATH) or check it in `musicman status`.
- [x] **Test tooling.** (p3) [chore] (done 2026-11-01 05:11) mocha 12, chai 6 and sinon-chai 4 (ES modules through `require(esm)`), sinon 22,
      and c8 (`.c8rc.json`); `.mocharc.yml` keeps the settings used, with `retries: 0` and a 20 s timeout.
- [x] **Package versions.** (p3) [chore] (done 2026-11-01 05:11) `cli` and `common` dropped their `version` and are marked private; only
      the root version is released.
- [x] **Commit hooks.** (p3) [chore] (done 2026-11-01 05:11) `.husky/commit-msg` runs commitlint with `@commitlint/config-conventional`
      (gitmoji removed); headers over 72 characters warn, `subject-case` is off for names like Spotify.
- [x] **Prettier config at the root.** (p3) [chore] (done 2026-11-01 05:11) `.prettierrc` at the root replaces those of `cli` and `common`
      (120 columns, reflowed to 100); `pnpm format` covers `scripts/`.
- [x] **`todos` script.** (p3) [chore] (done 2026-11-01 05:11) removed with `leasot`.
- [x] **Stray `vnull` tag.** (p3) [chore] (done 2026-11-01 05:11) deleted locally and on the remote (it pointed at 25cadb8).
- [x] **ESLint migration.** (p2) [chore] (done 2026-11-01 01:05) ESLint 10 flat config, `eslint-config-prettier`, Prettier 3 separately.
- [x] **Release tooling.** (p3) [chore] (done 2026-11-01 01:05) `pnpm release` runs `commit-and-tag-version` (`.versionrc.json`).
- [x] **CHANGELOG.md format.** (p3) [docs] (done 2026-10-24 03:19) Keep a Changelog, written by hand under `[Unreleased]`;
      `scripts/release-changelog.js` moves the entries into the new version's section.
- [x] **Tests for `utils/logger.js` verbosity levels and padding.** (p3) [test] (done 2026-11-01 01:05) `logger.spec.js` covers verbosity,
      the padding in `availableWidth`, the status line, the log file, and level badges.
- [x] **Tests for the notify daemon's notification arguments.** (p3) [test] (done 2026-11-01 01:05) `lib/notify/notification.spec.js`.

### 13. Housekeeping (completed 2026-11-03)

- [x] **Remove stale tracked files.** (p3) [chore] (done 2026-11-03 00:03) `cli/test_output.txt`, `cli/test_output2.txt`,
      `cli/SESSION_SUMMARY.md`, and `cli/CONTEXT.md` (superseded by the root `CONTEXT.md`); `docs/scratch.md` holds
      early notes on `library.tags` that the config now implements.
- [x] **Placeholder `server/` and `client/`.** (p3) [chore] (done 2026-11-01 04:54) removed with their `server.port` and `websocket.port`
      options; `musicman ui` serves the page from the cli.
- [x] **Refresh the developer docs.** (p3) [docs] (done 2026-11-03 00:03) `cli/CLAUDE.md` lists the commands as view, edit, playlist, stats,
      quotes 91 passing tests and nyc coverage, and ends with a stale "Current Session Context"; root `CONTEXT.md`
      says commits use gitmoji; `docs/01-outline.md` shows a 2020 layout without `db/`, `sync/`, `spotify/`,
      `menu/`, or `history/`. Done 2026-11-03: `cli/CLAUDE.md` rewritten, root `CONTEXT.md` removed (its lasting
      notes moved to `cli/CLAUDE.md`), `docs/01-outline.md` holds the current layout and points at the README.
- [x] **Delete the local `install.sh`.** (p3) [chore] (done 2026-11-03 00:03) an untracked copy of the nvm installer, ignored by a
      `.gitignore` entry of its own; delete the file and that entry.
- [x] **Remove the untracked repo copy of `.musicmanrc.yml`.** (p3) [chore] (done 2026-11-01 01:09) it was identical to
      `~/.musicmanrc.yml`, which dotbare tracks; deleted 2026-11-01 and ignored in `.gitignore`.

### 14. Management page (completed 2026-11-03)

`musicman ui`: `cli/lib/ui/`.

- [x] **Cross-site requests can change the library.** (p1) [bug] (done 2026-11-01 04:54) `checkOrigin` in `cli/lib/ui/server.js`: the
      Host must be 127.0.0.1 or localhost at the server's port, and POSTs must be JSON from the page's origin.
- [x] **Warn while another run changes the library.** (p2) [feature] (done 2026-11-01 22:50) accepting during `sync --match` or `--pull`
      writes the same files and rows; show a banner (and ask before acting) while a run in the runs directory is
      `running`, which `listRuns` already reports.
- [x] **Reload the lists.** (p2) [feature] (done 2026-11-01 22:50) the page loads each list once; a `sync` in a terminal leaves it stale
      until the browser reloads. Add a reload button per list, or poll a cheap change marker (the newest
      `spotify_matches.checked_at`, `reviewed_at`, and playlist `synced_at`).
- [x] **Match a song by hand.** (p2) [feature] (done 2026-11-01 22:58) 865 songs are `missing` (no candidate found). Search Spotify from
      the page for a song, play the results, and accept one, the same accept as for a review candidate; also offer
      other candidates for a review song whose candidate is wrong.
- [x] **Keyboard review.** (p2) [feature] (done 2026-11-01 22:50) j/k or arrows to move through the list, space to play the local file,
      a and r to accept or reject and move on; with 26 to review and 774 accepted to audit, mouse only review is
      slow.
- [x] **Play the Spotify version from the keyboard.** (p3) [feature] (done 2026-11-01 23:10) `s` was left out of keyboard review: the
      embedded player is a cross-origin iframe the page cannot start, and "Play in Spotify app" is untried
      against the real app (below). Needs the Web Playback SDK (full playback item) or that test first.
- [x] **Sort the lists.** (p3) [feature] (done 2026-11-01 22:50) by similarity (least similar first to audit accepted matches), length
      difference, path, or when accepted; columns are fixed in the order the API returns.
- [x] **Transfer actions.** (p2) [feature] (done 2026-11-01 23:25) Spotify to local shows each track's download state, adds picked
      tracks to the download manifest, and refreshes the cached playlists. The upload export waits for `sync --push`
      export (section 7), tracked there.
- [x] **Import from the page.** (p3) [feature] (done 2026-11-03 01:13) after a download, `sync --import` still runs in a terminal; an
      Import button could run it the way Download runs the download script (a detached run, its output shown).
- [x] **Trial downloads from the page.** (p3) [feature] (done 2026-11-03 01:13) Download fetches every queued track; `pnpm download
      --limit N` has no counterpart there.
- [x] **Run downloads from the page.** (p3) [feature] (done 2026-11-03 00:25) Download and Cancel in the Spotify to local tab run the
      download script detached (`lib/ui/download.js`); each download is a `download` run, so the page and a
      terminal never download at once.
- [x] **Cache the transfer lists.** (p3) [perf] (done 2026-11-01 23:25) each load reads the library and computes the sync plan, about 5 s;
      the server keeps the result until the transfers change marker changes; Reload asks for it fresh.
- [x] **Undo from the page.** (p3) [feature] (done 2026-11-01 23:25) the History tab lists the `ui` runs with what undoing each puts back
      and undoes one; undo now also restores the Spotify match rows review changed (`match_changes`).
- [x] **Full Spotify playback in the page.** (p3) [feature] (done 2026-11-01 23:10) Play here and `s` use the Web Playback SDK
      (1.47.0). Checked live 2026-11-01 in Google Chrome: the page became the Connect device "musicman ui",
      played and paused the track, and left Connect when the tab closed. Chromium builds without Widevine get
      an initialization error, and `s` then plays in the desktop app.
- [x] **Try "Play in Spotify app".** (p3) [test] (done 2026-11-01 23:10) tried 2026-11-01 against the desktop app: the page's
      `/api/spotify/open` started the track through MPRIS, and the app stayed on Spotify Connect.
- [x] **Tests for the page script.** (p3) [test] (done 2026-11-01 22:50) `lib/ui/app.spec.js` loads the page in jsdom with a fake
      `fetch`: tabs, keyboard review, sorting, filter, reload, and the runs banner.
- [x] **Page semantics.** (p3) [feature] (done 2026-11-01 22:50) the tabs are buttons without `tablist` roles and the rows are focusable
      table rows; use a tablist and announce the selected song for screen readers.
- [x] **`GET //` ends `musicman ui`.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:27) `new URL(req.url, ...)` is outside the
      `try` and before the origin check (`cli/lib/ui/server.js`, `createHandler`), so any web page with an
      image at that address can stop it, even during a repair. Parse it inside.
- [x] **`musicman ui` leaks open files, and dies on one it cannot read.** (p2) [bug] (added 2026-12-11) (done 2026-12-11 12:27)
      `createReadStream().pipe(res)` (`cli/lib/ui/server.js:85`, `105`, `122`) leaves the file open when the
      browser aborts (20 aborted requests, 20 open files), and an error on opening ends the process. Use
      `stream.pipeline`.
- [x] **Ctrl-c in `musicman ui` closes the database under a running action.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:47)
      `cli/lib/commands/ui.js` does not await the action queue before `db.close()`, and handles no SIGHUP.
