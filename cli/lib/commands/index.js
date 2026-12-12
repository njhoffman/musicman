const helpText = require('./helpText.js');

/**
 * The commands, in the order help lists them, each loaded on first use: a command is a stand-in whose
 * name and help (helpText.js: description, usage, examples, ...) need nothing loaded, and whose other
 * properties (switches, func, run, ...) load its module. Running one command loads only that one;
 * _.find(commands, { name }) reads names only.
 */

// the module of each command, and the export that is the command when a module has several
const sources = [
  ['view', () => require('./view.js')],
  ['edit', () => require('./edit.js')],
  ['playlist', () => require('./playlist.js')],
  ['stats', () => require('./stats.js')],
  ['values', () => require('./values.js')],
  ['db', () => require('./db.js')],
  ['search', () => require('./search.js')],
  ['sync', () => require('./sync.js')],
  ['sort', () => require('./sort.js')],
  ['logs', () => require('./logs.js')],
  ['undo', () => require('./undo.js')],
  ['history', () => require('./history.js')],
  ['menu', () => require('./menu.js')],
  ['triage', () => require('./triage.js')],
  ['shuffle', () => require('./shuffle.js')],
  ['spotify', () => require('./spotify.js')],
  ['play', () => require('./play.js').play],
  ['add', () => require('./play.js').add],
  ['back', () => require('./play.js').back],
  ['save', () => require('./save.js')],
  ['player', () => require('./player.js')],
  ['smart', () => require('./smart.js')],
  ['check', () => require('./check.js')],
  ['status', () => require('./status.js')],
  ['ui', () => require('./ui.js')],
  ['analyze', () => require('./analyze.js')],
  ['youtube', () => require('./youtube.js')],
  ['musixmatch', () => require('./musixmatch.js')],
  ['charts', () => require('./charts.js')],
  ['recommend', () => require('./recommend.js')],
  ['discography', () => require('./discography.js')],
  ['artists', () => require('./artists.js')],
  ['scrobble', () => require('./scrobble.js')],
  ['report', () => require('./report.js')]
];

/** A command that loads its module when anything but its name or help is read. */
const lazyCommand = (name, load) => {
  const help = { name, ...helpText[name] };
  let command;
  const loaded = () => {
    if (!command) {
      command = { ...load(), ...help };
    }
    return command;
  };
  const known = key => Object.prototype.hasOwnProperty.call(help, key);
  return new Proxy(
    {},
    {
      get: (target, key) => (known(key) ? help[key] : loaded()[key]),
      has: (target, key) => known(key) || key in loaded(),
      ownKeys: () => Reflect.ownKeys(loaded()),
      getOwnPropertyDescriptor: (target, key) => {
        const descriptor = Object.getOwnPropertyDescriptor(loaded(), key);
        return descriptor && { ...descriptor, configurable: true };
      }
    }
  );
};

module.exports = sources.map(([name, load]) => lazyCommand(name, load));
