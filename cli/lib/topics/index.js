const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { fieldEntry } = require('../fields/catalog.js');
const { examples, joinSections, paragraph, section, shellArg } = require('../helpLayout.js');

/**
 * The help page of a value from the library's data, musicman help KIND:WORD: a Spotify playlist, a
 * recommend label, a smart playlist, an archived run, a database backup, a chart country, a change of
 * the history, or the value of a field (mood:Chill, artist:Radiohead). help-format v1: line 1
 * `musicman KIND:WORD - summary`, then Usage, Description, Examples. fzf-tab previews a completed value
 * this way, KIND being the name of its completion group.
 *
 * The data is read only: the config without a word printed (readConfig), the library database opened
 * read only (never through db/index.js, which migrates). Without them a kind still has a page, which
 * says what the kind is; a WORD the data does not have is an error. Nothing heavier than this module,
 * the field catalog and the layout is loaded, so a page stays well under 300 ms.
 */

const program = 'musicman';

// the KIND:WORD of a topic, or null: the kind a lowercase word (fields have _), the word the rest
const parseTopic = name => {
  const match = /^([a-z][a-z_]*):(.+)$/s.exec(name || '');
  return match ? { kind: match[1], word: match[2] } : null;
};

const run = (...args) => [program, ...args.map(shellArg)].join(' ');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const day = text => (text ? String(text).slice(0, 10) : 'never');

// the data the pages read, opened on first use and closed by close()
const dataSource = ({ env = process.env, readConfig, openDb } = {}) => {
  let config;
  let db;
  const loadConfig = () => {
    if (config === undefined) {
      const read = readConfig || require('musicman-common/config').readConfig;
      config = read() || null;
    }
    return config;
  };
  return {
    env,
    config: loadConfig,
    db: () => {
      if (db === undefined) {
        db = null;
        if (openDb) {
          db = openDb();
        } else {
          const file = _.get(loadConfig(), 'db.path');
          if (file && fs.existsSync(file)) {
            try {
              const { DatabaseSync } = require('node:sqlite');
              db = new DatabaseSync(file, { readOnly: true });
            } catch {
              db = null;
            }
          }
        }
      }
      return db;
    },
    close: () => {
      if (db) {
        db.close();
      }
    }
  };
};

// rows of a query, [] when the database lacks the table (an older or newer schema)
const rows = (db, sql, ...params) => {
  try {
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  }
};

const missing = (what, word) => new Error(`No ${what} '${word}'`);

/** The value of a field: how many songs hold it, how they are rated, by which artists. */
const fieldValuePage = (entry, word, data) => {
  const { name } = entry;
  const usage = [
    `${program} [COMMAND] ${shellArg(`${name}:${word}`)}`,
    `${program} edit [TARGET] ${shellArg(`${name}=${entry.multi ? '+' : ''}${word}`)}`
  ];
  const ranged = name === 'rating';
  const pageExamples = [
    [
      run(`${name}:${word}`),
      ranged ? `The songs rated ${word} or more` : `The songs whose ${name} holds ${word}`
    ],
    [run('play', `${name}:${word}`), 'Play them, then go back to what played before'],
    [run('shuffle', `${name}:${word}`), 'Shuffle them on Spotify']
  ];
  const db = data.db();
  const frame =
    name === 'rating' ? null : _.get(_.find(_.get(data.config(), 'library.tags'), { name }), 'id');
  if (!db || (name !== 'rating' && !frame)) {
    return {
      summary: `A value of ${name}: ${entry.summary}`.slice(0, 70),
      usage,
      details: `${entry.holds} Without the library database the songs that hold it are not counted here.`,
      examples: pageExamples
    };
  }
  const songs =
    name === 'rating'
      ? rows(db, 'SELECT id, rating FROM songs WHERE rating >= ?', Number(word))
      : rows(
          db,
          `SELECT DISTINCT s.id, s.rating FROM song_tags t JOIN songs s ON s.id = t.song_id
           WHERE t.frame_id = ? AND t.value = ? COLLATE NOCASE`,
          frame,
          word
        );
  if (songs.length === 0) {
    throw new Error(`No song has ${name} ${word}`);
  }
  const rated = _.filter(songs, ({ rating }) => Number(rating) >= 4).length;
  const unrated = _.filter(songs, ({ rating }) => !rating).length;
  const artists = _.take(
    rows(
      db,
      `SELECT t.value AS artist, count(*) AS songs FROM song_tags t
       WHERE t.frame_id = 'TPE1' AND t.song_id IN (${_.map(songs, 'id').join(',')})
       GROUP BY t.value ORDER BY songs DESC, t.value LIMIT 3`
    ),
    3
  );
  // an artist's own page names no artists
  const by =
    artists.length && !['artist', 'album_artist'].includes(name)
      ? ` Most of them by ${_.map(artists, ({ artist, songs: count }) => `${artist} (${count})`).join(', ')}.`
      : '';
  if (ranged) {
    return {
      summary: `${plural(songs.length, 'song')} rated ${word} or more`,
      usage,
      details: `${plural(songs.length, 'song')} of the library are rated ${word} or more (rating:${word} filters by the lowest rating).${by}`,
      examples: pageExamples
    };
  }
  return {
    summary: `${plural(songs.length, 'song')}, ${rated} of them rated 4 or more`,
    usage,
    details: `${plural(songs.length, 'song')} hold it in ${name}: ${rated} rated 4 or more, ${unrated} unrated.${by}`,
    examples: pageExamples
  };
};

