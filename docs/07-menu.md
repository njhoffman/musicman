## rofi menu for the playing song

`musicman menu` opens a rofi menu for the song playing in MPD or Spotify (the desktop app). It has the
same layout for both players; the title (` Spotify` or ` MPD`), the window border, the playback icons
(Spotify green, MPD amber), and the status column show which one it controls. It opens with `next`
selected, so Enter right away skips the song, and stays open after each action until `q` or Escape. i3
binds it to `$mod+Shift+m`.

```
 Spotify
┌──────────┬──────────────────────────────────────────────┬─────────────┐
│          │ Look on Down From the Bridge                 │     Spotify │
│  cover   │ Mazzy Star  ·  Among My Swan                 │ Night Folk  │
│          │ ▶  1:23  ━━━━━━━━━●──────────────────  3:00  │  netease │
│          │ ★★★★★  5.0      FolkRock.Artists      1996   │  in library │
│          │  Study    Drive    Mellow    Nick          │             │
└──────────┴──────────────────────────────────────────────┴─────────────┘
 prev  pause  next  -30s  +30s  play order  back  undo  video  save   , t . < > p b z v s
 smart  playlist  details  genre  9 tags  4.0  4.5  5.0  like  ignore   m n i g e 1 2 3 y x
```

`h` `j` `k` `l` move between buttons as the arrows do, in the main menu and the submenus; `H` and `L` step
the value of the highlighted button (shuffle, on play order). None of them is a button's key.

Buttons that do not apply are hidden: `back` with nothing to go back to, `undo` before a press, `video` for a song without a video, `save` without an MPD queue, `ignore` unless
it is a Spotify song that is not in the library. `like` stays, since it shows whether the song is liked.

The right side says where the song plays from and, when its lyrics are timed, where those are from:

- Spotify: the playlist, album or artist, or the source of a `musicman shuffle` (`reshuffled`).
- MPD: `temporary:` and the terms for a side trip (`player play <terms>`, or the smart playlist's name), else
  the playlist its queue was loaded from, else `queue`; with the song's place in it (`3/20`).
- Lyrics: a microphone for word timed ones, a note for line timed ones, and the source (`musixmatch`, `lrclib`),
  as [sleeve](https://github.com/njhoffman/sleeve) has them (`sleeve now --once --json`, waited for at most
  0.9 s); without sleeve, the lyrics tags of the file (`file`). Nothing for lyrics without times.
- A piano and `(instrumental)` for an instrumental, the piano in polybar's song segment too (`bar.colors.instrumental`). That is not a song whose
  lyrics are missing: the song's `instrumental` field says so (`yes` or `no`; `musicman edit instrumental=yes`, or `e`
  on its line in the details), which `musicman musixmatch` fills with what Musixmatch knows, else lyrics in the file
  that are only the word Instrumental, else sleeve. `musicman search instrumental:yes` lists them.

The last line of the song panel is about the highlighted button (rofi fork nh.43 and later): its whole caption
when the button cuts it short, the shuffle and repeat modes that are set, and the
song `back` returns to.

The song's tags are shown as chips colored per field (context blue, mood purple, picks red); icons are
colored per kind of button (playback, modes, song, ratings, like). Under them, a dim `suggested` line
shows the moods suggested for a library song (`es_mood_suggested`, from `analyze --suggest-moods`) as
chips of `analyze.moods.field` (mood), leaving out moods the song already has; add one with the tags
submenu (`e`). After them, `new` shows moods no song has yet, from the song's mood and theme labels
(`es_moodtheme_scores`, see the runbook): at most `analyze.moodthemes.count` (2) labels scoring at least
`minZ` (1.5) standard deviations above their mean over the library, leaving out themes
(`analyze.moodthemes.ignore`: film, advertising, ...) and every value of the mood field in use. A label that is
a tag by another name (`analyze.moodthemes.synonyms`: relaxing is Relax) suggests that tag instead. Then come
at most `count` of the moods Musixmatch gives its lyrics (`mx_moods`), the ones fewest songs have first; one that is a
tag of the library is under `suggested`. They
show once `minSongs` (100) songs have scores, and are listed in the tags submenu too, capitalized
(`Melancholic`), so pressing one gives the song that mood.

