const _ = require('lodash');

const { completionModel } = require('./model.js');
const { renderZsh } = require('./zsh.js');
const { renderBash } = require('./bash.js');
const { withHelp } = require('../commands/describe.js');

const renderers = { zsh: renderZsh, bash: renderBash };
const shells = _.keys(renderers);

// handled before the config loads like --help, listed with the commands in help
// its help is in commands/helpText.js
const completionCommand = withHelp({ name: 'completion' });

/**
 * The completion script when args are musicman completion <shell>, otherwise null. library() gives what
 * the script completes from, { tags (library.tags), db, runsDirectory, ratingMax }, and is only called
 * when a script is generated. Throws for a missing or unknown shell.
 */
const completionOutput = (args, { version, library }) => {
  if (args[0] !== completionCommand.name) {
    return null;
  }
  const render = renderers[args[1]];
  if (!render) {
    throw new Error(`musicman completion takes a shell: ${shells.join(', ')}`);
  }
  return render(completionModel({ ...library(), shells, completionCommand }), { version });
};

module.exports = { completionCommand, completionOutput, shells };
