## Songs from YouTube

`musicman youtube` imports songs Spotify does not have from YouTube, as unsorted singles, and queues them
in MPD so the menu can rate them and give them a genre.

```sh
musicman youtube                          # search in fzx's youtube module, import the picked videos
musicman youtube mazzy star into dust     # the same, searching for the terms first
musicman youtube https://youtu.be/ID ...  # these videos (watch, youtu.be, shorts or music.youtube.com urls)
musicman youtube ID --dry-run             # look the videos up and show their tags, download nothing
```

Without urls it opens [fzx](https://github.com/njhoffman/fzx)'s youtube module as a picker
(`fzx -m youtube --print`): enter runs a search, tab marks videos, enter on a video takes the marked ones
(or the one under the cursor); ctrl-o plays one in mpv first. From fzx itself (its menu, or
`fzx -m youtube`), set in `~/.config/fzx/modules/youtube/config.sh`:

```sh
FZX_YOUTUBE_LIBRARY_CMD=(musicman youtube)  # alt-L hands the marked videos to musicman
FZX_YOUTUBE_ENTER=library                   # and so does enter
```

### What each video gets

1. **Artist and title.** YouTube's own song fields when it has them (the auto-generated "Artist - Topic"
   uploads and many official audio uploads carry artist, track, album and year); else the video title split
   at its dash (`Mazzy Star - Fade Into You (Official Music Video)`), without the parts about the video
   (official video, lyrics, audio, HD, remastered); else the cleaned title with the channel as the artist
   (` - Topic` and VEVO taken off).
2. **Album and year.** When YouTube has none, MusicBrainz is searched for the artist and title: the
   earliest original release (an official album, single or EP that is not a compilation or live), from the
   recordings within 10 seconds of the video when there are such. A failed lookup only leaves them empty.
3. **Grouping hint.** The grouping most of the artist's library songs have, as its `.Singles` grouping when
   beets has a path rule for that (`IndieRock.Artists` gives `IndieRock.Singles`), written to
   `playlist_grouping` like a Spotify download's playlist grouping. Nothing for a new artist.
4. **Audio and cover.** The best audio as mp3 (`yt-dlp -x --audio-format mp3 --audio-quality 0`, VBR from
   YouTube's Opus or AAC, about 130 to 160 kbps at the source), the thumbnail cropped square as its cover (an
   auto-generated song's thumbnail is its album cover between black bars).
5. **Where it came from.** `yt_video_id` and `yt_url`: a video already imported is skipped. A song already
   in the library with the same artist and title is only named, and imported anyway.

The files wait in `<sync.downloadDirectory>/youtube` and are imported with `beet import -s -q -A` (singletons,
as they are), so they land in beets' singleton path (`Unrated/_Singles/$artist - $title`). The database is
updated, MPD rescans that folder, and the songs are inserted after the current song (appended when nothing
plays); MPD not running only skips that.

6. **Its video.** `video_url`, the music video or live performance: the video itself, or when that is a
   lyrics, audio-only, visualizer or "Artist - Topic" upload, the one a search finds (below).

### Then

As each one plays, `musicman menu`: `g` gives it a genre (the grouping; or keep the hint), and a rating
button files it under `Rated/` right away, as for any song in `Unrated/`. A wrong artist or title is fixed
while it plays with `musicman edit artist="..." title="..."` (the playing song, without a target), before
it is sorted, since beets' paths use them. The idle
analysis (`analyze --idle`) gives it tempo, key, styles and mood suggestions later.

### Videos of the songs you have

```sh
musicman youtube --videos rating:4.0 --limit 50 --dry-run  # show what it finds, write nothing
musicman youtube --videos rating:4.0                       # write video_url; run again to go on
musicman youtube --videos --review                         # pick from the unsure ones in fzf
musicman youtube --videos --refresh                        # search again for songs without one
```

`--videos` searches YouTube for the songs matching the terms (the whole library without any) that have no
`video_url` (`TXXX.video_url`) yet, and `musicman undo` takes a run back. YouTube does not say which videos
are music videos, so their title, channel, description and length decide:

- **Written** when its title is the song's, and it is on the artist's verified channel, or marked as official
  or live on the artist's, a verified, or a well watched (10,000 views) channel.
- **For review** when it is unmarked on another verified channel, or marked but little watched, or when its
  title only holds the song's. In the review Enter picks, Ctrl-o plays the video in mpv, Esc stops.
- **Never** a lyrics, audio or visualizer video, an auto-generated upload, a cover or remix (unless the song
  is one), or one much shorter or longer than the song.

A song imported with `musicman youtube` gets the video it came from. Other YouTube links in a song's tags
(spotDL's comments) are judged the same way, when the search finds nothing. Songs without a sure video are
remembered and not searched for again. The run stops by itself when YouTube refuses 4 searches in a row.
The files change, so the next `sync --backup` copies them again.

Needs yt-dlp, ffmpeg and beets; fzx only for picking. YouTube asks signed-out searches for some terms to
confirm an age, which shows as no results: reword the search, or pass the url.