const kinds = {
  playlist: {
    what: 'Spotify playlist',
    page: (word, data) => {
      const usage = [
        `${program} shuffle ${shellArg(word)}`,
        `${program} player spotify playlist ${shellArg(word)}`
      ];
      const pageExamples = [
        [run('shuffle', word), 'Shuffle it and start playing'],
        [run('recommend', `--playlist=${word}`), 'Find songs like its songs']
      ];
      const db = data.db();
      if (!db) {
        return {
          summary: 'A Spotify playlist sync keeps a copy of',
          usage,
          details: 'Without the library database its tracks are not counted here.',
          examples: pageExamples
        };
      }
      const [playlist] = rows(
        db,
        `SELECT id, name, synced_at FROM spotify_playlists WHERE name = ? COLLATE NOCASE
         ORDER BY name = ? DESC LIMIT 1`,
        word,
        word
      );
      if (!playlist) {
        throw missing('Spotify playlist', word);
      }
      const [{ tracks = 0, inLibrary = 0 } = {}] = rows(
        db,
        `SELECT count(*) AS tracks,
           sum(EXISTS (SELECT 1 FROM spotify_track_files f WHERE f.track_id = t.track_id)
             OR t.is_local) AS inLibrary
         FROM spotify_playlist_tracks t WHERE t.playlist_id = ?`,
        playlist.id
      );
      return {
        summary: `${plural(tracks, 'track')} on Spotify, ${inLibrary || 0} of them in the library`,
        usage,
        details: `The copy sync keeps of ${playlist.name} (${playlist.id}), read ${day(playlist.synced_at)}: ${plural(tracks, 'track')}, ${inLibrary || 0} of them songs of the library or local files.`,
        examples: pageExamples
      };
    }
  },
  label: {
    what: 'recommend label',
    page: (word, data) => {
      const usage = [
        `${program} recommend play ${shellArg(word)}`,
        `${program} shuffle ${shellArg(`recommended:${word}`)}`
      ];
      const pageExamples = [
        [run('recommend', 'play', word), 'Play the songs found for it'],
        [run('shuffle', `recommended:${word}`), 'Shuffle them'],
        [run('recommend', 'label', 'rm', word), 'Take its songs off the playlist, forget it']
      ];
      const db = data.db();
      if (!db) {
        return {
          summary: 'The label of a recommend run',
          usage,
          details: 'Without the library database its songs are not counted here.',
          examples: pageExamples
        };
      }
      const sources = rows(
        db,
        `SELECT s.id, s.kind, s.value, s.created_at, p.name AS playlist FROM recommend_sources s
         LEFT JOIN recommend_playlists p ON p.id = s.playlist_id WHERE s.label = ?`,
        word
      );
      if (sources.length === 0) {
        throw missing('recommend label', word);
      }
      const songs = rows(
        db,
        `SELECT status, count(*) AS songs FROM recommendations
         WHERE source_id IN (${_.map(sources, 'id').join(',')}) GROUP BY status`
      );
      const total = _.sumBy(songs, 'songs');
      const counts = _.map(songs, ({ status, songs: count }) => `${count} ${status}`).join(', ');
      const [first] = sources;
      return {
        summary:
          `${plural(total, 'song')} found like ${first.kind}${first.value ? ` ${first.value}` : ''}`.slice(
            0,
            70
          ),
        usage,
        details: `Songs like ${first.kind}${first.value ? ` ${first.value}` : ''}, found ${day(first.created_at)}${first.playlist ? ` into ${first.playlist}` : ''}${sources.length > 1 ? ` (${sources.length} runs)` : ''}: ${counts || 'none left'}.`,
        examples: pageExamples
      };
    }
  },
  smart: {
    what: 'smart playlist',
    page: (word, data) => {
      const usage = [
        `${program} smart ${shellArg(word)} [switches]`,
        `${program} smart show ${shellArg(word)}`
      ];
      const pageExamples = [
        [run('smart', word), 'Play it, then go back to what played before'],
        [run('smart', 'show', word), 'Its songs'],
        [run('smart', 'edit', word), 'Change it step by step']
      ];
      const file = path.join(
        data.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
        'musicman',
        'smart.yml'
      );
      let presets;
      try {
        const yaml = require('js-yaml');
        presets = (fs.existsSync(file) && yaml.load(fs.readFileSync(file, 'utf8'))) || {};
      } catch {
        presets = {};
      }
      if (!_.has(presets, word)) {
        throw missing('smart playlist', word);
      }
      const value = presets[word];
      const { filter, order, limit, spotify } = _.isPlainObject(value) ? value : { filter: value };
      const terms = _.isArray(filter) ? filter.join(' ') : String(filter || '');
      const settings = _.compact([
        order && `in ${order} order`,
        limit && `at most ${limit} songs`,
        spotify && 'kept as a Spotify playlist'
      ]);
      return {
        summary: terms.length > 70 ? `${terms.slice(0, 69)}…` : terms,
        usage,
        details: `Finds ${terms}${settings.length ? `, ${settings.join(', ')}` : ''}. Kept in ${file}.`,
        examples: pageExamples
      };
    }
  },
  run: {
    what: 'run',
    page: (word, data) => {
      const directory =
        _.get(data.config(), 'logger.archive.directory') ||
        path.join(
          data.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
          'musicman',
          'logs'
        );
      let record;
      try {
        record = JSON.parse(
          fs.readFileSync(path.join(directory, `${path.basename(word)}.json`), 'utf8')
        );
      } catch {
        throw missing('run', word);
      }
      const line = [record.command, ...(record.args || [])].join(' ');
      return {
        summary: `${line.length > 50 ? `${line.slice(0, 49)}…` : line}: ${record.status || 'unknown'}`,
        usage: [`${program} logs ${word}`, `${program} undo ${word} [--dry-run]`],
        details: `musicman ${line}, started ${String(record.startedAt || '')
          .replace('T', ' ')
          .slice(
            0,
            19
          )}, took ${record.seconds || 0} s, ended ${record.status || 'unknown'}${record.summary ? `: ${record.summary}` : ''}.`,
        examples: [
          [run('logs', word), 'What it did, and its log'],
          [run('undo', word, '-n'), 'What undoing it would change']
        ]
      };
    }
  },
  backup: {
    what: 'database backup',
    page: (word, data) => {
      const directory = _.get(data.config(), 'db.backupDirectory');
      const file = directory && path.join(directory, `${path.basename(word)}.sqlite`);
      if (!file || !fs.existsSync(file)) {
        throw missing('database backup', word);
      }
      const { size, mtime } = fs.statSync(file);
      const taken = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(word);
      const when = taken
        ? `${taken[1]}-${taken[2]}-${taken[3]} ${taken[4]}:${taken[5]}`
        : mtime.toISOString().slice(0, 16).replace('T', ' ');
      return {
        summary: `The library database as it was on ${when}`,
        usage: [`${program} db --restore ${word}`],
        details: `A copy of the library database, ${Math.round(size / 1048576)} MB, kept in ${directory}. db --restore puts it back, saving the current one first.`,
        examples: [[run('db', '--restore', word), 'Put it back (the current one is saved first)']]
      };
    }
  },
  country: {
    what: 'chart country',
    page: word => {
      const { countryCodes, countryName } = require('../musixmatch/countries.js');
      if (!countryCodes.includes(word)) {
        throw missing('chart country', word);
      }
      const name = countryName(word);
      if (!name) {
        throw missing('chart country', word);
      }
      return {
        summary: `${name}: its top tracks and artists on Musixmatch`,
        usage: [`${program} charts [artists] ${word}`],
        details: `The country of a Musixmatch chart, by its two letter code (xw: the world).`,
        examples: [
          [run('charts', word), `The top tracks in ${name}`],
          [run('charts', 'artists', word), `The top artists in ${name}`]
        ]
      };
    }
  },
  change: {
    what: 'change',
    page: (word, data) => {
      const db = data.db();
      const [change] = db ? rows(db, 'SELECT * FROM changes WHERE id = ?', Number(word)) : [];
      if (!change) {
        throw missing('change', word);
      }
      const song = change.song_path ? path.basename(change.song_path) : 'a song';
      const line = `${change.field || change.kind} of ${song}`;
      return {
        summary: `${line.length > 66 ? `${line.slice(0, 65)}…` : line}`,
        usage: [`${program} history --put-back ${word}`],
        details: `On ${String(change.at).replace('T', ' ').slice(0, 16)} (${change.host}) the ${change.field || change.kind} of ${change.song_path || 'a song'} went from ${change.previous || 'nothing'} to ${change.value || 'nothing'}.`,
        examples: [[run('history', '--put-back', word), 'Put back the value it replaced']]
      };
    }
  }
};

