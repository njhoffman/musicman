const _ = require('lodash');

const commands = require('./commands/index.js');
const switchMap = require('./parser/options/switchMap.js');
const globalSwitches = require('./parser/options/globalSwitches.js');
const { completionCommand } = require('./completion/index.js');

/** The manpage, musicman(1), from the commands and switches: musicman manpage prints it, and every build has it. */

const manpageCommand = {
  name: 'manpage',
  description: 'Print the manpage: musicman manpage > ~/.local/share/man/man1/musicman.1',
  usage: 'musicman manpage'
};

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

const switchItem = (name, override) => {
  const { alias, value, description } = switchMap[name] || globalSwitches[name];
  const label = value
    ? `${bold(`--${name}`)}=${italic(value)}, ${bold(alias)} ${italic(value)}`
    : `${bold(`--${name}`)}, ${bold(alias)}`;
  return item(label, override || description);
};

const commandSection = ({
  name,
  description,
  usage,
  switches = [],
  switchHelp = {},
  wordHelp = {}
}) => [
  `.SS ${escaped(name)}`,
  escaped(`${description}.`),
  '.PP',
  ...verbatim(usage),
  ..._.flatMap(_.toPairs(wordHelp), ([word, text]) => item(bold(word), text)),
  ..._.flatMap(switches, switchName => switchItem(switchName, switchHelp[switchName]))
];

const filters = {
  'field:value': 'Only songs whose field contains the value; field: alone means empty.',
  '~field:value': 'Leave songs with the value out.',
  'field:a|b': 'Either value (quote the | in a shell); a,b both, for fields with several values.',
  'rating:4.5': 'Rated 4.5 or higher; rating:3-4 is a range, and a bare number filters ratings.',
  'field=value':
    'Assign a value (edit); field=a,b for fields with several values, +a,-b to add and remove.'
};

const files = {
  '~/.musicmanrc.yml': 'The configuration; what it leaves out has defaults.',
  '~/.config/musicman/smart.yml': 'The smart playlists.',
  '~/.config/musicman/lastfm.env':
    'The Last.fm keys (LASTFM_API_KEY, LASTFM_API_SECRET) and the session of musicman scrobble login.',
  '~/.config/musicman/spotify.env': 'The Spotify credentials of the musicman-notify service.',
  '~/.local/state/musicman/': 'The archived runs (logs) and the plays waiting for Last.fm.'
};

const renderManpage = ({ version }) =>
  `${[
    `.TH MUSICMAN 1 "" "musicman ${escaped(version)}" "User Commands"`,
    ...section('NAME', 'musicman \\- mp3 library manager for MPD, beets, and Spotify'),
    ...section(
      'SYNOPSIS',
      `${bold('musicman')} [${italic('command')}] [${italic('target')}] [${italic('field:value')} ...] [${italic('field=value')} ...] [${italic('switches')}]`,
      '.br',
      `${bold('musicman')} ${italic('command')} ${bold('--help')}`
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
      ..._.flatMap(filters, (text, name) => item(bold(name), text))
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
      escaped('0 when all went well, 1 after an error, and when musicman check finds something.')
    ),
    ...section('FILES', ..._.flatMap(files, (text, name) => item(italic(name), text))),
    ...section(
      'SEE ALSO',
      `${bold('mpd')}(1), ${bold('beet')}(1), ${bold('yt-dlp')}(1), ${bold('fzf')}(1)`
    )
  ].join('\n')}\n`;

/** The manpage when args ask for it, otherwise null. */
const manpageOutput = (args, { version }) =>
  args[0] === manpageCommand.name ? renderManpage({ version }) : null;

module.exports = { manpageCommand, manpageOutput, renderManpage };
