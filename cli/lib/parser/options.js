const parseSwitches = require('./options/switches.js');
const parseFilters = require('./options/filters.js');
const parseAssignments = require('./options/assignments.js');

const getOptions = (optionList, config, commandName) => {
  const { switches, names, unknown, remaining } = parseSwitches(optionList);
  const filters = parseFilters(remaining, config, commandName);
  const assignments = parseAssignments(remaining, config, commandName);

  // non-switch arguments, for commands that parse their own terms (search)
  return {
    options: { switches, filters, assignments, terms: remaining },
    given: { names, unknown }
  };
};

module.exports = getOptions;
