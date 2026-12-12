const _ = require('lodash');

const { fieldEntry } = require('../fields/catalog.js');

const { countryCodes, countryName } = require('../musixmatch/countries.js');

const commands = require('../commands/index.js');
const switchMap = require('../parser/options/switchMap.js');
const globalSwitches = require('../parser/options/globalSwitches.js');
const { checkNames } = require('../check/index.js');
const { oneWay, orderNames } = require('../smart/songs.js');
const { formats } = require('../output/formats.js');
const { switchText, wordDescriptions } = require('../commands/describe.js');
const { valueHelp } = require('../commands/valueHelp.js');

/**
 * Shell-neutral description of the command line that completion scripts are rendered from.
 *
 *   switches: every switch by name, with its alias, description, and value: the placeholder, the words it
 *             completes, and the separator of a list of them (-i artist,title)
 *   commands: name, description, the switches it takes (global ones included), completes: the kinds of
 *             other arguments it takes (paths, filters as field:value, assignments as field=value,
 *             commands), words: literal words it takes (latest), and switchHelp: its own descriptions of
 *             switches, formats: its --format values when it prints only some of them
 *   default:  the arguments without a command word, those of view and edit since the parser picks edit
 *             for an assignment; first: kinds completed only as the first word
 *   fields:   the field names filters, assignments, and -i/-x complete
 *   values:   where the values after field: and field= come from when completing: the library database
 *             (db), the frame of each field (frames, rating has steps instead), the rating steps, and
 *             the directory of archived runs whose ids undo and logs complete
 * A command's pairs ({ setting: [modes] }) are setting words each followed by one of its modes.
 *
 * tags are the library.tags ({ name, id }) and fields extra field names; db and runsDirectory are paths;
 * artistFolders the Artists folders of the beets layout, whose folders are the artists discography completes.
 */
const completionModel = ({
  fields = [],
  tags = [],
  db = null,
  runsDirectory = null,
  backupDirectory = null,
  baseDirectory = null,
  smartFile = null,
  artistFolders = [],
  ratingMax = 5,
  shells = [],
  completionCommand
}) => {
  const fieldNames = _.uniq(['rating', ...fields, ..._.map(tags, 'name')]);
  // words a switch value completes, by its placeholder
  const valueWords = {
    format: { words: formats },
    fields: { words: fieldNames, separator: ',' },
    repeat: { words: ['off', 'playlist', 'track'] },
    kind: { words: ['portrait', 'background'] },
    checks: { words: checkNames, separator: ',' },
    order: {
      words: _.flatMap(orderNames, name => (oneWay.includes(name) ? [name] : [name, `-${name}`]))
    },
    playlist: { complete: '_musicman_playlists' },
    label: { complete: '_musicman_labels' },
    preset: { complete: '_musicman_smart' },
    genre: { complete: '_musicman_genres' },
    id: { complete: '_musicman_changes' },
    path: { complete: '_musicman_library_paths' }
  };
  const switches = _.mapValues(
    { ...switchMap, ...globalSwitches },
    ({ alias, description, value }, name) => ({
      name,
      alias,
      description,
      ...(value ? { value: { name: value, words: [], ...valueWords[value] } } : {})
    })
  );
  const globalNames = _.keys(globalSwitches);
  const commandModel = ({
    name,
    description,
    switches: names = [],
    completes = [],
    words = [],
    pairs = null,
    formats: commandFormats = null,
    switchValues: ownValues = {},
    switchHelp = {},
    commands: actions = {},
    args = []
  }) => ({
    name,
    description,
    switches: _.union(names, globalNames),
    completes,
    words,
    // every switch as this command describes it (help.js does the same)
    switchHelp: {
      ..._.fromPairs(
        _.map(_.difference(names, globalNames), switchName => [
          switchName,
          switchText(switchName, { name, switchHelp })
        ])
      )
    },
    wordHelp: wordDescriptions({ commands: actions, args }),
    ...(pairs ? { pairs } : {}),
    // the --format values of a command that prints only some of them
    ...(commandFormats ? { formats: commandFormats } : {}),
    // the values of other switches a command takes only some of ({ order: ['arc'] })
    switchValues: { ...ownValues, ...(commandFormats ? { format: commandFormats } : {}) }
  });
  const commandModels = [
    ..._.map(commands, commandModel),
    commandModel({ ...completionCommand, words: shells })
  ];
  const named = name => _.find(commandModels, { name });

  return {
    program: 'musicman',
    switches,
    // a one-line description of each value a switch completes, by its placeholder
    valueHelp: {
      ...valueHelp,
      fields: _.fromPairs(
        _.compact(_.map(fieldNames, name => fieldEntry(name) && [name, fieldEntry(name).summary]))
      )
    },
    commands: commandModels,
    default: {
      switches: _.union(named('view').switches, named('edit').switches),
      completes: ['paths', 'filters', 'assignments'],
      first: ['commands']
    },
    fields: fieldNames,
    // the one-line summary of each field the catalog has (fields/catalog.js), for descriptions
    fieldSummaries: _.fromPairs(
      _.compact(_.map(fieldNames, name => fieldEntry(name) && [name, fieldEntry(name).summary]))
    ),
    values: {
      db,
      frames: _.fromPairs(
        _.map(
          _.filter(tags, ({ name, id }) => name !== 'rating' && id),
          ({ name, id }) => [name, id]
        )
      ),
      ratings: _.range(1, Math.round(ratingMax * 2) + 1).map(step => String(step / 2)),
      runsDirectory,
      backupDirectory,
      baseDirectory,
      smartFile,
      artistFolders,
      countries: _.map(countryCodes, code => [code, countryName(code)])
    }
  };
};

module.exports = { completionModel };
