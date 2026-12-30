const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { nameKey } = require('../db/tags.js');
const { beetsLayouts, isSingle } = require('../beets/layout.js');
const { folderCover } = require('../menu/cover.js');
const { coverState, defaultCover, embeddedCover, imageInfo } = require('../metadata/cover.js');
const { isIdDescription, wrongIds } = require('../metadata/musicbrainzIds.js');
const {
  duplicateGroups,
  inSinglesFolder,
  otherRecording,
  recordingFrame,
  planDuplicates
} = require('./duplicates.js');

/**
 * Checks on the library database (song_tags holds every populated frame of every file, custom TXXX
 * frames included), so they are as current as the last db --update. Each takes { db, config, songs }
 * where songs are the songs rows checked ({ id, path, duration }), and returns findings as
 * { file, detail } (file null for findings about the library as a whole, e.g. a group of names).
 */

// standard frames custom fields often duplicate, by nameKey
const standardFrames = {
  artist: 'TPE1',
  title: 'TIT2',
  album: 'TALB',
  albumartist: 'TPE2',
  composer: 'TCOM',
  year: 'TYER',
  date: 'TYER',
  genre: 'TCON',
  bpm: 'TBPM',
  comment: 'COMM',
  grouping: 'TIT1',
  tracknumber: 'TRCK',
  discnumber: 'TPOS',
  publisher: 'TPUB',
  label: 'TPUB',
  isrc: 'TSRC',
  copyright: 'TCOP',
  lyrics: 'USLT'
};

// the frame of the Spotify id written before sp_track_id, left behind on many files
const leftoverSpotifyFrame = 'TXXX.spotify_track_id';

