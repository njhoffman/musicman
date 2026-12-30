/**
 * The help page of each word a command takes as its first argument and that completion offers: its
 * sub-actions (player seek, smart save) and literal operands (shuffle liked, logs latest). Printed by
 * musicman COMMAND WORD --help and musicman help COMMAND WORD, help-format v1, line 1 the summary the
 * command's commands or args give the word (helpText.js), so the list and the page agree.
 *
 * Each page: usage (lines starting with the full command), details (the Description), args (rows of
 * Arguments), switches (names of the command's own switches that apply), examples ([command,
 * explanation], 1 to 5), seeAlso (default: the command).
 */
const termsHelp = 'Search terms: field:value filters or free text (musicman --help)';

const pages = {
  'logs latest': {
    usage: ['musicman logs latest'],
    details:
      'The newest archived run: its command, what it changed, and its log. The same as musicman logs RUN_ID with the newest run id.',
    examples: [['musicman logs latest', 'What the last run did, and its log']],
    seeAlso: ['musicman logs', 'musicman undo latest']
  },
  'undo latest': {
    usage: ['musicman undo latest [--dry-run] [--force]'],
    details:
      'Takes back the newest run that changed something: tags written are restored, files moved go back, Spotify playlist changes are reversed. --dry-run shows what it would change first.',
    switches: ['dry-run', 'force'],
    examples: [
      ['musicman undo latest -n', 'What undoing the newest run would change'],
      ['musicman undo latest', 'Undo it']
    ],
    seeAlso: ['musicman undo', 'musicman logs latest']
  },
  'shuffle liked': {
    usage: ['musicman shuffle liked [switches]'],
    details:
      "Liked Songs (local files included) written in random order to shuffle.playlist and played with Spotify's own shuffle off.",
    switches: ['dry-run', 'order'],
    examples: [
      ['musicman shuffle liked', 'Shuffle Liked Songs and start playing'],
      ['musicman shuffle liked -n', 'The order it would write, without touching Spotify']
    ],
    seeAlso: ['musicman shuffle', 'musicman shuffle forgotten']
  },
  'shuffle forgotten': {
    usage: ['musicman shuffle forgotten [field:value ...] [switches]'],
    details:
      'Songs rated 4.5 or more not played in scrobble.forgotten months (6), songs never played included. The plays are those scrobble fetch keeps; shuffle forgotten fetches the new ones itself first. Filters after it narrow the songs, and a rating filter says which ratings count.',
    args: [['field:value ...', 'Filters that narrow the songs (musicman --help)']],
    switches: ['dry-run', 'order'],
    examples: [
      ['musicman shuffle forgotten', 'The favourites not heard in six months'],
      ['musicman shuffle forgotten genre:Jazz', 'Of them, the jazz'],
      ['musicman shuffle forgotten rating:5', 'Only the 5 star ones']
    ],
    seeAlso: ['musicman shuffle', 'musicman scrobble fetch']
  },
  'spotify shuffle': {
    usage: ['musicman spotify shuffle on | off | toggle'],
    details: 'Sets shuffle in the Spotify app. The same as musicman player spotify shuffle.',
    args: [
      ['on', 'Turn shuffle on'],
      ['off', 'Turn it off'],
      ['toggle', 'Turn shuffle on when off, off when on']
    ],
    examples: [
      ['musicman spotify shuffle off', 'Turn shuffle off'],
      ['musicman spotify shuffle toggle', 'Turn it the other way']
    ],
    seeAlso: ['musicman spotify', 'musicman player shuffle']
  },
  'spotify repeat': {
    usage: ['musicman spotify repeat off | playlist | track | next'],
    details: 'Sets repeat in the Spotify app. The same as musicman player spotify repeat.',
    args: [
      ['off', 'Turn it off'],
      ['playlist', 'Repeat the playlist'],
      ['track', 'Repeat the song'],
      ['next', 'The next repeat mode']
    ],
    examples: [
      ['musicman spotify repeat track', 'Repeat the song playing'],
      ['musicman spotify repeat next', 'Step to the next repeat mode']
    ],
    seeAlso: ['musicman spotify', 'musicman player repeat']
  },
  'spotify queue': {
    usage: ['musicman spotify queue [switches]'],
    details: 'The songs next in the Spotify queue, as Spotify gives them.',
    switches: ['format'],
    examples: [
      ['musicman spotify queue', 'What plays next'],
      ['musicman spotify queue --format=json', 'The same as data']
    ],
    seeAlso: ['musicman spotify', 'musicman player queue']
  },
  'player mpd': {
    usage: ['musicman player mpd [COMMAND] [switches]'],
    details:
      'Acts on MPD whatever plays. Without a player word, the command acts on the player playing.',
    examples: [
      ['musicman player mpd', 'What MPD plays'],
      ['musicman player mpd vol 40', 'MPD volume to 40'],
      ['musicman player mpd shuffle albums', 'Whole albums in random order']
    ]
  },
  'player spotify': {
    usage: ['musicman player spotify [COMMAND] [switches]'],
    details:
      'Acts on the Spotify app whatever plays. Without a player word, the command acts on the player playing.',
    examples: [
      ['musicman player spotify', 'What Spotify plays'],
      ['musicman player spotify seek +30', 'Thirty seconds ahead in Spotify']
    ]
  },
  'player status': {
    usage: ['musicman player [mpd | spotify] [status] [--format=json]'],
    details: 'The song playing, its place, and the player settings. The default command.',
    switches: ['format'],
    examples: [
      ['musicman player', 'What plays'],
      ['musicman player status --format=json', 'The same as data']
    ]
  },
  'player toggle': {
    usage: ['musicman player [mpd | spotify] toggle'],
    details: 'Pauses the player playing, or plays the one paused.',
    examples: [['musicman player toggle', 'Play or pause what plays']]
  },
  'player play': {
    usage: [
      'musicman player [mpd | spotify] play',
      'musicman player [mpd | spotify] play TERMS ... [switches]'
    ],
    details:
      'Without terms, plays what is paused. With search terms, plays the songs found as a side trip: when they end (or with player back) what played before comes back. The same as musicman play.',
    args: [['TERMS ...', termsHelp]],
    switches: ['shuffle', 'straight', 'repeat', 'stay', 'return', 'main', 'files', 'fzf'],
    examples: [
      ['musicman player play', 'Play what is paused'],
      ['musicman player play mood:Dreamy', 'Play the Dreamy songs, then go back'],
      ['musicman player spotify play radiohead -s', 'Radiohead on Spotify, in random order']
    ],
    seeAlso: ['musicman play', 'musicman player back']
  },
  'player pause': {
    usage: ['musicman player [mpd | spotify] pause'],
    examples: [['musicman player pause', 'Pause what plays']]
  },
  'player stop': {
    usage: ['musicman player [mpd | spotify] stop'],
    examples: [['musicman player mpd stop', 'Stop MPD']]
  },
  'player next': {
    usage: ['musicman player [mpd | spotify] next'],
    examples: [['musicman player next', 'Skip to the next song']]
  },
  'player prev': {
    usage: ['musicman player [mpd | spotify] prev'],
    examples: [['musicman player prev', 'Back to the previous song']]
  },
  'player seek': {
    usage: ['musicman player [mpd | spotify] seek +SECONDS | -SECONDS | SECONDS | M:SS'],
    args: [
      ['+SECONDS | -SECONDS', 'Ahead or back from the place now'],
      ['SECONDS | M:SS', 'To that place in the song']
    ],
    examples: [
      ['musicman player seek +30', 'Thirty seconds ahead'],
      ['musicman player seek -10', 'Ten seconds back'],
      ['musicman player seek 1:30', 'To a minute and a half in']
    ]
  },
  'player vol': {
    usage: ['musicman player [mpd | spotify] vol +PERCENT | -PERCENT | PERCENT'],
    args: [
      ['+PERCENT | -PERCENT', 'Up or down from the volume now'],
      ['PERCENT', 'To that volume, 0 to 100']
    ],
    examples: [
      ['musicman player vol -5', 'A little quieter'],
      ['musicman player mpd vol 40', 'MPD volume to 40']
    ]
  },
  'player shuffle': {
    usage: ['musicman player [mpd | spotify] shuffle on | off | toggle | albums | ratings'],
    details:
      "MPD's albums and ratings put the queue itself in another order once, with random off; the song playing keeps playing.",
    args: [
      ['on | off | toggle', 'Shuffle on, off, or the other way'],
      ['albums', 'MPD: whole albums in random order, each in its own order'],
      ['ratings', 'MPD: a random order in which higher rated songs tend to come sooner']
    ],
    examples: [
      ['musicman player shuffle toggle', 'Shuffle the other way'],
      ['musicman player mpd shuffle ratings', 'The best rated songs tend to come first']
    ]
  },
  'player repeat': {
    usage: [
      'musicman player [mpd | spotify] repeat off | playlist | track | next',
      'musicman player mpd repeat consume | back'
    ],
    args: [
      ['off', 'Turn it off'],
      ['playlist', 'Repeat the playlist'],
      ['track', 'Repeat the song'],
      ['next', 'The next repeat mode'],
      ['consume', 'MPD: take each song out of the queue once played'],
      ['back', 'MPD: go back to what played before after this song']
    ],
    examples: [
      ['musicman player repeat track', 'Repeat the song playing'],
      ['musicman player mpd repeat consume', 'Empty the queue as it plays']
    ]
  },
  'player queue': {
    usage: ['musicman player [mpd | spotify] queue [COUNT] [--format=json]'],
    args: [['COUNT', 'How many songs (default: 10)']],
    switches: ['format'],
    examples: [
      ['musicman player queue', 'The next 10 songs'],
      ['musicman player mpd queue 30', 'The next 30 songs in MPD']
    ]
  },
  'player add': {
    usage: [
      'musicman player [mpd | spotify] add TERMS ... [switches]',
      'musicman player add TERMS ... --to=PLAYLIST'
    ],
    details:
      'Adds the songs found after the song playing, or with --to to the end of a Spotify playlist. The same as musicman add.',
    args: [['TERMS ...', termsHelp]],
    switches: ['shuffle', 'to', 'files', 'fzf'],
    examples: [
      ['musicman player add mood:Chill', 'Queue the Chill songs after this one'],
      ['musicman player add context:Study --to=Study', 'Add the Study songs to a Spotify playlist']
    ],
    seeAlso: ['musicman add', 'musicman player play']
  },
  'player back': {
    usage: ['musicman player back', 'musicman player back --peek [--path | --format=json]'],
    details:
      'Returns to what played before the last player play TERMS (or musicman play), at the place it was. The same as musicman back.',
    switches: ['peek', 'path', 'format'],
    examples: [
      ['musicman player back', 'Return to what played before'],
      ['musicman player back --peek', 'Where back would return to']
    ],
    seeAlso: ['musicman back', 'musicman player play']
  },
  'player playlist': {
    usage: [
      'musicman player [mpd | spotify] playlist NAME [switches]',
      'musicman player [mpd | spotify] playlist [--fzf | --format=json]'
    ],
    details:
      'Plays the first MPD or Spotify playlist whose name holds NAME. Without one, lists the playlists; the Spotify list falls back to the cached playlists when Spotify cannot be asked.',
    args: [['NAME', 'A part of a playlist name']],
    switches: ['fzf', 'format'],
    examples: [
      ['musicman player playlist indie-rock', 'Play the playlist whose name holds indie-rock'],
      ['musicman player spotify playlist', 'The Spotify playlists'],
      ['musicman player playlist --fzf', 'Pick one to play in fzf']
    ]
  },
  'player video': {
    usage: ['musicman player [mpd | spotify] video'],
    details:
      "Opens the video of the song playing (its video_url, which musicman youtube --videos finds) in mpv, muted, at the song's place plus the seconds mpv takes to load it.",
    examples: [['musicman player video', 'Watch the video of the song playing']],
    seeAlso: ['musicman player', 'musicman youtube']
  },
  'smart list': {
    usage: ['musicman smart [list] [--format=FORMAT]'],
    details: 'Every smart playlist with its terms and the songs it finds now. The default command.',
    switches: ['format'],
    examples: [
      ['musicman smart', 'Every smart playlist, with song counts'],
      ['musicman smart list --format=tsv', 'The same as tab separated lines']
    ]
  },
  'smart show': {
    usage: ['musicman smart show NAME [switches]'],
    args: [['NAME', 'A smart playlist']],
    switches: ['limit', 'format'],
    examples: [
      ['musicman smart show study', 'The songs of study'],
      ['musicman smart show study --limit=20', 'Its first 20 songs']
    ]
  },
  'smart save': {
    usage: ['musicman smart save NAME TERMS ... [switches]'],
    details:
      'Adds a smart playlist, or replaces one of that name. Saving one again keeps the settings not given. With --spotify it is also kept as a private Spotify playlist, made at the next smart push or sync --push.',
    args: [
      ['NAME', 'The name of the smart playlist'],
      ['TERMS ...', 'Its search: field:value filters or free text (musicman --help)']
    ],
    switches: ['order', 'limit', 'spotify', 'dry-run'],
    examples: [
      [
        'musicman smart save study context:Study rating:4 --spotify',
        'A Study playlist, kept on Spotify'
      ],
      [
        'musicman smart save calm context:Mellow --order=added --limit=50',
        'The newest 50 Mellow songs'
      ]
    ]
  },
  'smart rm': {
    usage: ['musicman smart rm NAME ... [--dry-run]'],
    details: 'Removes smart playlists. A Spotify playlist kept for one stays on Spotify.',
    args: [['NAME ...', 'Smart playlists']],
    switches: ['dry-run'],
    examples: [['musicman smart rm mazzy', 'Remove the smart playlist mazzy']]
  },
  'smart push': {
    usage: ['musicman smart push [NAME ...] [--dry-run]'],
    details:
      'Makes the Spotify playlists of those saved with --spotify exactly the songs they find now (sync --push does too). Without names, every one. Changes made to them on Spotify are lost.',
    args: [['NAME ...', 'Smart playlists (default: every one kept on Spotify)']],
    switches: ['dry-run'],
    examples: [
      ['musicman smart push', 'Bring the Spotify copies up to date'],
      ['musicman smart push study -n', 'What a push of study would change']
    ]
  },
  'smart unlink': {
    usage: ['musicman smart unlink NAME'],
    details: 'Stops keeping a smart playlist on Spotify, leaving the Spotify playlist there.',
    args: [['NAME', 'A smart playlist saved with --spotify']],
    examples: [['musicman smart unlink study', 'No longer keep study on Spotify']]
  },
  'smart new': {
    usage: ['musicman smart new'],
    details:
      'Builds a smart playlist in fzf one step at a time, showing the count and list of songs it finds at each step. The menu (m) and musicman ui do the same.',
    examples: [['musicman smart new', 'Build a new smart playlist']],
    seeAlso: ['musicman smart', 'musicman smart edit']
  },
  'smart edit': {
    usage: ['musicman smart edit NAME'],
    details: 'Changes a smart playlist in fzf one step at a time, as smart new builds one.',
    args: [['NAME', 'A smart playlist']],
    examples: [['musicman smart edit study', 'Change the study smart playlist']],
    seeAlso: ['musicman smart', 'musicman smart new']
  },
  'smart browse': {
    usage: ['musicman smart browse'],
    details: 'Lists the smart playlists in fzf, to play, edit or remove one.',
    examples: [['musicman smart browse', 'Look through the smart playlists']]
  },
  'musixmatch about': {
    usage: ['musicman musixmatch about TERMS ...'],
    details:
      'What Musixmatch knows of the songs found: genre, popularity, and the moods and themes of the lyrics, with what they mean.',
    args: [['TERMS ...', termsHelp]],
    examples: [['musicman musixmatch about radiohead creep', 'What the lyrics of Creep mean']]
  },
  'charts artists': {
    usage: ['musicman charts artists [COUNTRY] [switches]'],
    details: "A country's top artists on Musixmatch, those the library has marked.",
    args: [['COUNTRY', 'Two letters (default: us)']],
    switches: ['limit', 'format'],
    examples: [
      ['musicman charts artists', 'The US top artists'],
      ['musicman charts artists gb --limit=20', 'The UK top 20 artists']
    ]
  },
  'recommend add': {
    usage: ['musicman recommend add PLAYLIST'],
    details:
      'Its songs are treated as recommendations from now on: a song liked or rated goes into Liked Songs, one ignored into sync.ignorePlaylist. Spotify does not give its own mixes to other programs; copy their songs into a playlist of yours and add that.',
    args: [['PLAYLIST', 'A Spotify playlist, by name or URL']],
    examples: [['musicman recommend add Weekly', 'Treat the songs of Weekly as recommendations']],
    seeAlso: ['musicman recommend rm', 'musicman recommend check']
  },
  'recommend rm': {
    usage: ['musicman recommend rm PLAYLIST'],
    details: 'Stops treating the songs of a playlist recommend add named as recommendations.',
    args: [['PLAYLIST', 'A Spotify playlist, by name or URL']],
    examples: [['musicman recommend rm Weekly', 'No longer treat Weekly as recommendations']]
  },
  'recommend list': {
    usage: ['musicman recommend list [--format=json]'],
    details: 'Each playlist of recommendations, with its labels and their songs.',
    switches: ['format'],
    examples: [
      ['musicman recommend list', 'The playlists and their labels'],
      ['musicman recommend list -o json', 'The same as JSON']
    ]
  },
  'recommend check': {
    usage: ['musicman recommend check [--dry-run]'],
    details:
      'Carries out what was done in the Spotify app: a song liked or rated goes into Liked Songs and Accepted Recommendations and leaves Recommended; one ignored leaves these playlists and is not recommended again.',
    switches: ['dry-run'],
    examples: [
      ['musicman recommend check', 'Carry out what was liked or ignored'],
      ['musicman recommend check -n', 'What it would do']
    ]
  },
  'recommend play': {
    usage: ['musicman recommend play LABEL ...'],
    details: 'Plays the songs found for labels; a part of a label only one has will do.',
    args: [['LABEL ...', 'Labels of runs (recommend list)']],
    examples: [['musicman recommend play chill', 'Play the songs found for that label']],
    seeAlso: ['musicman shuffle']
  },
  'recommend save': {
    usage: ['musicman recommend save LABEL ... --to=PLAYLIST'],
    details: 'Copies the songs found for labels into a Spotify playlist of your own.',
    args: [['LABEL ...', 'Labels of runs (recommend list)']],
    switches: ['to', 'dry-run'],
    examples: [
      ['musicman recommend save chill --to=Study', 'Copy them into Study'],
      ['musicman recommend save chill --to=Study -n', 'What it would copy']
    ]
  },
  'recommend label': {
    usage: [
      'musicman recommend label rename OLD NEW [--dry-run]',
      'musicman recommend label rm LABEL [--dry-run]'
    ],
    details:
      'rename gives a label another name; rm takes its songs off the playlist of recommendations and forgets the label.',
    args: [
      ['rename OLD NEW', 'The whole label and its new name'],
      ['rm LABEL', 'A label (recommend list)']
    ],
    switches: ['dry-run'],
    examples: [
      ['musicman recommend label rename mood:Lift Gym', 'Call the label mood:Lift Gym'],
      ['musicman recommend label rm Gym', 'Take its songs off the playlist, forget it']
    ]
  },
  'artists pictures': {
    usage: ['musicman artists pictures ARTIST [--refresh] [--format=json]'],
    details:
      "Lists the artist's pictures with their numbers, kind, size and source, the banned ones marked. An artist never looked up (one playing from Spotify that the library lacks, say) is looked up first, which takes a few seconds; the next time the pictures are kept. A name the library lacks is looked for on Spotify.",
    args: [['ARTIST', 'A name, a Spotify artist id or address, or a MusicBrainz id']],
    switches: ['refresh', 'format'],
    examples: [
      ['musicman artists pictures Radiohead', 'The Radiohead pictures'],
      [
        'musicman artists pictures spotify:artist:4Z8W4fKeB5YxbusRsdQVPb --format=json',
        'The same, as JSON, by Spotify id'
      ]
    ]
  },
  'artists fetch': {
    usage: ['musicman artists fetch [--limit=N] [--refresh] [--dry-run]'],
    details:
      "Looks up every library artist not looked up yet, or whose lookup failed: its own folder's pictures, TheAudioDB by MusicBrainz id (from the tags, or from MusicBrainz by its Spotify id), and Spotify's photo. TheAudioDB answers 30 requests a minute, so the first run takes about an hour; stopped part way, the next goes on.",
    switches: ['limit', 'refresh', 'dry-run'],
    examples: [
      ['musicman artists fetch -n', 'How many artists and how long'],
      ['musicman artists fetch --limit=20', 'A trial on 20 artists'],
      ['musicman artists fetch', 'Every artist not looked up yet']
    ]
  },
  'artists ban': {
    usage: ['musicman artists ban PICTURE ...'],
    details:
      'Takes pictures out of what sleeve and backdrop show. A banned picture is kept, so a later fetch does not bring it back; artist unban undoes it.',
    args: [['PICTURE ...', 'The numbers artist pictures lists']],
    examples: [['musicman artists ban 112 113', 'Never show those two pictures']],
    seeAlso: ['musicman artists pictures', 'musicman artists unban']
  },
  'artists unban': {
    usage: ['musicman artists unban PICTURE ...'],
    details: 'Shows banned pictures again.',
    args: [['PICTURE ...', 'The numbers artist pictures lists']],
    examples: [['musicman artists unban 112', 'Show that picture again']],
    seeAlso: ['musicman artists ban']
  },
  'artists add': {
    usage: ['musicman artists add ARTIST FILE ... [--kind=KIND] [--dry-run]'],
    details:
      "Copies the files into the pictures folder and keeps them as the artist's, source manual. A picture at least half again as wide as high is a background, any other a portrait, unless --kind says. Quote an artist name of several words.",
    args: [
      ['ARTIST', 'A name, a Spotify artist id or address, or a MusicBrainz id'],
      ['FILE ...', 'JPEG, PNG or WebP pictures']
    ],
    switches: ['kind', 'dry-run'],
    examples: [
      ['musicman artists add Portishead ~/Pictures/portishead.jpg', 'Add a picture of your own'],
      [
        'musicman artists add "Massive Attack" wide.jpg --kind=background',
        'A background, whatever its shape'
      ]
    ]
  },
  'scrobble status': {
    usage: ['musicman scrobble [status] [--format=json]'],
    details:
      'The Last.fm account, whether the musicman-notify daemon submits plays, and the last ones.',
    switches: ['format'],
    examples: [['musicman scrobble', 'The account and its last plays']]
  },
  'scrobble login': {
    usage: ['musicman scrobble login'],
    details:
      'Connects the Last.fm account: allow the access in the browser. The session is kept for the daemon.',
    examples: [['musicman scrobble login', 'Log in to Last.fm']]
  },
  'scrobble fetch': {
    usage: ['musicman scrobble fetch'],
    details:
      'Reads the Last.fm plays into the library database, 200 a request. The first fetch reads all of them, which takes a while; stopped part way, the next goes on with the older plays. Later ones read only what is new.',
    examples: [['musicman scrobble fetch', 'Read the plays since the last fetch']],
    seeAlso: ['musicman shuffle forgotten']
  },
  'completion zsh': {
    usage: ['musicman completion zsh'],
    details:
      'Prints the zsh completion script, with descriptions. Every build writes it to ~/.cache/zsh/completions/_musicman when that folder exists.',
    examples: [
      [
        'musicman completion zsh > ~/.cache/zsh/completions/_musicman',
        'Install it where zsh finds it'
      ]
    ]
  },
  'completion bash': {
    usage: ['musicman completion bash'],
    details:
      'Prints the bash completion script. Every build writes it to ~/.local/share/bash-completion/completions/musicman when that folder exists.',
    examples: [
      [
        'musicman completion bash > ~/.local/share/bash-completion/completions/musicman',
        'Install it where bash-completion finds it'
      ]
    ]
  }
};

module.exports = { pages };
