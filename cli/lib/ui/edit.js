const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { sortReady } = require('../beets/sort.js');
const {
  assignMetadata,
  assignedFields,
  getFilteredFiles,
  saveMetadata
} = require('../commands/common.js');
const { backupIfDue } = require('../db/backup.js');
const { readStoredMetadata } = require('../db/read.js');
const { updateDatabase } = require('../db/update.js');
const { isFilledField, songIdentity } = require('../history/changes.js');
const { activeRun } = require('../history/journal.js');
const { describeChange, putBackAssignment, songChanges } = require('../history/songHistory.js');
const { listHistory } = require('../history/undo.js');
const { parseMetadata } = require('../metadata/read.js');
const parseAssignments = require('../parser/options/assignments.js');
const { HttpError } = require('./http.js');
const { maxPushed, pushEdits } = require('./spotifyEdits.js');

// the command its runs are recorded as: counted apart from others when old runs are pruned (pruneHistory)
const editRun = 'ui-edit';

// the most songs of one edit, and of a run undone in the page: writing and undoing hold up the server
const maxSongs = 2000;
const maxLength = 1000;
// the most playlist changes the page undoes: each can take a request
const maxSpotify = 500;
// files written before other requests get a turn
const writeChunk = 20;
// changes of a run listed in the page
const maxListed = 500;

const editableTags = config =>
  _.reject(_.get(config, 'library.tags', []), ({ name }) => isFilledField(name));

const textOf = (value, name) => {
  const text = _.isString(value) ? value.trim() : null;
  // eslint-disable-next-line no-control-regex
  if (text === null || text.length > maxLength || /[\u0000-\u001f]/.test(text)) {
    throw new HttpError(400, `${name} takes one line of text`);
  }
  return text;
};

/**
 * The assignments of the page's changes, as musicman edit makes them of FIELD=VALUE: a text for a field of
 * one value, { add, remove } for one of several. Ratings go in half steps and cannot be taken away.
 */
const assignmentsOf = (changes, config) => {
  if (!_.isPlainObject(changes) || _.isEmpty(changes)) {
    throw new HttpError(400, 'Nothing to change');
  }
  return _.mapValues(changes, (value, name) => {
    if (name === 'rating') {
      let rating;
      try {
        ({ rating } = parseAssignments([`rating=${value}`], config, 'edit'));
      } catch (err) {
        throw new HttpError(400, err.message);
      }
      if (!rating) {
        throw new HttpError(400, 'A rating can be changed, not taken away');
      }
      return rating;
    }
    const tag = _.find(editableTags(config), { name });
    if (!tag) {
      throw new HttpError(400, `${name} is not a field to edit`);
    }
    if (!tag.multi) {
      return textOf(value, name);
    }
    const values = key =>
      _.map(_.get(value, key, []), item => {
        const text = textOf(item, name);
        if (!text || text.includes(',')) {
          throw new HttpError(400, `A value of ${name} cannot be empty or have a comma`);
        }
        return text;
      });
    const [add, remove] = [values('add'), values('remove')];
    if (add.length + remove.length === 0) {
      throw new HttpError(400, `Nothing to change in ${name}`);
    }
    if (_.intersectionBy(add, remove, _.toLower).length > 0) {
      throw new HttpError(400, `The same value of ${name} is both added and removed`);
    }
    return [..._.map(add, text => `+${text}`), ..._.map(remove, text => `-${text}`)];
  });
};

const songIds = ids => {
  if (!_.isArray(ids) || ids.length === 0 || !_.every(ids, id => Number.isInteger(id) && id > 0)) {
    throw new HttpError(400, 'ids must be the ids of songs');
  }
  if (ids.length > maxSongs) {
    throw new HttpError(400, `At most ${maxSongs} songs at once; musicman edit takes more`);
  }
  return _.uniq(ids);
};

// a field's value to show and compare: several values one by one, whatever their order
const itemsOf = value =>
  _.compact(_.map(_.isArray(value) ? value : `${value ?? ''}`.split(','), _.trim));

// why the page cannot undo a run of listHistory, null when it can; loggedIn on Spotify
const undoBlocked = ({ files, spotify }, loggedIn) =>
  (files > maxSongs && 'It changed too many files for the page') ||
  (spotify > maxSpotify && 'It changed too much on Spotify for the page') ||
  (spotify > 0 && !loggedIn && 'It changed Spotify, which needs musicman sync --login') ||
  null;

