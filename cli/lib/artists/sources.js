const _ = require('lodash');
const fs = require('fs');
const path = require('path');

const { jsonFetcher } = require('../recommend/sources.js');
const { imageSize } = require('./imageSize.js');

/**
 * Where artist pictures come from. Each source answers for an artist ({ name, mbid, spotifyId }) with
 * candidates [{ kind, source, origin, url | file }]: origin says where a picture came from (its address, or
 * its file), so the same one is never kept twice and a banned one stays banned.
 */

// TheAudioDB's free key allows 30 requests a minute
const theAudioDbSpacing = 2100;
// MusicBrainz takes one request a second
const musicBrainzSpacing = 1100;

/** TheAudioDB, by MusicBrainz id: its thumb as the portrait, its fanart and wide thumb as backgrounds. */
const theAudioDb = ({ key = '123', json = jsonFetcher({ spacing: theAudioDbSpacing }) } = {}) => {
  const fields = [
    ['strArtistThumb', 'portrait'],
    ['strArtistFanart', 'background'],
    ['strArtistFanart2', 'background'],
    ['strArtistFanart3', 'background'],
    ['strArtistFanart4', 'background'],
    ['strArtistWideThumb', 'background']
  ];
  return async ({ mbid }) => {
    if (!mbid) {
      return [];
    }
    const body = await json(
      `https://www.theaudiodb.com/api/v1/json/${encodeURIComponent(key)}/artist-mb.php?i=${mbid}`,
      'TheAudioDB'
    );
    const [artist] = _.get(body, 'artists') || [];
    return _.compact(
      _.map(fields, ([field, kind]) =>
        artist && /^https?:\/\//.test(artist[field] || '')
          ? { kind, source: 'theaudiodb', origin: artist[field], url: artist[field] }
          : null
      )
    );
  };
};

/** The MusicBrainz id of a Spotify artist, from the link MusicBrainz keeps to its Spotify page; null when none. */
const musicBrainzBySpotify = ({ json = jsonFetcher({ spacing: musicBrainzSpacing }) } = {}) => {
  const ids = async spotifyId => {
    const resource = `https://open.spotify.com/artist/${spotifyId}`;
    const body = await json(
      `https://musicbrainz.org/ws/2/url?${new URLSearchParams({ resource, inc: 'artist-rels', fmt: 'json' })}`,
      'MusicBrainz'
    );
    // an address MusicBrainz does not know is a 404 with { error }
    return _.uniq(_.compact(_.map(_.get(body, 'relations'), 'artist.id')));
  };
  return async spotifyId => {
    if (!spotifyId) {
      return null;
    }
    const found = await ids(spotifyId);
    // a page linked to several artists says nothing sure about one
    return found.length === 1 ? found[0] : null;
  };
};

/**
 * Spotify's photo of the artist: the one musicman sync saved already (spotify.artistImageDirectory), else
 * the largest the Web API gives (client() the Spotify user client, null without one).
 */
const spotifyPhoto = ({ client = null, imageDirectory = null } = {}) => {
  const artistInfo = async spotifyId => (client ? client().get(`/artists/${spotifyId}`) : null);
  const photos = async ({ spotifyId }) => {
    if (!spotifyId) {
      return [];
    }
    const origin = `spotify:artist:${spotifyId}`;
    const saved = imageDirectory && path.join(imageDirectory, `${spotifyId}.jpg`);
    if (saved && fs.existsSync(saved)) {
      return [{ kind: 'portrait', source: 'spotify', origin, copy: saved }];
    }
    const artist = await artistInfo(spotifyId);
    const url = _.get(artist, 'images[0].url');
    return url ? [{ kind: 'portrait', source: 'spotify', origin, url }] : [];
  };
  return Object.assign(photos, { artistInfo, available: Boolean(client) });
};

// Kodi's layout of an artist's folder
const ownNames = [
  [/^(artist|folder)\.(jpe?g|png|webp)$/i, 'portrait'],
  [/^fanart\d*\.(jpe?g|png|webp)$/i, 'background']
];
const picture = /\.(jpe?g|png|webp)$/i;

/** The pictures in the artist's own folders (absolute): artist.jpg, folder.jpg, fanart.jpg, extrafanart/. */
const ownFiles = folders =>
  _.flatMap(folders, folder => {
    const read = directory => {
      try {
        return fs.readdirSync(directory).sort();
      } catch {
        return [];
      }
    };
    const own = _.compact(
      _.map(read(folder), name => {
        const [, kind] = _.find(ownNames, ([pattern]) => pattern.test(name)) || [];
        const file = path.join(folder, name);
        return kind ? { kind, source: 'file', origin: file, file } : null;
      })
    );
    const extra = _.map(
      _.filter(read(path.join(folder, 'extrafanart')), name => picture.test(name)),
      name => {
        const file = path.join(folder, 'extrafanart', name);
        return { kind: 'background', source: 'file', origin: file, file };
      }
    );
    return [...own, ...extra];
  });

const extensionOf = (contentType, url) => {
  if (/png/i.test(contentType || '')) {
    return '.png';
  }
  if (/webp/i.test(contentType || '')) {
    return '.webp';
  }
  const [, ext] = /\.(png|webp|jpe?g)(?:\?|$)/i.exec(url || '') || [];
  return ext && !/jpe?g/i.test(ext) ? `.${_.toLower(ext)}` : '.jpg';
};

/** The bytes of a picture at url, and the extension its type gives; a failure throws. */
const download = async (url, { fetchImpl = fetch, timeoutMs = 30000 } = {}) => {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (!imageSize(data)) {
    throw new Error('not a JPEG, PNG or WebP picture');
  }
  return { data, ext: extensionOf(response.headers.get('content-type'), url) };
};

module.exports = {
  download,
  extensionOf,
  musicBrainzBySpotify,
  ownFiles,
  spotifyPhoto,
  theAudioDb
};
