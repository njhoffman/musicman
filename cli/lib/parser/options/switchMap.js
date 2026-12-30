module.exports = {
  recursive: {
    description: 'Apply or show files in all subdirectories of target directory',
    alias: '-r',
    func: () => ({ recursive: true })
  },
  norecursive: {
    description: 'Only apply or show files directly in the target directory',
    alias: '-nr',
    func: () => ({ recursive: false })
  },
  include: {
    description: 'Show these comma-separated fields, in this order, as the columns',
    alias: '-i',
    value: 'fields',
    examples: ['-i artist,title', '-i "artist,album type"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { include: optionList[i + 1].split(',') };
    }
  },
  exclude: {
    description: 'Field names to omit from output',
    alias: '-x',
    value: 'fields',
    examples: ['-x album', '-x "Album Artist"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { exclude: optionList[i + 1].split(',') };
    }
  },
  write: {
    description: 'File name/path of the playlist to write',
    alias: '-w',
    value: 'name',
    examples: ['-w party', '-w "Folder Name/Party Songs"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { write: optionList[i + 1] };
    }
  },
  format: {
    description: 'Output format: default, oneline (colored, one line per item), csv, json, or html',
    alias: '-o',
    value: 'format',
    examples: ['--format=csv', '-o json', '--format oneline'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { format: optionList[i + 1] };
    }
  },
  fzf: {
    description:
      'Pick from the oneline output with fzf and print the picked keys (paths, run ids); with play, add and discography, what to play, add or download',
    alias: '-z',
    func: () => ({ fzf: true })
  },
  files: {
    description:
      'Read tags from the files instead of the library database; with player play or add, play the files on stdin (paths under the MPD music directory, one per line), with recommend find songs like them',
    alias: '-f',
    func: () => ({ files: true })
  },
  add: {
    description: 'Add search results after the song playing',
    alias: '-a',
    func: () => ({ add: true })
  },
  play: {
    description: 'Play search results as a temporary playlist (musicman play)',
    alias: '-p',
    func: () => ({ play: true })
  },
  spotify: {
    description:
      'Save to a new Spotify playlist (save, charts); with smart save, keep it on Spotify',
    alias: '-sp',
    func: () => ({ spotify: true })
  },
  mpd: {
    description: 'With save, save to a new MPD playlist',
    alias: '-mp',
    func: () => ({ mpd: true })
  },
  shuffle: {
    description: 'With player play or add, or smart, play the songs in random order',
    alias: '-s',
    func: () => ({ shuffle: true })
  },
  main: {
    description:
      'With player play, play the songs as a new main list: player back forgets what played before',
    alias: '-j',
    func: () => ({ main: true })
  },
  straight: {
    description: 'With play, play the songs in the order found (player.search.order: shuffle)',
    alias: '-H',
    func: () => ({ straight: true })
  },
  stay: {
    description: 'With play, do not go back by itself when the songs end',
    alias: '-J',
    func: () => ({ stay: true })
  },
  repeat: {
    description: 'With play, repeat the songs (off, playlist, or track) until going back',
    alias: '-rp',
    value: 'repeat',
    examples: ['--repeat=playlist'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { repeat: optionList[i + 1] };
    }
  },
  label: {
    description:
      'recommend: a short description of what the songs are found like, to pick them out later',
    alias: '-lb',
    value: 'label',
    examples: ['--label="Chill songs for studying"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { label: optionList[i + 1] };
    }
  },
  to: {
    description:
      'With add, player add, recommend and recommend save, the Spotify playlist to add the songs to (name or URL)',
    alias: '-to',
    value: 'playlist',
    examples: ['--to="Road Trip"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { to: optionList[i + 1] };
    }
  },
  return: {
    description: 'With play, go back by itself to what played before when the songs end (default)',
    alias: '-t',
    func: () => ({ return: true })
  },
  'suggest-moods': {
    description:
      'With analyze, suggest a mood for each analysed song from the moods given by hand, to es_mood_suggested',
    alias: '-U',
    func: () => ({ suggestMoods: true })
  },
  restyle: {
    description:
      'With analyze, pick the styles again from the stored scores with the analyze.styles settings, without analysing',
    alias: '-S',
    func: () => ({ restyle: true })
  },
  idle: {
    description:
      'With analyze, the background run: only when the computer is idle and on AC power, stopping when busy',
    alias: '-g',
    func: () => ({ idle: true })
  },
  peek: {
    description:
      'With player back, print the back point (player, artist, title, saved at) without going back',
    alias: '-q',
    func: () => ({ peek: true })
  },
  path: {
    description: 'With player back --peek, print the file other programs read the back point from',
    alias: '-Z',
    func: () => ({ path: true })
  },
  match: {
    description: 'Find Spotify track ids for songs that belong in Liked Songs or a mapped playlist',
    alias: '-m',
    func: () => ({ match: true })
  },
  refresh: {
    description:
      'Ask again for what is known already (sync --match and --features, musixmatch, youtube --videos, discography), or analyse every song again (analyze)',
    alias: '-F',
    func: () => ({ refresh: true })
  },
  verbose: {
    description:
      'With --match, list every field written, filled, and kept under each song; with --hosts --status, the changes waiting',
    alias: '-v',
    func: () => ({ verbose: true })
  },
  recheck: {
    description:
      'With --match, move existing matches that fail the current title rules, or pair a live song with a studio track, to review (they stay linked)',
    alias: '-C',
    func: () => ({ recheck: true })
  },
  accept: {
    description:
      'With --review, accept the matches picked with fzf (write their Spotify id and fields)',
    alias: '-Y',
    func: () => ({ accept: true })
  },
  reject: {
    description:
      'With --review, reject the matches picked with fzf; with paths or filters, the accepted matches of those songs: unlink them, remove pushed tracks on the next push, and look the songs up again',
    alias: '-N',
    func: () => ({ reject: true })
  },
  review: {
    description:
      'With sync, list probable Spotify matches waiting for review; with youtube --videos, pick from the unsure videos',
    alias: '-R',
    func: () => ({ review: true })
  },
  watch: {
    description: 'With status, redraw the screen every second until q',
    alias: '-W',
    func: () => ({ watch: true })
  },
  fix: {
    description:
      'With check, repair field names, duplicated standard frames, leftover Spotify ids, multi values, case, drift, covers and singles albums, after asking',
    alias: '-E',
    func: () => ({ fix: true })
  },
  pick: {
    description:
      'With check, go through the duplicate groups no rule decides one at a time in fzf (length, size, audio CRC, rating, title) and keep the copy picked',
    alias: '-k',
    func: () => ({ pick: true })
  },
  'trash-only': {
    description:
      'With check --fix, repair only the duplicates that go to the trash (Singles and Unrated _Singles copies), leaving unrates and re-matches for later',
    alias: '-T',
    func: () => ({ trashOnly: true })
  },
  'dry-run': {
    description:
      'Show what would change without writing files or Spotify (sync --match still caches its lookups)',
    alias: '-n',
    func: () => ({ dryRun: true })
  },
  push: {
    description: 'Add songs to Spotify Liked Songs and mapped playlists',
    alias: '-P',
    func: () => ({ push: true })
  },
  pull: {
    description:
      'Write a download manifest of Spotify tracks that are not in the library, and tag songs added to or removed from playlists on Spotify',
    alias: '-d',
    func: () => ({ pull: true })
  },
  excluded: {
    description:
      'With db, list the songs taken out of the library (duplicate copies) whose files stay',
    alias: '-K',
    func: () => ({ excluded: true })
  },
  compact: {
    description:
      'With db, remove the change log entries of filled-in fields (es_*, sp_*, mx_*, key, bpm, ...) older than history.changeDays, and shrink the file',
    alias: '-cp',
    func: () => ({ compact: true })
  },
  readmit: {
    description:
      'With db, let an excluded song back into the library: the file given, or picked with fzf from a directory',
    alias: '-G',
    func: () => ({ readmit: true })
  },
  'prune-trash': {
    description:
      'With db, remove the trash folders of runs the history no longer holds (undo cannot restore them)',
    alias: '-pt',
    func: () => ({ pruneTrash: true })
  },
  clean: {
    description:
      'With youtube, remove what failed and skipped downloads left in the download folder (with --dry-run, list it)',
    alias: '-cn',
    func: () => ({ clean: true })
  },
  videos: {
    description:
      "With youtube, find the music video or live performance of the library's songs (those matching the terms) and write its url to video_url",
    alias: '-vd',
    func: () => ({ videos: true })
  },
  limit: {
    description:
      'How many at most: songs to list, look up or analyse (smart, analyze, youtube, musixmatch, charts, recommend, discography)',
    alias: '-M',
    value: 'N',
    examples: ['--limit 20', '-M 5'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { limit: optionList[i + 1] };
    }
  },
  kind: {
    description:
      'artists add: what the pictures are, portrait or background (default: by their shape)',
    alias: '-kd',
    value: 'kind',
    examples: ['--kind=background'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { kind: optionList[i + 1] };
    }
  },
  ep: {
    description: 'discography: EPs too',
    alias: '-ep',
    func: () => ({ ep: true })
  },
  suggest: {
    description:
      'discography: the artists with the most singles in the library, to look through their albums (with --fzf, pick some)',
    alias: '-sg',
    func: () => ({ suggest: true })
  },
  live: {
    description: 'discography: live albums too',
    alias: '-lv',
    func: () => ({ live: true })
  },
  features: {
    description:
      'With sync, write audio features from ReccoBeats (tempo, key, energy, ...) to the songs with a Spotify id and none yet (--refresh: all)',
    alias: '-B',
    func: () => ({ features: true })
  },
  restore: {
    description:
      'With db, list the database backups, or replace the library database with the one named (the current one is saved first)',
    alias: '-D',
    func: () => ({ restore: true })
  },
  'put-back': {
    description:
      "With history, write the value a change replaced back to the song (the change's id)",
    alias: '-pb',
    value: 'id',
    examples: ['--put-back 225748'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { putBack: optionList[i + 1] };
    }
  },
  since: {
    description:
      'With history, the changes across the library in this period, with report the period it covers: 12h, 7d, 2w, 3m (months), or since a date (2026-12-01)',
    alias: '-si',
    value: 'period',
    examples: ['--since 7d', '--since=2026-12-01'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { since: optionList[i + 1] };
    }
  },
  field: {
    description: 'With history --since, only changes of these comma-separated fields',
    alias: '-fd',
    value: 'fields',
    examples: ['--field rating', '--field mood,context'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { field: optionList[i + 1].split(',') };
    }
  },
  export: {
    description:
      'Link the songs Spotify has no track for into sync.uploadDirectory: files/ for the phone, stage/ with the next playlist to drag them into in the desktop app',
    alias: '-e',
    func: () => ({ export: true })
  },
  yes: {
    description:
      'Answer yes to the question: sync --import (musicman ui runs it, without a terminal), sync --push and --pull, sync --features, db --restore, analyze, check --fix, charts --spotify; with playlist, write it empty when nothing matched',
    alias: '-Q',
    func: () => ({ yes: true })
  },
  'keep-local': {
    description:
      'With --pull, keep the library as it is for the songs whose path contains PATH (several separated by |): the next push undoes their changes on Spotify instead of listing them to decide',
    alias: '-kl',
    value: 'path',
    examples: ['--keep-local="Purity Ring - Bodyache|Goldfrapp - Ooh La La"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { keepLocal: optionList[i + 1] };
    }
  },
  confirm: {
    description:
      'With --export, record the songs staged for Liked Songs as added once dragged in; only needed without sync.likedPlaylistId, which lists them',
    alias: '-y',
    func: () => ({ confirm: true })
  },
  import: {
    description:
      'Tag the downloads of the sync --pull manifest with their Spotify fields and playlist tags, then import them with beets',
    alias: '-I',
    func: () => ({ import: true })
  },
  force: {
    description:
      'With sync --backup, also update backup files held back because their copy has frames the library copy lacks; with undo, also restore files changed since the run; with db --update, also remove the songs that are gone when they are most of the library',
    alias: '-O',
    func: () => ({ force: true })
  },
  list: {
    description:
      'With undo, list the recent runs whose changes can be undone; with smart, the smart playlists',
    alias: '-l',
    func: () => ({ list: true })
  },
  prune: {
    description:
      'With --push, also remove tracks whose tags changed locally so they no longer belong (never changes made on Spotify)',
    alias: '-X',
    func: () => ({ prune: true })
  },
  login: {
    description: 'Log in to Spotify for playlist sync',
    alias: '-L',
    func: () => ({ login: true })
  },
  hosts: {
    description:
      'With sync, push the changes made here to the bucket the other computers read (hostSync, docs/10-host-sync.md)',
    alias: '-ho',
    func: () => ({ hosts: true })
  },
  status: {
    description: 'With sync --hosts, show where this computer and each host in the bucket are',
    alias: '-st',
    func: () => ({ status: true })
  },
  init: {
    description:
      'With sync --hosts, start this computer: its changes so far stay here, the next push sends what comes after',
    alias: '-in',
    func: () => ({ init: true })
  },
  backup: {
    description:
      'db: back up the library database now; sync: mirror the library files to backup.directory after confirming',
    alias: '-b',
    func: () => ({ backup: true })
  },
  update: {
    description: 'Update the database from the mpd base directory or the target directory',
    alias: '-u',
    func: () => ({ update: true })
  },
  only: {
    description: 'check: run only these comma-separated checks',
    alias: '-c',
    value: 'checks',
    examples: ['--only=names,multi', '-c duplicates'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { only: optionList[i + 1] };
    }
  },
  order: {
    description: 'smart save: the order of the songs',
    alias: '-or',
    value: 'order',
    examples: ['--order=added', '--order=-rating'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { order: optionList[i + 1] };
    }
  },
  playlist: {
    description: 'recommend: songs like those of a Spotify playlist',
    alias: '-pl',
    value: 'playlist',
    examples: ['--playlist "Dubstep"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { playlist: optionList[i + 1] };
    }
  },
  smart: {
    description: 'recommend: songs like those of a smart playlist',
    alias: '-sm',
    value: 'preset',
    examples: ['--smart blue'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { smart: optionList[i + 1] };
    }
  },
  genre: {
    description: "recommend: songs of a genre, from Spotify's The Sound of playlists",
    alias: '-ge',
    value: 'genre',
    examples: ['--genre "trip hop"'],
    func: (used, optionList, i) => {
      used.push(optionList[i + 1]);
      return { genre: optionList[i + 1] };
    }
  },
  queue: {
    description: 'recommend: the songs next in the Spotify queue',
    alias: '-qu',
    func: () => ({ queue: true })
  },
  'new-artists': {
    description: 'recommend: only artists the library does not have',
    alias: '-na',
    func: () => ({ newArtists: true })
  },
  forget: {
    description:
      'With sync --hosts, drop the changes from other hosts given up after waiting (with --all, every waiting one)',
    alias: '-fg',
    func: () => ({ forget: true })
  },
  all: {
    description:
      'sort: list every waiting song instead of the first 10; sync --hosts --forget: drop every waiting change',
    alias: '-A',
    func: () => ({ all: true })
  }
};
