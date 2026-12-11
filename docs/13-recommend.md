# Recommended songs

```
musicman recommend                            # songs like the one playing
musicman recommend mood:Mellow rating:4.5     # like the songs of a search
musicman recommend --playlist "Dubstep"       # like those of a Spotify playlist (name or URL)
musicman recommend --smart blue               # like those of a smart playlist
musicman recommend --files < songs.txt        # like the songs whose paths it reads
musicman recommend --genre "trip hop"         # a genre's songs
musicman recommend --queue                    # what Spotify plays next
```

Each adds up to 20 songs (`--limit`) to the Spotify playlist Recommended. `--new-artists` keeps to artists the library
does not have, `--dry-run` only lists the songs. Left out are songs in the library, in Liked Songs or any other
playlist musicman syncs, ignored ones, and those recommended before. At most two songs are by one artist, and very
popular ones count for less. Of more than 25 songs to look for others like, 25 are drawn at random, so another run
finds others. `musicman undo` takes a run's songs out of the playlist again.

## Where they come from

| Source       | What it gives                                                | Needs                        |
| ------------ | ------------------------------------------------------------ | ---------------------------- |
| ListenBrainz | songs its listeners play along with one, else similar artists | the song's MusicBrainz ids  |
| Deezer       | the radio of the song's artist                               |                              |
| Spotify      | the songs of its genres (Every Noise's The Sound of lists)   |                              |
| Last.fm      | similar songs, else the top songs of similar artists         | an API key (Last.fm Pro)     |

A song several name counts for more. They are sent artist and song names, never ratings or the account; answers are
kept for a month (Deezer's a week). The Last.fm key is `LASTFM_API_KEY`, in the environment or in
`~/.config/musicman/lastfm.env` (the same file as [scrobbling](15-scrobble.md)'s).

## Playlists of recommendations

```
musicman recommend add "Weekly"     # its songs are recommendations from now on (rm: no longer)
musicman recommend list
musicman recommend check            # carry out what was liked or ignored in Spotify
```

Spotify does not give other programs its own playlists (radios, Discover Weekly, the mixes). In the app, use Add to
other playlist to copy their songs into one of yours and add that one, as often as you like. Or start a radio and
run `musicman recommend --queue`, which takes the next 20 songs or so.

For a song in Recommended or in a playlist added:

- **Liked or rated**: it goes into Liked Songs and Accepted Recommendations, and leaves Recommended (it stays in
  playlists you added). A song of the library keeps to its rating for Liked Songs.
- **Ignored**: it goes into `sync.ignorePlaylist` and leaves all these playlists that are yours. It is not recommended
  again, nor is another release of it.

The menu's buttons do this at once. What you do in the Spotify app (like a song, add it to a rating playlist or to the
ignored one) is carried out by the next `musicman recommend` or `recommend check`; a song you already liked when it
came into the playlist stays as it is.

The names are `recommend.playlist` and `recommend.acceptedPlaylist` in `~/.musicmanrc.yml`.
