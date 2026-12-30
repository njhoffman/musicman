const _ = require('lodash');
const fs = require('fs');
const path = require('path');
const NodeId3 = require('node-id3');

const { execBeet, groupingHintFrame, sortedGroupings } = require('../beets/sort.js');
const { updateTags } = require('../metadata/write.js');
const { importConfigArgs } = require('../sync/import.js');
const {
  downloadArgs,
  execOutput,
  readInfo,
  removeVideoFiles,
  runShown
} = require('../youtube/import.js');
const { videoUrl } = require('../youtube/videos.js');
const { nameKey } = require('./library.js');

/**
 * Albums from YouTube Music into the library: the album is searched for, taken only when its songs are those of a
 * release MusicBrainz has, downloaded, tagged from that release, and imported with beets as it is, which files it
 * under its unsorted folder (Unrated/<artist>/<year> - <album>).
 */

// search results looked at
const mostResults = 3;
// how far a song's length may be off, in seconds, and the share of songs that must agree in length and in title
const lengthSlack = 10;
const sureShare = 0.9;
const sureTitles = 0.8;
// tries at downloading a song
const attempts = 4;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const discographyDirectory = config => path.join(config.sync.downloadDirectory, 'discography');

const ytdlpList = async (url, extra, exec) =>
  JSON.parse(await exec('yt-dlp', ['--flat-playlist', '-J', '--no-warnings', ...extra, '--', url]));

/** The albums YouTube Music finds: [{ title, tracks: [{ id, title, duration }] }]. */
const searchAlbums = async ({ artist, title }, { exec = execOutput } = {}) => {
  const query = encodeURIComponent(`${artist} ${title}`);
  const { entries } = await ytdlpList(
    `https://music.youtube.com/search?q=${query}#albums`,
    ['--playlist-end', `${mostResults}`],
    exec
  );
  const albums = [];
  for (const { url } of _.take(_.compact(entries), mostResults)) {
    const album = await ytdlpList(url, [], exec).catch(() => null);
    if (album) {
      albums.push({
        title: `${album.title || ''}`.replace(/^(Album|EP|Single) - /, ''),
        tracks: _.map(_.compact(album.entries), entry => _.pick(entry, ['id', 'title', 'duration']))
      });
    }
  }
  return albums;
};

const creditName = credits =>
  _.map(credits, ({ name, joinphrase = '' }) => `${name}${joinphrase}`).join('');

// the songs of a MusicBrainz release in order, over all its discs
const releaseTracks = release =>
  _.flatMap(release.media, (medium, disc) =>
    _.map(medium.tracks, track => ({
      title: track.title,
      artist: creditName(track['artist-credit'] || release['artist-credit']),
      artistId: _.get(track, ['artist-credit', 0, 'artist', 'id'], null),
      seconds: track.length ? track.length / 1000 : null,
      position: track.position,
      of: medium.tracks.length,
      disc: disc + 1,
      discs: release.media.length,
      id: track.id,
      recordingId: _.get(track, 'recording.id', null)
    }))
  );

const share = (items, agrees) => (items.length ? _.filter(items, agrees).length / items.length : 0);

// whether one title is the other, or it with something added (Title - Remastered 2011)
const sameTitle = (a, b) => {
  const [short, long] = _.sortBy([nameKey(a), nameKey(b)], 'length');
  return short !== '' && (short === long || (short.length >= 4 && long.startsWith(short)));
};

/**
 * The release (of releases) and the album (of albums) that are the same: as many songs, in the same order, with the
 * same titles and lengths. { release, album, tracks }, each track the release's with its video; or null.
 */
const matchAlbum = (releases, albums) => {
  for (const album of albums) {
    const found = _.compact(
      _.map(releases, release => {
        const tracks = releaseTracks(release);
        const pairs = _.zip(tracks, album.tracks);
        if (
          tracks.length === 0 ||
          tracks.length !== album.tracks.length ||
          !_.every(album.tracks, ({ id, duration }) => id && duration) ||
          share(pairs, ([track, video]) => sameTitle(track.title, video.title)) < sureTitles
        ) {
          return null;
        }
        const timed = _.filter(pairs, ([{ seconds }]) => seconds);
        const off = _.map(timed, ([{ seconds }, { duration }]) => Math.abs(seconds - duration));
        return share(off, seconds => seconds <= lengthSlack) >= sureShare
          ? {
              release,
              album,
              off: _.mean(off),
              tracks: _.map(pairs, ([track, video]) => ({ ...track, videoId: video.id }))
            }
          : null;
      })
    );
    if (found.length > 0) {
      return _.omit(_.minBy(found, 'off'), 'off');
    }
  }
  return null;
};

/**
 * The grouping hint for an artist's album: the grouping most of the artist's library songs have, as its Artists
 * grouping when beets has a path rule for that (IndieRock.Singles gives IndieRock.Artists); null without one.
 */
