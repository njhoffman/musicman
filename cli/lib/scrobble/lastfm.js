const _ = require('lodash');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { userAgent } = require('../youtube/musicbrainz.js');

/**
 * The Last.fm account plays are submitted to. Its keys are in ~/.config/musicman/lastfm.env (or the environment):
 * LASTFM_API_KEY and LASTFM_API_SECRET, of the API account, and LASTFM_SESSION_KEY and LASTFM_USER, which the login
 * writes. Messages never hold them.
 */

const apiUrl = 'https://ws.audioscrobbler.com/2.0/';
const timeoutMs = 15000;
const names = {
  key: 'LASTFM_API_KEY',
  secret: 'LASTFM_API_SECRET',
  session: 'LASTFM_SESSION_KEY',
  user: 'LASTFM_USER'
};
// what Last.fm answers while a login is not approved yet, and when it wants the same asked again later
const notApproved = 14;
const passing = [8, 11, 16, 29];

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const envFile = (env = process.env) =>
  path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'musicman', 'lastfm.env');

const readFile = file => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

const lineOf = name => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=[ \\t]*(.*)$`, 'm');

/** { key, secret, session, user }, null for those missing. */
const credentials = (env = process.env) => {
  const text = readFile(envFile(env));
  return _.mapValues(names, name => {
    const [, value = ''] = lineOf(name).exec(text) || [];
    return env[name] || _.trim(value, ' \t\r\'"') || null;
  });
};

/** Writes the session of a login to lastfm.env, its other lines kept, readable by the user alone. */
const saveSession = ({ session, user }, env = process.env) => {
  const file = envFile(env);
  let text = readFile(file);
  _.each({ [names.session]: session, [names.user]: user }, (value, name) => {
    const line = `${name}=${value}`;
    text = lineOf(name).test(text)
      ? text.replace(lineOf(name), () => line)
      : `${text && !text.endsWith('\n') ? `${text}\n` : text}${line}\n`;
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  fs.chmodSync(`${file}.tmp`, 0o600);
  fs.renameSync(`${file}.tmp`, file);
};

// Last.fm's signature: the parameters by name, then the secret
const signature = (params, secret) =>
  crypto
    .createHash('md5')
    .update(
      `${_.map(_.sortBy(_.toPairs(params), 0), ([name, value]) => `${name}${value}`).join('')}${secret}`,
      'utf8'
    )
    .digest('hex');

// asks Last.fm; the error thrown has Last.fm's code, and passing when asking again later can help
const call = async (params, { key, secret, signed = false, post = false, fetchImpl = fetch }) => {
  const sent = { ..._.omitBy(params, _.isNil), api_key: key };
  const query = new URLSearchParams({
    ...sent,
    ...(signed ? { api_sig: signature(sent, secret) } : {}),
    format: 'json'
  });
  const headers = { 'User-Agent': userAgent };
  let res;
  let body;
  try {
    res = await fetchImpl(post ? apiUrl : `${apiUrl}?${query}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      ...(post ? { method: 'POST', body: query } : {})
    });
    body = await res.json();
  } catch (err) {
    // the address can hold the key, so it stays out of the message
    throw Object.assign(new Error(`Last.fm did not answer: ${err.name}`), { passing: true });
  }
  if (body.error || !res.ok) {
    throw Object.assign(new Error(`Last.fm: ${body.message || res.status}`), {
      code: body.error,
      passing: passing.includes(body.error) || res.status >= 500
    });
  }
  return body;
};

/** Logs in: asks the user (onUrl) to approve in a browser, and resolves to { session, user } once they did. */
const login = async (
  { key, secret },
  { onUrl, fetchImpl, sleep = wait, pollMs = 3000, tries = 100 }
) => {
  const { token } = await call(
    { method: 'auth.getToken' },
    { key, secret, signed: true, fetchImpl }
  );
  onUrl(`https://www.last.fm/api/auth/?${new URLSearchParams({ api_key: key, token })}`);
  for (let i = 0; i < tries; i += 1) {
    await sleep(pollMs);
    try {
      const { session } = await call(
        { method: 'auth.getSession', token },
        { key, secret, signed: true, fetchImpl }
      );
      return { session: session.key, user: session.name };
    } catch (err) {
      if (err.code !== notApproved && !err.passing) {
        throw err;
      }
    }
  }
  throw new Error('The login was not approved in time');
};

// what a song is submitted as; i numbers the songs of a batch
const songParams = ({ artist, title, album, duration, startedAt }, i = null) =>
  _.mapKeys(
    {
      artist,
      track: title,
      album: album || null,
      duration: duration ? Math.round(duration) : null,
      timestamp: startedAt || null
    },
    (value, name) => (i === null ? name : `${name}[${i}]`)
  );

const account = creds => ({ key: creds.key, secret: creds.secret, signed: true, post: true });

/** Submits plays (up to 50); resolves to { accepted, ignored }. */
const scrobble = async (plays, creds, { fetchImpl } = {}) => {
  const body = await call(
    {
      method: 'track.scrobble',
      ..._.assign({}, ..._.map(plays, songParams)),
      sk: creds.session
    },
    { ...account(creds), fetchImpl }
  );
  const { accepted = 0, ignored = 0 } = _.get(body, ['scrobbles', '@attr'], {});
  return { accepted: Number(accepted), ignored: Number(ignored) };
};

/** Shows a song as the one playing now on the account. */
const nowPlaying = (song, creds, { fetchImpl } = {}) =>
  call(
    {
      method: 'track.updateNowPlaying',
      ...songParams(_.omit(song, 'startedAt')),
      sk: creds.session
    },
    { ...account(creds), fetchImpl }
  );

/** The account's last plays: [{ artist, title, at }], at null for the one playing. */
const recentPlays = async ({ key, user }, count, { fetchImpl } = {}) => {
  const body = await call(
    { method: 'user.getRecentTracks', user, limit: count },
    { key, fetchImpl }
  );
  return _.map(_.castArray(_.get(body, 'recenttracks.track', [])), track => ({
    artist: _.get(track, ['artist', '#text']),
    title: track.name,
    at: track.date ? Number(track.date.uts) : null
  }));
};

/**
 * One page of the account's plays, newest first, between from and to (seconds, either left out):
 * { plays: [{ at, artist, title, album, mbid }], page, pages }; the song playing now is left out.
 */
const playsPage = async (
  { key, user },
  { page = 1, from = null, to = null, limit = 200 } = {},
  { fetchImpl } = {}
) => {
  const body = await call(
    { method: 'user.getRecentTracks', user, limit, page, from, to },
    { key, fetchImpl }
  );
  const attr = _.get(body, ['recenttracks', '@attr'], {});
  const tracks = _.castArray(_.get(body, 'recenttracks.track', []));
  return {
    plays: _.map(
      _.filter(tracks, track => track && track.date),
      track => ({
        at: Number(track.date.uts),
        artist: _.get(track, ['artist', '#text']) || '',
        title: track.name || '',
        album: _.get(track, ['album', '#text']) || null,
        mbid: track.mbid || null
      })
    ),
    page: Number(attr.page) || page,
    pages: Number(attr.totalPages) || 0
  };
};

const canSubmit = ({ key, secret, session }) => Boolean(key && secret && session);

module.exports = {
  canSubmit,
  credentials,
  envFile,
  login,
  nowPlaying,
  playsPage,
  recentPlays,
  saveSession,
  scrobble,
  signature
};
