const { reportErrors } = require('./common.js');
const playerCommand = require('./player.js');

const defaultTarget = baseDirectory => baseDirectory;

// musicman <action>: musicman player <action>, without the player word
const shortcut = (action, command) => {
  const run = ({ options = {}, ...rest }, player = playerCommand.run) =>
    player({ ...rest, options: { ...options, terms: [action, ...(options.terms || [])] } });
  return {
    name: action,
    ownTerms: true,
    ...command,
    func: reportErrors(args => run(args)),
    run,
    defaultTarget,
    targetArgs: false
  };
};

// play, add and back: the player command's actions for search results, on their own
module.exports = {
  play: shortcut('play', {
    description:
      'Play search results as a temporary playlist in MPD, then go back to what played before',
    usage:
      'musicman play [field:value | text ...] [--shuffle | --straight] [--repeat=MODE] [--stay | --main] [--fzf]',
    switches: ['shuffle', 'straight', 'repeat', 'stay', 'return', 'main', 'files', 'fzf'],
    switchHelp: {
      fzf: 'Pick the songs to play with fzf (Tab marks several; the whole library without terms)',
      files: 'Play the files on stdin (paths under the MPD music directory)',
      straight: 'Play the songs in the order found (player.search.order: shuffle)',
      repeat: 'Repeat the songs (off, playlist, or track) until going back',
      stay: 'Do not go back by itself when the songs end',
      return: 'Go back to what played before when the songs end (default)',
      main: 'Play the songs as a new main list: back forgets what played before',
      shuffle: 'Play the songs in random order, each once'
    },
    completes: ['filters']
  }),
  add: shortcut('add', {
    description: 'Add search results after the song playing, or to a Spotify playlist (--to)',
    usage: 'musicman add [field:value | text ...] [--shuffle] [--to=PLAYLIST] [--fzf]',
    switches: ['shuffle', 'to', 'files', 'fzf'],
    switchHelp: {
      fzf: 'Pick the songs to add with fzf (Tab marks several; the whole library without terms)',
      files: 'Add the files on stdin (paths under the MPD music directory)',
      to: 'The Spotify playlist to add the songs to (name or URL)',
      shuffle: 'Add the songs in random order'
    },
    completes: ['filters']
  }),
  back: shortcut('back', {
    description: 'Go back to what played before the search results (musicman play)',
    usage: 'musicman back [--peek [--path | --format json]]',
    terms: false,
    switches: ['peek', 'path', 'format'],
    switchHelp: {
      peek: 'Print the back point (player, artist, title, saved at) without going back',
      path: 'With --peek, print the file other programs read the back point from',
      format: 'With --peek: json'
    }
  })
};