/**
 * Edits from the page, written as musicman edit does: only the fields assigned, to the files as they are
 * then, the database updated, and songs in the unsorted folder that got a rating and grouping filed by
 * beets. They go to Spotify right away, as from the menu (pushEdits). Each is one run for musicman undo. recorded is reviewActions', so runs go one after another.
 * getUserClient() gives the Spotify client of the logged in user, null without one.
 */
const editService = ({
  db,
  config,
  library,
  recorded,
  getUserClient = () => null,
  sort = sortReady,
  push = pushEdits
}) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const multi = new Set(_.map(_.filter(_.get(config, 'library.tags'), 'multi'), 'name'));

  // the fields assignments would change in a song: [{ field, before, after }]
  const differences = (pair, assignments) => {
    const [, before] = pair;
    const [, after] = assignMetadata(assignments)(pair);
    return _.compact(
      _.map(_.keys(assignments), field => {
        const same = multi.has(field)
          ? _.isEqual(itemsOf(before[field]).sort(), itemsOf(after[field]).sort())
          : field === 'rating'
            ? before.rating !== undefined && Number(before.rating) === Number(after.rating)
            : `${before[field] ?? ''}` === `${after[field] ?? ''}`;
        const shown = value =>
          multi.has(field)
            ? itemsOf(value).join(', ')
            : field === 'rating' && value !== undefined
              ? Number(value).toFixed(1)
              : `${value ?? ''}`;
        return same ? null : { field, before: shown(before[field]), after: shown(after[field]) };
      })
    );
  };

  /**
   * The songs of ids with their fields, and those without a file. fresh reads them from the files, as
   * before writing; otherwise from the database where a file did not change since.
   */
  const readSongs = async (ids, { fresh }) => {
    const select = db.prepare('SELECT id, path FROM songs WHERE id = ?');
    const rows = _.map(_.compact(_.map(ids, id => select.get(id))), row => ({
      id: row.id,
      file: path.join(baseDirectory, row.path)
    }));
    if (rows.length === 0) {
      throw new HttpError(404, 'Those songs are not in the library any more');
    }
    const [present, missing] = _.partition(rows, ({ file }) => fs.existsSync(file));
    const files = _.map(present, 'file');
    const { stored, stale } = fresh
      ? { stored: [], stale: files }
      : readStoredMetadata(db, { config, files });
    const fromFiles = stale.length ? await getFilteredFiles({ options: {}, config }, stale) : [];
    const metas = new Map([
      ..._.map(stored, ([file, raw]) => [file, parseMetadata(raw, config)]),
      ...fromFiles
    ]);
    return {
      songs: _.filter(
        _.map(present, ({ id, file }) => ({ id, pair: [file, metas.get(file)] })),
        ({ pair }) => pair[1]
      ),
      missing
    };
  };

  const pathOf = id => _.get(db.prepare('SELECT path FROM songs WHERE id = ?').get(id), 'path');

  const nameOf = ([file, { artist, title }]) => ({
    title: title || path.basename(file, path.extname(file)),
    artist: artist || null
  });
  const gone = ({ id, file }) => ({
    id,
    title: path.basename(file),
    error: 'Its file is not there; musicman db --update'
  });

  const run = (ids, assignments, args) =>
    recorded(
      args,
      async () => {
        backupIfDue(db, config);
        const { songs, missing } = await readSongs(ids, { fresh: true });
        const wanted = _.filter(songs, ({ pair }) => differences(pair, assignments).length > 0);
        const failed = [];
        for (const chunk of _.chunk(wanted, writeChunk)) {
          const errors = saveMetadata(
            _.map(chunk, ({ pair }) => assignedFields(assignments)(pair)),
            config
          );
          failed.push(
            ..._.map(errors, ({ file, error }) => {
              const song = _.find(chunk, ({ pair }) => pair[0] === file);
              return { id: song.id, ...nameOf(song.pair), error: error.message };
            })
          );
          await new Promise(resolve => setImmediate(resolve));
        }
        const files = _.map(wanted, 'pair[0]');
        let sorted = [];
        if (files.length > 0) {
          await updateDatabase(db, { config, files, record: false });
          sorted = await sort({ db, config, files });
        }
        const written = _.reject(wanted, ({ id }) => _.some(failed, { id }));
        const client = written.length > 0 ? getUserClient() : null;
        const spotify = client
          ? await push({
              db,
              config,
              client,
              // beets may have moved them
              songs: _.map(written, ({ id, pair }) => ({
                file: path.join(baseDirectory, pathOf(id)),
                before: pair[1]
              })),
              rated: 'rating' in assignments
            })
          : null;
        return {
          runId: files.length > 0 ? activeRun() : null,
          newFiles: files,
          changed: wanted.length - failed.length,
          unchanged: songs.length - wanted.length,
          failed: [...failed, ..._.map(missing, gone)],
          spotify,
          sorted: _.map(sorted, item => _.pick(item, ['from', 'to', 'status', 'error']))
        };
      },
      { command: editRun, discard: ({ newFiles }) => newFiles.length === 0 }
    ).then(result => _.omit(result, 'newFiles'));

  const changesOf = id => {
    if (!pathOf(id)) {
      throw new HttpError(404, `No song ${id}`);
    }
    return songChanges(db, songIdentity(db, { songId: id }));
  };

  // whether a change can be put back: not a match decision, nor a first rating
  const canPutBack = change => {
    try {
      return Boolean(putBackAssignment(change));
    } catch {
      return false;
    }
  };

  const runView = item => ({
    ..._.pick(item, [
      'id',
      'command',
      'args',
      'startedAt',
      'files',
      'matches',
      'moves',
      'spotify',
      'undoes',
      'undoneBy'
    ]),
    // why the page cannot undo it, null when it can
    blocked: undoBlocked(item, Boolean(item.spotify && getUserClient()))
  });

  return {
    // the fields the page edits, with the values the library has of those with a limited set
    fields: () => ({
      ratingMax: _.get(config, 'rating.max', 5),
      fields: _.map(editableTags(config), ({ name, multi: several }) => ({
        name,
        multi: Boolean(several),
        values: library.values(name)
      }))
    }),

    preview: async ({ ids, changes }) => {
      const assignments = assignmentsOf(changes, config);
      const { songs, missing } = await readSongs(songIds(ids), { fresh: false });
      const all = _.map(songs, ({ id, pair }) => ({
        id,
        ...nameOf(pair),
        changes: differences(pair, assignments)
      }));
      const changed = _.filter(all, 'changes.length');
      return {
        songs: changed,
        unchanged: all.length - changed.length,
        // Spotify gets them with the next sync
        later: changed.length > maxPushed && Boolean(getUserClient()),
        missing: _.map(missing, gone)
      };
    },

    edit: async ({ ids, changes }) => {
      const wanted = songIds(ids);
      const assignments = assignmentsOf(changes, config);
      return run(wanted, assignments, [
        'edit',
        wanted.length === 1 ? pathOf(wanted[0]) || `${wanted[0]}` : `${wanted.length} songs`,
        ..._.map(assignments, (value, name) => `${name}=${[].concat(value).join(',')}`)
      ]);
    },

    // a song's changes, newest first
    songHistory: id => ({
      changes: _.map(_.reverse(changesOf(id)), change => ({
        ..._.pick(change, ['id', 'at', 'host', 'field', 'kind']),
        text: describeChange(change),
        filled: isFilledField(change.field),
        canPutBack: canPutBack(change)
      }))
    }),

    putBack: async (id, changeId) => {
      const change = _.find(changesOf(id), { id: changeId });
      if (!change) {
        throw new HttpError(404, `Change ${changeId} is not one of this song's`);
      }
      let assignments;
      try {
        assignments = putBackAssignment(change);
      } catch (err) {
        throw new HttpError(409, err.message);
      }
      return run([id], assignments, ['put back', pathOf(id), describeChange(change)]);
    },

    runs: () => ({ runs: _.map(listHistory(db), runView) }),

    run: runId => {
      const found = _.find(listHistory(db), { id: runId });
      if (!found) {
        throw new HttpError(404, `No run ${runId}`);
      }
      const rows = db
        .prepare(
          'SELECT kind, field, value, previous, song_path AS path FROM changes WHERE run_id = ? ORDER BY id LIMIT ?'
        )
        .all(runId, maxListed + 1);
      return {
        ...runView(found),
        changes: _.map(_.take(rows, maxListed), row => ({
          path: row.path,
          text: row.kind === 'add-song' ? 'added to the library' : describeChange(row)
        })),
        more: rows.length > maxListed
      };
    }
  };
};

module.exports = { assignmentsOf, editRun, editService, maxSongs, undoBlocked };
