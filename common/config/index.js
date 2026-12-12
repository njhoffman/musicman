const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const globalTags = require('./tags.json');
const {
  ensureUserConfig,
  getUserConfigPath,
  readUserConfig,
  validateConfig,
  validateLibrary
} = require('./validator');

const { version: pkgVersion } = require('../../package.json');

const defaultConfig = yaml.load(
  fs.readFileSync(path.resolve(__dirname, 'defaultConfig.yml'), 'utf8')
);

// Map library.tags names to actual tag objects
// First check user's custom tags, then fall back to global tags.json
// This ensures we support both user-defined custom tags and standard ID3 tags
const resolveLibraryTags = config => {
  const resolved = _.map(config.library.tags, name => ({
    name,
    tag: _.find(config.tags || [], { name }) || _.find(globalTags, { name })
  }));
  return {
    tags: _.compact(_.map(resolved, 'tag')),
    missing: _.map(_.reject(resolved, 'tag'), 'name')
  };
};

// frames written to every matched song, besides the spotify.fields mapping
const spotifyFrames = [
  { name: 'sp_track_id' },
  { name: 'sp_fetched_at' },
  { name: 'sp_diff_percent' },
  { name: 'sp_diff_details' }
];

// Spotify fields are tags named like their TXXX.<name> frame and always in library.tags, unless the
// user config already defines a tag with that name
const registerSpotifyTags = config => {
  const spotifyTags = _.map(
    spotifyFrames.concat(_.get(config, 'spotify.fields') || []),
    ({ name, multi }) => ({
      id: `TXXX.${name}`,
      name,
      ...(multi ? { multi: true } : {})
    })
  );
  const defined = new Set(_.map(config.tags, 'name'));
  config.tags = (config.tags || []).concat(_.reject(spotifyTags, ({ name }) => defined.has(name)));
  config.library.tags = _.uniq((config.library.tags || []).concat(_.map(spotifyTags, 'name')));
};

// the audio feature fields sync --features writes (cli/lib/sync/features.js): tempo to TBPM (the bpm tag),
// key to TKEY (key), the others to TXXX.rb_<field>, and rb_fetched_at; all are library tags, so they can
// be viewed and filtered like the Spotify fields
const featureTagNames = { tempo: 'bpm', key: 'key' };
const registerFeatureTags = config => {
  const fields = _.get(config, 'features.fields') || [];
  if (fields.length === 0) {
    return;
  }
  const custom = _.map(
    _.reject(fields, field => featureTagNames[field]).concat('fetched_at'),
    field => ({ id: `TXXX.rb_${field}`, name: `rb_${field}` })
  );
  const defined = new Set(_.map(config.tags, 'name'));
  config.tags = (config.tags || []).concat(_.reject(custom, ({ name }) => defined.has(name)));
  config.library.tags = _.uniq(
    (config.library.tags || []).concat(
      _.map(custom, 'name'),
      _.compact(_.map(fields, field => featureTagNames[field]))
    )
  );
};

// the analysis fields musicman analyze writes (cli/lib/analyze/essentia.js): tempo to TBPM (bpm) and key
// to TKEY (key) when empty, the others to TXXX.es_<field>, and es_analyzed_at; all library tags. styles
// writes two: es_styles (multi value) and es_style_scores, and so does moodthemes: es_moodthemes (multi
// value) and es_moodtheme_scores. With any mood field, es_mood_suggested (multi value) holds the mood
// analyze --suggest-moods suggests
const analysisTagNames = {
  styles: ['styles', 'style_scores'],
  moodthemes: ['moodthemes', 'moodtheme_scores']
};
const multiAnalysisTags = ['styles', 'moodthemes', 'mood_suggested'];
// library tags of musicman's own: the url of a song's music video or live performance (video_url,
// cli/lib/youtube/videos.js), and whether it is an instrumental (yes or no, cli/lib/status/instrumental.js)
const ownTagNames = ['video_url', 'instrumental'];
const registerOwnTags = config => {
  _.each(ownTagNames, name => {
    if (!_.some(config.tags, { name })) {
      config.tags = (config.tags || []).concat({ id: `TXXX.${name}`, name });
    }
  });
  config.library.tags = _.uniq((config.library.tags || []).concat(ownTagNames));
};

// the fields musicman musixmatch fills (cli/lib/musixmatch/songs.js), library tags
const registerMusixmatchTags = config => {
  const custom = _.map(
    ['moods', 'themes', 'genre', 'audience', 'explicit', 'popularity'],
    (field, i) => ({
      id: `TXXX.mx_${field}`,
      name: `mx_${field}`,
      // moods, themes and genre hold several values
      ...(i < 3 ? { multi: true } : {})
    })
  );
  const defined = new Set(_.map(config.tags, 'name'));
  config.tags = (config.tags || []).concat(_.reject(custom, ({ name }) => defined.has(name)));
  config.library.tags = _.uniq((config.library.tags || []).concat(_.map(custom, 'name')));
};

const registerAnalysisTags = config => {
  const fields = _.get(config, 'analyze.fields') || [];
  if (fields.length === 0) {
    return;
  }
  const custom = _.map(
    _.flatMap(
      _.reject(fields, field => featureTagNames[field]).concat(
        'analyzed_at',
        _.some(fields, field => field.startsWith('mood_')) ? ['mood_suggested'] : []
      ),
      field => analysisTagNames[field] || [field]
    ),
    field => ({
      id: `TXXX.es_${field}`,
      name: `es_${field}`,
      ...(multiAnalysisTags.includes(field) ? { multi: true } : {})
    })
  );
  const defined = new Set(_.map(config.tags, 'name'));
  config.tags = (config.tags || []).concat(_.reject(custom, ({ name }) => defined.has(name)));
  config.library.tags = _.uniq(
    (config.library.tags || []).concat(
      _.map(custom, 'name'),
      _.compact(_.map(fields, field => featureTagNames[field]))
    )
  );
};

