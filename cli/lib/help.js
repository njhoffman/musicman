const _ = require('lodash');

const commands = require('./commands/index.js');
const { program, switchText, wordDescriptions } = require('./commands/describe.js');
const { pages: subPages } = require('./commands/subHelp.js');
const switchMap = require('./parser/options/switchMap.js');
const globalSwitches = require('./parser/options/globalSwitches.js');
const { manpageCommand } = require('./manpage.js');
const { completionCommand } = require('./completion/index.js');
const { fieldEntry, sources } = require('./fields/catalog.js');
const { askedFor, colorLevel, helpWidth, wantsHelp } = require('./helpCache.js');
const {
  examples,
  joinSections,
  painters,
  paragraph,
  section,
  shellArg,
  table
} = require('./helpLayout.js');

/**
 * --help in the layout of help-format v1: line 1 NAME [SUB] - summary, then Usage, Description, Commands,
 * Arguments, Switches, Examples and See also, each heading at column 0 and its body indented 2. The text is
 * the same with and without color; it wraps to the width of an fzf preview, the terminal, or 80.
 */

const allCommands = () => [...commands, completionCommand, manpageCommand];

// a switch as the help writes it: short form first, a value as --name=VALUE
const switchLabel = name => {
  const { alias, value } = switchMap[name] || globalSwitches[name];
  const placeholder = value ? `=${_.toUpper(value).replace(/\s+/g, '_')}` : '';
  return `${alias}, --${name}${placeholder}`;
};

const switchRows = (names, command = null) =>
  _.map(names, name => [switchLabel(name), switchText(name, command)]);

/** One command's help. */
const commandHelp = (command, { width, paint }) => {
  const name = `${program.name} ${command.name}`;
  return joinSections([
    [`${paint.heading(name)} - ${command.description}`],
    section(
      'Usage',
      _.map(command.usage, line => `  ${line}`),
      paint
    ),
    command.details ? section('Description', paragraph(command.details, width), paint) : null,
    _.size(command.commands)
      ? section('Commands', table(_.toPairs(command.commands), width, paint), paint)
      : null,
    _.size(command.args) ? section('Arguments', table(command.args, width, paint), paint) : null,
    section(
      'Switches',
      [
        ...table(switchRows(command.switches || [], command), width, paint),
        `  Global switches: ${program.name} --help`
      ],
      paint
    ),
    _.size(command.examples)
      ? section('Examples', examples(command.examples, width, paint), paint)
      : null,
    _.size(command.seeAlso)
      ? section('See also', paragraph(command.seeAlso.join(', '), width), paint)
      : null
  ]);
};

/**
 * The page of a word a command takes first (player seek, shuffle liked: commands/subHelp.js), line 1
 * the summary the command gives the word; null when the word has none.
 */
const wordHelp = (command, word, { width, paint }) => {
  const page = subPages[`${command.name} ${word}`];
  const summary = wordDescriptions(command)[word];
  if (!page || !summary) {
    return null;
  }
  const name = `${program.name} ${command.name} ${word}`;
  return joinSections([
    [`${paint.heading(name)} - ${summary}`],
    section(
      'Usage',
      _.map(page.usage, line => `  ${line}`),
      paint
    ),
    page.details ? section('Description', paragraph(page.details, width), paint) : null,
    _.size(page.args) ? section('Arguments', table(page.args, width, paint), paint) : null,
    section(
      'Switches',
      [
        ...table(switchRows(page.switches || [], command), width, paint),
        `  Global switches: ${program.name} --help`
      ],
      paint
    ),
    section('Examples', examples(page.examples, width, paint), paint),
    section(
      'See also',
      paragraph((page.seeAlso || [`${program.name} ${command.name}`]).join(', '), width),
      paint
    )
  ]);
};

/**
 * The usage lines and examples of a field (fields/catalog.js): its filter forms, its assignment forms
 * (field=+A,-B for multi value fields), and examples with its example values.
 */