### Which player

The one playing; Spotify when both are, unless the app is stuck: when Spotify and MPD both say they play, Spotify is asked again after 400 ms, and a position that did not move picks MPD (the app can say playing at 0:00 for minutes). With neither playing, a paused one, else a stopped MPD (so play
works). The menu follows whichever player takes over (see Following the song); there is no switch.

The Spotify desktop app on this machine is controlled through MPRIS (`playerctl`), as is Soloist. Spotify
playing on another device (a phone, a speaker) is controlled through the Web API player endpoints
(Premium, the playback scopes of `sync --login`), and the title names the device (` Spotify · Pixel 7`).
The Web API is asked only when neither the desktop app nor MPD is playing, so the menu makes no Web API
calls while following local playback; another device playing comes before a paused local player, and
paused after one. MPD through its
protocol (`mpd.host`, `mpd.port`). Seek moves 30 seconds. `musicman player` picks players the same way.

A Spotify local file (a song added with `sync --export`) has no Spotify id, so the menu finds its library
song by title, artist, and length (within 5 seconds; the same album first when there are copies), as the
export does. Found, it acts like an MPD song: tags and ratings are written to the file and nothing is
pushed (the next `sync --export` stages it for any playlist a change puts it in). Not found, it shows as
not in the library, with like disabled and ignore hidden. `musicman status` and the song notifications find it
the same way.

### Play order and back

After the playback controls, `p` play order shows what is on: the icons of shuffle and repeat, and its name when it
is one of them (`in order` when neither is). It opens a
menu of the shuffle modes, reshuffle and the repeat modes. Their own keys work without opening it:

- `u` shuffle turns it on and off; `H` and `L` on the button step through the modes:
  - Spotify: off, on, and, in the menu only, `reshuffle` (the same as `o`). `smart shuffle` and `reshuffled` are shown when they
    are on.
  - MPD: off, on (random), `albums` (whole albums in random order, their songs in order; singles count one by
    one) and `ratings` (random, higher ratings sooner). The last two reorder the queue, starting with the
    song playing; turning shuffle off does not bring the earlier order back.
- `r` repeat steps through its modes:
  - Spotify: off, playlist, track.
  - MPD: off, playlist, track, `consume` (played songs leave the queue) and, when there is a song to go back
    to, `back`: after this song it goes back, as `b` does (the `musicman-notify` service does it).
- `o` reshuffle (Spotify): runs `musicman shuffle` for the playlist or Liked Songs that is playing (from
  the Web API), else for the last `musicman shuffle` source (albums, artists, the shuffle playlist itself,
  and track lists fall back to it), writing a new random order and playing it with shuffle off. The
  menu names the source, and leaves it out when there is neither. Why this beats Spotify's own shuffle: the
  README's "Spotify shuffle" section.
- `b` back: `musicman player back`, back to what played before the last `musicman player play <terms>`
  (a side trip, README "Playing search results"), on the player it was saved from; the caption names the song it
  returns to.
- `m` smart: the smart playlists (README "Smart playlists"), to play, edit, remove, or make one: each filter is a
  row, Enter changes it, and the line above counts the songs found. In a list of values Enter adds or removes one
  and Escape is done. Escape from a playlist asks before it loses changes.
- `n` playlist: every MPD playlist and every playlist of your Spotify account in one list, A to Z, each
  marked with its player's icon (type to filter). An MPD playlist replaces MPD's queue and plays; a Spotify one
  plays on the active Spotify device, else this computer's app. The other player stops first when it plays.
  The Spotify list falls back to the cached playlists when Spotify cannot be asked.
- `z` undo: undoes the newest press made in this menu (a rating, tag, genre, like or ignore), as
  `musicman undo` would, after writing the presses still queued; each press steps one further back. Presses of
  earlier menus and other commands are left alone (`musicman undo` takes those). Shown once there is a press
  to undo.
- `v` video: opens the song's video (`video_url`, which `musicman youtube` finds) in mpv, muted, at the song's
  place plus the 3 seconds mpv takes to load it, and closes the menu. `musicman player video` does the same.
