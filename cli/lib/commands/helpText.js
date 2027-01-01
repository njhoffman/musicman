/**
 * The help of every command (help-format v1): description (line 1, the command list and the completion,
 * at most 70 characters), details (Description), usage (one line per form), commands (sub-action words),
 * args (operands: [label, text], an operand's literal values as words), switchHelp (the command's own
 * wording of a switch), formats (the --format values of a command that does not print all of them),
 * examples ([command, what it does]), and seeAlso. commands/index.js puts it on the
 * command modules; help.js, manpage.js and the completion render it.
 */

const formatValues = '(default, oneline, csv, json, html; default: default)';
const filterArg = ['FILTER ...', 'field:value filters (musicman --help)'];
const termsArg = ['TERMS ...', 'field:value filters or free text (musicman --help)'];
const playSwitches = {
  shuffle: 'Play the songs in random order, each once',
  straight: 'Play the songs in the order found, when player.search.order is shuffle',
  repeat: 'Repeat the songs until going back (off, playlist, track)',
  stay: 'Do not go back by itself when the songs end',
  return: 'Go back to what played before when the songs end (the default)',
  main: 'Play the songs as a new main list: back forgets what played before'
};

module.exports = {
  view: {
    description: 'Show the tags of files: a table for several, a list for one',
    details:
      'The default command: musicman with a target or filters and no command runs view. Tags are read from the library database, or from the files with --files.',
    usage: ['musicman [view] [TARGET] [FILTER ...] [switches]'],
    args: [['TARGET', 'A file or directory (default: the whole library)'], filterArg],
    switchHelp: {
      files: 'Read the tags from the files instead of the library database',
      format: `Output format ${formatValues}`,
      fzf: 'Pick songs from the list in fzf and print their paths'
    },
    examples: [
      ['musicman mood:Chill rating:4.5', 'Songs tagged Chill and rated 4.5 or higher'],
      ['musicman grouping:Downbeat.Singles -i artist,title,rating', 'Only these three columns'],
      ['musicman context:Study -o csv > study.csv', 'The Study songs as CSV']
    ],
    seeAlso: ['musicman search', 'musicman values', 'musicman edit']
  },
  edit: {
    description: 'Write field=value assignments, or a rating, to files',
    details:
      'A bare number alone rates the song playing in MPD (musicman 4.5); among other words it filters ratings, unless an assignment makes it an edit. field=a,b sets the values of a multi value field, field=+a,-b adds and removes one.',
    usage: ['musicman edit [TARGET] [FILTER ...] field=value ... [switches]', 'musicman RATING'],
    args: [
      ['TARGET', 'A file or directory (default: the song playing in MPD)'],
      filterArg,
      ['field=value ...', 'What to write (musicman --help)'],
      ['RATING', 'A rating for the song playing in MPD, 0.5 to 5']
    ],
    switchHelp: {
      files: 'Read the tags from the files instead of the library database',
      'dry-run': 'Show what the files would say without writing them'
    },
    examples: [
      ['musicman 4.5', 'Rate the song playing 4.5'],
      ['musicman edit context=+Study,-Run', 'Add Study to the song playing, take out Run'],
      [
        'musicman edit mood:Mellow grouping:Downbeat.Singles mood=+Chill -n',
        'Show what adding Chill would change'
      ]
    ],
    seeAlso: ['musicman view', 'musicman undo', 'musicman history']
  },
  playlist: {
    description: 'Write the files matching filters to an MPD playlist',
    usage: ['musicman playlist [TARGET] [FILTER ...] [switches]'],
    args: [['TARGET', 'A file or directory (default: the whole library)'], filterArg],
    switchHelp: {
      write: 'Name or path of the playlist file to write',
      files: 'Read the tags from the files instead of the library database',
      'dry-run': 'With -w, count the songs without writing the file',
      yes: 'Write the playlist even when no song matched (it is left as it was otherwise)'
    },
    examples: [
      [
        'musicman playlist context:Study rating:4 -w study',
        'The Study songs rated 4 or more, as study'
      ],
      ['musicman playlist mood:Chill', 'Print the playlist without writing it']
    ],
    seeAlso: ['musicman smart', 'musicman save']
  },
  stats: {
    description: 'Count values, ratings and filled-in tags across files',
    usage: ['musicman stats [TARGET] [FILTER ...] [switches]'],
    args: [['TARGET', 'A file or directory (default: the whole library)'], filterArg],
    switchHelp: {
      files: 'Read the tags from the files instead of the library database',
      format: `Output format ${formatValues}`,
      fzf: 'Pick from the counts in fzf and print the picked lines'
    },
    examples: [
      ['musicman stats', 'The whole library'],
      ['musicman stats grouping:IndieRock.Artists', 'One grouping']
    ],
    seeAlso: ['musicman values', 'musicman db']
  },
  values: {
    description: 'List the values of fields with their song counts, most used first',
    usage: ['musicman values [FIELD ...] [switches]'],
    details: 'rating counts the songs of each rating, the highest first, then the unrated.',
    args: [['FIELD ...', 'Field names, or rating (default: the tag fields of menu.tagFields)']],
    switchHelp: {
      format: `Output format ${formatValues}`,
      fzf: 'Pick values in fzf and print them'
    },
    examples: [
      ['musicman values mood', 'Every mood, most used first'],
      ['musicman values context picks -o json', 'Two fields as JSON'],
      ['musicman values rating', 'How many songs have each rating']
    ],
    seeAlso: ['musicman stats', 'musicman view']
  },
  db: {
    formats: ['default', 'json'],
    description: 'Show, update, back up, compact or restore the library database',
    details:
      "Without switches it shows the stats of the database and the trash. --excluded and --readmit list and let back in the duplicate copies check took out of the library. A run's trash folder goes when the history drops the run; --prune-trash removes those it left before.",
    usage: [
      'musicman db [switches]',
      'musicman db --update [TARGET] [--force]',
      'musicman db --restore [NAME] [--yes]',
      'musicman db --compact [--dry-run]',
      'musicman db --readmit [PATH] [--dry-run]',
      'musicman db --prune-trash [--dry-run]'
    ],
    args: [
      ['TARGET', 'With --update, a file or directory (default: the whole library)'],
      ['NAME', 'With --restore, the backup to restore'],
      ['PATH', 'With --readmit, the excluded file, or a directory to pick from in fzf']
    ],
    switchHelp: {
      update: 'Read the files changed since the last update into the database',
      backup: 'Back up the library database now',
      compact:
        'Back up, then remove the change log entries of filled-in fields (es_*, sp_*, mx_*, key, bpm, ...) older than history.changeDays, and shrink the file',
      excluded: 'List the songs taken out of the library (duplicate copies) whose files stay',
      readmit: 'Let an excluded song back into the library',
      restore:
        'List the backups, or replace the database with the one named (the current one is saved first)',
      yes: 'With --restore, replace the database without asking',
      force: 'With --update, also remove the songs that are gone when they are most of the library',
      'prune-trash':
        'Remove the trash folders of runs no longer kept, whose copies cannot be restored',
      'dry-run': 'With --compact, --readmit or --prune-trash, show what would change',
      format: 'Of the counts or --excluded, the output format (default, json; default: default)'
    },
    examples: [
      ['musicman db', 'Songs, ratings, size and the last update'],
      ['musicman db --update', 'Read the files changed since the last update'],
      ['musicman db --compact', 'Back up, prune the change log and shrink the file']
    ],
    seeAlso: ['musicman check', 'musicman history']
  },
  search: {
    description: 'Search the whole library by field:value, mpc style pairs or text',
    usage: ['musicman search TERMS ... [switches]'],
    args: [['TERMS ...', 'field:value filters, mpc style pairs (artist Moby) or free text']],
    switchHelp: {
      add: 'Add the songs found after the song playing',
      play: 'Play the songs found as a temporary playlist (musicman play)',
      files: 'Read the tags from the files instead of the library database',
      format: `Output format ${formatValues}`,
      fzf: 'Pick songs in fzf and print their paths'
    },
    examples: [
      ['musicman search radiohead', 'Every song with radiohead in a tag'],
      ['musicman search artist Moby rating:4', 'Moby songs rated 4 or more'],
      ['musicman search mood:Dreamy -p', 'Play the Dreamy songs']
    ],
    seeAlso: ['musicman play', 'musicman view']
  },
  sync: {
    description: 'Sync Liked Songs and playlists with Spotify; alone, show the plan',
    details:
      'Without switches, shows what a push and a pull would do. Songs are matched to Spotify tracks first (--match); probable matches wait for --review.',
    usage: [
      'musicman sync [--dry-run]',
      'musicman sync --login',
      'musicman sync --match [--refresh] [--recheck] [--verbose]',
      'musicman sync --review [--accept | --reject]',
      'musicman sync --reject PATH | FILTER ... [--fzf] [--dry-run | --yes]',
      'musicman sync --push [--prune] [--force] [--dry-run | --yes]',
      'musicman sync --pull [--keep-local=PATH] [--dry-run | --yes]',
      'musicman sync --export [--confirm]',
      'musicman sync --import [--yes]',
      'musicman sync --features [--refresh] [--yes]',
      'musicman sync --backup [--force]',
      'musicman sync --hosts [--init | --status [--verbose]] [--dry-run]',
      'musicman sync --hosts --forget [--all]'
    ],
    switchHelp: {
      login: 'Log in to Spotify',
      match: 'Find the Spotify tracks of songs that belong in Liked Songs or a mapped playlist',
      refresh:
        'With --match, fetch the Spotify fields of every matched song again; with --features, the audio features of every song',
      recheck:
        'With --match, send matches that fail the current title rules, or a live song paired with a studio track, to review',
      verbose:
        'With --match, list every field written, filled and kept under each song; with --hosts --status, every change waiting here',
      forget:
        'With --hosts, drop the changes given up after hostSync.pendingDays of waiting (with --all, every waiting one)',
      all: 'With --hosts --forget, drop every waiting change, not only those given up',
      review: 'List the probable matches waiting for review',
      accept: 'With --review, accept the matches picked in fzf',
      reject:
        'With --review, reject the matches picked in fzf; with paths or filters, the accepted matches of those songs: unlink them, take pushed tracks out on the next push, look again',
      push: 'Add songs to Liked Songs and the mapped playlists on Spotify',
      prune:
        'With --push, also take out tracks whose tags no longer belong (never changes made on Spotify)',
      pull: 'Write a download manifest of the Spotify tracks the library lacks, and tag songs moved on Spotify',
      'keep-local':
        'With --pull, keep the library for songs whose path has PATH (a|b); the next push undoes their Spotify changes',
      export:
        'Link the songs Spotify has no track for into sync.uploadDirectory: files/ for the phone, stage/ for the app',
      confirm: 'With --export, record the songs staged for Liked Songs as added',
      import: 'Tag the downloads of the --pull manifest and import them with beets',
      features:
        'Write audio features from ReccoBeats (tempo, key, energy, ...) to songs with a Spotify id',
      yes: 'Answer yes to the question of --push, --pull, --import or --features',
      backup: 'Mirror the library files to backup.directory after confirming',
      force:
        'With --backup, also update files held back because the backup copy has frames the library lacks; with --push, push when the host sync pull before it fails',
      hosts: 'Apply the changes the other computers pushed, then push the ones made here',
      status: 'With --hosts, show where this computer and each host in the bucket are',
      init: 'With --hosts, start this computer: its changes so far stay here, not pushed',
      'dry-run':
        'Show what would change without writing files or Spotify (--match still caches its lookups)',
      format: `Output format ${formatValues}`,
      fzf: 'Pick from the list in fzf and print the picked lines'
    },
    examples: [
      ['musicman sync', 'What a push and a pull would change'],
      ['musicman sync --match', 'Find Spotify tracks for the songs that need one'],
      ['musicman sync --review --accept', 'Accept probable matches picked in fzf'],
      [
        'musicman sync --reject artist:"Boards of Canada" --fzf',
        'Reject wrong matches of accepted songs, picked in fzf'
      ],
      ['musicman sync --hosts --status', 'Where this computer and the others are in host sync']
    ],
    seeAlso: ['musicman ui', 'musicman recommend', 'musicman shuffle']
  },
  sort: {
    description: 'Move rated songs with a sorted grouping out of Unrated with beets',
    usage: ['musicman sort [switches]'],
    switchHelp: {
      'dry-run': 'Show what would be sorted without moving anything',
      all: 'List every waiting song instead of the first 10'
    },
    examples: [
      ['musicman sort -n', 'Which songs would move'],
      ['musicman sort', 'Move them']
    ],
    seeAlso: ['musicman edit', 'musicman db']
  },
  logs: {
    description: 'List the runs of commands that changed something, or show one',
    usage: ['musicman logs [COMMAND | RUN_ID | latest] [switches]'],
    args: [
      ['COMMAND', 'The runs of one command'],
      ['RUN_ID', 'One run, with its log'],
      ['latest', 'The newest run']
    ],
    switchHelp: {
      format: `Output format ${formatValues}`,
      fzf: 'Pick runs in fzf and print their ids'
    },
    examples: [
      ['musicman logs', 'The recent runs'],
      ['musicman logs latest', 'The newest run and its log'],
      ['musicman logs sync', 'The runs of sync']
    ],
    seeAlso: ['musicman undo', 'musicman history']
  },
  undo: {
    formats: ['default', 'json'],
    description: 'Undo the tag and Spotify changes of a recent run',
    usage: [
      'musicman undo [RUN_ID | latest] [switches]',
      'musicman undo --fzf [--dry-run] [--force]',
      'musicman undo --list'
    ],
    args: [
      ['RUN_ID', 'The run to undo (musicman logs)'],
      ['latest', 'Take back the newest run']
    ],
    switchHelp: {
      list: 'List the recent runs whose changes can be undone',
      'dry-run': 'Show what would be undone without changing anything',
      force: 'Also restore files changed since the run',
      format: 'With --list, the output format (default, json; default: default)',
      fzf: 'Pick the run in fzf, its plan in the preview, then undo it after asking'
    },
    examples: [
      ['musicman undo --list', 'The runs that can be undone'],
      ['musicman undo --fzf', 'Pick a run to undo, seeing what it would change'],
      ['musicman undo latest -n', 'What undoing the newest run would change'],
      ['musicman undo latest', 'Undo it']
    ],
    seeAlso: ['musicman logs', 'musicman history']
  },
  history: {
    description: "List a song's or the library's tag changes, and put one back",
    details:
      'Reads the change log, which keeps changes past the runs undo keeps. With --since it lists the changes across the library in a period, leaving out the values analyze, sync and lyrics fill in unless --field names them.',
    usage: [
      'musicman history [FILE] [switches]',
      'musicman history --since=PERIOD [TARGET] [FILTER ...] [switches]'
    ],
    args: [
      ['FILE', 'The song (default: the song playing)'],
      ['TARGET', 'With --since, a file or directory whose songs to list'],
      filterArg
    ],
    switchHelp: {
      'put-back': 'Write the value change ID replaced back to the song',
      format: `Output format ${formatValues}`,
      'dry-run': 'With --put-back, show what it would write',
      since: 'The changes across the library in a period: 12h, 7d, 2w, 3m (months), or a date',
      field: 'With --since, only changes of these comma-separated fields'
    },
    examples: [
      ['musicman history', 'The changes of the song playing'],
      ['musicman history --since 7d --field rating', 'What was rated this week'],
      ['musicman history --since 1m genre:Jazz', 'The changes to jazz songs this month'],
      ['musicman history --put-back 1234', 'Put back what change 1234 replaced']
    ],
    seeAlso: ['musicman undo', 'musicman logs']
  },
  menu: {
    description: 'Open a rofi menu for the song playing: playback, tag and rating keys',
    details:
      'Tag, rating and grouping presses are drawn at once and written from a queue, each its own undo run.',
    usage: ['musicman menu'],
    examples: [['musicman menu', 'Open the menu (bound to a key in i3)']],
    seeAlso: ['musicman status', 'musicman player']
  },
  report: {
    formats: ['default', 'json'],
    description: 'What changed in the library this week, and what waits',
    details:
      'Songs rated and imported, the tags changed by hand, the most played songs (the Last.fm plays scrobble fetch keeps), what sync pushed to and pulled from Spotify, and what waits: unrated songs, matches to review, songs Spotify lacks, downloads. With report.notify on, the notify daemon sends its first lines on Monday mornings.',
    usage: ['musicman report [switches]'],
    switchHelp: {
      since: 'The period it covers: 12h, 7d, 2w, 3m (months), or a date (default: 7d)',
      format: 'Output format (default, json; default: default)'
    },
    examples: [
      ['musicman report', 'The last seven days'],
      ['musicman report --since 1m', 'The last month'],
      ['musicman report -o json', 'The digest as JSON, for scripts']
    ],
    seeAlso: ['musicman history', 'musicman status', 'musicman db']
  },
  triage: {
    description: 'Play the unrated songs one by one to rate them from the menu',
    details:
      'The unrated songs (and the filters) play in random order in MPD as a side trip, so musicman back returns to what played; each starts 30% in. The menu opens: a rating, or a genre for a song rated already, moves on to the next song, and the status counts the songs left.',
    usage: ['musicman triage [FILTER ...] [switches]'],
    args: [filterArg],
    switchHelp: {
      'dry-run': 'Count the unrated songs, without playing them'
    },
    examples: [
      ['musicman triage', 'Rate the unrated songs of the whole library'],
      ['musicman triage artist:Radiohead', "Only Radiohead's unrated songs"],
      ['musicman triage -n', 'How many songs wait for a rating']
    ],
    seeAlso: ['musicman menu', 'musicman back', 'musicman sort']
  },
  shuffle: {
    description: 'Write a Spotify source to the shuffle playlist and play it',
    details:
      "The source is written in random order to shuffle.playlist and played with Spotify's own shuffle off. Without a source, the last one is shuffled again.",
    usage: ['musicman shuffle [SOURCE] [switches]'],
    args: [
      ['liked', 'Liked Songs'],
      ['NAME | URL', 'A Spotify playlist'],
      ['field:value ...', 'Library songs matching the filters (musicman --help)'],
      ['recommended:LABEL', 'The songs recommend found for a label'],
      ['forgotten', 'Favourites (4.5 or more) not played in scrobble.forgotten months']
    ],
    switchValues: { order: ['arc'] },
    switchHelp: {
      'dry-run': 'Show what would be written, without writing or playing',
      order:
        'arc: by energy, rising to a peak at two thirds and down again, instead of random (arc)'
    },
    examples: [
      ['musicman shuffle liked', 'Shuffle Liked Songs and start playing'],
      ['musicman shuffle mood:Chill rating:4', 'The Chill songs rated 4 or more'],
      ['musicman shuffle Dreamy -n', 'The order of the Dreamy playlist, without touching Spotify'],
      ['musicman shuffle forgotten genre:Jazz', 'The jazz favourites not heard in six months'],
      [
        'musicman shuffle mood:Party --order arc',
        'Party songs warming up to a peak and cooling down'
      ]
    ],
    seeAlso: ['musicman play', 'musicman smart', 'musicman recommend']
  },
  spotify: {
    formats: ['default', 'json'],
    description: 'Show or set shuffle and repeat in the Spotify app, or the queue',
    details: 'The same as musicman player spotify shuffle and repeat. Alone, it shows both.',
    usage: [
      'musicman spotify',
      'musicman spotify shuffle on | off | toggle',
      'musicman spotify repeat off | playlist | track | next',
      'musicman spotify queue [switches]'
    ],
    commands: {
      shuffle: 'Set shuffle',
      repeat: 'Set repeat',
      queue: 'The songs next in the Spotify queue'
    },
    args: [
      ['on', 'Turn shuffle on'],
      ['off', 'Turn it off'],
      ['toggle', 'Turn shuffle on when off, off when on'],
      ['playlist', 'Repeat the playlist'],
      ['track', 'Repeat the song'],
      ['next', 'The next repeat mode']
    ],
    switchHelp: { format: 'With queue, the output format (default, json; default: default)' },
    examples: [
      ['musicman spotify shuffle off', 'Turn shuffle off'],
      ['musicman spotify repeat next', 'Step to the next repeat mode'],
      ['musicman spotify queue', 'What plays next']
    ],
    seeAlso: ['musicman player', 'musicman shuffle']
  },
  play: {
    description: 'Play search results in MPD, then go back to what played before',
    usage: ['musicman play [TERMS ...] [switches]'],
    args: [termsArg],
    switchHelp: {
      ...playSwitches,
      files: 'Play the files on stdin (paths under the MPD music directory)',
      fzf: 'Pick the songs to play in fzf (Tab marks several; the whole library without terms)'
    },
    examples: [
      ['musicman play mood:Dreamy', 'Play the Dreamy songs, then go back'],
      ['musicman play radiohead -s', 'Radiohead in random order'],
      ['musicman play -z', 'Pick songs from the whole library in fzf']
    ],
    seeAlso: ['musicman back', 'musicman add', 'musicman save']
  },
  add: {
    description: 'Add search results after the song playing, or to a Spotify playlist',
    usage: ['musicman add [TERMS ...] [switches]'],
    args: [termsArg],
    switchHelp: {
      shuffle: 'Add the songs in random order',
      to: 'The Spotify playlist to add the songs to (name or URL)',
      files: 'Add the files on stdin (paths under the MPD music directory)',
      fzf: 'Pick the songs to add in fzf (Tab marks several; the whole library without terms)'
    },
    examples: [
      ['musicman add mood:Chill', 'Queue the Chill songs after this one'],
      ['musicman add context:Study --to=Study', 'Add the Study songs to the Spotify playlist Study']
    ],
    seeAlso: ['musicman play', 'musicman save']
  },
  back: {
    formats: ['json'],
    description: 'Go back to what played before the search results',
    usage: ['musicman back', 'musicman back --peek [--path | --format=json]'],
    switchHelp: {
      peek: 'Print the back point (player, artist, title, saved at) without going back',
      path: 'With --peek, print the file other programs read the back point from',
      format: 'With --peek, the output format (json)'
    },
    examples: [
      ['musicman back', 'Return to what played before musicman play'],
      ['musicman back --peek', 'Where back would return to']
    ],
    seeAlso: ['musicman play', 'musicman player']
  },
  save: {
    description: 'Save the songs queued in MPD as a Spotify or MPD playlist',
    usage: ['musicman save NAME [switches]'],
    args: [['NAME', 'The name of the new playlist']],
    switchHelp: {
      spotify: 'Save to a new private Spotify playlist (the songs Spotify has)',
      mpd: 'Save to a new MPD playlist (every song)',
      'dry-run': 'Say what would be saved, without saving'
    },
    examples: [
      ['musicman save "Night Drive" --spotify', 'The queue as a Spotify playlist'],
      ['musicman save night-drive --mpd', 'The queue as an MPD playlist']
    ],
    seeAlso: ['musicman play', 'musicman playlist']
  },
  player: {
    // its first word is a command or mpd | spotify, never a search: player bogus --help is refused
    wordsOnly: true,
    formats: ['json'],
    description: 'Control MPD or the Spotify app: play, pause, skip, seek, volume',
    details:
      'Without a player, the one playing is used. In MPD, shuffle also takes albums and ratings, repeat consume and back.',
    usage: [
      'musicman player [mpd | spotify] [COMMAND] [switches]',
      'musicman player play TERMS ... [switches]',
      'musicman player add TERMS ... [switches]',
      'musicman player back [--peek [--path | --format=json]]',
      'musicman player [mpd | spotify] playlist [NAME | --fzf | --format=json]'
    ],
    commands: {
      status: 'What plays (the default)',
      toggle: 'Play or pause',
      play: 'Play, or play the songs of search terms',
      pause: 'Pause',
      stop: 'Stop',
      next: 'The next song',
      prev: 'The previous song',
      seek: 'Seek: -30, +30, 90 or 1:30',
      vol: 'Volume: -5, +5 or 40',
      shuffle: 'Shuffle: on, off, toggle (MPD also: albums, ratings)',
      repeat: 'Repeat: off, playlist, track, next (MPD also: consume, back)',
      queue: 'The songs next: [COUNT] of them',
      add: 'Add the songs of search terms to the queue, or to a playlist (--to)',
      back: 'Return to what played before the last play TERMS',
      playlist: 'Play an MPD or Spotify playlist by name; without one, list them',
      video: "Open the song's video (video_url) in mpv, muted, at the song's place"
    },
    args: [['mpd', 'Act on MPD'], ['spotify', 'Act on the Spotify app'], termsArg],
    switchHelp: {
      ...playSwitches,
      shuffle: 'Play or add the songs in random order',
      to: 'The Spotify playlist player add puts the songs in (name or URL)',
      files: 'Play or add the files on stdin (paths under the MPD music directory)',
      fzf: 'Pick the songs to play or add, or the playlist to play, in fzf',
      peek: 'With back, print the back point without going back',
      path: 'With back --peek, print the file other programs read the back point from',
      format: 'With status, queue, back --peek or the playlist list, the output format (json)'
    },
    examples: [
      ['musicman player toggle', 'Play or pause what plays'],
      ['musicman player spotify seek +30', 'Thirty seconds ahead in Spotify'],
      ['musicman player mpd vol 40', 'MPD volume to 40'],
      ['musicman player queue 10', 'The next 10 songs'],
      ['musicman player playlist indie-rock', 'Play the playlist whose name holds indie-rock']
    ],
    seeAlso: ['musicman play', 'musicman spotify', 'musicman status']
  },
  smart: {
    formats: ['default', 'tsv', 'json'],
    description: 'Smart playlists (named searches): list, show, save, remove, play',
    details:
      'Kept in smart.yml. A smart playlist saved with --spotify is also kept as a Spotify playlist, updated by push and by sync. musicman smart NAME plays one.',
    usage: [
      'musicman smart [list] [switches]',
      'musicman smart show NAME [switches]',
      'musicman smart save NAME TERMS ... [switches]',
      'musicman smart new | edit NAME | browse',
      'musicman smart push [NAME ...] [--dry-run]',
      'musicman smart unlink NAME',
      'musicman smart rm NAME ... [--dry-run]',
      'musicman smart NAME [switches]'
    ],
    commands: {
      list: 'The smart playlists, with their song counts',
      show: 'The songs of one',
      save: 'Add one, or replace the one of that name',
      rm: 'Remove some',
      push: 'Bring their Spotify playlists up to date',
      unlink: 'No longer keep one on Spotify',
      new: 'Build one step by step (fzf)',
      edit: 'Change one step by step (fzf)',
      browse: 'Look through them in fzf'
    },
    args: [
      ['NAME', 'A smart playlist'],
      ['TERMS ...', 'Its search: field:value filters or free text (musicman --help)']
    ],
    switchHelp: {
      list: 'List the smart playlists with their song counts (also without any word)',
      limit: 'Songs to list (show), or the most it holds (save; 0: all)',
      format: 'With list or show, the output format (default, tsv, json; default: default)',
      shuffle: 'Play the smart playlist in random order',
      straight: playSwitches.straight,
      repeat: playSwitches.repeat,
      stay: playSwitches.stay,
      main: 'Play it as a new main list: player back forgets what played before',
      order:
        'The order of the songs saved (rating, added, year, popularity, artist, title, album, -rating ..., random, arc: by energy up to a peak and down, none)',
      spotify: 'Keep the one saved as a playlist on Spotify (updated by push, and when syncing)',
      'dry-run': 'With push, save or rm, show what would change'
    },
    examples: [
      [
        'musicman smart save study context:Study rating:4 --spotify',
        'A Study playlist, kept on Spotify'
      ],
      ['musicman smart', 'Every smart playlist, with song counts'],
      ['musicman smart study -s', 'Play it in random order'],
      ['musicman smart push', 'Bring the Spotify copies up to date']
    ],
    seeAlso: ['musicman play', 'musicman playlist', 'musicman recommend']
  },
  check: {
    formats: ['default', 'json'],
    description: 'Report library problems: drift, duplicates, names, ratings, encoding',
    details:
      'Checks: drift, unreadable, frames, names, standard, spotify-id, musicbrainz-ids, multi, case, rare, rating, encoding, duplicates, artwork, singles, exclusive.',
    usage: [
      'musicman check [TARGET] [switches]',
      'musicman check --fix [--dry-run | --yes] [--trash-only]',
      'musicman check --pick [--dry-run]'
    ],
    args: [['TARGET', 'A file or directory (default: the whole library)']],
    switchHelp: {
      only: 'Run only these checks, comma-separated (drift, unreadable, frames, names, standard, spotify-id, musicbrainz-ids, multi, case, rare, rating, encoding, duplicates, artwork, singles, exclusive)',
      format: 'Output format (default, json; default: default)',
      fix: 'Repair field names, duplicated standard frames, leftover Spotify ids, Spotify ids in MusicBrainz fields, multi values, case, drift, covers and singles albums, after asking',
      'dry-run': 'With --fix or --pick, show the plan without changing anything',
      yes: 'With --fix, repair without asking first, also without a terminal',
      'trash-only': 'With --fix, repair only the duplicates that go to the trash',
      pick: 'Go through the duplicate groups no rule decides, one at a time in fzf, and keep the copy picked'
    },
    examples: [
      ['musicman check', 'Every check over the whole library'],
      ['musicman check --only=duplicates,rating', 'Two checks'],
      ['musicman check --fix -n', 'What --fix would repair']
    ],
    seeAlso: ['musicman db', 'musicman sync']
  },
  status: {
    formats: ['default', 'json'],
    description: 'Show the song playing: tags, progress, playlists, where it is from',
    usage: ['musicman status [switches]'],
    switchHelp: {
      watch: 'Redraw every second until q',
      format: 'Output format (default, json; default: default)'
    },
    examples: [
      ['musicman status', 'The song playing'],
      ['musicman status -W', 'Keep it on screen']
    ],
    seeAlso: ['musicman menu', 'musicman player']
  },
  ui: {
    description: 'Serve the web page: the library, smart playlists and Spotify review',
    details:
      'Serves http://127.0.0.1:<ui.port>/: albums, artists and songs with their covers and pictures, the smart playlists, and the Spotify matches and transfer lists. The musicman-ui service keeps it running; this command is for when that is stopped.',
    usage: ['musicman ui'],
    examples: [['musicman ui', 'Start the page and open it in the browser']],
    seeAlso: ['musicman sync']
  },
  analyze: {
    description: 'Analyse the library with Essentia: tempo, key, moods and styles',
    details:
      'Writes tempo and key where missing, danceability, mood probabilities and Discogs styles. The musicman-analyze timer runs --idle every 15 minutes.',
    usage: [
      'musicman analyze [--refresh] [--limit=N] [--dry-run] [--yes]',
      'musicman analyze --restyle',
      'musicman analyze --suggest-moods [--dry-run] [--yes]',
      'musicman analyze --idle'
    ],
    switchHelp: {
      refresh: 'Analyse every song again, not only the ones not analysed yet',
      limit: 'Analyse only the first N songs not analysed yet (a trial)',
      'dry-run': 'Show how many songs would be analysed and the time estimate',
      yes: 'Start without asking first',
      idle: 'The background run: only when idle on AC power, stopping when busy',
      restyle: 'Pick the styles again from the stored scores (analyze.styles), without analysing',
      'suggest-moods': 'Suggest a mood for each analysed song, to es_mood_suggested'
    },
    examples: [
      ['musicman analyze -n', 'How many songs and how long'],
      ['musicman analyze --limit=20', 'A trial on 20 songs'],
      ['musicman analyze --suggest-moods -n', 'The moods it would suggest']
    ],
    seeAlso: ['musicman values', 'musicman recommend']
  },
  youtube: {
    description: "Import YouTube videos as mp3 singles, or find the songs' videos",
    details:
      'With urls, imports those; with search terms, picks videos in fzx. --videos writes the video_url of library songs.',
    usage: [
      'musicman youtube URL ... [--dry-run]',
      'musicman youtube TERMS ... [--dry-run]',
      'musicman youtube --videos [TERMS ...] [switches]',
      'musicman youtube --clean [--dry-run]'
    ],
    args: [
      ['URL ...', 'YouTube videos to import'],
      ['TERMS ...', 'What to search for; with --videos, the songs (musicman --help)']
    ],
    switchHelp: {
      'dry-run': 'Look the videos up and show their tags, without downloading or importing',
      videos: 'Find the music video of library songs that have no video_url yet',
      limit: 'With --videos, search for the first N songs only',
      refresh: 'With --videos, also search again for songs that had no sure video',
      review:
        'With --videos, pick from the videos found that are not sure, one song at a time in fzf',
      clean:
        'Remove what failed and skipped downloads left in the download folder; with --dry-run, list it'
    },
    examples: [
      ['musicman youtube "boards of canada roygbiv"', 'Search, pick in fzx, import'],
      ['musicman youtube --videos --limit=10 -n', 'Videos of 10 songs, without writing'],
      ['musicman youtube --videos --review', 'Pick the videos that are not sure'],
      ['musicman youtube --clean -n', 'List what failed downloads left behind']
    ],
    seeAlso: ['musicman discography', 'musicman sync']
  },
  musixmatch: {
    description: 'Look songs up on Musixmatch: lyric moods and themes, genre',
    details: 'Writes the mx_ fields: moods and themes of the lyrics, genre, popularity.',
    usage: ['musicman musixmatch [TERMS ...] [switches]', 'musicman musixmatch about TERMS ...'],
    commands: { about: 'What is known of songs, and what their lyrics mean' },
    args: [termsArg],
    switchHelp: {
      limit: 'Look up the first N songs only (the highest rated first)',
      refresh: 'Also look up songs again that were looked up before',
      'dry-run': 'Show how many songs would be looked up, without asking Musixmatch'
    },
    examples: [
      ['musicman musixmatch rating:4.5 --limit=50', 'The 50 best rated songs not looked up yet'],
      ['musicman musixmatch about radiohead creep', 'What the lyrics of Creep mean']
    ],
    seeAlso: ['musicman charts', 'musicman analyze']
  },
  charts: {
    formats: ['default', 'json'],
    description: "A country's top tracks on Musixmatch, the library's marked",
    usage: ['musicman charts [artists] [COUNTRY] [switches]'],
    commands: { artists: 'The chart of artists rather than songs' },
    args: [['COUNTRY', 'Two letters (default: us)']],
    switchHelp: {
      limit: 'How many to list, up to 100 (default: 50)',
      spotify: 'Save the tracks the library lacks as a new private Spotify playlist',
      yes: 'Save without asking first',
      'dry-run': 'With --spotify, name the playlist without saving it',
      format: 'The output format (default, json; default: default)'
    },
    examples: [
      ['musicman charts', 'The US top tracks'],
      ['musicman charts gb --limit=20', 'The UK top 20'],
      ['musicman charts artists', 'The top artists']
    ],
    seeAlso: ['musicman musixmatch', 'musicman recommend']
  },
  recommend: {
    formats: ['default', 'json'],
    description: 'Add songs you may like to a Spotify playlist, and track them',
    details:
      'Finds songs like the one playing, those of a search, or of --playlist, --smart, --files, --genre or --queue. Each run is kept under a label, so the songs can be played, saved or shuffled by it later.',
    usage: [
      'musicman recommend [TERMS ...] [switches]',
      'musicman recommend --playlist=PLAYLIST | --smart=PRESET [switches]',
      'musicman recommend --genre=GENRE | --files | --queue [switches]',
      'musicman recommend play LABEL ...',
      'musicman recommend save LABEL ... --to=PLAYLIST',
      'musicman recommend label rm LABEL | rename OLD NEW [--dry-run]',
      'musicman recommend add | rm PLAYLIST',
      'musicman recommend list | check'
    ],
    commands: {
      add: 'Treat the songs of a playlist as recommendations',
      rm: 'No longer treat a playlist as recommendations',
      list: 'The playlists of recommendations, with their labels',
      check: 'Carry out what was liked or ignored on Spotify',
      play: 'Play the songs found for labels',
      save: 'Copy the songs found for labels into a playlist of your own (--to)',
      label: 'Rename a label, or take its songs off the playlist and forget it'
    },
    args: [
      termsArg,
      ['LABEL ...', 'Labels of runs, whole or a part only one has (recommend list)'],
      ['OLD NEW', 'With label rename, the whole label and its new name'],
      ['PLAYLIST', 'A Spotify playlist, by name or URL']
    ],
    switchHelp: {
      playlist: 'Songs like those of this Spotify playlist (URL or name)',
      smart: 'Songs like those of this smart playlist',
      files: 'Songs like those whose paths are on stdin, one per line',
      genre: "Songs of a genre, from Spotify's The Sound of playlists",
      queue: 'The songs next in the Spotify queue, e.g. of a radio started in the app',
      'new-artists': 'Only artists the library does not have',
      limit: 'How many songs, up to 100 (default: 20)',
      to: 'The playlist to fill (default: Recommended, or recommend.playlist); with save, the one to copy to',
      label: 'A short description of the source (default: one made from it)',
      'dry-run': 'List them without changing anything on Spotify',
      format: 'With list, the output format (default, json; default: default)'
    },
    examples: [
      [
        'musicman recommend context:Study --label="Chill songs for studying"',
        'Songs like the Study ones'
      ],
      ['musicman recommend --genre="trip hop" -n', 'Trip hop songs, without adding them'],
      ['musicman recommend list', 'The playlists and their labels'],
      ['musicman recommend play chill', 'Play the songs found for that label']
    ],
    seeAlso: ['musicman shuffle', 'musicman smart', 'musicman discography']
  },
  discography: {
    formats: ['default', 'json'],
    description: 'List the albums by an artist the library lacks, and download them',
    details:
      'Releases come from MusicBrainz; picked ones are downloaded from YouTube Music and imported unrated. Without an artist, every artist with an Artists folder.',
    usage: [
      'musicman discography [ARTIST] [switches]',
      'musicman discography --suggest [--limit=N] [--ep] [--live] [--fzf [--dry-run]]'
    ],
    args: [['ARTIST', 'An artist (default: every one with an Artists folder)']],
    switchHelp: {
      suggest: 'The artists with the most singles in the library; with --fzf, pick some',
      limit: 'With --suggest, how many artists at most',
      ep: 'EPs too',
      live: 'Live albums too',
      fzf: 'Pick some in fzf to download from YouTube Music and import unrated',
      'dry-run': 'With --fzf, look the picked ones up on YouTube Music without downloading',
      refresh: 'Ask MusicBrainz again instead of using answers up to a week old',
      format: 'Without --fzf, the output format (default, json; default: default)'
    },
    examples: [
      ['musicman discography Radiohead', 'The Radiohead albums the library lacks'],
      ['musicman discography --suggest --limit=20', 'The 20 artists with the most singles'],
      ['musicman discography --suggest --fzf', 'Pick artists, then their albums to download']
    ],
    seeAlso: ['musicman youtube', 'musicman recommend']
  },
  artists: {
    wordsOnly: true,
    formats: ['default', 'json'],
    description: 'Pictures of artists for sleeve and backdrop: fetch, list, ban',
    details:
      "Portraits and wide backgrounds from the artist's own folder (artist.jpg, fanart.jpg, extrafanart/), TheAudioDB and Spotify, kept under ~/.local/share/musicman/artists. Without a word, how many artists were looked up.",
    usage: [
      'musicman artists',
      'musicman artists pictures ARTIST [--refresh] [--format=json]',
      'musicman artists fetch [--limit=N] [--refresh] [--dry-run]',
      'musicman artists ban | unban PICTURE ...',
      'musicman artists add ARTIST FILE ... [--kind=KIND] [--dry-run]'
    ],
    commands: {
      pictures: "An artist's pictures, looked up first when they never were",
      fetch: 'Look up the pictures of the library artists not looked up yet',
      ban: 'Never use these pictures, even after another fetch',
      unban: 'Use banned pictures again',
      add: 'Keep picture files of your own for an artist'
    },
    args: [
      ['ARTIST', 'A name, a Spotify artist id or address, or a MusicBrainz id'],
      ['PICTURE ...', 'The numbers artist pictures lists'],
      ['FILE ...', 'JPEG, PNG or WebP pictures']
    ],
    switchHelp: {
      limit: 'With fetch, look up the first N artists only',
      refresh: 'Look up again artists looked up before',
      'dry-run': 'With fetch, how many artists and how long; with add, check the files only',
      kind: 'With add, portrait or background (default: by their shape)',
      format: 'With pictures, the output format (default, json; default: default)'
    },
    examples: [
      ['musicman artists pictures Radiohead', 'The Radiohead pictures, fetched when needed'],
      ['musicman artists fetch -n', 'How many library artists and how long'],
      ['musicman artists ban 112 113', 'Never show those two pictures'],
      ['musicman artists add Portishead ~/Pictures/portishead.jpg', 'Add a picture of your own']
    ],
    seeAlso: ['musicman discography', 'musicman sync']
  },
  scrobble: {
    description: 'Submit the songs played to Last.fm: log in, or show the account',
    details: 'The musicman-notify daemon submits the plays; this logs in and shows how it goes.',
    formats: ['default', 'json'],
    usage: ['musicman scrobble [status [--format=json] | login | fetch]'],
    commands: {
      status: 'Whether plays are submitted, and the last ones',
      login: 'Log in to Last.fm',
      fetch: 'Keep the Last.fm plays in the library, for shuffle forgotten'
    },
    switchHelp: {
      format: 'With status, the output format (default, json; default: default)'
    },
    examples: [
      ['musicman scrobble', 'The account and its last plays'],
      ['musicman scrobble login', 'Log in to Last.fm'],
      ['musicman scrobble fetch', 'Read the plays since the last fetch']
    ],
    seeAlso: ['musicman status']
  },
  completion: {
    description: 'Print the zsh or bash completion script',
    details:
      'Every build writes both where the shells find them, when those folders exist: ~/.cache/zsh/completions/_musicman and ~/.local/share/bash-completion/completions/musicman.',
    usage: ['musicman completion zsh | bash'],
    args: [
      ['zsh', 'The zsh completion script, with descriptions'],
      ['bash', 'The bash completion script']
    ],
    examples: [
      [
        'musicman completion zsh > ~/.cache/zsh/completions/_musicman',
        'Install it where zsh finds it'
      ],
      [
        'musicman completion bash > ~/.local/share/bash-completion/completions/musicman',
        'Install it where bash-completion finds it'
      ]
    ],
    seeAlso: ['musicman manpage']
  },
  manpage: {
    description: 'Print the manual page',
    usage: ['musicman manpage'],
    examples: [
      ['musicman manpage > ~/.local/share/man/man1/musicman.1', 'Install it for man musicman']
    ],
    seeAlso: ['musicman completion']
  }
};