/**
 * The page of topic KIND:WORD, or null when name is not one; throws for a WORD the data lacks.
 * data: dataSource().
 */
const topicHelp = (name, { width, paint, data }) => {
  const topic = parseTopic(name);
  if (!topic) {
    return null;
  }
  const { kind, word } = topic;
  const entry = kinds[kind] ? null : fieldEntry(kind);
  if (!kinds[kind] && !entry) {
    return null;
  }
  const page = entry ? fieldValuePage(entry, word, data) : kinds[kind].page(word, data);
  return joinSections([
    [`${paint.heading(`${program} ${kind}:${word}`)} - ${page.summary}`],
    section(
      'Usage',
      _.map(page.usage, line => `  ${line}`),
      paint
    ),
    section('Description', paragraph(page.details, width), paint),
    section('Examples', examples(page.examples, width, paint), paint)
  ]);
};

/**
 * The page args ask for when it is a topic (help KIND:WORD), else null: what cli.js prints before
 * help.js (and every command) loads. Throws for a topic the data lacks.
 */
const topicOutput = (args, { env = process.env, columns = null, isTTY, data } = {}) => {
  const { askedFor, colorLevel, helpWidth } = require('../helpCache.js');
  const name = askedFor(args);
  if (!parseTopic(name)) {
    return null;
  }
  const { painters } = require('../helpLayout.js');
  const source = data || dataSource({ env });
  try {
    return topicHelp(name, {
      width: helpWidth({ env, columns }),
      paint: painters(colorLevel({ env, ...(isTTY === undefined ? {} : { isTTY }) })),
      data: source
    });
  } finally {
    if (!data) {
      source.close();
    }
  }
};

module.exports = { dataSource, kinds, parseTopic, topicHelp, topicOutput };
