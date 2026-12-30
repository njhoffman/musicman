const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const { mapLimit } = require('../utils/promise.js');
// glob loads on first use: most commands never list files
const globSync = (...args) => require('glob').globSync(...args);
const escape = (...args) => require('glob').escape(...args);
const { excludedAudio, excludedPaths, setExcludedAudio } = require('./exclusions.js');

const { audioHash: hashAudio } = require('../metadata/audioHash.js');
const { mbidOrNull } = require('../metadata/musicbrainzIds.js');
const { readMetadataFull, parseMetadata } = require('../metadata/read.js');
const { isPopulated } = require('../metadata/tags.js');
const { relinkHistory } = require('../history/relink.js');
const { announceSong } = require('../history/changes.js');
const { trackIdName } = require('../spotify/fields.js');
const { setMeta, transaction } = require('./database.js');
const { movedTo, rememberMoves } = require('./moved.js');

const mbTrackIdFrame = 'TXXX.MusicBrainz Release Track Id';

// an update of the whole library that would remove this many songs, and more than half of them, is asked
// to say so (--force): the music directory is more likely not mounted
const suspectRemovals = 20;

// files read and written per transaction
const batchSize = 200;

// mp3 files at target (a file or a directory, recursively), sorted by path
const listFiles = target => {
  if (fs.statSync(target).isFile()) {
    return [target];
  }
  return globSync(`${escape(target)}/**/*.mp3`).sort();
};

const toValue = value => {
  if (_.isString(value)) {
    return value;
  }
  return value === true ? '1' : JSON.stringify(value);
};

const splitMulti = value =>
  _.uniq(
    value
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
  );

/**
 * [frame_id, value] rows for every populated frame in raw tags. Custom fields are identified by
 * description (TXXX.<description>), multi value frames get one row per value.
 */
const frameRows = (rawTags, multiFrames) => {
  const rows = _.flatMap(_.omit(rawTags, ['duration', 'size']), (value, id) => {
    if (id === 'TXXX') {
      return _.flatMap([].concat(value), field => {
        const frameId = `TXXX.${field.description}`;
        if (!isPopulated(field.value)) {
          return [];
        }
        const text = `${field.value}`;
        return (multiFrames.has(frameId) ? splitMulti(text) : [text]).map(item => [frameId, item]);
      });
    }
    if (!isPopulated(value)) {
      return [];
    }
    if (_.isString(value) && multiFrames.has(id)) {
      return splitMulti(value).map(item => [id, item]);
    }
    return [].concat(value).map(item => [id, toValue(item)]);
  });
  return _.uniqBy(rows, ([frameId, value]) => `${frameId}\u0000${value}`);
};

// escape LIKE wildcards in a path prefix
const likePrefix = prefix => `${prefix.replace(/[\\%_]/g, char => `\\${char}`)}/%`;

/**
 * Updates the database from the mp3 files at target, which must be inside mpd.baseDirectory.
 * Files with unchanged mtime and size are skipped; a new file that is a song whose file no longer
 * exists (findMoved: the same MusicBrainz track id, else Spotify track id, else artist, title, and
 * length) is treated as that song moved (its undo history follows it); songs whose files are gone from
 * the scanned scope are removed (most of the library only with force). Files named in files that are gone
 * count as failed.
 */