- `s` save (MPD): saves the queue, such as a side trip's, as a playlist. It asks where (Spotify, MPD or both)
  and for a name, the side trip's terms suggested; the same as `musicman save <name>`. A playlist of that
  name is never changed. Spotify gets the songs that have a Spotify id.

Smart Shuffle is shown but cannot be set from here: the Web API only says whether it is on (with Spotify's
shuffle reported off). Once seen it stays shown until shuffle is set from the menu or the command line, or
Spotify reports plain shuffle on, which ends it; `L` from it turns plain shuffle on.

### Following the song

While the menu is open it checks the players once a second; when another track starts it shows the new
song in place, and it stays open the same way after a button and when the other player takes over. On a rofi
before fork nh.59 it closes and opens again for the other player, and on upstream rofi, which cannot change
an open menu, for every song and button.

### Submenus

`i` details, `g` genre, and `e` tags open a second menu over the same song panel. Keys work there
as in the main menu; `/` starts filtering by typing. Escape drops the filter, then goes back to the main
menu. On a rofi before fork nh.56 typing filters right away, the arrows move, and pinned tags take Alt. (The
main menu, drawn with markup, has no filter: rofi matches the raw text of a button.)

### Details

`i` lists everything about the song, one line each: for a song in the library its file (path, size,
modified) and every tag with a value, Spotify fields included; for a Spotify song not in the library the
track as Spotify plays it. Then its Spotify link and URI and the cached Spotify playlists it is in.
Enter on a line copies its value (the path, the link; not the field name) to the clipboard, with
`wl-copy` under Wayland, else `xclip`, and goes back to the main menu. `e` edits the line's value when it is a
tag of a library song: Enter saves it (a comma between the values of a multi value tag; empty removes the tag),
Escape leaves it. The file, the Spotify fields and the fields musicman fills in itself cannot be edited.

### Genre