// lengths within this many seconds count as the same song when artist and title match
const durationTolerance = 2;
// lengths within this many seconds count as one recording when the ISRC matches
const isrcDurationTolerance = 15;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// a temporary table of the checked song ids, so queries join it instead of passing thousands of ids
const withScope = (db, songs, fn) => {
  db.exec('CREATE TEMP TABLE IF NOT EXISTS check_scope (id INTEGER PRIMARY KEY)');
  db.exec('DELETE FROM check_scope');
  const insert = db.prepare('INSERT INTO check_scope (id) VALUES (?)');
  db.exec('BEGIN');
  try {
    _.each(songs, ({ id }) => insert.run(id));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  try {
    return fn();
  } finally {
    db.exec('DELETE FROM check_scope');
  }
};

// songs per custom frame name, among the checked songs
const customFrameCounts = db =>
  db
    .prepare(
      `SELECT t.frame_id, COUNT(DISTINCT t.song_id) AS count FROM song_tags t
       JOIN check_scope s ON s.id = t.song_id
       WHERE t.frame_id LIKE 'TXXX.%' GROUP BY t.frame_id`
    )
    .all();

/**
 * The spelling a group of custom field names becomes, from spellings ordered most used first: a
 * configured TXXX tag id or a check.names entry first, else the most used. check reports it and
 * check --fix renames to it.
 */
const nameTarget = (spellings, config) => {
  const preferred = new Set([
    ..._.map(
      _.filter(_.get(config, 'library.tags', []), ({ id }) => /^TXXX\./.test(id)),
      ({ id }) => id.slice(5)
    ),
    ..._.get(config, 'check.names', [])
  ]);
  return _.find(spellings, name => preferred.has(name)) || spellings[0];
};

/**
 * Custom field names that differ only by case or punctuation (TXXX.AlbumArtist, TXXX.ALBUM ARTIST), one
 * finding per group with the songs of each spelling and the spelling check --fix renames them to.
 */
const names = ({ db, config }) => {
  const groups = _.filter(
    _.groupBy(customFrameCounts(db), ({ frame_id: id }) => nameKey(id)),
    group => group.length > 1
  );
  return _.map(
    _.orderBy(groups, group => _.sumBy(group, 'count'), 'desc'),
    group => {
      const ordered = _.orderBy(group, ['count', 'frame_id'], ['desc', 'asc']);
      const spellings = _.map(ordered, ({ frame_id: id, count }) => `${id.slice(5)} (${count})`);
      const target = nameTarget(
        _.map(ordered, ({ frame_id: id }) => id.slice(5)),
        config
      );
      return {
        file: null,
        detail: `${spellings.join(' / ')}  ->  ${target}`,
        frames: _.map(ordered, 'frame_id')
      };
    }
  );
};

/**
 * Custom fields that duplicate a standard frame (TXXX.Comment for COMM, TXXX.ALBUMARTIST for TPE2), with
 * how many of their songs have the standard frame as well.
 */
const standard = ({ db }) =>
  _.compact(
    _.map(customFrameCounts(db), ({ frame_id: id, count }) => {
      const frame = standardFrames[nameKey(id)];
      if (!frame) {
        return null;
      }
      const both = db
        .prepare(
          `SELECT COUNT(DISTINCT c.song_id) AS count FROM song_tags c
           JOIN check_scope s ON s.id = c.song_id
           JOIN song_tags f ON f.song_id = c.song_id AND f.frame_id = ?
           WHERE c.frame_id = ?`
        )
        .get(frame, id).count;
      return {
        file: null,
        detail: `${id.slice(5)} duplicates ${frame}: ${plural(count, 'song')}, ${both} with ${frame} too`,
        frame: id,
        standard: frame,
        count
      };
    })
  ).sort((a, b) => b.count - a.count);

// files still holding the Spotify id frame written before sp_track_id
const spotifyId = ({ db }) =>
  _.map(
    db
      .prepare(
        `SELECT DISTINCT songs.path FROM song_tags t
         JOIN check_scope s ON s.id = t.song_id JOIN songs ON songs.id = t.song_id
         WHERE t.frame_id = ? ORDER BY songs.path`
      )
      .all(leftoverSpotifyFrame),
    ({ path: file }) => ({ file, detail: leftoverSpotifyFrame })
  );

// a UFID row of song_tags (JSON of the node-id3 frame) as the frame, null when it does not parse
const ufidFrame = value => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/**
 * Files whose MusicBrainz fields (the MusicBrainz UFID, TXXX MusicBrainz ... Id) hold something other
 * than MusicBrainz ids: the Spotify ids beets' spotify match source wrote there. detail names the fields.
 */
const musicbrainzIds = ({ db }) => {
  const rows = db
    .prepare(
      `SELECT songs.path, t.frame_id, t.value FROM song_tags t
       JOIN check_scope s ON s.id = t.song_id JOIN songs ON songs.id = t.song_id
       WHERE t.value <> '' AND (t.frame_id = 'UFID' OR t.frame_id LIKE 'TXXX.musicbrainz%id')
       ORDER BY songs.path`
    )
    .all();
  const byFile = _.groupBy(rows, 'path');
  return _.compact(
    _.map(_.keys(byFile), file => {
      const raw = _.reduce(
        byFile[file],
        (tags, { frame_id: frame, value }) => {
          if (frame === 'UFID') {
            const parsed = ufidFrame(value);
            return parsed ? { ...tags, UFID: [...(tags.UFID || []), parsed] } : tags;
          }
          const description = frame.slice(5);
          return isIdDescription(description)
            ? { ...tags, TXXX: [...(tags.TXXX || []), { description, value }] }
            : tags;
        },
        {}
      );
      const wrong = wrongIds(raw);
      return wrong.length > 0
        ? {
            file,
            detail: _.uniq(_.map(wrong, ({ frame }) => frame.replace(/^TXXX\./, ''))).join(', ')
          }
        : null;
    })
  );
};

// values of the multi value fields that differ only in case across the library (mood:mellow, Mellow)
const caseVariants = ({ db, config }) => {
  const fields = _.filter(_.get(config, 'library.tags'), 'multi');
  return _.flatMap(fields, ({ name, id }) => {
    const rows = db
      .prepare(
        `SELECT t.value, COUNT(*) AS count FROM song_tags t JOIN check_scope s ON s.id = t.song_id
         WHERE t.frame_id = ? GROUP BY t.value`
      )
      .all(id);
    const groups = _.filter(
      _.groupBy(rows, ({ value }) => _.toLower(_.trim(value))),
      group => group.length > 1
    );
    return _.map(groups, group => {
      const ordered = _.orderBy(group, ['count', 'value'], ['desc', 'asc']);
      return {
        file: null,
        detail: `${name}: ${_.map(ordered, ({ value, count }) => `${value} (${count})`).join(' / ')}`,
        field: name,
        frame: id,
        // the most used casing first, the one a fix keeps
        values: _.map(ordered, 'value')
      };
    });
  });
};

// songs at most this many using a value make it rare (check.rareCount)
const defaultRareCount = 3;

// edits (insert, delete, change, swap of neighbors) between two words, compared without case
const editDistance = (first, second) => {
  const a = _.toLower(first);
  const b = _.toLower(second);
  const rows = _.range(a.length + 1).map(i => [i, ..._.fill(Array(b.length), 0)]);
  _.range(1, b.length + 1).forEach(j => {
    rows[0][j] = j;
  });
  _.range(1, a.length + 1).forEach(i =>
    _.range(1, b.length + 1).forEach(j => {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    })
  );
  return rows[a.length][b.length];
};

// edits a value may be from a common one to suggest it: one for short words, two from 8 letters
const closeEdits = value => (value.length >= 8 ? 2 : value.length > 3 ? 1 : 0);

/**
 * Values of the tagging fields (stats.multiFields: context, mood, picks) used by at most check.rareCount
 * songs, counted over the whole library: new values, or mistyped or misplaced ones. Each finding lists
 * the checked songs using it and, when a common value of the field is within two edits, suggests it.
 */
const rare = ({ db, config }) => {
  const limit = _.get(config, 'check.rareCount', defaultRareCount);
  const fields = _.filter(_.get(config, 'library.tags'), ({ name }) =>
    _.includes(_.get(config, 'stats.multiFields', []), name)
  );
  return _.flatMap(fields, ({ name, id }) => {
    const counts = db
      .prepare(
        'SELECT value, COUNT(DISTINCT song_id) AS count FROM song_tags WHERE frame_id = ? GROUP BY value'
      )
      .all(id);
    const common = _.filter(counts, ({ count }) => count > limit);
    const usedBy = db.prepare(
      `SELECT songs.path FROM song_tags t JOIN check_scope s ON s.id = t.song_id
       JOIN songs ON songs.id = t.song_id WHERE t.frame_id = ? AND t.value = ? ORDER BY songs.path`
    );
    return _.compact(
      _.map(
        _.sortBy(
          _.filter(counts, ({ count }) => count <= limit),
          ['count', 'value']
        ),
        ({ value, count }) => {
          const files = _.map(usedBy.all(id, value), 'path');
          if (files.length === 0) {
            return null;
          }
          const close = _.minBy(
            _.filter(common, other => editDistance(value, other.value) <= closeEdits(value)),
            other => editDistance(value, other.value)
          );
          return {
            file: null,
            detail: `${name}:${value} (${plural(count, 'song')})${close ? `, maybe ${close.value} (${close.count})` : ''}: ${files.join('  |  ')}`,
            field: name,
            value,
            files,
            suggestion: close ? close.value : null
          };
        }
      )
    );
  });
};

/**
 * Ratings off the half step scale (2.8 instead of 3.0 or 2.5), decoded from the rating frame the way
 * the library reads it.
 */
const rating = ({ db, config }) => {
  const frame = _.get(config, 'rating.tag', 'POPM');
  const max = _.get(config, 'rating.max', 5);
  return _.compact(
    _.map(
      db
        .prepare(
          `SELECT songs.path, t.value FROM song_tags t
           JOIN check_scope s ON s.id = t.song_id JOIN songs ON songs.id = t.song_id
           WHERE t.frame_id = ? ORDER BY songs.path`
        )
        .all(frame),
      ({ path: file, value }) => {
        let raw;
        try {
          raw = JSON.parse(value).rating;
        } catch {
          return { file, detail: `${frame} cannot be read: ${value}` };
        }
        const stars = Number(((raw / 255) * max).toFixed(1));
        return Number.isInteger(stars * 2)
          ? null
          : { file, detail: `rating ${stars} (${frame} ${raw})` };
      }
    )
  );
};

// text that looks garbled by a wrong encoding: the replacement character, UTF-8 read as Latin-1
// (Ã©, â€™), control characters, or halfwidth/fullwidth forms in text without CJK characters
const garbledPatterns = [
  '\\uFFFD',
  '\\u00C3[\\u0080-\\u00BF]',
  '\\u00E2\\u20AC',
  '\\u00C2[\\u00A0-\\u00BF]',
  '[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F]'
].map(pattern => new RegExp(pattern));
const widthForms = new RegExp('[\\uFF01-\\uFFEF]');
const cjk = new RegExp('[\\u3040-\\u30FF\\u3400-\\u9FFF\\uAC00-\\uD7AF]');
const looksGarbled = value =>
  _.some(garbledPatterns, pattern => pattern.test(value)) ||
  (widthForms.test(value) && !cjk.test(value));

// text frames whose value looks garbled; structured frames (pictures, ratings) are left out
const encoding = ({ db }) =>
  _.compact(
    _.map(
      db
        .prepare(
          `SELECT songs.path, t.frame_id, t.value FROM song_tags t
           JOIN check_scope s ON s.id = t.song_id JOIN songs ON songs.id = t.song_id
           WHERE (t.frame_id LIKE 'T%' OR t.frame_id = 'COMM') ORDER BY songs.path`
        )
        .all(),
      ({ path: file, frame_id: frame, value }) =>
        looksGarbled(value) ? { file, detail: `${frame}: ${value}` } : null
    )
  );

// artist and title compared without case, punctuation, or spacing
const songKey = text =>
  _.toLower(text || '')
    .normalize('NFKD')
    .replace(new RegExp('[\\u0300-\\u036F]', 'g'), '')
    .replace(/[^a-z0-9]/g, '');

/**
 * The same song in more than one file: one Spotify track id, one MusicBrainz track id, one ISRC (TSRC
 * or sp_isrc), or the same artist and title with lengths within two seconds. One finding per group.
 */
const duplicates = ({ db, songs }) => {
  const byId = _.keyBy(songs, 'id');
  const groupFinding = (reason, ids) => ({
    file: null,
    detail: `${reason}: ${_.map(ids, id => byId[id].path).join('  |  ')}`,
    files: _.map(ids, id => byId[id].path)
  });
  const sameFrame = (frame, reason) =>
    _.map(
      _.pickBy(
        _.groupBy(
          db
            .prepare(
              `SELECT t.song_id, t.value FROM song_tags t JOIN check_scope s ON s.id = t.song_id
               WHERE t.frame_id = ?`
            )
            .all(frame),
          'value'
        ),
        group => _.uniqBy(group, 'song_id').length > 1
      ),
      (group, value) => groupFinding(`${reason} ${value}`, _.uniq(_.map(group, 'song_id')))
    );
  const spotify = sameFrame('TXXX.sp_track_id', 'Spotify track');
  const musicbrainz = _.map(
    _.pickBy(_.groupBy(_.filter(songs, 'mb_track_id'), 'mb_track_id'), group => group.length > 1),
    (group, value) => groupFinding(`MusicBrainz track ${value}`, _.map(group, 'id'))
  );
  // one recording on several releases: the file's ISRC (TSRC) or its Spotify track's (sp_isrc), in
  // any case and without hyphens, so copies matched to other releases' tracks still meet. Other
  // recordings (live, remix, a named version) are left out: beets writes the studio ISRC on live
  // files, and versions can share one on Spotify, so an ISRC alone does not make them copies
  // copies whose recording field names another version (acoustic, early version)
  const marked = new Set(
    _.map(
      db
        .prepare(
          `SELECT t.song_id FROM song_tags t JOIN check_scope s ON s.id = t.song_id
           WHERE t.frame_id = ? AND t.value != ''`
        )
        .all(recordingFrame),
      row => Number(row.song_id)
    )
  );
  const isrcRows = _.filter(
    _.map(
      db
        .prepare(
          `SELECT t.song_id, t.value FROM song_tags t JOIN check_scope s ON s.id = t.song_id
           WHERE t.frame_id IN ('TSRC', 'TXXX.sp_isrc')`
        )
        .all(),
      row => ({ id: row.song_id, value: _.toUpper(row.value).replace(/[^A-Z0-9]/g, '') })
    ),
    ({ id, value }) =>
      value && byId[id] && !otherRecording(byId[id].path) && !marked.has(Number(id))
  );
  // songs sorted by length, split wherever the next one is more than tolerance seconds longer
  const lengthClusters = (ids, tolerance) => {
    const clusters = [];
    _.each(
      _.sortBy(_.map(ids, Number), id => byId[id].duration || 0),
      id => {
        const last = _.last(clusters);
        const previous = last && byId[_.last(last)];
        if (
          previous &&
          Math.abs((byId[id].duration || 0) - (previous.duration || 0)) <= tolerance
        ) {
          last.push(id);
        } else {
          clusters.push([id]);
        }
      }
    );
    return _.filter(clusters, cluster => cluster.length > 1);
  };
  // copies of one recording differ by mastering, gaps and fades, so the tolerance is wide; it splits
  // off an extended mix or a wrong ISRC
  const isrc = _.flatMap(_.groupBy(isrcRows, 'value'), (rows, value) =>
    _.map(
      // only Singles copies of a song are duplicates by ISRC: copies under Artists (an album and a
      // compilation) are there deliberately
      _.filter(lengthClusters(_.uniq(_.map(rows, 'id')), isrcDurationTolerance), ids =>
        _.some(ids, id => inSinglesFolder(byId[id].path))
      ),
      ids => groupFinding(`ISRC ${value}`, ids)
    )
  );
  // artist and title per song, then songs of one key grouped where their lengths are close
  const tags = db
    .prepare(
      `SELECT t.song_id, t.frame_id, t.value FROM song_tags t JOIN check_scope s ON s.id = t.song_id
       WHERE t.frame_id IN ('TPE1', 'TIT2')`
    )
    .all();
  const perSong = _.mapValues(_.groupBy(tags, 'song_id'), rows =>
    _.fromPairs(_.map(rows, ({ frame_id: frame, value }) => [frame, value]))
  );
  const keyed = _.groupBy(
    _.filter(_.keys(perSong), id => perSong[id].TPE1 && perSong[id].TIT2),
    id => `${songKey(perSong[id].TPE1)}\u0000${songKey(perSong[id].TIT2)}`
  );
  const named = _.flatMap(keyed, ids =>
    _.map(lengthClusters(ids, durationTolerance), cluster =>
      groupFinding(`Same song ${perSong[cluster[0]].TPE1} - ${perSong[cluster[0]].TIT2}`, cluster)
    )
  );
  // a group found by a track id is not listed again by ISRC, nor one found by an id by name
  const key = ({ files }) => _.sortBy(files).join('\n');
  const seen = new Set(_.map([...spotify, ...musicbrainz], key));
  const recordings = _.reject(isrc, group => seen.has(key(group)));
  _.each(recordings, group => seen.add(key(group)));
  return [
    ...spotify,
    ...musicbrainz,
    ...recordings,
    ..._.reject(named, group => seen.has(key(group)))
  ];
};

/**
 * The duplicates findings check --fix acts on: one whose files are in a group planDuplicates has
 * something to do for (judged on the groups joined, as --fix plans them). Copies kept on purpose (an
 * album and its unrated compilation copy) are no finding. Audio is read from mpd.baseDirectory where
 * a rule needs it (numbered and tied copies).
 */
const actionableDuplicates = ({ db, config, findings }) => {
  const baseDirectory = _.get(config, 'mpd.baseDirectory');
  const planned = planDuplicates(duplicateGroups(db, findings), {
    baseDirectory: baseDirectory ? path.resolve(baseDirectory) : undefined
  });
  const acting = new Set(_.flatMap(planned, group => _.map(group.files, 'path')));
  return _.filter(findings, ({ files }) => _.some(files, file => acting.has(file)));
};

// shortest side (pixels) under which a cover a song came with counts as low resolution
const defaultCoverMinSize = 500;

/**
 * The Spotify album image of each folder (relative path): the one most of its songs have, the first by
 * value on a tie, so an album gets one cover even when a few songs are matched to another release.
 */
const folderImages = db => {
  const rows = db
    .prepare(
      `SELECT s.path, t.value AS image FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE t.frame_id = 'TXXX.sp_album_image' AND t.value != ''`
    )
    .all();
  return new Map(
    _.map(
      _.groupBy(rows, row => path.dirname(row.path)),
      (group, dir) => [
        dir,
        _.head(
          _.orderBy(
            _.toPairs(_.countBy(group, 'image')),
            [([, count]) => count, ([value]) => value],
            ['desc', 'asc']
          )
        )[0]
      ]
    )
  );
};

/**
 * Songs whose embedded cover check --fix can improve: songs without one (no APIC frame), each with the
 * Spotify album image it embeds (sp_album_image) when the song was matched on Spotify, else for a
 * single (sync.beetsConfig's path rules) the default image (library.defaultCover, cover: 'default');
 * singles matched on Spotify that still carry the default image; and songs whose embedded cover is
 * broken (no image a program can show, coverState), each with what can replace it: the cover image in
 * its folder (folder) and the Spotify album image (image), check --fix taking the larger; and songs whose
 * cover of their own is smaller than check.coverMinSize on its shortest side, when the folder's cover
 * image is larger or a Spotify image is known, check --fix taking the larger of them only when it is
 * larger than the cover (replace.area). A song in an album folder gets the Spotify image most of the
 * folder's songs have (folderImage), so a song matched to a single or a compilation never brings that
 * cover into its album, and the album keeps one cover. Embedded covers are read from the files' tags.
 */
const artwork = ({ db, config }) => {
  const layouts = beetsLayouts(config);
  const baseDirectory = path.resolve(_.get(config, 'mpd.baseDirectory', '/'));
  const withDefault = Boolean(defaultCover(config));
  const spotifyCover = album => `Spotify has the ${album ? `"${album}" ` : ''}cover`;
  const rows = db
    .prepare(
      `SELECT songs.path,
         (SELECT value FROM song_tags i WHERE i.song_id = songs.id
           AND i.frame_id = 'TXXX.sp_album_image' LIMIT 1) AS image,
         (SELECT value FROM song_tags a WHERE a.song_id = songs.id
           AND a.frame_id = 'TXXX.sp_album' LIMIT 1) AS album,
         EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = songs.id AND t.frame_id = 'APIC') AS covered
       FROM check_scope s JOIN songs ON songs.id = s.id
       ORDER BY songs.path`
    )
    .all();
  const minSize = _.get(config, 'check.coverMinSize', defaultCoverMinSize);
  const folderImage = folderImages(db);
  const folderSizes = new Map();
  // the folder cover image of a song and its size, read once per folder
  const folderOf = absolute => {
    const dir = path.dirname(absolute);
    if (!folderSizes.has(dir)) {
      const folder = folderCover(absolute);
      let info;
      try {
        info = folder ? imageInfo(fs.readFileSync(folder)) : null;
      } catch {
        info = null;
      }
      folderSizes.set(dir, { folder: info ? folder : null, info });
    }
    return folderSizes.get(dir);
  };
  return _.compact(
    _.map(rows, ({ path: file, image, album, covered }) => {
      const single = isSingle(layouts, file);
      if (!covered) {
        if (image) {
          return { file, detail: `no cover, ${spotifyCover(album)}`, image };
        }
        return single && withDefault
          ? {
              file,
              detail: 'no cover, gets the default image (not matched on Spotify)',
              cover: 'default'
            }
          : { file, detail: 'no cover, and no Spotify album image (not matched on Spotify)' };
      }
      const absolute = path.join(baseDirectory, file);
      const embedded = embeddedCover(absolute);
      const state = coverState(embedded, config);
      if (state === 'broken') {
        const folder = folderCover(absolute);
        const replacements = _.compact([
          folder ? path.basename(folder) : null,
          image ? 'the Spotify album cover' : null
        ]);
        return {
          file,
          detail: replacements.length
            ? `broken embedded cover, replaced by ${replacements.join(' or ')}${replacements.length > 1 ? ', the larger' : ''}`
            : 'broken embedded cover, and no cover image in its folder or Spotify album image',
          replace: { folder, image: image || null }
        };
      }
      if (single && image && withDefault && state === 'default') {
        return { file, detail: `the default image, ${spotifyCover(album)}`, image };
      }
      const info = state === 'own' || state === 'spotify' ? imageInfo(embedded.imageBuffer) : null;
      if (info && Math.min(info.width, info.height) < minSize) {
        const { folder, info: folderInfo } = folderOf(absolute);
        const area = info.width * info.height;
        const larger = folder && folderInfo.width * folderInfo.height > area ? folder : null;
        const spotifyImage = single ? image : folderImage.get(path.dirname(file)) || null;
        if (!larger && !spotifyImage) {
          return null;
        }
        const replacements = _.compact([
          larger ? `${path.basename(larger)} (${folderInfo.width}x${folderInfo.height})` : null,
          spotifyImage ? 'the Spotify album cover' : null
        ]);
        return {
          file,
          detail: `low resolution cover (${info.width}x${info.height}), replaced by ${replacements.join(' or ')}${replacements.length > 1 ? ', the larger' : ' when larger'}`,
          replace: { folder: larger, image: spotifyImage, area }
        };
      }
      return null;
    })
  );
};

module.exports = {
  artwork,
  standardFrames,
  caseVariants,
  editDistance,
  rare,
  actionableDuplicates,
  duplicates,
  encoding,
  leftoverSpotifyFrame,
  looksGarbled,
  musicbrainzIds,
  nameKey,
  nameTarget,
  names,
  rating,
  spotifyId,
  standard,
  withScope
};
