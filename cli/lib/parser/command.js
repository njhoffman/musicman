const _ = require('lodash');

const commands = require('../commands/index.js');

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
