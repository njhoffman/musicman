const _ = require('lodash');

const helpText = require('./helpText.js');
const switchMap = require('../parser/options/switchMap.js');
const globalSwitches = require('../parser/options/globalSwitches.js');

// a literal word in an argument label: liked, on, latest; not NAME, field:value or recommended:LABEL
const literalWord = /^[a-z][a-z0-9-]*$/;

/**
 * The descriptions of the literal words a command takes, for its completion: its sub-action words
 * (commands), and the literal words in the labels of its arguments (on | off: each with the text).
 */
const wordDescriptions = ({ commands = {}, args = [] }) => ({
  ..._.fromPairs(
    _.flatMap(args, ([label, text]) =>
      _.map(
        _.filter(label.split(/\s*\|\s*/), word => literalWord.test(word)),
        word => [word, text]
      )
    )
  ),
  ...commands
});

/**
 * How a command describes a switch: its own wording (switchHelp), else the shared description without
 * the command's name in front (With db, ...; sort: ...). Without a command, the shared description.
 */
const switchText = (name, command = null) => {
  const shared = (switchMap[name] || globalSwitches[name]).description;
  const own = command && command.switchHelp && command.switchHelp[name];
  if (own || !command) {
    return own || shared;
  }
  return _.upperFirst(
    shared.replace(new RegExp(`^(With ${command.name}, |${command.name}: )`), '')
  );
};

// a command (completion, manpage: those outside commands/index.js) with its help
const withHelp = command => ({ ...command, ...helpText[command.name] });

/**
 * musicman itself: its summary (line 1 of the top-level help, the manpage's NAME), the filters and
 * assignments every command takes (the top-level Filters section), its files, and examples.
 */
const program = {
  name: 'musicman',
  summary: 'mp3 library manager for MPD, beets and Spotify',
  usage: [
    'musicman [COMMAND] [TARGET] [FILTER ...] [field=value ...] [switches]',
    'musicman RATING'
  ],
  filters: [
    ['field:value', 'Songs whose field contains the value; field: alone means empty'],
    ['~field:value', 'Leave songs with the value out'],
    ['field:a|b', 'Either value (quote the | in a shell); a,b both, for multi value fields'],
    [
      'rating:4.5',
      'Rated 4.5 or higher; rating:3-4 is a range; so is a bare number among other words'
    ],
    ['field=value', 'Assign a value (edit); field=a,b for multi value fields, +a,-b to add, remove']
  ],
  files: [
    ['~/.musicmanrc.yml', 'The configuration; what it leaves out has defaults'],
    ['~/.config/musicman/smart.yml', 'The smart playlists'],
    [
      '~/.config/musicman/lastfm.env',
      'The Last.fm keys (LASTFM_API_KEY, LASTFM_API_SECRET) and the session of scrobble login'
    ],
    ['~/.config/musicman/spotify.env', 'The Spotify credentials of the musicman-notify service'],
    [
      '~/.config/musicman/fanart.env',
      'The fanart.tv keys of musicman artists (FANART_API_KEY, FANART_CLIENT_KEY)'
    ],
    ['~/.local/state/musicman/', 'The archived runs (logs) and the plays waiting for Last.fm']
  ],
  examples: [
    ['musicman', 'The song playing, or the whole library when none plays'],
    ['musicman mood:Chill rating:4.5', 'The Chill songs rated 4.5 or more'],
    ['musicman 4.5', 'Rate the song playing in MPD'],
    ['musicman shuffle liked', 'Shuffle Liked Songs on Spotify']
  ]
};

module.exports = { program, switchText, withHelp, wordDescriptions };
