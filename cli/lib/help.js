const _ = require('lodash');
const { Chalk } = require('chalk');

const commands = require('./commands/index.js');
const { program, switchText } = require('./commands/describe.js');
const switchMap = require('./parser/options/switchMap.js');
const globalSwitches = require('./parser/options/globalSwitches.js');
const { manpageCommand } = require('./manpage.js');
const { completionCommand } = require('./completion/index.js');
const { askedFor, colorLevel, helpWidth, wantsHelp } = require('./helpCache.js');

/**
 * --help in the layout of help-format v1: line 1 NAME [SUB] - summary, then Usage, Description, Commands,
 * Arguments, Switches, Examples and See also, each heading at column 0 and its body indented 2. The text is
 * the same with and without color; it wraps to the width of an fzf preview, the terminal, or 80.
 */

// a label column wider than this puts its description on the next line
const maxLabelWidth = 28;

const allCommands = () => [...commands, completionCommand, manpageCommand];

const painters = level => {
  const chalk = new Chalk({ level });
  const accent = text => chalk.hex('#55BBDD')(text);
  const dim = text => chalk.dim(text);
  return {
    heading: text => chalk.bold(text),
    accent,
    dim,
    // UPPERCASE placeholders (NAME, FILTER, RUN_ID) dim, the rest of the label in the accent color
    label: text =>
      text
        .split(/((?<!-)\b[A-Z][A-Z0-9_]*\b(?: \.\.\.)?)/)
        .map((part, i) => (i % 2 ? dim(part) : accent(part)))
        .join(''),
    /**
     * The wrapped lines of a description, its closing parenthesis (allowed values, the default) dim,
     * also where it wraps.
     */
    lines: lines => {
      const match = lines.join(' ').match(/\([^()]*\)$/);
      if (!match) {
        return lines;
      }
      let offset = 0;
      return _.map(lines, line => {
        const from = Math.max(match.index - offset, 0);
        offset += line.length + 1;
        return from >= line.length ? line : `${line.slice(0, from)}${dim(line.slice(from))}`;
      });
    }
  };
};

// lines of at most width characters; a word longer than a line stays whole on its own
const wrapText = (text, width) => {
  if (text.length <= width) {
    return [text];
  }
  const lines = [];
  let line = '';
  _.each(_.compact(text.split(/\s+/)), word => {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  });
  return [...lines, line];
};

const section = (title, lines, paint) => [paint.heading(`${title}:`), ...lines];

// paragraphs at indent 2
const paragraph = (text, width, paint = _.identity) =>
  _.map(wrapText(text, width - 2), line => `  ${paint(line)}`);

/**
 * A two-column table at indent 2: labels padded to one width, descriptions in one column, wrapped in it.
 * A label wider than maxLabelWidth has its description start on the next line, in the column.
 */
const table = (rows, width, paint) => {
  const fitting = _.filter(rows, ([label]) => label.length <= maxLabelWidth);
  const labelWidth = _.max(_.map(fitting.length ? fitting : rows, ([label]) => label.length)) || 0;
  const column = Math.min(labelWidth, maxLabelWidth) + 4;
  const textWidth = Math.max(width - column, 20);
  return _.flatMap(rows, ([label, text]) => {
    const lines = paint.lines(wrapText(text, textWidth));
    const head = `  ${paint.label(label)}`;
    if (label.length > column - 4) {
      return [head, ..._.map(lines, line => `${' '.repeat(column)}${line}`)];
    }
    return _.map(lines, (line, i) =>
      i === 0
        ? `${head}${' '.repeat(column - 2 - label.length)}${line}`
        : `${' '.repeat(column)}${line}`
    );
  });
};

// a switch as the help writes it: short form first, a value as --name=VALUE
const switchLabel = name => {
  const { alias, value } = switchMap[name] || globalSwitches[name];
  const placeholder = value ? `=${_.toUpper(value).replace(/\s+/g, '_')}` : '';
  return `${alias}, --${name}${placeholder}`;
};

const switchRows = (names, command = null) =>
  _.map(names, name => [switchLabel(name), switchText(name, command)]);

const examples = (rows, width, paint) =>
  _.flatMap(rows, ([line, text]) => [
    `  ${paint.accent(line)}`,
    ..._.map(wrapText(text, width - 6), part => `      ${part}`)
  ]);

const joinSections = sections => _.map(_.compact(sections), lines => lines.join('\n')).join('\n\n');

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
    [`Run ${program.name} COMMAND --help for details.`]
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
  const command = _.find(allCommands(), { name });
  if (!command) {
    throw new Error(`Unknown command '${name}' (${program.name} --help lists them)`);
  }
  return commandHelp(command, { width, paint });
};

module.exports = { colorLevel, helpOutput, helpWidth, wantsHelp };
