const parseSwitches = require('./options/switches.js');
const parseFilters = require('./options/filters.js');
const parseAssignments = require('./options/assignments.js');

// the options of the command line args: its switches, and what the words (args without the switches,
// the command and its target) say
const getOptions = (args, words, config, commandName) => {
  const { switches, names, unknown, typed } = parseSwitches(args);
  const filters = parseFilters(words, config, commandName);
  const assignments = parseAssignments(words, config, commandName);

  // the words too, for commands that parse their own terms (search)
  return {
    options: { switches, filters, assignments, terms: words },
    given: { names, unknown, typed }
  };
};

module.exports = getOptions;
