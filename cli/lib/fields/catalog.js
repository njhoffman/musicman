/**
 * The catalog of the fields filters and assignments name: a one-line summary each (the completion's
 * description and the first line of musicman help FIELD), what the field holds, whether it is multi
 * value, where its values come from (source), and example values. Kept in code, not read from the
 * config, so help and completion stay fast and work without one; fields a config adds that are not here
 * complete without a description and have no help page.
 */

// where the values of a field come from, by source key
const sources = {
  file: "the file's own tags, as beets or the download wrote them; musicman edit changes them",
  beets: 'beets, from MusicBrainz, when it imports the file',
  hand: 'you: musicman edit, the menu, or musicman ui',
  menu: 'you, mostly through the rofi menu (musicman menu); musicman edit and musicman ui also set them',
  sort: 'you: a rating plus a grouping files the song with musicman sort, and the menu picks it',
  rating: 'you: musicman RATING, the menu or musicman edit rating=VALUE; kept in the POPM frame',
  spotify:
    'sync --match, from the Spotify track matched to the song (the Web API); sync --match --refresh fetches them again',
  features: 'sync --features, from ReccoBeats, for songs with a Spotify id',
  essentia:
    'musicman analyze, from Essentia models run on the audio (the notify daemon runs it in the background)',
  musixmatch: 'musicman musixmatch, from Musixmatch through sleeve',
  youtube:
    'musicman youtube --videos, which finds the video of a song (and youtube imports, from the video itself)',
  lyrics: 'the menu and sleeve, when the lyrics are only the word Instrumental, or you mark it'
};

const field = (name, summary, source, holds, values, extra = {}) => ({
  name,
  summary,
  source,
  holds,
  values,
  multi: false,
  ...extra
});
const multi = (name, summary, source, holds, values, extra = {}) =>
  field(name, summary, source, holds, values, { ...extra, multi: true });

