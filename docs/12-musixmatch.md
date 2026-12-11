## Musixmatch

musicman asks [Musixmatch](https://www.musixmatch.com) about the library's songs and its charts through
[sleeve](https://github.com/njhoffman/sleeve) 0.98 or later (`sleeve musixmatch`), which has the API key and counts the
calls against the plan's daily limits along with its own for lyrics. No lyrics are stored.

### Songs

```sh
musicman musixmatch                       # look songs up, the highest rated first; run again to go on
musicman musixmatch rating:4.5 --limit 50 # only the songs matching, the first 50
musicman musixmatch --dry-run             # how many are left
musicman musixmatch about artist:Low      # what is known of songs, and what their lyrics mean
```

Each song's fields are written to its file, recorded for `musicman undo`:

| Field           | Holds                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------- |
| `mx_moods`      | the moods of the lyrics, several (love, nostalgia): of the words, not of the sound        |
| `mx_themes`     | what the lyrics are about, several, in words of their own (a comma in one becomes ` / `) |
| `mx_audience`   | G, PG, PG-13 or R                                                                        |
| `mx_explicit`   | yes or no                                                                                |
| `mx_genre`      | broad genres, several                                                                    |
| `instrumental`  | yes for a song without words; one that has a value keeps it                             |
| `mx_popularity` | 1 to 100, of the release that was found                                                  |

They are library fields, so filters and smart playlists take them: `musicman smart save blue
'mx_moods:heartbreak|despair' rating:4`. The `mood` field is never written. What the lyrics mean, in a few sentences,
stays in the database (`musixmatch` table).

A song is found by its ISRC. When that release has no analysis, the one Musixmatch finds by artist and title is taken
if it is the same song. About 1.5 seconds a song; a song looked up is not asked for again without `--refresh`.
`musixmatch.perDay` (1500) is how many analyses a day asks for (days in UTC), leaving the rest of the plan's 2,000
lyrics calls to sleeve. At that or at a limit of Musixmatch the run stops, and the next one goes on.

### Charts

```sh
musicman charts                 # the top 50 tracks in the US, those in the library marked
musicman charts gb --limit 100  # another country (xw: the world)
musicman charts artists gb      # the top artists
musicman charts --spotify       # save the tracks the library lacks as a new Spotify playlist, after asking
```
