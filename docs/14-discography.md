# Missing albums

```
musicman discography Radiohead           # the studio albums by Radiohead the library lacks
musicman discography                     # those of every artist with a directory of albums
musicman discography --ep --live         # EPs and live albums too
musicman discography Radiohead --fzf     # pick some to download
musicman discography --fzf --dry-run     # only look the picked ones up on YouTube Music
musicman discography --suggest           # the artists with the most singles in the library
musicman discography --suggest --fzf     # pick some, then their albums to download
```

What an artist released comes from MusicBrainz, by the artist id in the songs' tags, else by name. Compilations,
remixes, soundtracks and unofficial releases are left out. Without an artist, the artists are those with a directory
of full albums (`Artists/<artist>/album/`), and the first run takes a second or two for each; answers are kept for a
week (`--refresh` asks again).

An album is in the library when a song in an album's folder carries its MusicBrainz release group id, or its title when
the songs carry no such id. Songs of it that are only there as singles do not count, but are told next to it.

`musicman sync --pull` and `musicman db` start with how much is missing, from the answers kept (asking MusicBrainz
nothing), e.g. `notice: 28 albums across 15 artists are not imported yet; 3 artists not looked up yet (musicman
discography --fzf)`. Artists never looked up are counted until `musicman discography` looks them up.

## Artists to look into

`--suggest` lists the artists of the singles in the library (songs a beets path rule without `$album` files), by how
many, most first, from the database alone: no MusicBrainz lookup. A single counts for its lead artist: its first
MusicBrainz artist id, else the credit without its featured artists (`20syl feat. Oddisee` counts for 20syl). Artists
with fewer than 2 singles are left out; `--limit N` keeps the first N. An artist with albums in the library already says
how many. With `--fzf`, Tab marks artists and Enter looks up the albums of the marked ones, which are then picked to
download as below (`--ep`, `--live` and `--dry-run` apply).

## Downloading

With `--fzf`, Tab marks releases and Enter downloads them from YouTube Music, one after another:

1. The album is searched for, and taken only when it has as many songs as an official release on MusicBrainz, in the
   same order, with the same titles and lengths (within 10 seconds). Otherwise it is skipped, with a warning.
2. Its songs are saved as mp3 (about 130 to 160 kbps at the source) in `<sync.downloadDirectory>/discography`, tagged
   from MusicBrainz, with the grouping the artist's songs have as a hint for later.
3. beets imports them as they are, as an album without ratings: `Unrated/<artist>/<year> - <album>/`.

When a song cannot be downloaded the album is not imported; run it again and it goes on from there.