const fieldForms = entry => {
  const { name } = entry;
  const [first, second = first] = entry.values;
  const run = (...args) => [program.name, ...args.map(shellArg)].join(' ');
  if (entry.range) {
    return {
      usage: [
        `${program.name} [COMMAND] ${name}:MIN`,
        `${program.name} [COMMAND] ${name}:MIN-MAX`,
        `${program.name} edit [TARGET] ${name}=VALUE`,
        `${program.name} RATING`
      ],
      examples: [
        [run(`${name}:${first}`), `The songs rated ${first} or higher`],
        [run(`${name}:3-4`), 'The songs rated 3 to 4'],
        [run('edit', `${name}=${second}`), `Rate the song playing ${second}`],
        [run(first), 'The same: a bare number rates the song playing in MPD']
      ]
    };
  }
  const usage = [
    `${program.name} [COMMAND] ${name}:VALUE`,
    `${program.name} [COMMAND] ~${name}:VALUE`,
    `${program.name} edit [TARGET] ${name}=VALUE`,
    ...(entry.multi ? [`${program.name} edit [TARGET] ${name}=+A,-B`] : [])
  ];
  const examples = [
    [run(`${name}:${first}`), `The songs whose ${name} holds ${first}`],
    [run('search', `~${name}:${first}`), `Every song but those whose ${name} holds ${first}`],
    ...(entry.multi
      ? [
          [run('edit', `${name}=+${first}`), `Add ${first} to the ${name} of the song playing`],
          [
            run('edit', `${name}=-${second}`),
            `Take ${second} out of the ${name} of the song playing`
          ]
        ]
      : [[run('edit', `${name}=${first}`), `Set the ${name} of the song playing to ${first}`]]),
    [run(`${name}:`), `The songs with no ${name}`]
  ];
  return { usage, examples: _.take(examples, 5) };
};

/** The help page of a field: its summary, its filter and assignment forms, what it holds and from where. */
const fieldHelp = (entry, { width, paint }) => {
  const { usage, examples: rows } = fieldForms(entry);
  const values = entry.multi
    ? 'Multi value: a song holds several values; =a,b sets them all, =+a,-b adds and removes values.'
    : 'One value per song.';
  return joinSections([
    [`${paint.heading(`${program.name} ${entry.name}`)} - ${entry.summary}`],
    section(
      'Usage',
      _.map(usage, line => `  ${line}`),
      paint
    ),
    section(
      'Description',
      paragraph(`${entry.holds} ${values} Its values come from ${sources[entry.source]}.`, width),
      paint
    ),
    section('Examples', examples(rows, width, paint), paint),
    section(
      'See also',
      paragraph(
        `${program.name} edit, ${program.name} search, ${program.name} --help (Filters)`,
        width
      ),
      paint
    )
  ]);
};

/** The top-level help: the commands by their summaries, the filters, the global switches. */
const generalHelp = ({ width, paint }) =>
  joinSections([
    [`${paint.heading(program.name)} - ${program.summary}`],
    section(
      'Usage',
      _.map(program.usage, line => `  ${line}`),
      paint
    ),
    section(
      'Commands',
      table(
        _.map(allCommands(), ({ name, description }) => [name, description]),
        width,
        paint
      ),
      paint
    ),
    section('Filters', table(program.filters, width, paint), paint),
    section('Switches', table(switchRows(_.keys(globalSwitches)), width, paint), paint),
    section('Examples', examples(program.examples, width, paint), paint),
    [`Run ${program.name} COMMAND [WORD] --help, or ${program.name} help FIELD, for details.`]
  ]);

/**
 * Help or version text when args ask for it, otherwise null: CMD --help, CMD -h and help CMD give the
 * command's help, --help alone or help alone the top-level one. An unknown command throws. env and
 * columns (the terminal's) give the width and the color, isTTY too.
 */
const helpOutput = (args, version, { env = process.env, columns = null, isTTY } = {}) => {
  if (_.some(args, arg => ['--version', '-V'].includes(arg))) {
    return version;
  }
  if (!wantsHelp(args)) {
    return null;
  }
  const width = helpWidth({ env, columns });
  const paint = painters(colorLevel({ env, ...(_.isUndefined(isTTY) ? {} : { isTTY }) }));
  const name = askedFor(args);
  if (name === undefined) {
    return generalHelp({ width, paint });
  }
  // CMD WORD: the word's page, else the command's help (musicman search radiohead --help)
  const [commandName, word] = name.split(' ');
  const command = _.find(allCommands(), { name: commandName });
  // a command whose first word is always one of its own (player, artists): another is a mistake
  if (command && word && command.wordsOnly && !wordDescriptions(command)[word]) {
    throw new Error(
      `Unknown ${commandName} command '${word}' (${program.name} ${commandName} --help lists them)`
    );
  }
  if (command) {
    return (
      (word && wordHelp(command, word, { width, paint })) || commandHelp(command, { width, paint })
    );
  }
  // a field: musicman help context
  const entry = fieldEntry(name);
  if (entry) {
    return fieldHelp(entry, { width, paint });
  }
  throw new Error(`Unknown command or field '${name}' (${program.name} --help lists the commands)`);
};

module.exports = { colorLevel, helpOutput, helpWidth, wantsHelp };
