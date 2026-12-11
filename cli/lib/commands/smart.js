const _ = require('lodash');

const { reportErrors } = require('./common.js');
const { findSongs } = require('./search.js');
const { lazyUserClient } = require('../spotify/userClient.js');
const playerCommand = require('./player.js');
const {
  checkName,
  findPreset,
  joinTerms,
  readPresets,
  smartFile,
  writePresets
} = require('../smart/presets.js');
const { checkLimit, checkOrder, smartSongs } = require('../smart/songs.js');
const { browseSmart, buildSmart } = require('../smart/builder.js');
const { fzfUi } = require('../smart/fzfUi.js');
const { smartService, songRow } = require('../smart/service.js');
const { checkTerms, describePreset } = require('../smart/terms.js');
const { describePlan, planSmart, pushSmart } = require('../smart/spotify.js');
const logger = require('../utils/logger.js');

const usage = [
  'musicman smart [--list] [--format tsv|json]   the smart playlists, with their song counts',
  '  musicman smart show NAME [--limit N] [--format tsv|json]',
  '  musicman smart save NAME TERMS... [--order ORDER] [--limit N] [--spotify]',
  '                                                add or replace one (search terms: field:value, text)',
  '  musicman smart new                           build one step by step (fzf); edit NAME changes one',
  '  musicman smart push [NAME...] [--dry-run]     bring their Spotify playlists up to date',
  '  musicman smart unlink NAME                    no longer keep one on Spotify',
  '  musicman smart rm NAME...',
  '  musicman smart NAME [--shuffle] [--main]      play it (player play: back returns to what played)'
].join('\n');

const formats = ['default', 'tsv', 'json'];

// a value for one tsv field: tabs and line breaks would split it
const tsvField = value => `${_.isNil(value) ? '' : value}`.replace(/[\t\r\n]+/g, ' ');
const tsv = rows => _.map(rows, row => `${_.map(row, tsvField).join('\t')}\n`).join('');

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// the settings smart save was given, over the ones the preset has (none and 0 take one away)
const savedSettings = (current, { order, limit, spotify }) => {
  const settings = { ..._.pick(current, ['order', 'limit', 'spotify']) };
  if (order) {
    settings.order = order === 'none' ? null : checkOrder(order);
  }
  if (!_.isNil(limit)) {
    settings.limit = Number(limit) === 0 ? null : checkLimit(limit);
  }
  if (spotify && !settings.spotify) {
    settings.spotify = true;
  }
  return _.omitBy(settings, _.isNil);
};

/**
 * Brings the Spotify playlists of the smart playlists kept there up to date: all of them, or those in
 * names. Resolves to what came of each (planSmart, pushSmart), confirm(plans) asked first when there is
 * something to do; the address of a playlist it makes goes in file.
 */
const pushPresets = async ({
  names = [],
  file,
  config,
  find = findSongs,
  client,
  dryRun = false,
  confirm = async () => true
}) => {
  const all = readPresets(file);
  const chosen = names.length
    ? _.map(names, name => findPreset(all, name))
    : _.filter(all, 'spotify');
  const unmarked = _.find(chosen, preset => !preset.spotify);
  if (unmarked) {
    throw new Error(
      `${unmarked.name} is not kept on Spotify, see: musicman smart save ${unmarked.name} ${joinTerms(unmarked.terms)} --spotify`
    );
  }
  if (chosen.length === 0) {
    return [];
  }
  const plans = await planSmart({ presets: chosen, config, find, client: client() });
  const report = (results, done) =>
    _.each(results, result =>
      logger[['error', 'empty'].includes(result.action) ? 'warn' : 'info'](
        `Smart playlist ${describePlan(result, { done })}`
      )
    );
  const changes = _.filter(plans, ({ action }) => ['create', 'update'].includes(action));
  if (dryRun || changes.length === 0 || !(await confirm(changes))) {
    report(plans, false);
    return plans;
  }
  const results = await pushSmart({
    plans,
    client: client(),
    onCreated: ({ name }, spotify) =>
      // read again: the file may have changed while Spotify was asked
      writePresets(
        file,
        _.map(readPresets(file), preset => (preset.name === name ? { ...preset, spotify } : preset))
      )
  });
  report(results, true);
  return results;
};

// the songs of a preset, with how many have a Spotify id
const presetSongs = async (preset, config, find) => {
  const { songs, found } = await smartSongs(preset, { config, find });
  return { songs, found, spotify: _.filter(songs, ([, meta]) => meta && meta.sp_track_id).length };
};

