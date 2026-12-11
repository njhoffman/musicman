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
    switches: ['shuffle', 'straight', 'repeat', 'stay', 'return', 'main', 'files', 'fzf'],
    completes: ['filters']
  }),
  add: shortcut('add', {
    switches: ['shuffle', 'to', 'files', 'fzf'],
    completes: ['filters']
  }),
  back: shortcut('back', {
    terms: false,
    switches: ['peek', 'path', 'format']
  })
};
