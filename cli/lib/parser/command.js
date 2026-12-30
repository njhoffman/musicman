const _ = require('lodash');

const commands = require('../commands/index.js');
const parseSwitches = require('./options/switches.js');

/**
 * args with the command word first when switches come before it (musicman -o json sync is musicman sync
 * -o json): the command is the first word that is neither a switch nor a switch's value. args as they are
 * when that word is no command, or the switches cannot be read (the parser reports those).
 */
const commandFirst = args => {
  if (!/^-/.test(args[0] || '')) {
    return args;
  }
  try {
    const [word] = parseSwitches(args).remaining;
    if (!_.find(commands, { name: word })) {
      return args;
    }
    // the place of that word, not of the same text given as a switch's value before it
    const at = _.findIndex(
      args,
      (arg, i) => arg === word && parseSwitches(args.slice(0, i + 1)).remaining[0] === word
    );
    return at > 0 ? [word, ...args.slice(0, at), ...args.slice(at + 1)] : args;
  } catch {
    return args;
  }
};

const getCommand = (args, currentSong) => {
  const firstArg = (args[0] || '').trim();
  const viewCommand = _.find(commands, { name: 'view' });
  const editCommand = _.find(commands, { name: 'edit' });

  // a number alone (switches aside) rates the song playing; with other words it filters ratings,
  // unless an assignment among them makes it an edit
  if (/^\d+(?:\.\d+)?$/.test(firstArg) && _.every(args.slice(1), arg => /^-/.test(arg))) {
    return currentSong ? editCommand : viewCommand;
  }

  let matchedCommand = _.find(commands, { name: firstArg });
  if (!matchedCommand) {
    _.some(args, arg => {
      if (/^\w+=.*/.test(arg)) {
        // if any argument has assignment operator (=), it is an editing command
        matchedCommand = editCommand;
      }
      return matchedCommand;
    });
  }

  // try to match command, otherwise assume view command
  return matchedCommand || viewCommand;
};

module.exports = getCommand;
module.exports.commandFirst = commandFirst;
