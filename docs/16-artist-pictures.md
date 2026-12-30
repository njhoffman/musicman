# Artist pictures

```
musicman artists                       # how many library artists were looked up, and the pictures kept
musicman artists fetch -n              # how many artists the next fetch looks up, and about how long
musicman artists fetch                 # look up every library artist not looked up yet
musicman artists pictures Radiohead    # an artist's pictures, looked up first when they never were
musicman artists ban 112 113           # never show those pictures, even after another fetch
musicman artists add Portishead p.jpg  # keep a picture of your own
```

Pictures of artists for [sleeve](https://github.com/njhoffman/sleeve)'s page and backdrop's presets: portraits,
placed like an album cover, and wide backgrounds (16:9, 1280x720 or more) for full-screen looks. Several per
artist, so sleeve can pick one at random for each song. sleeve and backdrop read them through the
[contract](09-contract.md#artist_picture_files); musicman only fetches and keeps them.

## Where they come from

In this order, each artist's pictures from every source that has some:

1. **The artist's own folder** (Kodi's layout): `artist.jpg` or `folder.jpg` (a portrait), `fanart.jpg` and
   `extrafanart/*.jpg` (backgrounds), in the artist's `Artists/<artist>/` folders of the library. They stay
   where they are; PNG and WebP work too.
2. **Added by hand**: `musicman artists add ARTIST FILE ...` copies the files into the pictures folder. A
   picture at least half again as wide as high is a background, any other a portrait, unless `--kind` says.
3. **[TheAudioDB](https://www.theaudiodb.com)**, by the artist's MusicBrainz id: its thumb (a 700x700
   portrait), up to four fanart pictures and a wide thumb (backgrounds). The free shared key allows 30 requests
   a minute; `artistPictures.theaudiodbKey` takes a key of your own.
4. **[fanart.tv](https://fanart.tv)**, by the artist's MusicBrainz id, with a key only: its artist thumbs
   (portraits, 1000x1000) and HD backgrounds (1920x1080), at most `artistPictures.fanartLimit` (4) of each,
   the most liked first. The keys go in `~/.config/musicman/fanart.env` (or the environment):
   `FANART_API_KEY=...` (a project key, needed) and `FANART_CLIENT_KEY=...` (your personal key, which shows
   pictures sooner after they are added). An artist fanart.tv does not know gets nothing, not a failure.
   `musicman artists fetch --refresh` adds its pictures to artists looked up before the key was there.
5. **Spotify**: the artist's photo (640x640), the one `sync --match` saved already
   (`spotify.artistImageDirectory`), else from the Web API.

The MusicBrainz id comes from the songs' tags (`MusicBrainz Artist Id`, which beets writes). An artist without
one gets it from MusicBrainz, which links artists to their Spotify page, when the songs have a Spotify artist
id; a page linked to several artists gives none. Artists with neither id get only their own files.

Last.fm gives no real artist pictures.

## Fetching

`musicman artists fetch` looks up every library artist not looked up yet, or whose lookup failed. At
TheAudioDB's rate the first run takes about an hour for the whole library; stopped part way, the next goes on.
After that only new artists are looked up. `--limit=N` takes the first N, `--refresh` looks every artist up
again (pictures kept and banned stay as they are).

`musicman artists pictures ARTIST` answers from what is kept, and looks an artist up first when it never was:
that is how an artist playing from Spotify that the library lacks gets its pictures, in a few seconds; the next
song by that artist finds them kept. ARTIST is a name, a Spotify artist id, `spotify:artist:ID` or its
open.spotify.com address, or a MusicBrainz id. A name the library lacks is looked for on Spotify.

The library's artist is one per main artist: a song by "A feat. B" counts for A. Songs are grouped by their
MusicBrainz id, else their Spotify artist id, else the artist's name.

## Where they are kept

The pictures are in `~/.local/share/musicman/artists/<artist number>/` (`artistPictures.directory`), named by
their source and a hash of where they came from; your own files stay in the library. The index is in the
library database: the `artists` and `artist_pictures` tables, and the `artist_picture_files` view for other
programs.

## Banning

`musicman artists pictures ARTIST` numbers each picture. `musicman artists ban NUMBER ...` takes pictures out of
the view, and a later fetch does not bring them back; `musicman artists unban NUMBER ...` shows them again.
