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
const switchMap = require('./options/switchMap.js');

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

// what a single dash word that is no switch may have meant: the long switch of that name (-dry-run), or
// the command's short switches it runs together (-rn), which are given one by one
const dashHint = (word, own) => {
  const name = word.slice(1);
  if (own.includes(name)) {
    return `did you mean --${name}?`;
  }
  const aliases = new Set(_.compact(_.map(own, name => _.get(switchMap, [name, 'alias']))));
  const letters = _.map(name.split(''), letter => `-${letter}`);
  return letters.length > 1 && _.every(letters, letter => aliases.has(letter))
    ? `short switches go one by one: ${letters.join(' ')}`
    : null;
};

/**
 * Refuses switches the command does not have, which it would ignore: a --dry-run it does not know, a
 * mistyped one, or a single dash word that is no short form (-dry-run, -rn), would change files.
 */
const checkSwitches = ({ names, unknown, typed = {} }, command) => {
  const own = command.switches || [];
  const ownHint =
    own.length > 0
      ? `its switches are ${_.map(own, name => `--${name}`).join(' ')}`
      : 'it has no switches';
  const notOwn = _.difference(names, own)[0];
  if (notOwn) {
    const form = typed[notOwn] || `--${notOwn}`;
    const shown = form === `--${notOwn}` ? `'${form}'` : `'${form}' (--${notOwn})`;
    throw new Error(`musicman ${command.name} does not take ${shown}, ${ownHint}`);
  }
  const [word] = unknown;
  if (!word) {
    return;
  }
  const refused = word.replace(/=.*$/, '');
  if (!/^--/.test(refused)) {
    throw new Error(
      `musicman ${command.name} does not take '${refused}', ${dashHint(refused, own) || ownHint}`
    );
  }
  const known = own.includes(refused.slice(2));
  throw new Error(
    `musicman ${command.name} does not take '${known ? `${refused}=` : refused}', ${
      known ? 'which takes no value' : ownHint
    }`
  );
};

// the commands whose words are a path, filters, assignments and ratings, and nothing else
const strictTerms = ['view', 'edit', 'playlist'];
const isTerm = term =>
  /^~?[\w-]+:/.test(term) || /^\w[\w-]*=/.test(term) || /^\d+(?:\.\d+)?$/.test(term);

/**
 * Refuses a word view, edit or playlist would drop: a path that does not exist (which would leave the
 * target the song playing, or the whole library), a second path, or a word that is no filter,
 * assignment or rating (the rest of an unquoted value: artist:Daft Punk). And an edit that assigns
 * nothing, which would rewrite every file it matches.
 */
const checkTerms = (options, command) => {
  if (!strictTerms.includes(command.name)) {
    return;
  }
  const stray = _.find(options.terms, term => !isTerm(term));
  if (stray !== undefined) {
    if (checkExists(stray)) {
      throw new Error(`musicman ${command.name} takes one path; '${stray}' is a second one`);
    }
    if (/\/|\.mp3$/i.test(stray) || /^[.~]/.test(stray)) {
      throw new Error(`No such file or folder: ${stray}`);
    }
    throw new Error(
      `musicman ${command.name} does not take '${stray}': it takes a path, field:value filters${
        command.name === 'edit' ? ', field=value assignments' : ''
      } and a rating (quote a value with spaces: artist:"Daft Punk")`
    );
  }
  if (command.name === 'edit' && _.isEmpty(options.assignments)) {
    throw new Error(
      'musicman edit needs field=value or a rating to write (field:value is a filter)'
    );
  }
};

const parser = ({ args: argsGiven, currentSong, config }) => {
  const args = getCommand.commandFirst(argsGiven);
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
  checkTerms(options, command);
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
