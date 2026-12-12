# Scrobbling to Last.fm

```
musicman scrobble login     # connect the Last.fm account, in the browser
musicman scrobble           # the account, plays waiting to be submitted, and its last plays
```

The `musicman-notify` daemon submits the songs MPD plays. A song counts once half of it, or 4 minutes, were heard, when
it is longer than 30 seconds (Last.fm's rule). Plays it cannot submit wait in
`~/.local/state/musicman/scrobbles.json` and are tried again every 10 minutes, for up to 13 days.

## Setting it up

1. Make an API account at https://www.last.fm/api/account/create and put its two keys in
   `~/.config/musicman/lastfm.env` (the key alone is enough for `musicman recommend`):

   ```
   LASTFM_API_KEY=...
   LASTFM_API_SECRET=...
   ```

2. `musicman scrobble login`, and allow the access in the browser. The session is saved in the same file; the daemon
   uses it from the next song on.
3. Connect Spotify at https://www.last.fm/settings/applications. Last.fm then gets what Spotify plays on every device,
   the phone and Soloist included, without musicman.

## Spotify

Last.fm's own connection leaves out local files, so the daemon submits those played on this computer
(`scrobble.spotify: local`). Without that connection, `scrobble.spotify: all` submits everything Spotify plays on this
computer instead; with both, plays count twice. `off` submits nothing from Spotify, `scrobble.mpd: false` nothing from
MPD, and `scrobble.enabled: false` nothing at all.

## Forgotten favourites

```
musicman scrobble fetch                    # keep the Last.fm plays in the library database
musicman shuffle forgotten                 # the songs rated 4.5 or more not played in 6 months
musicman shuffle forgotten genre:Jazz      # of them, the jazz
musicman shuffle forgotten rating:5        # a rating filter says which ratings count
```

`scrobble fetch` reads the account's plays from Last.fm into the `plays` table, 200 a request. The first fetch reads
all of them, which takes a while for a long history; stopped part way, the next one goes on with the older plays. After
that each fetch reads only what is new, and `shuffle forgotten` does so by itself before it picks. A song counts as
played when a play matches it by MusicBrainz id, or by artist and title (case, accents, versions in brackets and
featured artists ignored). Songs never played count as forgotten too. `scrobble.forgotten` sets the months (6).
