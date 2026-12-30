const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const { execBeet, groupingHintFrame, sortedGroupings } = require('../beets/sort.js');
const { importConfigArgs, parseBeetsLog } = require('../sync/import.js');
const { updateTags } = require('../metadata/write.js');
const globalTags = require('musicman-common/config/tags.json');
const { videoIdOf } = require('./links.js');
const { guessTags } = require('./tags.js');
const { findVideo, isAudioOnly, videoUrl, videoUrlName } = require('./videos.js');
const { lookupRelease } = require('./musicbrainz.js');

/**
 * musicman youtube: YouTube videos into the library as unsorted singles. Each video's info is read
 * (yt-dlp -J), its artist and title guessed (tags.js), its album and year looked up on MusicBrainz,
 * and a grouping hint taken from the artist's songs in the library; the audio is saved as mp3 with
 * the thumbnail as its cover, tagged, and imported with beets as is, like sync --import does with
 * spotDL's downloads. The video id (yt_video_id) marks the song, so a video is imported once.
 */

const videoIdFrame = 'TXXX.yt_video_id';
const videoUrlFrame = 'TXXX.yt_url';

// where the downloads wait for beets: a folder of the download directory sync --import does not read
const youtubeDirectory = config => path.join(config.sync.downloadDirectory, 'youtube');

const tagFrame = (config, name, fallback) =>
  _.get(_.find(config.tags || [], { name }) || _.find(globalTags, { name }), 'id', fallback);

// video ids already in the library
const importedVideoIds = db =>
  new Set(
    _.map(db.prepare('SELECT value FROM song_tags WHERE frame_id = ?').all(videoIdFrame), 'value')
  );

/**
 * The grouping hint for a song by artist: the grouping most of the artist's library songs have, as
 * its Singles grouping (FolkRock.Artists -> FolkRock.Singles) when beets has a path rule for that, else
 * as it is; null when the library has no grouped song by the artist or beets has no rule for either.
 */
const artistGrouping = (db, artist, beets) => {
  if (!artist) {
    return null;
  }
  const rows = db
    .prepare(
      `SELECT g.value AS grouping, COUNT(*) AS n FROM song_tags a
       JOIN song_tags g ON g.song_id = a.song_id AND g.frame_id = 'TIT1'
       WHERE a.frame_id = 'TPE1' AND a.value = ? COLLATE NOCASE AND g.value != ''
       GROUP BY g.value ORDER BY n DESC, g.value`
    )
    .all(artist);
  const rules = sortedGroupings(beets);
  const top = _.find(rows, ({ grouping }) => rules.has(grouping));
  if (!top) {
    return null;
  }
  const singles = `${top.grouping.split('.')[0]}.Singles`;
  return rules.has(singles) ? singles : top.grouping;
};

// the fewest library songs sharing a genre with a new artist for their grouping to be a guess
const genreSongsNeeded = 3;

/**
 * The grouping hint for a song by an artist the library does not know, from the artist's Spotify genres:
 * the grouping (with a beets rule) of the most library songs whose sp_genres share one of them, as its
 * Singles grouping where beets has a rule for it; null with no genres or fewer than genreSongsNeeded songs.
 */
const genreGrouping = (db, genres, beets) => {
  const wanted = _.uniq(_.compact(_.map(genres, genre => `${genre}`.trim().toLowerCase())));
  if (wanted.length === 0) {
    return null;
  }
  const rows = db
    .prepare(
      `SELECT g.value AS grouping, COUNT(DISTINCT s.song_id) AS n FROM song_tags s
       JOIN song_tags g ON g.song_id = s.song_id AND g.frame_id = 'TIT1'
       WHERE s.frame_id = 'TXXX.sp_genres' AND lower(s.value) IN (${wanted.map(() => '?').join(', ')})
         AND g.value != ''
       GROUP BY g.value ORDER BY n DESC, g.value`
    )
    .all(...wanted);
  const rules = sortedGroupings(beets);
  const top = _.find(rows, ({ grouping, n }) => rules.has(grouping) && n >= genreSongsNeeded);
  if (!top) {
    return null;
  }
  const singles = `${top.grouping.split('.')[0]}.Singles`;
  return rules.has(singles) ? singles : top.grouping;
};

// library songs with the same artist and title, for a warning (another copy is not an error)
const sameSongs = (db, { artist, title }) =>
  _.map(
    db
      .prepare(
        `SELECT s.path FROM songs s
         JOIN song_tags a ON a.song_id = s.id AND a.frame_id = 'TPE1'
         JOIN song_tags t ON t.song_id = s.id AND t.frame_id = 'TIT2'
         WHERE a.value = ? COLLATE NOCASE AND t.value = ? COLLATE NOCASE`
      )
      .all(artist, title),
    'path'
  );