const fields = [
  field(
    'rating',
    'How much you like the song, 0.5 to 5.0 stars',
    'rating',
    'The rating in half stars. A filter takes a minimum (rating:4.5) or a range (rating:3-4), and a bare number rates the song playing.',
    ['4.5', '5'],
    { range: true }
  ),
  field('artist', 'The artist of the song (TPE1)', 'file', 'The performing artist.', [
    'Radiohead',
    'Beck'
  ]),
  field('title', 'The title of the song (TIT2)', 'file', 'The song title.', ['Drive', 'Intro']),
  field('album', 'The album the song is on (TALB)', 'file', 'The album name.', [
    'OK Computer',
    'Odelay'
  ]),
  field(
    'album_artist',
    'The artist of the whole album (TPE2)',
    'file',
    'The album artist, which beets files albums by; Various Artists for compilations.',
    ['Beck', 'Nas']
  ),
  field('genre', 'The genre tag of the file (TCON)', 'file', 'The genre text the file came with.', [
    'Rock',
    'Electronic'
  ]),
  field('year', 'The year the song was released (TYER)', 'file', 'The release year.', [
    '1994',
    '2001'
  ]),
  field(
    'track',
    'The track number on its album (TRCK)',
    'file',
    'The track number, as N or N/TOTAL.',
    ['1/12', '3']
  ),
  field('copyright', 'The copyright notice of the file (TCOP)', 'file', 'The copyright text.', [
    'Capitol',
    'Columbia'
  ]),
  field(
    'gain',
    'The ReplayGain of the track, in dB',
    'beets',
    'The track gain ReplayGain computed (TXXX.REPLAYGAIN_TRACK_GAIN), for players that level volume.',
    ['-8.80 dB', '0.00 dB']
  ),
  field(
    'type',
    'The MusicBrainz type of the release (album, ep, live...)',
    'beets',
    'The release type MusicBrainz gives the album: album, compilation, live, ep, single.',
    ['album', 'live']
  ),
  field(
    'grouping',
    'Genre and folder of a rated song, e.g. IndieRock.Singles',
    'sort',
    'The genre and the folder kind (Artists or Singles) beets files a rated song under (TIT1); the genre playlists on Spotify follow it.',
    ['IndieRock.Singles', 'AlternativeRock.Artists']
  ),
  multi(
    'context',
    'Multi-value tags that describe the activity or scenario',
    'menu',
    'The activities and scenes the song suits (Study, Drive, Run...); each value is a playlist on Spotify.',
    ['Study', 'Run']
  ),
  multi(
    'mood',
    'Multi-value tags for the mood of the song',
    'menu',
    'How the song feels (Mellow, Upbeat, Intense...); each value is a playlist on Spotify. analyze suggests some in es_mood_suggested.',
    ['Mellow', 'Upbeat']
  ),
  multi(
    'picks',
    'Multi-value tags for whose picks, or which list, a song is on',
    'menu',
    "Picks lists: a person's favourites (Nick, Mom) or a theme (Hot, Spicy); each value is a playlist on Spotify.",
    ['Nick', 'Hot']
  ),
  field(
    'recording',
    'What kind of recording a copy is (live, acoustic, early...)',
    'hand',
    'Marks a copy as another recording of a song than its album track, so check does not take it for a duplicate.',
    ['acoustic', 'live']
  ),
  field(
    'instrumental',
    'Whether the song has no vocals (yes)',
    'lyrics',
    'yes for songs without vocals; the menu then shows no lyrics.',
    ['yes']
  ),
  field(
    'primary_genre',
    'An older top-level genre tag',
    'hand',
    'A broad genre from older tagging.',
    ['Rock', 'Electronica']
  ),
  field(
    'secondary_genre',
    'An older second-level genre tag',
    'hand',
    'A narrower genre from older tagging.',
    ['Indie Rock']
  ),
  field(
    'comp_type',
    'An older composition type tag',
    'hand',
    'The composition type from older tagging.',
    ['Original']
  ),
  field(
    'key',
    'The musical key of the song (TKEY)',
    'essentia',
    'The key, as C or Am; sync --features also writes it.',
    ['Am', 'C']
  ),
  field(
    'bpm',
    'The tempo in beats per minute (TBPM)',
    'essentia',
    'The tempo, rounded; sync --features also writes it.',
    ['90', '120']
  ),
  field(
    'video_url',
    'The YouTube video of the song',
    'youtube',
    "The URL of the song's video; musicman player video and the menu open it in mpv.",
    ['https://www.youtube.com/watch?v=Ti6qhk3tX2s']
  ),

  // Spotify, from sync --match
  field(
    'sp_track_id',
    'The Spotify track the song is matched to',
    'spotify',
    'The Spotify track id.',
    ['07eGxuz8bL6QMsRqEe1Adu']
  ),
  field(
    'sp_fetched_at',
    'When the Spotify fields were fetched',
    'spotify',
    'The time of the last fetch.',
    ['2026-12-04']
  ),
  field(
    'sp_diff_percent',
    'How similar the matched Spotify track is, in percent',
    'spotify',
    '100 for the same title and length; probable matches below sync.autoAcceptPercent wait in sync --review.',
    ['100', '99']
  ),
  field(
    'sp_diff_details',
    'How the matched Spotify track differs from the song',
    'spotify',
    'What sync --match found different between the song and the track.',
    ['same title and duration']
  ),
  field('sp_title', 'The title of the matched Spotify track', 'spotify', "Spotify's title.", [
    'Drive'
  ]),
  field(
    'sp_artist',
    'The artist of the matched Spotify track',
    'spotify',
    "Spotify's first artist.",
    ['Radiohead']
  ),
  multi(
    'sp_artist_id',
    "The Spotify ids of the track's artists",
    'spotify',
    'Spotify artist ids.',
    ['4Z8W4fKeB5YxbusRsdQVPb']
  ),
  field('sp_album', 'The album of the matched Spotify track', 'spotify', "Spotify's album name.", [
    'OK Computer'
  ]),
  field('sp_album_id', "The Spotify id of the track's album", 'spotify', 'The Spotify album id.', [
    '6dVIqQ8qmQ5GBnJ9shOYGE'
  ]),
  field(
    'sp_album_artist',
    "The artist of the track's Spotify album",
    'spotify',
    "The album's first artist.",
    ['Beastie Boys']
  ),
  multi(
    'sp_album_artist_id',
    "The Spotify ids of the album's artists",
    'spotify',
    'Spotify artist ids.',
    ['03r4iKL2g2442PT9n2UKsx']
  ),
  field(
    'sp_album_type',
    "The kind of the track's Spotify album (album, single...)",
    'spotify',
    'album, single or compilation.',
    ['album', 'single']
  ),
  field(
    'sp_release_date',
    "When the track's Spotify album came out",
    'spotify',
    'A date, or a year.',
    ['1997', '1999-01-01']
  ),
  field('sp_total_tracks', 'How many tracks the Spotify album has', 'spotify', 'A track count.', [
    '12'
  ]),
  field(
    'sp_track_number',
    "The track's number on its Spotify album",
    'spotify',
    'A track number.',
    ['1']
  ),
  field(
    'sp_disc_number',
    'The disc of the Spotify album the track is on',
    'spotify',
    'A disc number.',
    ['2']
  ),
  field(
    'sp_duration_ms',
    'The length of the Spotify track in milliseconds',
    'spotify',
    'Milliseconds.',
    ['184000']
  ),
  field('sp_explicit', 'Whether Spotify marks the track explicit', 'spotify', 'true or false.', [
    'true',
    'false'
  ]),
  field(
    'sp_popularity',
    'The Spotify popularity of the track, 0 to 100',
    'spotify',
    "Spotify's popularity score of the track.",
    ['37']
  ),
  field(
    'sp_isrc',
    'The ISRC of the Spotify track',
    'spotify',
    "The recording's ISRC; other releases share it.",
    ['GBAYE0800255']
  ),
  field('sp_label', 'The record label of the Spotify album', 'spotify', 'The label name.', [
    'Capitol Records'
  ]),
  field('sp_upc', 'The UPC barcode of the Spotify album', 'spotify', "The album's UPC.", [
    '00724352294053'
  ]),
  field(
    'sp_copyright',
    'The copyright notice of the Spotify album',
    'spotify',
    'The copyright text.',
    ['Capitol']
  ),
  field(
    'sp_album_popularity',
    'The Spotify popularity of the album, 0 to 100',
    'spotify',
    "Spotify's popularity score of the album.",
    ['51']
  ),
  field('sp_album_image', 'The cover image URL of the Spotify album', 'spotify', 'An image URL.', [
    'https://i.scdn.co/image/'
  ]),
  multi(
    'sp_album_genres',
    'The genres Spotify gives the album',
    'spotify',
    'Album genres; mostly empty.',
    ['rock']
  ),
  multi(
    'sp_genres',
    "The genres Spotify gives the track's artist",
    'spotify',
    "Artist genres; sync --import guesses the grouping of a new artist's download from them.",
    ['rock', 'hip hop']
  ),
  field(
    'sp_artist_popularity',
    'The Spotify popularity of the artist, 0 to 100',
    'spotify',
    "Spotify's popularity score of the artist.",
    ['74']
  ),
  field(
    'sp_artist_followers',
    'How many follow the artist on Spotify',
    'spotify',
    'A follower count.',
    ['4704677']
  ),
  field('sp_artist_image', 'The image URL of the Spotify artist', 'spotify', 'An image URL.', [
    'https://i.scdn.co/image/'
  ]),

  // ReccoBeats, from sync --features
  field(
    'rb_acousticness',
    'How acoustic the song is, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.8']
  ),
  field(
    'rb_danceability',
    'How danceable the song is, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.7']
  ),
  field(
    'rb_energy',
    'How energetic the song is, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'rb_instrumentalness',
    'How likely the song has no vocals, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'rb_liveness',
    'How likely the song is a live recording, 0 to 1',
    'features',
    'A score from 0 to 1.',
    ['0.8']
  ),
  field(
    'rb_loudness',
    'The loudness of the song in dB (ReccoBeats)',
    'features',
    'Decibels, below 0.',
    ['-5']
  ),
  field(
    'rb_speechiness',
    'How much of the song is speech, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.3']
  ),
  field(
    'rb_valence',
    'How positive the song sounds, 0 to 1 (ReccoBeats)',
    'features',
    'A score from 0 to 1.',
    ['0.8']
  ),
  field(
    'rb_fetched_at',
    'When the ReccoBeats features were fetched',
    'features',
    'The time of the fetch.',
    ['2026-12']
  ),

  // Essentia, from musicman analyze
  field(
    'es_danceability',
    'How danceable the song is, 0 to 3 (Essentia)',
    'essentia',
    "Essentia's danceability, about 0 to 3.",
    ['1.1']
  ),
  field(
    'es_mood_happy',
    'How happy the song sounds, 0 to 1 (Essentia)',
    'essentia',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'es_mood_sad',
    'How sad the song sounds, 0 to 1 (Essentia)',
    'essentia',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'es_mood_relaxed',
    'How relaxed the song sounds, 0 to 1 (Essentia)',
    'essentia',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'es_mood_aggressive',
    'How aggressive the song sounds, 0 to 1 (Essentia)',
    'essentia',
    'A score from 0 to 1.',
    ['0.9']
  ),
  field(
    'es_mood_party',
    'How much of a party song it is, 0 to 1 (Essentia)',
    'essentia',
    'A score from 0 to 1.',
    ['0.9']
  ),
  multi(
    'es_styles',
    'The music styles Essentia hears in the song',
    'essentia',
    'The top Discogs styles.',
    ['Indie Rock', 'Downtempo']
  ),
  field(
    'es_style_scores',
    'The scores of the styles Essentia hears in the song',
    'essentia',
    'Style=score pairs, the highest first.',
    ['Synth-pop']
  ),
  multi(
    'es_moodthemes',
    'The mood and theme words Essentia hears',
    'essentia',
    'The top mood and theme words.',
    ['love', 'energetic']
  ),
  field(
    'es_moodtheme_scores',
    'The scores of the mood and theme words Essentia hears',
    'essentia',
    'Word=score pairs, the highest first.',
    ['melodic']
  ),
  field(
    'es_analyzed_at',
    'When musicman analyze last ran on the song',
    'essentia',
    'The date of the analysis.',
    ['2026-12-06']
  ),
  multi(
    'es_mood_suggested',
    'The moods analyze suggests for the song',
    'essentia',
    'Moods from analyze --suggest-moods, shown in the menu to pick from; never written to mood itself.',
    ['Mellow', 'Upbeat']
  ),

  // Musixmatch, from musicman musixmatch
  multi(
    'mx_moods',
    'The moods of the lyrics (Musixmatch)',
    'musixmatch',
    'Moods Musixmatch reads in the lyrics.',
    ['reflection', 'angst']
  ),
  multi(
    'mx_themes',
    'The themes of the lyrics (Musixmatch)',
    'musixmatch',
    'Themes Musixmatch reads in the lyrics.',
    ['disillusionment']
  ),
  multi('mx_genre', 'The genres Musixmatch gives the song', 'musixmatch', 'Musixmatch genres.', [
    'alternative',
    'rock'
  ]),
  field(
    'mx_audience',
    'The audience rating of the lyrics (G, PG, PG-13, R)',
    'musixmatch',
    'A film-style rating of the lyrics.',
    ['PG', 'R']
  ),
  field('mx_explicit', 'Whether Musixmatch marks the lyrics explicit', 'musixmatch', 'yes or no.', [
    'yes',
    'no'
  ]),
  field(
    'mx_popularity',
    'The Musixmatch popularity of the song',
    'musixmatch',
    "Musixmatch's popularity score.",
    ['35']
  )
];

const byName = new Map(fields.map(entry => [entry.name, entry]));

// the catalog entry of a field name, or undefined
const fieldEntry = name => byName.get(name);

module.exports = { fieldEntry, fields, sources };
