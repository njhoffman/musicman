const _ = require('lodash');
const fs = require('fs');
const os = require('os');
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
// fanart.tv sets no limit it publishes; two requests a second keeps a full fetch gentle
const fanartSpacing = 500;
// the most pictures of each kind kept from fanart.tv, the most liked first (a popular artist has dozens)
const defaultFanartLimit = 4;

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

/**
 * The fanart.tv keys: FANART_API_KEY (a project's key, needed) and FANART_CLIENT_KEY (a personal key, which
 * shows pictures sooner after they are added), from the environment or ~/.config/musicman/fanart.env;
 * { apiKey: null } without one. The file is read, never printed.
 */
const fanartKeys = (env = process.env, read = fs.readFileSync) => {
  let text = '';
  try {
    text = read(
      path.join(
        env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
        'musicman',
        'fanart.env'
      ),
      'utf8'
    );
  } catch {
    text = '';
  }
  const fromFile = name => {
    const [, value = ''] =
      new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\s]+)`, 'm').exec(text) || [];
    return value || null;
  };
  return {
    apiKey: env.FANART_API_KEY || fromFile('FANART_API_KEY'),
    clientKey: env.FANART_CLIENT_KEY || fromFile('FANART_CLIENT_KEY')
  };
};

/**
 * fanart.tv, by MusicBrainz id: its artist thumbs as portraits and its HD backgrounds (1920x1080) as
 * backgrounds, at most limit of each, the most liked first. An artist fanart.tv does not know is a 404:
 * no pictures, not a failure. The address holds the keys, so it is never shown.
 */
const fanartTv = ({
  apiKey,
  clientKey = null,
  limit = defaultFanartLimit,
  json = jsonFetcher({ spacing: fanartSpacing })
}) => {
  const kinds = [
    ['artistthumb', 'portrait'],
    ['artistbackground', 'background']
  ];
  return async ({ mbid }) => {
    if (!mbid) {
      return [];
    }
    const params = new URLSearchParams(
      _.omitBy({ api_key: apiKey, client_key: clientKey }, _.isNil)
    );
    let body;
    try {
      body = await json(`https://webservice.fanart.tv/v3/music/${mbid}?${params}`, 'fanart.tv');
    } catch (err) {
      if (/answered 404/.test(err.message)) {
        return [];
      }
      throw err;
    }
    return _.flatMap(kinds, ([field, kind]) =>
      _.map(
        _.take(
          _.orderBy(
            _.filter(_.get(body, field) || [], image =>
              /^https?:\/\//.test(_.get(image, 'url') || '')
            ),
            [image => Number(image.likes) || 0],
            ['desc']
          ),
          limit
        ),
        image => ({ kind, source: 'fanarttv', origin: image.url, url: image.url })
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
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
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
  defaultFanartLimit,
  fanartKeys,
  fanartTv,
  musicBrainzBySpotify,
  ownFiles,
  spotifyPhoto,
  theAudioDb
};