const listPresets = async ({ presets, config, find, format, out, file }) => {
  const rows = [];
  for (const preset of presets) {
    const { songs, spotify } = await presetSongs(preset, config, find);
    rows.push({
      ...preset,
      text: joinTerms(preset.terms),
      songs: songs.length,
      spotify,
      // as the filter, the order, the limit: what a person reads (text is the terms alone, to search with)
      description: describePreset(preset),
      kept: Boolean(preset.spotify)
    });
  }
  if (format === 'tsv') {
    out.write(tsv(_.map(rows, row => [row.name, row.text, row.songs, row.spotify])));
  } else if (format === 'json') {
    out.write(`${JSON.stringify(rows)}\n`);
  } else if (rows.length === 0) {
    logger.info(`No smart playlists yet (${file}): musicman smart save NAME TERMS...`);
  } else {
    const width = _.max(_.map(rows, row => row.name.length));
    _.each(rows, row =>
      logger.info(
        `${row.name.padEnd(width)}  ${row.description}  (${plural(row.songs, 'song')}, ${row.spotify} on Spotify)`
      )
    );
  }
  return rows;
};

const showPreset = async ({ preset, config, find, format, limit, out }) => {
  const { songs, spotify } = await presetSongs(preset, config, find);
  const tracks = _.map(_.isNumber(limit) ? _.take(songs, limit) : songs, song =>
    songRow(config, song)
  );
  const result = {
    name: preset.name,
    terms: preset.terms,
    songs: songs.length,
    spotify,
    tracks
  };
  if (format === 'tsv') {
    out.write(tsv(_.map(tracks, track => [track.artist, track.title, track.rating, track.file])));
  } else if (format === 'json') {
    out.write(`${JSON.stringify(result)}\n`);
  } else {
    logger.info(
      `${preset.name}: ${describePreset(preset)}  (${plural(songs.length, 'song')}, ${spotify} on Spotify)`
    );
    _.each(tracks, track =>
      logger.info(
        `  ${_.compact([track.artist, track.title]).join(' - ')}${track.rating ? `  ${track.rating}` : ''}`
      )
    );
    if (tracks.length < songs.length) {
      logger.info(`  ... ${songs.length - tracks.length} more`);
    }
  }
  return result;
};

// plays a preset's songs as player play does (--shuffle, --main, ... as there)
const playPreset = async ({
  preset,
  switches = {},
  config,
  find = findSongs,
  player = playerCommand.run,
  ...rest
}) => {
  const ordered = preset.order && !switches.shuffle;
  return player({
    ...rest,
    find: async () => (await smartSongs(preset, { config, find })).songs,
    options: {
      terms: ['play', ...preset.terms],
      label: preset.name,
      switches: {
        ..._.pick(switches, ['shuffle', 'straight', 'repeat', 'stay', 'main']),
        ...(ordered ? { straight: true } : {})
      }
    },
    config
  });
};

/**
 * smart: named sets of search terms kept in smart.yml (lib/smart/presets.js) that play the library's
 * songs matching them now. Lists them with their counts, shows one's songs, saves (adds or replaces)
 * and removes them, and plays one through player play (--shuffle, --main as there). Dependencies
 * new, edit and browse build them step by step (smart/builder.js), push and unlink are for the ones kept on Spotify (pushPresets). Dependencies
 * (tests): client (the Spotify user client), file (smart.yml), find (findSongs), player (the player command's run), out (stdout).
 */
