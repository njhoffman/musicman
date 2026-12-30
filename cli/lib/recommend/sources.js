const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cached } = require('./store.js');
const { userAgent } = require('../youtube/musicbrainz.js');
const { artistNames } = require('../youtube/videos.js');

/**
 * Where similar songs come from. Each source has a name, a weight (how much its word counts), and
 * similar(seed): the songs like { artist, title, mbid, artistMbid } as [{ artist, title, score }], score 0 to 1. Last.fm needs
 * an API key (LASTFM_API_KEY, or in ~/.config/musicman/lastfm.env) and is left out without one. Answers are kept
 * for a while (store.js), and only artist and song names are sent.
 */

const timeoutMs = 15000;
const defaultRetries = 2;
// failures in a row after which a source is left out of the rest of the run
const maxFailures = 3;
const cacheDays = { song: 30, artist: 7 };

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// the key, from the environment or the file next to the Spotify one; null without one
const lastfmKey = (env = process.env, read = fs.readFileSync) => {
  if (env.LASTFM_API_KEY) {
    return env.LASTFM_API_KEY;
  }
  const directory = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  try {
    const text = read(path.join(directory, 'musicman', 'lastfm.env'), 'utf8');
    const [, key = ''] = /^\s*(?:export\s+)?LASTFM_API_KEY\s*=\s*["']?([^"'\s]+)/m.exec(text) || [];
    return key || null;
  } catch {
    return null;
  }
};

// a function fetching JSON, its requests at least spacing ms apart, retried when the service is busy; an
// answer that is an error with a body ({ error }: MusicBrainz' 404 for an address it does not know, Last.fm's
// codes) is returned for the caller to read, but a service still busy after the retries (429, 5xx) throws,
// whatever its body, so it is never taken for an answer that nothing is there
const jsonFetcher = ({
  fetchImpl = fetch,
  sleep = wait,
  now = Date.now,
  spacing = 250,
  retries = defaultRetries
}) => {
  let next = 0;
  return async (url, name) => {
    for (let attempt = 0; ; attempt += 1) {
      const start = Math.max(now(), next);
      next = start + spacing;
      if (start > now()) {
        await sleep(start - now());
      }
      let res;
      try {
        res = await fetchImpl(url, {
          headers: { 'User-Agent': userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        // the address can hold the key, so it stays out of the message
        if (attempt >= retries) {
          throw new Error(`${name} did not answer: ${err.name}`, { cause: err });
        }
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(1000 * 2 ** (attempt + 1));
        continue;
      }
      const body = await res.json().catch(() => null);
      if (res.status === 429 || res.status >= 500 || (!res.ok && !_.get(body, 'error'))) {
        throw new Error(`${name} answered ${res.status}`);
      }
      return body;
    }
  };
};

const list = value => (_.isNil(value) ? [] : [].concat(value));
const sameArtist = (a, b) => _.intersection(artistNames(a), artistNames(b)).length > 0;

// Last.fm answers that a song or artist is unknown with this code; the others are about the key or the plan
const lastfmUnknown = 6;

/** Last.fm: songs its listeners play with this one, else the top songs of similar artists. */
const lastfmSource = ({ key, db, json }) => {
  const call = async params => {
    const query = new URLSearchParams({
      ...params,
      autocorrect: '1',
      api_key: key,
      format: 'json'
    });
    const body = await json(`https://ws.audioscrobbler.com/2.0/?${query}`, 'Last.fm');
    if (_.get(body, 'error') && body.error !== lastfmUnknown) {
      throw Object.assign(new Error(`Last.fm: ${body.message || `error ${body.error}`}`), {
        fatal: true
      });
    }
    return body;
  };
  const likeArtist = async artist => {
    const body = await call({ method: 'artist.getSimilar', artist, limit: '5' });
    const songs = [];
    for (const { name, match } of list(_.get(body, 'similarartists.artist'))) {
      const top = await call({ method: 'artist.getTopTracks', artist: name, limit: '4' });
      _.each(_.take(list(_.get(top, 'toptracks.track')), 4), track =>
        songs.push({ artist: name, title: track.name, score: Number(match) * 0.5 })
      );
    }
    return songs;
  };
  return {
    name: 'Last.fm',
    weight: 1,
    similar: ({ artist, title }) =>
      cached(db, `lastfm:${_.toLower(artist)}|${_.toLower(title)}`, cacheDays.song, async () => {
        const body = await call({ method: 'track.getSimilar', artist, track: title, limit: '50' });
        const songs = _.map(list(_.get(body, 'similartracks.track')), track => ({
          artist: _.get(track, 'artist.name'),
          title: track.name,
          score: Number(track.match) || 0
        }));
        return songs.length > 0 ? songs : likeArtist(artist);
      })
  };
};

const listenBrainzAlgorithm =
  'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30';

/**
 * ListenBrainz: songs its listeners play in one sitting with this one, found by its MusicBrainz recording id; for a
 * song it knows too little of, popular songs of artists like this one's.
 */
const listenBrainzSource = ({ db, json }) => {
  const likeArtist = id =>
    cached(db, `listenbrainz:artist:${id}`, cacheDays.song, async () => {
      const radio = new URLSearchParams({
        mode: 'easy',
        max_similar_artists: '8',
        max_recordings_per_artist: '4',
        pop_begin: '85',
        pop_end: '100'
      });
      const artists = await json(
        `https://api.listenbrainz.org/1/lb-radio/artist/${id}?${radio}`,
        'ListenBrainz'
      );
      const ids = _.map(_.flatten(_.values(artists)), 'recording_mbid');
      if (ids.length === 0) {
        return [];
      }
      const query = new URLSearchParams({ recording_mbids: ids.join(','), inc: 'artist' });
      const named = await json(
        `https://api.listenbrainz.org/1/metadata/recording/?${query}`,
        'ListenBrainz'
      );
      return _.map(_.values(named), ({ artist, recording }) => ({
        artist: _.get(artist, 'name'),
        title: _.get(recording, 'name'),
        score: 0.5
      }));
    });
  const likeSong = async mbid =>
    cached(db, `listenbrainz:${mbid}`, cacheDays.song, async () => {
      const query = new URLSearchParams({
        recording_mbids: mbid,
        algorithm: listenBrainzAlgorithm
      });
      const body = await json(
        `https://labs.api.listenbrainz.org/similar-recordings/json?${query}`,
        'ListenBrainz'
      );
      const rows = _.filter(body, row => row && row.recording_name);
      const most = _.max(_.map(rows, 'score')) || 1;
      return _.map(rows, row => ({
        artist: row.artist_credit_name,
        title: row.recording_name,
        score: (row.score || 0) / most
      }));
    });
  return {
    name: 'ListenBrainz',
    weight: 0.9,
    similar: async ({ mbid, artistMbid }) => {
      const songs = mbid ? await likeSong(mbid) : [];
      return songs.length === 0 && artistMbid ? likeArtist(artistMbid) : songs;
    }
  };
};

/** Deezer: the radio of the song's artist, which mixes their songs with those of similar artists. */
const deezerSource = ({ db, json }) => {
  const get = async url => {
    const body = await json(`https://api.deezer.com/${url}`, 'Deezer');
    if (_.get(body, 'error')) {
      throw new Error(`Deezer: ${body.error.message || 'no answer'}`);
    }
    return _.get(body, 'data', []);
  };
  return {
    name: 'Deezer',
    weight: 0.6,
    similar: ({ artist }) =>
      cached(db, `deezer:${_.toLower(artist)}`, cacheDays.artist, async () => {
        const found = await get(`search/artist?${new URLSearchParams({ q: artist, limit: '5' })}`);
        const match = _.find(found, ({ name }) => sameArtist(name, artist));
        if (!match) {
          return [];
        }
        return _.map(await get(`artist/${match.id}/radio?limit=25`), track => ({
          artist: _.get(track, 'artist.name'),
          title: track.title,
          score: 0.6
        }));
      })
  };
};

/**
 * The sources there are, and similarTo(seeds, { onProgress }): what each says of each seed, as
 * [{ source, weight, seed, songs }]. A source that fails maxFailures times in a row, or refuses the key, is left
 * out of the rest (warn says so).
 */
const createSources = ({ db, env = process.env, fetchImpl, sleep, warn = _.noop }) => {
  const json = spacing => jsonFetcher({ fetchImpl, sleep, spacing });
  const key = lastfmKey(env);
  const sources = _.compact([
    key && lastfmSource({ key, db, json: json(250) }),
    listenBrainzSource({ db, json: json(500) }),
    deezerSource({ db, json: json(150) })
  ]);
  const askSource = async (source, seeds, onSeed) => {
    const found = [];
    let failures = 0;
    for (const seed of seeds) {
      try {
        const songs = await source.similar(seed);
        failures = 0;
        if (songs.length > 0) {
          found.push({ source: source.name, weight: source.weight, seed, songs });
        }
      } catch (err) {
        failures += 1;
        if (err.fatal || failures >= maxFailures) {
          warn(`${err.message}; ${source.name} is left out`);
          break;
        }
      }
      onSeed();
    }
    return found;
  };
  return {
    names: _.map(sources, 'name'),
    similarTo: async (seeds, { onProgress = _.noop } = {}) => {
      let done = 0;
      const total = seeds.length * sources.length;
      const all = await Promise.all(
        _.map(sources, source =>
          askSource(source, seeds, () => {
            done += 1;
            onProgress(done, total);
          })
        )
      );
      return _.flatten(all);
    }
  };
};

module.exports = {
  createSources,
  deezerSource,
  jsonFetcher,
  lastfmKey,
  lastfmSource,
  listenBrainzSource
};
