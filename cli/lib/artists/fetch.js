const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { imageSize, kindOfSize } = require('./imageSize.js');
const { download } = require('./sources.js');
const {
  byId,
  findArtist,
  hasPicture,
  markChecked,
  mbidPattern,
  picturesOf,
  saveArtist,
  savePicture,
  setMbid,
  spotifyIdPattern
} = require('./store.js');

/** Looking artists' pictures up, keeping them, and finding the artist a name, id or address means. */

// the pictures default to $XDG_DATA_HOME/musicman/artists, a folder per artist (its id in the database)
const pictureDirectory = (config, env = process.env) =>
  _.get(config, 'artistPictures.directory') ||
  path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'musicman', 'artists');

const shortHash = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 10);

// written whole or not at all, so a cut download is fetched again next time
const writeWhole = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.part`, data);
  fs.renameSync(`${file}.part`, file);
};

/**
 * Keeps one candidate of a source (sources.js): a file of the artist's own stays where it is, Spotify's saved
 * photo is copied, anything else is downloaded into the artist's folder. Returns whether it was new.
 */
const keepCandidate = async ({ db, artist, candidate, directory, fetchImpl }) => {
  if (hasPicture(db, artist.id, candidate.origin)) {
    return false;
  }
  let file;
  let data;
  if (candidate.file) {
    file = candidate.file;
    data = fs.readFileSync(file);
  } else if (candidate.copy) {
    data = fs.readFileSync(candidate.copy);
    file = path.join(
      directory,
      `${artist.id}`,
      `${candidate.source}-${shortHash(candidate.origin)}${path.extname(candidate.copy) || '.jpg'}`
    );
    writeWhole(file, data);
  } else {
    const fetched = await download(candidate.url, { fetchImpl });
    data = fetched.data;
    file = path.join(
      directory,
      `${artist.id}`,
      `${candidate.source}-${shortHash(candidate.origin)}${fetched.ext}`
    );
    writeWhole(file, data);
  }
  const size = imageSize(data);
  return savePicture(db, artist.id, {
    kind: candidate.kind || kindOfSize(size),
    source: candidate.source,
    origin: candidate.origin,
    file,
    width: _.get(size, 'width', null),
    height: _.get(size, 'height', null)
  });
};

/**
 * Looks an artist's pictures up (artist a row of the artists table) and keeps the new ones: its own files
 * (folders, absolute), then TheAudioDB by its MusicBrainz id (found from its Spotify id when the tags give
 * none), then Spotify's photo. A source that fails is noted and the others go on; the artist is marked
 * failed then, so the next fetch asks again. Returns { artist, added, failures }.
 * sources: { theAudioDb, fanartTv, musicBrainz, spotify } (sources.js), each optional.
 */
const lookUpArtist = async ({
  db,
  artist,
  folders = [],
  sources,
  ownFiles,
  directory,
  fetchImpl = fetch,
  now = () => new Date()
}) => {
  const failures = [];
  let added = 0;
  let current = artist;
  const attempt = async (name, step) => {
    try {
      return await step();
    } catch (err) {
      failures.push(`${name}: ${err.message}`);
      return null;
    }
  };
  // a picture whose address is gone (404, 410) is passed over: the source answered, and asking it again
  // would find the same stale address
  const keepAll = async candidates => {
    for (const candidate of candidates || []) {
      const kept = await attempt(candidate.source, () =>
        keepCandidate({ db, artist: current, candidate, directory, fetchImpl }).catch(err => {
          if ([404, 410].includes(err.status)) {
            return false;
          }
          throw err;
        })
      );
      added += kept ? 1 : 0;
    }
  };
  await keepAll(ownFiles ? ownFiles(folders) : []);
  if (!current.mbid && current.spotifyId && sources.musicBrainz) {
    const mbid = await attempt('MusicBrainz', () => sources.musicBrainz(current.spotifyId));
    if (mbid) {
      current = setMbid(db, current.id, mbid);
    }
  }
  if (sources.theAudioDb && current.mbid) {
    await keepAll(await attempt('TheAudioDB', () => sources.theAudioDb(current)));
  }
  if (sources.fanartTv && current.mbid) {
    await keepAll(await attempt('fanart.tv', () => sources.fanartTv(current)));
  }
  if (sources.spotify && current.spotifyId) {
    await keepAll(await attempt('Spotify', () => sources.spotify(current)));
  }
  const kept = picturesOf(db, current.id).length;
  markChecked(db, current.id, {
    status: failures.length > 0 ? 'failed' : kept > 0 ? 'found' : 'none',
    error: failures.length > 0 ? failures.join('; ') : null,
    now: now()
  });
  return { artist: byId(db, current.id), added, failures };
};

// a Spotify artist's id from spotify:artist:ID, its open.spotify.com address, or the bare id
const spotifyIdOf = text => {
  const trimmed = _.trim(text);
  const [, id] =
    /^spotify:artist:([0-9A-Za-z]{22})$/.exec(trimmed) ||
    /open\.spotify\.com\/(?:intl-[a-z-]+\/)?artist\/([0-9A-Za-z]{22})/.exec(trimmed) ||
    [];
  if (id) {
    return id;
  }
  return spotifyIdPattern.test(trimmed) ? trimmed : null;
};

/**
 * The artist a query means, as a row (created for an artist met only now): a MusicBrainz id, a Spotify id or
 * address, or a name. A name the library does not know is looked for on Spotify (its exact name first, else
 * its best match); null when nothing is found. spotify: spotifyPhoto (sources.js), for the name of an id.
 */
const resolveArtist = async ({ db, query, spotify = null, search = null }) => {
  const text = _.trim(query);
  const mbid = mbidPattern.test(_.toLower(text)) ? _.toLower(text) : null;
  if (mbid) {
    return findArtist(db, { mbid }) || saveArtist(db, { name: mbid, mbid });
  }
  const spotifyId = spotifyIdOf(text);
  if (spotifyId) {
    const known = findArtist(db, { spotifyId });
    if (known) {
      return known;
    }
    const info = spotify && spotify.available ? await spotify.artistInfo(spotifyId) : null;
    return saveArtist(db, { name: _.get(info, 'name') || spotifyId, spotifyId });
  }
  const known = findArtist(db, { name: text });
  if (known) {
    return known;
  }
  const found = search ? await search(text) : null;
  return found ? saveArtist(db, { name: found.name, spotifyId: found.id }) : null;
};

module.exports = { keepCandidate, lookUpArtist, pictureDirectory, resolveArtist, spotifyIdOf };