const smartCommand = async ({
  options = {},
  config,
  env = process.env,
  file = smartFile(env),
  find = findSongs,
  client = lazyUserClient(config, env),
  player = playerCommand.run,
  out = process.stdout,
  ui = fzfUi(),
  terminal = Boolean(process.stdin.isTTY),
  ...rest
}) => {
  const switches = options.switches || {};
  const format = switches.format || 'default';
  if (!formats.includes(format)) {
    throw new Error(`smart prints ${formats.join(', ')}, not ${format}`);
  }
  const [action, ...args] = options.terms || [];
  const presets = readPresets(file);

  if (!action || action === 'list' || switches.list) {
    return listPresets({ presets, config, find, format, out, file });
  }
  if (action === 'show') {
    const limit = _.isNil(switches.limit) ? null : Number(switches.limit);
    if (!_.isNil(limit) && !(Number.isInteger(limit) && limit >= 0)) {
      throw new Error(`--limit takes a count of songs, not '${switches.limit}'`);
    }
    return showPreset({
      preset: findPreset(presets, args[0]),
      config,
      find,
      format,
      limit,
      out
    });
  }
  if (action === 'save') {
    const [name, ...terms] = args;
    checkName(name);
    checkTerms(terms, config);
    const exists = _.some(presets, { name });
    const added = { name, terms, ...savedSettings(_.find(presets, { name }), switches) };
    const saved = exists
      ? _.map(presets, preset => (preset.name === name ? added : preset))
      : [...presets, added];
    writePresets(file, saved);
    const { songs } = await presetSongs(added, config, find);
    logger.info(
      `${exists ? 'Replaced' : 'Saved'} smart playlist ${name}: ${describePreset(added)} (${plural(songs.length, 'song')} now)`
    );
    return { ...added, songs: songs.length, replaced: exists };
  }
  if (action === 'new' || action === 'edit' || action === 'browse') {
    if (!terminal) {
      throw new Error(`smart ${action} needs a terminal`);
    }
    const service = smartService({ config, env, file, find, client });
    if (action === 'browse') {
      return browseSmart({ ui, service });
    }
    const name = action === 'edit' ? findPreset(presets, args[0]).name : null;
    return { saved: await buildSmart({ ui, service, name }) };
  }
  if (action === 'push') {
    return pushPresets({
      names: args,
      file,
      config,
      find,
      client,
      dryRun: Boolean(switches.dryRun)
    });
  }
  if (action === 'unlink') {
    const { name } = findPreset(presets, args[0]);
    writePresets(
      file,
      _.map(presets, preset => (preset.name === name ? _.omit(preset, 'spotify') : preset))
    );
    logger.info(`${name} is no longer kept on Spotify; its playlist there stays as it is`);
    return { unlinked: name };
  }
  if (action === 'rm') {
    if (args.length === 0) {
      throw new Error('smart rm needs the names of the smart playlists to remove');
    }
    _.each(args, name => findPreset(presets, name));
    writePresets(
      file,
      _.reject(presets, ({ name }) => args.includes(name))
    );
    logger.info(`Removed ${plural(args.length, 'smart playlist')}: ${args.join(', ')}`);
    return { removed: args };
  }
  if (args.length > 0) {
    throw new Error(
      `smart ${action} takes no more words, did you mean musicman smart save?\n${usage}`
    );
  }
  return playPreset({
    ...rest,
    preset: findPreset(presets, action),
    switches,
    config,
    env,
    find,
    player
  });
};

const defaultTarget = baseDirectory => baseDirectory;

module.exports = {
  name: 'smart',
  // the terms are search terms (free text included) or a playlist's name, not view filters
  ownTerms: true,
  description:
    'Saved smart playlists (named search terms): list, show, save, remove, and play them',
  usage,
  switches: [
    'list',
    'limit',
    'format',
    'shuffle',
    'straight',
    'repeat',
    'stay',
    'main',
    'order',
    'spotify',
    'dry-run'
  ],
  switchHelp: {
    list: 'List the smart playlists with their song counts (also without any word)',
    limit: 'Songs to list (show), or the most it holds (save; 0: all)',
    order:
      'The order of the songs saved: rating, added, year, popularity, artist, title, album (-rating: the other way around), random, or none',
    spotify: 'Keep the one saved as a playlist on Spotify (updated by push, and when syncing)',
    'dry-run': 'Show what a push would change',
    format: 'With the list or show: tsv or json',
    shuffle: 'Play the smart playlist in random order',
    straight: 'Play the songs in the order found (player.search.order: shuffle)',
    repeat: 'Repeat the songs (off, playlist, or track) until going back',
    stay: 'Do not go back by itself when the songs end',
    main: 'Play it as a new main list: player back forgets what played before'
  },
  completes: ['smart', 'filters'],
  // printed besides the common formats, so the cli lets --format tsv through to smart
  formats: ['tsv'],
  wordHelp: {
    list: 'The smart playlists, with their song counts',
    show: 'The songs of one',
    save: 'Add or replace one: NAME TERMS...',
    rm: 'Remove some',
    push: 'Bring their Spotify playlists up to date',
    unlink: 'No longer keep one on Spotify',
    new: 'Build one step by step (fzf)',
    edit: 'Change one step by step (fzf)',
    browse: 'Look through them in fzf'
  },
  words: ['list', 'show', 'save', 'rm', 'push', 'unlink', 'new', 'edit', 'browse'],
  func: reportErrors(smartCommand),
  run: smartCommand,
  defaultTarget,
  targetArgs: false,
  checkTerms,
  playPreset,
  pushPresets
};