// a config without its empty sections (a bare `logger:` is null), which would replace the defaults
const withoutEmpty = (config, defaults) =>
  _.mapValues(
    _.omitBy(config, (value, key) => value === null && _.isPlainObject(_.get(defaults, [key]))),
    (value, key) =>
      _.isPlainObject(value) && _.isPlainObject(_.get(defaults, [key]))
        ? withoutEmpty(value, defaults[key])
        : value
  );

// merged config with all validation errors and warnings, nothing is reported or exited here
const buildConfig = ({
  userConfigPath = getUserConfigPath(),
  create = false,
  userConfig,
  defaultConfig: baseConfig = defaultConfig
} = {}) => {
  if (create && !userConfig) {
    ensureUserConfig(userConfigPath);
  }
  const loadedConfig = withoutEmpty(userConfig || readUserConfig(userConfigPath), baseConfig);
  const { errors, warnings } = validateConfig(loadedConfig);

  // Arrays from the user config replace default arrays instead of merging by index
  const replaceArrays = (objValue, srcValue) =>
    _.isArray(srcValue) ? _.cloneDeep(srcValue) : undefined;
  const config = _.mergeWith(
    {},
    baseConfig,
    loadedConfig,
    { version: pkgVersion, env: process.env.NODE_ENV },
    replaceArrays
  );

  // database files default to the music library directory
  const expandHome = file =>
    file && file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file;
  ['mpd.baseDirectory', 'playlist.outputDirectory'].forEach(key => {
    if (_.isString(_.get(config, key))) {
      _.set(config, key, expandHome(_.get(config, key)));
    }
  });
  const baseDirectory = _.get(config, 'mpd.baseDirectory');
  const libraryFile = name => (baseDirectory ? path.join(baseDirectory, name) : null);
  config.db = {
    ...config.db,
    path: expandHome(_.get(config, 'db.path')) || libraryFile('musicman.sqlite'),
    backupDirectory: expandHome(_.get(config, 'db.backupDirectory')) || libraryFile('.musicman')
  };

  const musicmanFile = name => (baseDirectory ? path.join(baseDirectory, '.musicman', name) : null);
  config.sync = {
    ...config.sync,
    uploadDirectory: expandHome(_.get(config, 'sync.uploadDirectory')) || musicmanFile('upload'),
    downloadDirectory:
      expandHome(_.get(config, 'sync.downloadDirectory')) || musicmanFile('download'),
    beetsConfig: expandHome(_.get(config, 'sync.beetsConfig'))
  };

  const defaultCover = expandHome(_.get(config, 'library.defaultCover'));
  if (defaultCover) {
    config.library.defaultCover = defaultCover;
  }

  const logFileName = expandHome(_.get(config, 'logger.file.name'));
  if (logFileName) {
    config.logger.file.name = path.isAbsolute(logFileName) ? logFileName : libraryFile(logFileName);
  }

  const backupDirectory = expandHome(_.get(config, 'backup.directory'));
  if (backupDirectory) {
    config.backup.directory = backupDirectory;
  }

  const archiveDirectory = expandHome(_.get(config, 'logger.archive.directory'));
  if (archiveDirectory) {
    config.logger.archive.directory = archiveDirectory;
  }

  const imageDirectory = expandHome(_.get(config, 'spotify.artistImageDirectory'));
  if (imageDirectory) {
    config.spotify.artistImageDirectory = imageDirectory;
  }

  const pictureDirectory = expandHome(_.get(config, 'artistPictures.directory'));
  if (pictureDirectory) {
    config.artistPictures.directory = pictureDirectory;
  }

  const menuTheme = expandHome(_.get(config, 'menu.theme'));
  if (menuTheme) {
    config.menu.theme = menuTheme;
  }

  registerSpotifyTags(config);
  registerFeatureTags(config);
  registerAnalysisTags(config);
  registerOwnTags(config);
  registerMusixmatchTags(config);
  const { tags, missing } = resolveLibraryTags(config);
  config.library.tags = tags;
  errors.push(...validateLibrary(config, missing));

  return { config, errors, warnings };
};

/**
 * Validates the user config (~/.musicmanrc.yml) without exiting, returns { errors, warnings }.
 */
const checkConfig = options => _.pick(buildConfig(options), ['errors', 'warnings']);

/**
 * The config, or null when it has errors: nothing printed, nothing written, no exit. For help pages,
 * which a broken config must not break.
 */
const readConfig = (options = {}) => {
  try {
    const { config, errors } = buildConfig({ ...options, create: false });
    return errors.length ? null : config;
  } catch {
    return null;
  }
};

/**
 * Loads the user config (~/.musicmanrc.yml) merged over the default config.
 *
 * Nothing is read or written until this is called. `create` copies the default config to the
 * user config path if it does not exist yet. `userConfig` and `defaultConfig` replace reading
 * those files, which keeps tests independent of the developer's own config.
 *
 * Validation warnings are printed; any validation error is fatal after all errors are printed.
 */
const loadConfig = (options = {}) => {
  const { userConfigPath = getUserConfigPath() } = options;
  const { config, errors, warnings } = buildConfig(options);

  if (warnings.length > 0) {
    console.warn(`Found ${warnings.length} configuration warnings in ${userConfigPath}:`);
    warnings.forEach(warning => console.warn(`  - ${warning}`));
  }

  if (errors.length > 0) {
    errors.forEach(error => console.error(`Fatal error: ${error}`));
    console.error(`Fix ${userConfigPath} and run again`);
    process.exit(1);
  }

  return config;
};

module.exports = { checkConfig, defaultConfig, loadConfig, readConfig };
