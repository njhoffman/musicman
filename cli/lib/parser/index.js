const path = require('path');
const getCommand = require('./command.js');
const getTarget = require('./target.js');
const getOptions = require('./options.js');

// command line parser for assigning
//   command:  which command to execute
//   target:   what file/directory is the target of the command
//   options:  includes switches, field filters and assignments
const _ = require('lodash');
const commands = require('../commands/index.js');
const { filterProblems } = require('musicman-common/config/validator.js');
const { checkExists } = require('../utils/files.js');
const parseSwitches = require('./options/switches.js');

/**
 * Error for a first argument that is a plain word but not a command, a path, a filter, or a rating, which
 * would otherwise run view on the whole library. Suggests the commands that have a switch by that name.
 */
const unknownCommand = word => {
  const withSwitch = _.filter(commands, ({ switches = [] }) => switches.includes(word));
  const suggestion =
    withSwitch.length > 0
      ? `did you mean ${withSwitch.map(({ name }) => `musicman ${name} --${word}`).join(' or ')}?`
      : `commands are ${_.map(commands, 'name').join(', ')}`;
  return new Error(`Unknown command '${word}', ${suggestion} (musicman --help)`);
};

/**
 * Refuses filters and assignments with a field that is not a library tag (or rating): parseFilters and
 * parseAssignments ignore them, so a typo like contxt:Study would list (or change) every song, and
 * contxt=Study would write nothing. Commands that read their own terms (search
 * and player, where such a term is free text) are left alone, and so are URLs and spotify: URIs.
 */
const checkFilterFields = (terms, config, command) => {
  if (command.ownTerms) {
    return;
  }
  const filterLike = _.filter(
    terms,
    term => /^~?[\w-]+:/.test(term) && !/^[a-z]+:\/\//i.test(term) && !/^spotify:/.test(term)
  );
  const fieldNames = new Set(_.map(_.get(config, 'library.tags'), 'name'));
  const fieldList = `fields are rating, ${_.sortBy([...fieldNames]).join(', ')}`;
  const [problem] = filterProblems(filterLike, fieldNames);
  if (problem) {
    throw new Error(`Filter ${problem}: ${fieldList}`);
  }
  // field=value assignments (edit): parseAssignments skips unknown fields, so a typo writes nothing
  const unknownAssignment = _.find(terms, term => {
    const match = /^(\w[\w-]*)=/.exec(term);
    return match && match[1] !== 'rating' && !fieldNames.has(match[1]);
  });
  if (unknownAssignment) {
    const field = unknownAssignment.split('=')[0];
    throw new Error(`Assignment unknown field '${field}' in '${unknownAssignment}': ${fieldList}`);
  }
};

/**
 * Refuses switches the command does not have, which it would ignore: a --dry-run it does not know, or a
 * mistyped one, would change files.
 */
const checkSwitches = ({ names, unknown }, command) => {
  const own = command.switches || [];
  const refused = [
    ..._.map(_.difference(names, own), name => `--${name}`),
    ..._.map(unknown, word => word.replace(/=.*$/, ''))
  ][0];
  if (!refused) {
    return;
  }
  const known = own.includes(refused.slice(2));
  const hint = known
    ? 'which takes no value'
    : own.length > 0
      ? `its switches are ${_.map(own, name => `--${name}`).join(' ')}`
      : 'it has no switches';
  throw new Error(
    `musicman ${command.name} does not take '${known ? `${refused}=` : refused}', ${hint}`
  );
};

const parser = ({ args, currentSong, config }) => {
  const { baseDirectory } = config.mpd;
  const command = getCommand(args, currentSong);
  const [first] = args;
  if (
    command.name === 'view' &&
    first &&
    first !== 'view' &&
    /^[A-Za-z][\w-]*$/.test(first) &&
    !checkExists(first)
  ) {
    throw unknownCommand(first);
  }
  // a switch's value (-w name) is no target, though a file may be called that
  const { remaining } = parseSwitches(args);
  const target = getTarget({ args: remaining, currentSong, baseDirectory, command });

  // drop the command word and the target argument (given relative or absolute) from the options
  const rest = remaining.filter(
    (arg, i) => !(i === 0 && arg === command.name) && path.resolve(arg) !== target
  );
  // whether an argument named the target, or it is the command's default (or the playing song)
  const targetGiven = rest.length < remaining.length - (remaining[0] === command.name ? 1 : 0);
  const { options: parsed, given } = getOptions(args, rest, config, command.name);
  checkSwitches(given, command);
  const options = { ...parsed, targetGiven };
  checkFilterFields(options.terms, config, command);
  // commands that take only switches reject other words, e.g. sync push for sync --push
  const takesTerms =
    typeof command.terms === 'function' ? command.terms(options.switches || {}) : command.terms;
  if (takesTerms === false && options.terms.length > 0) {
    const [word] = options.terms;
    const name = word.replace(/^-+/, '');
    const hint = (command.switches || []).includes(name)
      ? `did you mean --${name}?`
      : `it takes only switches: ${_.map(command.switches, s => `--${s}`).join(' ')}`;
    throw new Error(`musicman ${command.name} does not take '${word}', ${hint}`);
  }
  return { target, command, options };
};

module.exports = parser;
