const _ = require('lodash');

const commands = require('./commands/index.js');
const switchMap = require('./parser/options/switchMap.js');
const globalSwitches = require('./parser/options/globalSwitches.js');
const { completionCommand } = require('./completion/index.js');
const { program, switchText, withHelp } = require('./commands/describe.js');

/** The manpage, musicman(1), from the commands and switches: musicman manpage prints it, and every build has it. */

// its help is in commands/helpText.js
const manpageCommand = withHelp({ name: 'manpage' });

// text as roff shows it: backslashes, hyphens that can be copied, and no line read as a request
const escaped = text =>
  _.map(`${text}`.replace(/\\/g, '\\e').replace(/-/g, '\\-').split('\n'), line =>
    /^[.']/.test(line) ? `\\&${line}` : line
  ).join('\n');

const bold = text => `\\fB${escaped(text)}\\fR`;
const italic = text => `\\fI${escaped(text)}\\fR`;

const section = (title, ...lines) => [`.SH ${title}`, ...lines];
const item = (label, text) => ['.TP', label, escaped(text)];
// lines shown as they are
const verbatim = text => ['.nf', escaped(text), '.fi'];

// a switch as --help writes it: short form first, a value as --name=VALUE
const switchItem = (name, command = null) => {
  const { alias, value } = switchMap[name] || globalSwitches[name];
  const placeholder = value ? _.toUpper(value).replace(/\s+/g, '_') : '';
  const label = value
    ? `${bold(alias)} ${italic(placeholder)}, ${bold(`--${name}`)}=${italic(placeholder)}`
    : `${bold(alias)}, ${bold(`--${name}`)}`;
  return item(label, switchText(name, command));
};

// a command's part of COMMANDS: what --help shows of it, in roff
const commandSection = command => [
  `.SS ${escaped(command.name)}`,
  escaped(`${command.description}.`),
  '.PP',
  ...verbatim(command.usage.join('\n')),
  ...(command.details ? ['.PP', escaped(command.details)] : []),
  ..._.flatMap(_.toPairs(command.commands), ([word, text]) => item(bold(word), text)),
  ..._.flatMap(command.args, ([label, text]) => item(italic(label), text)),
  ..._.flatMap(command.switches || [], name => switchItem(name, command)),
  ...(_.size(command.examples)
    ? ['.PP', 'Examples:', ..._.flatMap(command.examples, ([line, text]) => item(bold(line), text))]
    : [])
];

const renderManpage = ({ version }) =>
  `${[
    `.TH MUSICMAN 1 "" "musicman ${escaped(version)}" "User Commands"`,
    ...section('NAME', `musicman \\- ${escaped(program.summary)}`),
    ...section(
      'SYNOPSIS',
      ..._.flatMap([...program.usage, 'musicman COMMAND --help'], (line, i) =>
        i ? ['.br', escaped(line)] : [escaped(line)]
      )
    ),
    ...section(
      'DESCRIPTION',
      escaped(
        'musicman reads and writes the ID3 tags of an mp3 library, keeps a database of it, plays it in MPD and Spotify, and syncs it with Spotify.'
      ),
      '.PP',
      escaped(
        'Without arguments it shows the song playing, or the whole library when none does; without a command it views the files given, or edits them when a value is assigned.'
      )
    ),
    ...section(
      'FILTERS AND ASSIGNMENTS',
      ..._.flatMap(program.filters, ([name, text]) => item(bold(name), `${text}.`))
    ),
    ...section(
      'COMMANDS',
      ..._.flatMap([...commands, completionCommand, manpageCommand], commandSection)
    ),
    ...section(
      'SWITCHES',
      escaped('Every switch; the commands above list those they take.'),
      ..._.flatMap([..._.keys(switchMap), ..._.keys(globalSwitches)], name => switchItem(name))
    ),
    ...section(
      'EXIT STATUS',
      escaped(
        '0 when all went well, 1 after an error, and when musicman check finds something; 2 when the help asked for does not exist (an unknown command, field or topic).'
      )
    ),
    ...section(
      'FILES',
      ..._.flatMap(program.files, ([name, text]) => item(italic(name), `${text}.`))
    ),
    ...section(
      'SEE ALSO',
      `${bold('mpd')}(1), ${bold('beet')}(1), ${bold('yt-dlp')}(1), ${bold('fzf')}(1)`
    )
  ].join('\n')}\n`;

/** The manpage when args ask for it, otherwise null. */
const manpageOutput = (args, { version }) =>
  args[0] === manpageCommand.name ? renderManpage({ version }) : null;

module.exports = { manpageCommand, manpageOutput, renderManpage };