const updateDatabase = async (
  db,
  {
    config,
    target,
    files: fileList,
    record = true,
    force = false,
    onProgress = _.noop,
    onFile = _.noop,
    concurrency = 5,
    hash = hashAudio
  }
) => {
  const startedAt = Date.now();
  const baseDirectory = path.resolve(config.mpd.baseDirectory);
  const relativePath = file => path.relative(baseDirectory, path.resolve(file));
  const isOutside = relative => relative.startsWith('..') || path.isAbsolute(relative);

  // an explicit file list updates only those songs, a target updates and prunes its whole scope
  const scope = fileList ? null : relativePath(target);
  if (scope !== null && isOutside(scope)) {
    throw new Error(`Target ${target} is not inside mpd.baseDirectory ${baseDirectory}`);
  }
  const outside = fileList ? _.filter(fileList, file => isOutside(relativePath(file))) : [];
  if (outside.length > 0) {
    throw new Error(
      `Files are not inside mpd.baseDirectory ${baseDirectory}: ${outside.join(', ')}`
    );
  }

  const selectSongs = 'SELECT id, path, mtime, size, audio_hash FROM songs';
  // the rows before the files, so a song another process adds meanwhile is not taken for one that is gone
  let scopeRows = [];
  if (scope) {
    scopeRows = db
      .prepare(`${selectSongs} WHERE path = ? OR path LIKE ? ESCAPE '\\'`)
      .all(scope, likePrefix(scope));
  } else if (!fileList) {
    scopeRows = db.prepare(selectSongs).all();
  }

  const listed = fileList
    ? [].concat(fileList).map(file => path.resolve(file))
    : listFiles(path.resolve(target));
  // songs taken out of the library (duplicate copies) stay out while their files stay on disk
  const excluded = excludedPaths(db);
  const vanished = [];
  const found = await mapLimit(
    _.reject(listed, file => excluded.has(relativePath(file))),
    async file => {
      // a file moved since it was named (beets files a rated song away) is read where it is now
      const places = [
        () => file,
        () => path.resolve(baseDirectory, movedTo(db, relativePath(file)) || file)
      ];
      for (const placeOf of places) {
        const place = placeOf();
        try {
          const { mtimeMs, size } = await fs.promises.stat(place);
          return { file: place, path: relativePath(place), mtime: Math.floor(mtimeMs), size };
        } catch (err) {
          if (err.code !== 'ENOENT') {
            throw err;
          }
        }
      }
      // gone since it was listed
      vanished.push(file);
      return null;
    }
  );
  const files = _.uniqBy(_.compact(found), 'path');

  if (fileList) {
    const selectPath = db.prepare(`${selectSongs} WHERE path = ?`);
    scopeRows = _.compact(_.map(files, file => selectPath.get(file.path)));
  }
  const rowsByPath = _.keyBy(scopeRows, 'path');
  const seen = new Set([..._.map(files, 'path'), ..._.map(vanished, relativePath)]);

  const unchanged = _.filter(files, f => {
    const row = rowsByPath[f.path];
    return row && row.mtime === f.mtime && row.size === f.size;
  });
  const toRead = _.difference(files, unchanged);
  const multiFrames = new Set(
    _.map(db.prepare('SELECT frame_id FROM tags WHERE multi = 1').all(), 'frame_id')
  );

  const statements = {
    insertSong: db.prepare(
      `INSERT INTO songs (path, mb_track_id, mtime, size, duration, rating, audio_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ),
    // rated_at: when the stored rating last changed (the CASE sees the row as it was before the update);
    // a hash that could not be computed keeps the one stored
    updateSong: db.prepare(
      `UPDATE songs SET path = ?, mb_track_id = ?, mtime = ?, size = ?, duration = ?, rating = ?,
       audio_hash = COALESCE(?, audio_hash),
       rated_at = CASE WHEN rating IS ? THEN rated_at ELSE datetime('now') END,
       updated_at = datetime('now') WHERE id = ?`
    ),
    movedByHash: db.prepare('SELECT id, path FROM songs WHERE audio_hash = ?'),
    // a copy taken out of the library is known by its audio (hashed below), and the copy kept by its path
    moveExcluded: db.prepare('UPDATE excluded_songs SET path = ? WHERE path = ?'),
    moveKept: db.prepare('UPDATE excluded_songs SET kept = ? WHERE kept = ?'),
    setHash: db.prepare('UPDATE songs SET audio_hash = ? WHERE id = ?'),
    movedSongs: db.prepare('SELECT id, path FROM songs WHERE mb_track_id = ?'),
    // the fallbacks for songs without a MusicBrainz id: the Spotify id, else artist, title and length
    movedBySpotifyId: db.prepare(
      `SELECT s.id, s.path FROM songs s JOIN song_tags t ON t.song_id = s.id
       WHERE t.frame_id = ? AND t.value = ?`
    ),
    movedByTags: db.prepare(
      `SELECT s.id, s.path, s.duration FROM songs s
       JOIN song_tags a ON a.song_id = s.id AND a.frame_id = 'TPE1' AND a.value = ? COLLATE NOCASE
       JOIN song_tags t ON t.song_id = s.id AND t.frame_id = 'TIT2' AND t.value = ? COLLATE NOCASE`
    ),
    songAt: db.prepare('SELECT id FROM songs WHERE path = ?'),
    deleteTags: db.prepare('DELETE FROM song_tags WHERE song_id = ?'),
    insertTag: db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)'),
    deleteSong: db.prepare('DELETE FROM songs WHERE id = ?')
  };

  const counts = {
    scanned: files.length,
    unchanged: unchanged.length,
    added: 0,
    updated: 0,
    moved: 0,
    removed: 0,
    failed: 0,
    hashed: 0
  };
  // one named that is gone is a failure, one that only went while its folder was listed is not
  if (fileList) {
    vanished.forEach(file => {
      counts.failed += 1;
      onFile('failed', relativePath(file), 'the file is gone');
    });
  }
  const relinked = new Set();
  const moves = [];

  // the audio hash of a file, or null when it cannot be read (logged; the song is still written)
  const hashOf = async file => {
    try {
      return await hash(file);
    } catch (err) {
      onFile('unhashed', path.relative(baseDirectory, file), err.message);
      return null;
    }
  };

  // songs of rows whose stored file no longer exists (and that no file took over in this update)
  const gone = rows =>
    _.filter(
      rows,
      row =>
        !seen.has(row.path) &&
        !relinked.has(row.id) &&
        !fs.existsSync(path.join(baseDirectory, row.path))
    );

  /**
   * The song a new file is, moved from a path that no longer exists: by its audio hash (the same audio),
   * else by MusicBrainz track id, else (for songs without one) by Spotify track id, else by artist,
   * title, and length within a second. The hash and the fallbacks count only one song: two copies of a
   * song gone at once (same audio, maybe other tags and history) are left as removed and added.
   */
  const findMoved = (mbTrackId, rows, duration, hash) => {
    if (hash) {
      const sameAudio = gone(statements.movedByHash.all(hash));
      if (sameAudio.length > 0) {
        return sameAudio.length === 1 ? sameAudio[0] : null;
      }
    }
    if (mbTrackId) {
      return _.first(gone(statements.movedSongs.all(mbTrackId))) || null;
    }
    const value = frameId =>
      _.get(
        _.find(rows, ([id]) => id === frameId),
        1,
        null
      );
    const only = candidates => (candidates.length === 1 ? candidates[0] : null);
    const spotifyId = value(`TXXX.${trackIdName}`);
    if (spotifyId) {
      const bySpotify = gone(statements.movedBySpotifyId.all(`TXXX.${trackIdName}`, spotifyId));
      if (bySpotify.length > 0) {
        return only(bySpotify);
      }
    }
    const artist = value('TPE1');
    const title = value('TIT2');
    if (!artist || !title || !duration) {
      return null;
    }
    return only(
      _.filter(
        gone(statements.movedByTags.all(artist, title)),
        row => row.duration && Math.abs(row.duration - duration) <= 1
      )
    );
  };

  const audioOfExcluded = excludedAudio(db);
  // the path of the one excluded song with this audio whose file went from there, else null
  const excludedAway = hash => {
    const away = _.filter(
      hash ? _.keys(_.pickBy(audioOfExcluded, audio => audio === hash)) : [],
      songPath => excluded.has(songPath) && !fs.existsSync(path.join(baseDirectory, songPath))
    );
    return away.length === 1 ? away[0] : null;
  };

  const writeSong = ({ file, rawTags, hash }) => {
    const rows = frameRows(rawTags, multiFrames);
    // a MusicBrainz id only: beets' Spotify matches put Spotify ids in the field
    const mbTrackId = mbidOrNull(
      _.get(
        _.find(rows, ([frameId]) => frameId === mbTrackIdFrame),
        1,
        null
      )
    );
    const { rating } = parseMetadata(rawTags, config);
    const values = [
      file.path,
      mbTrackId,
      file.mtime,
      file.size,
      rawTags.duration || null,
      rating ? Number(rating) : null,
      hash || null
    ];

    // another process may have added or removed it since the rows were read
    const existing = statements.songAt.get(file.path);
    const moved = existing ? null : findMoved(mbTrackId, rows, rawTags.duration, hash);
    const left = existing || moved ? null : excludedAway(hash);
    if (left) {
      statements.moveExcluded.run(file.path, left);
      audioOfExcluded[file.path] = audioOfExcluded[left];
      delete audioOfExcluded[left];
      excluded.delete(left);
      excluded.add(file.path);
      onFile('excluded', file.path, left);
      return;
    }
    let songId;
    let action;
    if (existing) {
      statements.updateSong.run(...values, values[5], existing.id);
      songId = existing.id;
      action = 'updated';
    } else if (moved) {
      statements.updateSong.run(...values, values[5], moved.id);
      // the undo history follows the file, in the same transaction as the song
      relinkHistory(db, [{ from: path.join(baseDirectory, moved.path), to: file.file }], {
        baseDirectory
      });
      statements.moveKept.run(file.path, moved.path);
      relinked.add(moved.id);
      moves.push([moved.path, file.path]);
      songId = moved.id;
      action = 'moved';
    } else {
      songId = Number(statements.insertSong.run(...values).lastInsertRowid);
      action = 'added';
    }
    statements.deleteTags.run(songId);
    rows.forEach(([frameId, value]) => statements.insertTag.run(songId, frameId, value));
    if (action === 'added') {
      // a new song on a computer started for host sync: its audio goes to the other hosts
      announceSong(db, { config, songId });
    }
    counts[action] += 1;
    onFile(action, file.path, moved ? moved.path : null);
  };

  let done = 0;
  // raw tags for a file, or null when it cannot be read
  const readFile = async file => {
    try {
      const [rawTags, audio] = await Promise.all([readMetadataFull(file.file), hashOf(file.file)]);
      return { file, rawTags, hash: audio };
    } catch (err) {
      counts.failed += 1;
      onFile('failed', file.path, err.message);
      return null;
    } finally {
      done += 1;
      onProgress({ done, total: toRead.length, ...counts });
    }
  };

  // read each batch concurrently, then write it in one transaction
  for (const batch of _.chunk(toRead, batchSize)) {
    // batches run one after another, each written in one transaction
    const results = await mapLimit(batch, readFile, concurrency);
    transaction(db, () => _.compact(results).forEach(writeSong));
  }

  rememberMoves(db, moves);

  // songs in scope whose files were not found and were not moved
  const removed = _.filter(
    scopeRows,
    row =>
      !seen.has(row.path) &&
      !relinked.has(row.id) &&
      (excluded.has(row.path) || !fs.existsSync(path.join(baseDirectory, row.path)))
  );
  if (
    scope === '' &&
    !force &&
    removed.length >= suspectRemovals &&
    removed.length > scopeRows.length / 2
  ) {
    throw new Error(
      `${removed.length} of ${scopeRows.length} songs are gone from ${baseDirectory}, is it mounted? ` +
        'db --update --force removes them from the database'
    );
  }
  transaction(db, () =>
    removed.forEach(row => {
      statements.deleteSong.run(row.id);
      counts.removed += 1;
      onFile('removed', row.path);
    })
  );

  // unchanged songs without an audio hash yet (from before songs.audio_hash): hashed once, by a full
  // update of the library or a directory, not when only some files are given
  if (!fileList) {
    const unhashed = _.filter(unchanged, file => !rowsByPath[file.path].audio_hash);
    let hashedDone = 0;
    for (const batch of _.chunk(unhashed, batchSize)) {
      const hashes = await mapLimit(
        batch,
        async file => {
          const audio = await hashOf(file.file);
          hashedDone += 1;
          onProgress({ phase: 'hashing', done: hashedDone, total: unhashed.length, ...counts });
          return audio;
        },
        concurrency
      );
      transaction(db, () =>
        batch.forEach((file, i) => {
          if (hashes[i]) {
            statements.setHash.run(hashes[i], rowsByPath[file.path].id);
            counts.hashed += 1;
          }
        })
      );
    }
  }

  // the audio of excluded songs, so they are known again where they are moved
  if (!fileList) {
    const here = new Set(_.map(listed, relativePath));
    const unhashed = _.filter(
      [...excluded],
      songPath => here.has(songPath) && !audioOfExcluded[songPath]
    );
    await mapLimit(
      unhashed,
      async songPath => {
        const audio = await hashOf(path.join(baseDirectory, songPath));
        if (audio) {
          audioOfExcluded[songPath] = audio;
        }
      },
      concurrency
    );
  }
  if (!_.isEqual(audioOfExcluded, excludedAudio(db))) {
    setExcludedAudio(db, _.pick(audioOfExcluded, [...excludedPaths(db)]));
  }

  const summary = {
    ...counts,
    target: fileList ? `${files.length} files` : scope || '.',
    seconds: (Date.now() - startedAt) / 1000
  };
  if (record) {
    setMeta(db, 'lastUpdate', { at: new Date().toISOString(), ...summary });
  }
  return summary;
};

module.exports = { frameRows, likePrefix, listFiles, updateDatabase };