// how long a yt-dlp look-up (-J) and a download may take before they are stopped: a stalled
// connection otherwise holds the run for ever
const lookupTimeoutMs = 3 * 60 * 1000;
const downloadTimeoutMs = 20 * 60 * 1000;

const stoppedAfter = (command, ms) => `${command} was stopped after ${Math.round(ms / 1000)} s`;

// runs a command, resolving with its output
const execOutput = (command, args, { timeoutMs = lookupTimeoutMs } = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout);
        } else if (err.killed) {
          reject(new Error(stoppedAfter(command, timeoutMs)));
        } else {
          reject(
            new Error(`${command} failed: ${(stderr || err.message).trim().split('\n').pop()}`)
          );
        }
      }
    );
  });

// runs a command with its output on the terminal (yt-dlp's progress line)
const runShown = (command, args, { timeoutMs = downloadTimeoutMs } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL'
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve();
      } else if (signal === 'SIGKILL') {
        reject(new Error(stoppedAfter(command, timeoutMs)));
      } else {
        reject(new Error(`${command} exited with ${code}`));
      }
    });
  });

// removes what yt-dlp saved of a video (<id>.mp3, .part, .webm, the thumbnail) after its download failed
const removeVideoFiles = (directory, id) =>
  _.each(
    fs.existsSync(directory) ? fs.readdirSync(directory) : [],
    name => name.startsWith(`${id}.`) && fs.rmSync(path.join(directory, name), { force: true })
  );

/**
 * What failed or skipped downloads left in the youtube and discography folders: the mp3s beets skipped,
 * yt-dlp's leftovers, and the folder of each album whose import did not finish. Absolute paths.
 */
const downloadLeftovers = config =>
  _.flatMap(['youtube', 'discography'], name => {
    const directory = path.join(config.sync.downloadDirectory, name);
    return fs.existsSync(directory)
      ? _.map(fs.readdirSync(directory).sort(), entry => path.join(directory, entry))
      : [];
  });

// the video's info, from yt-dlp -J
const readInfo = async (id, { exec = execOutput } = {}) =>
  JSON.parse(await exec('yt-dlp', ['-J', '--no-playlist', '--no-warnings', '--', videoUrl(id)]));

// a thumbnail cropped to a square around its middle: an auto-generated song's 16:9 thumbnail is its
// cover between black bars. yt-dlp splits --ppa arguments like a shell: the double quotes keep the
// single quotes, which keep ffmpeg from reading the expression's commas as filter separators
const squareCrop = `crop="'if(gt(ih,iw),iw,ih)':'if(gt(iw,ih),ih,iw)'"`;

/**
 * yt-dlp arguments saving a video's audio from its info file as <directory>/<id>.mp3 (the best audio,
 * VBR quality 0) with its thumbnail as a square cover.
 */
const downloadArgs = (infoFile, directory) => [
  '--load-info-json',
  infoFile,
  '-x',
  '--audio-format',
  'mp3',
  '--audio-quality',
  '0',
  '--embed-thumbnail',
  '--convert-thumbnails',
  'jpg',
  '--ppa',
  `ThumbnailsConvertor+ffmpeg_o:-c:v mjpeg -vf ${squareCrop}`,
  '--no-warnings',
  '--quiet',
  '--progress',
  '-o',
  path.join(directory, '%(id)s.%(ext)s')
];

// the ID3 frames written to a download
const downloadFrames = (config, { id, tags, hint, video }) => {
  const text = _.compact([
    { description: videoIdFrame.slice(5), value: id },
    { description: videoUrlFrame.slice(5), value: videoUrl(id) },
    video && { description: videoUrlName, value: video.url },
    hint && { description: groupingHintFrame.slice(5), value: hint }
  ]);
  return _.omitBy(
    {
      [tagFrame(config, 'artist', 'TPE1')]: tags.artist,
      [tagFrame(config, 'title', 'TIT2')]: tags.title,
      [tagFrame(config, 'album', 'TALB')]: tags.album,
      [tagFrame(config, 'year', 'TYER')]: tags.year,
      userDefinedText: text
    },
    value => value === null || value === undefined || value === ''
  );
};

/**
 * Prepares the videos (ids) for the import: each one's info, tags and grouping hint, and why one is
 * skipped (already imported, or its info could not be read). onVideo(status, item) reports each:
 * looking (before its info is read), skipped, or ready. Its music video or performance (video, for
 * video_url) is the video itself, or for one of the audio alone the one found (findVideo).
 */