const albumGrouping = (db, artist, beets) => {
  const rules = sortedGroupings(beets);
  const rows = db
    .prepare(
      `SELECT g.value AS grouping FROM song_tags a
       JOIN song_tags g ON g.song_id = a.song_id AND g.frame_id = 'TIT1'
       WHERE a.frame_id IN ('TPE1', 'TPE2') AND a.value = ? COLLATE NOCASE AND g.value <> ''
       GROUP BY g.value ORDER BY COUNT(DISTINCT a.song_id) DESC, g.value`
    )
    .all(artist);
  const names = _.map(rows, ({ grouping }) => `${grouping.split('.')[0]}.Artists`);
  return _.find(names, name => rules.has(name)) || null;
};

// the ID3 frames of a song of an album { artist, artistId, title, year, id, type } as in release
const albumFrames = (track, { item, release, hint }) => {
  const text = {
    yt_video_id: track.videoId,
    yt_url: videoUrl(track.videoId),
    'MusicBrainz Album Id': release.id,
    'MusicBrainz Album Artist Id': item.artistId,
    'MusicBrainz Artist Id': track.artistId,
    'MusicBrainz Release Group Id': item.id,
    'MusicBrainz Release Track Id': track.id,
    'MusicBrainz Album Type': item.type,
    'MusicBrainz Album Status': 'Official',
    [groupingHintFrame.slice(5)]: hint
  };
  return {
    TPE1: track.artist || item.artist,
    TPE2: item.artist,
    TIT2: track.title,
    TALB: item.title,
    TYER: item.year,
    TORY: item.year,
    TRCK: `${track.position}/${track.of}`,
    TPOS: `${track.disc}/${track.discs}`,
    ...(track.recordingId
      ? {
          UFID: [
            {
              ownerIdentifier: 'http://musicbrainz.org',
              identifier: Buffer.from(track.recordingId)
            }
          ]
        }
      : {}),
    userDefinedText: _.map(_.omitBy(text, _.isNil), (value, description) => ({
      description,
      value
    }))
  };
};

// saves a video's audio; YouTube refuses some downloads, and mostly gives them when asked anew
const download = async (id, directory, { run, readVideo, sleep }) => {
  const infoFile = path.join(directory, `${id}.info.json`);
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.writeFileSync(infoFile, JSON.stringify(await readVideo(id)));
      await run('yt-dlp', downloadArgs(infoFile, directory));
      return;
    } catch (err) {
      if (attempt >= attempts) {
        // the half saved files; the songs saved whole wait for the next run
        removeVideoFiles(directory, id);
        throw err;
      }
      await sleep(5000 * attempt);
    } finally {
      fs.rmSync(infoFile, { force: true });
    }
  }
};

const isTagged = file =>
  fs.existsSync(file) && Boolean(NodeId3.read(file, { include: ['TALB'], noRaw: true }).album);

/**
 * Downloads the songs of an album found (matchAlbum) and imports them with beets, all or none: a song that fails
 * throws, and what was downloaded waits for the next run. onTrack(track, number, total) reports each. Returns how
 * many songs were imported.
 */
const importAlbum = async (
  item,
  { release, tracks },
  {
    config,
    hint = null,
    run = runShown,
    readVideo = readInfo,
    runBeet = execBeet,
    writeTags = updateTags,
    sleep = wait,
    onTrack = _.noop
  }
) => {
  const directory = path.join(discographyDirectory(config), item.id);
  fs.mkdirSync(directory, { recursive: true });
  const files = _.map(tracks, ({ videoId }) => path.join(directory, `${videoId}.mp3`));
  for (const [i, track] of tracks.entries()) {
    onTrack(track, i + 1, tracks.length);
    // a song is tagged once it is downloaded whole
    if (!isTagged(files[i])) {
      await download(track.videoId, directory, { run, readVideo, sleep });
      if (!fs.existsSync(files[i])) {
        throw new Error(`yt-dlp saved nothing for ${track.title}`);
      }
    }
    const result = writeTags(albumFrames(track, { item, release, hint }), files[i]);
    if (result instanceof Error) {
      throw result;
    }
  }
  // only the album's songs, not what an earlier run left that matched another release
  const strays = _.filter(
    fs.readdirSync(directory),
    name => name.endsWith('.mp3') && !files.includes(path.join(directory, name))
  );
  _.each(strays, name => fs.rmSync(path.join(directory, name)));
  const log = path.join(discographyDirectory(config), 'beets-import.log');
  fs.rmSync(log, { force: true });
  await runBeet([...importConfigArgs(config), 'import', '-q', '-A', '-l', log, directory]);
  const left = _.filter(files, file => fs.existsSync(file));
  if (left.length > 0) {
    const reason = fs.existsSync(log)
      ? _.last(_.trim(fs.readFileSync(log, 'utf8')).split('\n'))
      : '';
    throw new Error(
      `beets left ${left.length} of ${files.length} songs in ${directory}${reason ? ` (${reason})` : ''}`
    );
  }
  fs.rmSync(directory, { recursive: true, force: true });
  return files.length;
};

module.exports = { albumFrames, albumGrouping, importAlbum, matchAlbum, searchAlbums };