`g` (captioned with the song's grouping, `genre` when it has none) opens the groupings used in the
library, in alphabetical order. Picking one sets the grouping tag of an MPD song or a Spotify song in the
library (pushed right away, like tags). A Spotify song not in the library moves to the `sync.playlists`
playlist of that grouping (an entry whose filter is just `grouping:<value>`) and out of the other grouping
playlists; groupings without such a playlist are disabled for it.

### Tags

`e` (captioned with how many tags the song has) opens every value of `menu.tagFields` (picks, context and
mood by default) used on at least `menu.tagMinSongs` songs (5), most used first per field, with the
song's own values and `menu.extraTags` (values no song has yet) added. `menu.buttons` are pinned first,
pressed with their key. A highlighted tag is one the song has; a suggested one no song has yet is gold and
italic, with a `✦`. Enter on a tag adds or removes it right away and the menu stays open; so does a pinned
tag's key.

With the rofi fork, Shift+Enter selects several: it marks the tag, boxes appear, and Enter then applies
all the marked tags at once. Shift+Enter again, or a pinned tag's key, marks and unmarks; Escape drops the
marks. A tag the song already has keeps its ✓ and accent color, a marked one has a checked box and says
what Enter will do: green `+` adds it, red `−` (struck through) removes it.

A pinned tag's `key` cannot be one rofi already uses with Alt (b, f, S, a digit, period, grave, ...);
musicman says so when it starts. Without a `key` it gets the next free of `asdzcvmwe`.

```yaml
menu:
  buttons:
    - label: Study
      filter: 'context:Study'
      key: a
    - label: Hot
      filter: 'picks:Hot'
  tagFields: [picks, context, mood]
  tagMinSongs: 5
  extraTags: ['mood:Nostalgic']
  ratings: [4, 4.5, 5]
```

### Tag and rating buttons

What a tag or rating press does depends on the song:

| Song                                | Tag                                                                     | Rating button                                                    |
| ----------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| MPD                                 | adds or removes the value (`context=+Study`)                            | sets the rating                                                  |
| Spotify, in the library (by its id) | the same local change, then pushed right away                           | the same, pushed right away                                      |
| Spotify, not in the library         | adds to or removes from the `sync.playlists` entry with the same filter | moves it to the playlist of that exact rating (`rating:4.5-4.5`) |

- A rating is set, never cleared, from the menu: the current rating's button is disabled.
- The push for a song in the library only touches the targets the change moved it into or out of, and
  keeps the track where another copy of the song still belongs. Playlists are refreshed first, so a
  track is never added twice. Songs outside `sync.scope` are not pushed.
- A Spotify song not in the library that is in a rating playlist gets that rating when `sync --pull`
  and `sync --import` bring it in.
- Tags without a matching `sync.playlists` entry are disabled for Spotify songs not in the library.
- A song in `Unrated` that a press gives its last missing piece (a rating, with a grouping or the grouping
  hint of a download) is filed away by beets right away, like `musicman sort` does, and a notification
  says where it went. The menu keeps reading it from there for the rest of the session, also for the push.
- A rating or grouping playlist the song's copies disagree on is skipped by the push, with a notification
  (see `05-spotify-push.md`).

`like` shows whether Spotify has the track in Liked Songs now (asked each time the menu is drawn, falling
back to the cache of the last sync), so a song liked in the app is never added twice.

Spotify likes each release of a song on its own. When another release of a library song plays (the album
track of a single you have, say), its rating and tags show as always, and the heart says which release is
liked: a full one when the release playing is, a dimmed one when only the release the file is linked to
(`sp_track_id`) is, as in the notifications and the status bar line. The playlists of the linked release are
listed apart, as `other release in` in the details and `other release` in `musicman status`.

`like` and `ignore` apply only to Spotify songs not in the library: songs in the library are in Liked
Songs by their rating (`sync.likedRating`). `ignore` adds the track to `sync.ignorePlaylist`, whose tracks
sync never lists to pull or download and never matches a song to; it is hidden without one.

### Undo

Each press that changes something is its own archived run (`musicman logs menu`), so `musicman undo`
takes back one press at a time: the tag change and what it pushed.
`z` does the same from the menu for the presses made in it, newest first.

A tag, rating or grouping press on a library song is drawn at once and written afterwards, from a queue
(`~/.local/state/musicman/menu-queue.jsonl`), one press after the other: the tag write, the push to Spotify
and a beets move no longer hold the menu up. The menu process stays until its presses are written; a move,
a notice, or a press that fails comes as a notification. Presses a killed menu left are written by the next
menu or by the notify daemon (at start, and every minute). Presses on Spotify songs that are not in the
library still wait for Spotify.

### Triage

`musicman triage [FILTER ...]` plays the unrated songs (and the filters) in random order in MPD as a side
trip labelled `triage` (so `back` returns to what played), starts the first 30% in, and opens the menu. While
that side trip plays, a rating moves on to the next song, started 30% in as well, and so does a genre for a
song rated already (an unrated one still waits for its rating, so pick the genre first). The status counts
the songs left. A rating alone files the song by its grouping hint (`TXXX.playlist_grouping`) where it has
one. `musicman triage -n` counts the songs.

### Song change notifications

The `musicman-notify` user service (`just install` from the root, which also enables it and the
`musicman-analyze` timer; or `pnpm daemon:install` in `cli/`, then `systemctl --user enable --now
musicman-notify`; both write the same units) runs the node on your PATH (outside `node_modules` and the
pnpm store, whose versioned paths an upgrade removes) and the installed build (`~/.local/share/musicman/current`,
published by every commit), never the repo, since it opens the library database; the publish restarts it
when it runs, so it follows each commit.
`pnpm daemon:install` also writes the Spotify app credentials of its shell (`SPOTIFY_CLIENT_ID`,
`SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI`) to `~/.config/musicman/spotify.env` (mode 600), which the
service loads, for continuing a `musicman shuffle` past the tracks it started. It shows a notification when a new track starts in MPD or
the Spotify desktop app; pausing, seeking, or the volume never notify, and each notification replaces the
last. The summary is the title; right of it, on the same line, a dim icon when the song has timed lyrics (a microphone by word, a
note by line, `bar.colors.lyrics`; asked of sleeve, so it can come two seconds later), the heart when the song is in Liked Songs
(the bar's Nerd Font glyph and `bar.colors.heart`; dimmed, `bar.colors.heartDim`, when only the release its
library file is linked to is liked, not the one playing) and the rating as a number (a small grey `?` for an
unrated library song, nothing for one outside the library). The icons are drawn in `daemon.glyphFont` (polybar's FiraCode Nerd Font Mono by
default), since fonts such as Arial have symbols of their own at that code point that font fallback would
otherwise pick. That part goes in the `x-notifyd-title-end`
hint, which [notifyd](https://github.com/njhoffman/notifyd) draws right-aligned and quieter than the title
(its `title-end` style key); other notification servers leave it out. The heart is decided as the bar's:
Spotify is asked (one request shared with the bar) and the notification waits up to a second for the answer,
else it goes by the Liked Songs cached at the last sync, the local likes (`sync.likedPlaylistId`) and the
confirmed exports. The body is the artist and album, then the song's
`daemon.fields` (context, mood, picks by default) as tags colored like the menu's, or `not in library`
for a Spotify song without a library match. The tags suggested for a library song, the ones on the
menu's `suggested` line, follow on a line of their own, all in teal whatever their field; the menu's `new` moods,
which no song has yet, are left out. A Spotify track matches by its Spotify id; for another release
of a library song, such as a compilation copy, by its ISRC (the playlist cache's, else fetched from Spotify
once, the first time the track plays, and kept in the database; the notification waits up to a second for
it); else by its title, artist and length within 5 seconds. A track rejected in review, a removed
duplicate's track, or one in `sync.ignorePlaylist` matches only by its id. The image is the cover (`daemon.icon`, sent as the `image-path` hint), the
same one the menu shows. The app name is `musicman` and the player (`mpd` or `spotify`) is in the
`x-musicman-player` hint, for notification server rules; how long a notification shows is up to the
server's rules unless `daemon.duration` (ms) asks for a time.
The Spotify desktop app sends its own song notifications too; turn them off in its
settings (Display, "Show desktop notifications when the song changes").

MPD is watched over its idle connection, reconnecting when MPD restarts; Spotify through MPRIS
(`playerctl -p spotify --follow`), which keeps waiting while Spotify is closed.

### Look

`cli/share/rofi/musicman-panel.rasi`; replace it with `menu.theme`, or add rofi arguments with
`menu.rofiArgs`. Covers come from the local file (embedded picture, else `cover.jpg`/`folder.jpg` in its
folder; a broken embedded picture, not a JPEG or PNG, counts as none), else Spotify's cover, cached in `$XDG_CACHE_HOME/musicman/covers`. A single played from MPD shows
the album of its Spotify match (`sp_album`) rather than its album tag, which groups singles by genre; so do
the notifications and `musicman status`. Errors are shown as
notifications, since there is no terminal when it is opened from a keybinding.

### rofi contract

What the menu needs from rofi, kept in step with `cli/lib/menu/rofi.js` (`runRofi`, `panelView`). It runs on
upstream rofi and on the fork (njhoffman/rofi, `rofi -version` ending in `+nh.N`, installed on both hosts);
it asks `rofi -version` once per menu (`readRofiFork`) and uses these fork features from the build that has
everything they need (`liveSince`, `flashSince`, `keysSince` and `accentSince` in `rofi.js`), drawing
today's menu on an older one:

| Feature | Fork | Used for |
| --- | --- | --- |
| `-persist`, `-control-socket` (nh.10, 11), rows keeping the highlight by `info` (nh.32), `layout` (nh.42), closing when its reader ends (nh.43) | nh.43 | the main menu and the tags submenu staying open (`view.open`, `openRofi`), selecting several tags (`choiceMarkup`) |
| `-keys-when-empty`, `kb-custom-20` to `30` (nh.56) | nh.56 | letter keys in the submenus, `/` to filter, and more than 19 keys (`keysSince`) |
| a picked row flashing, `flash` (nh.54) | nh.54 | a picked button flashing in the accent color (`flashSince`) |
| a theme variable changing on an open menu (nh.59) | nh.59 | the menu staying open when the other player takes over (`accentSince`) |

A button whose change is going through spins (`wait` of `view.open`, a `rows` command every 100 ms) until the menu is
drawn with its new value; picks of it meanwhile are dropped, other buttons' wait their turn. The previous, next and seek
buttons can be pressed again at once.

rofi flashes a button picked with Enter or the mouse by itself; for one picked with its own key, and for a
tag marked with Shift+Enter, musicman sends `flash N`. In the theme, `element { flash-color }` sets the color
and `listview { flash-duration }` the milliseconds (350, 0 for no flash).

The open main menu's socket is `$XDG_RUNTIME_DIR/musicman-menu-<pid>.sock`; a redraw sends `prompt`,
`message`, `layout` (status and cover) and `rows`. Rows are lines there, so a button's line break is
`&#10;`. When the other player takes over, `layout` also sets `* { accent }`, from nh.59 on: before it, a
theme variable set on an open menu empties what uses it, so that takes a new rofi.

Each menu is one `rofi -dmenu -i -no-custom -format i` with:

| Arguments | Why |
| --- | --- |
| `-sep '\|'`, `-eh N` | a button holds line breaks (icon, key, caption), so `\|` separates them; N lines each |
| `-markup-rows` | main menu only: buttons are Pango markup; plain menus stay text, since rofi filters the raw text |
| `-theme FILE`, `-theme-str` | the panel theme, then per menu: `listview` columns, lines and scrollbar; `inputbar` children (plain menus); `element-text`/`element` (left-aligned details); `textbox-status` content; `* { accent }`; `icon-cover { filename }` |
| `-p`, `-mesg` | title and song details |
| `-a`, `-u` | active (highlighted) buttons; urgent marks disabled ones in plain menus, which the theme fades |
| `-selected-row N` | the highlight when a menu is drawn again |
| `-kb-custom-N KEY` | one per key, N from 1; `-kb-element-next ''` first when a key is Tab |

It reads the exit status: 0 with the picked index on stdout, 1 for Escape, `9 + N` for `kb-custom-N`;
anything else is an error (shown as a notification). Upstream rofi has `kb-custom-1` to `kb-custom-19` only (the
fork to 30 from nh.56) and ignores one past them without an error. The main menu binds 21 with three ratings:
on an older rofi the last ones, `H` and `L`, are left out.

The edit and name prompts are a `rofi -dmenu -format f` without rows, with `-filter` set to the current value.

Keys must be free in rofi. A key that another rofi binding already has stops rofi before it opens a window,
exit 65 ("Binding ... is already bound"); `common/config/rofiKeys.js` lists the ones pinned tags cannot have. Plain letters are free. Before nh.56 pinned tag buttons are bound as `Alt+<key>`,
and rofi's defaults take these Alt keys: `Alt+b` and `Alt+f` (word left and right), `Alt+S` (screenshot),
`Alt+period`, `Alt+grave`, `Control+Alt+h`, `Control+Alt+d`, and `Alt+1` to `Alt+0` and `Alt+exclam` to
`Alt+parenleft` (the defaults of `kb-custom-1` to `kb-custom-19`, which stay set for every N the menu does
not bind). `rofi -list-keybindings` prints the current set, a user's `config.rasi` included.

Fork versions to avoid: nh.51 and nh.52 bound `kb-select-all`, `kb-select-none` and `kb-select-invert` to
`Alt+a`, `Alt+d` and `Alt+i` by default, so pinned keys `a`, `d` or `i` (the first and third of
`buttonKeys`) kept the tags submenu from opening. nh.53 (2026-12-08) leaves them unbound.

What else fork nh.57 to nh.59 (2026-12-10) change for the menu: nothing it has to follow.

- `-persist` with `-multi-select` ends an accept with a line `accepted<TAB>N`. musicman does its own
  marking (`choiceMarkup`, which shows what Enter will do to a tag; rofi's check boxes cannot) and does not
  pass `-multi-select`, and `openRofi` skips events it does not know. The socket's `multi on|off` is not
  used for the same reason.
- Commands sent while a rofi error dialog covers the menu act on the menu, and a `layout` that lists a
  widget twice is refused on stderr; both could end rofi before (`rofi exited with code`).
- A button clicked in a menu without rows, and Super+1 to Super+9 (broken from nh.51), work again.
- A `-control-socket` path over 107 bytes makes rofi exit with an error; `$XDG_RUNTIME_DIR` is far shorter.
- On Wayland the window follows the monitor's size (nh.58).
- A menu with `-only-match` closes on the socket's `close` (nh.59); musicman uses neither.