const prepareVideos = async ({
  db,
  config,
  beets,
  ids,
  readVideo = readInfo,
  lookup = lookupRelease,
  find = findVideo,
  onVideo = _.noop
}) => {
  const imported = importedVideoIds(db);
  const items = [];
  for (const id of _.uniq(ids)) {
    onVideo('looking', { id });
    if (imported.has(id)) {
      const item = { id, status: 'skipped', reason: 'already in the library' };
      onVideo('skipped', item);
      items.push(item);
    } else {
      try {
        const info = await readVideo(id);
        const guessed = guessTags(info);
        let release = null;
        let lookupError = null;
        if (!guessed.album || !guessed.year) {
          try {
            release = await lookup({ ...guessed, duration: info.duration });
          } catch (err) {
            lookupError = err.message;
          }
        }
        const tags = {
          ...guessed,
          album: guessed.album || _.get(release, 'album') || null,
          year: guessed.year || _.get(release, 'year') || null,
          musicbrainz: Boolean(release)
        };
        const song = { ...tags, duration: info.duration };
        let found = { video: { url: videoUrl(id) }, candidates: [] };
        if (isAudioOnly(info, song)) {
          // the video is an extra: a failed search does not stop the import
          found = await find(song).catch(() => ({ video: null, candidates: [] }));
        }
        const item = {
          id,
          info,
          tags,
          video: found.video,
          videoCandidates: found.candidates,
          hint: artistGrouping(db, tags.artist, beets),
          copies: sameSongs(db, tags),
          lookupError,
          status: 'ready'
        };
        onVideo('ready', item);
        items.push(item);
      } catch (err) {
        const item = { id, status: 'skipped', reason: err.message };
        onVideo('skipped', item);
        items.push(item);
      }
    }
  }
  return items;
};

/**
 * Downloads the ready items into the youtube directory, tags them and imports them with beets as
 * singletons, as is. Returns the files beets imported (gone from the directory) and the ones it
 * skipped; an item whose download failed is marked failed. onVideo(status, item): downloading,
 * failed, tagged.
 */
const downloadAndImport = async ({
  config,
  items,
  run = runShown,
  runBeet = execBeet,
  writeTags = updateTags,
  onVideo = _.noop
}) => {
  const directory = youtubeDirectory(config);
  fs.mkdirSync(directory, { recursive: true });
  const tagged = [];
  for (const item of _.filter(items, { status: 'ready' })) {
    const infoFile = path.join(directory, `${item.id}.info.json`);
    const file = path.join(directory, `${item.id}.mp3`);
    onVideo('downloading', item);
    try {
      fs.writeFileSync(infoFile, JSON.stringify(item.info));
      await run('yt-dlp', downloadArgs(infoFile, directory));
      if (!fs.existsSync(file)) {
        throw new Error(`yt-dlp saved no ${path.basename(file)}`);
      }
      const result = writeTags(downloadFrames(config, item), file);
      if (result instanceof Error) {
        throw result;
      }
      Object.assign(item, { file, status: 'tagged' });
      onVideo('tagged', item);
      tagged.push(item);
    } catch (err) {
      Object.assign(item, { status: 'failed', reason: err.message });
      removeVideoFiles(directory, item.id);
      onVideo('failed', item);
    } finally {
      fs.rmSync(infoFile, { force: true });
    }
  }
  if (tagged.length === 0) {
    return { imported: [], skipped: [] };
  }
  const beetsLog = path.join(directory, 'beets-import.log');
  fs.rmSync(beetsLog, { force: true });
  await runBeet([
    ...importConfigArgs(config),
    'import',
    '-s',
    '-q',
    '-A',
    '-l',
    beetsLog,
    ..._.map(tagged, 'file')
  ]);
  const log = parseBeetsLog(fs.existsSync(beetsLog) ? fs.readFileSync(beetsLog, 'utf8') : '');
  const skipped = new Set(_.map(log.skip, 'file'));
  _.each(tagged, item => {
    item.status = !skipped.has(item.file) && !fs.existsSync(item.file) ? 'imported' : 'notImported';
  });
  return {
    imported: _.filter(tagged, { status: 'imported' }),
    skipped: _.filter(tagged, { status: 'notImported' })
  };
};

// the library path (relative) of each video id, after the database update
const libraryPaths = (db, ids) => {
  const select = db.prepare(
    `SELECT s.path FROM songs s JOIN song_tags t ON t.song_id = s.id
     WHERE t.frame_id = ? AND t.value = ? ORDER BY s.id DESC`
  );
  return _.fromPairs(_.map(ids, id => [id, _.get(select.get(videoIdFrame, id), 'path', null)]));
};

module.exports = {
  downloadLeftovers,
  removeVideoFiles,
  artistGrouping,
  genreGrouping,
  downloadAndImport,
  downloadArgs,
  downloadFrames,
  execOutput,
  importedVideoIds,
  libraryPaths,
  prepareVideos,
  readInfo,
  runShown,
  sameSongs,
  videoIdFrame,
  videoIdOf,
  youtubeDirectory
};
