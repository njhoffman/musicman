const _ = require('lodash');

/**
 * The album and year of a song from MusicBrainz, for a YouTube download: the recordings of that artist
 * and title, their original releases (official albums, singles and EPs without a secondary type such as
 * compilation or live), the earliest one. Recordings within lengthSlack seconds of the video are
 * preferred, but not required: a music video's edit is often longer or shorter than the album track.
 */

const searchUrl = 'https://musicbrainz.org/ws/2/recording';

// a generic client name: nothing of who runs it or where it lives goes to other services, unless
// MUSICMAN_CONTACT gives a contact (an email or a page) to send. MusicBrainz throttles (503, 403) a client
// that does not name itself as Name/version ( contact ), so a contact part is always there: the given one,
// else a generic address
const userAgentOf = (env = process.env) =>
  `music-library-client/1.0 ( ${_.trim(env.MUSICMAN_CONTACT || '') || 'https://github.com'} )`;
const userAgent = userAgentOf();

// a name for comparing: lower case, letters and digits only, without a parenthesized part
const comparable = text =>
  _.toLower(`${text || ''}`.replace(/\s*[([][^)\]]*[)\]]/g, '')).replace(/[^\p{L}\p{N}]+/gu, '');

// Lucene phrase: quotes and backslashes escaped
const phrase = text => `"${`${text}`.replace(/[\\"]/g, '\\$&')}"`;

const originalRelease = release => {
  const group = release['release-group'] || {};
  return (
    release.status === 'Official' &&
    ['Album', 'Single', 'EP'].includes(group['primary-type']) &&
    _.isEmpty(group['secondary-types']) &&
    Boolean(release.date)
  );
};

/**
 * { album, year } of the earliest original release among recordings (a MusicBrainz recording search
 * response's recordings) whose title and artist are the song's; null when there is none.
 */
const pickRelease = (recordings, { artist, title, duration, lengthSlack = 10 }) => {
  const matching = _.filter(
    recordings,
    recording =>
      comparable(recording.title) === comparable(title) &&
      _.some(
        recording['artist-credit'],
        credit => comparable(credit.name || _.get(credit, 'artist.name')) === comparable(artist)
      )
  );
  const releases = recordingList =>
    _.flatMap(recordingList, recording =>
      _.map(_.filter(recording.releases, originalRelease), release => ({
        album: release.title,
        date: release.date
      }))
    );
  const close = _.filter(
    matching,
    ({ length }) => duration && length && Math.abs(length / 1000 - duration) <= lengthSlack
  );
  const candidates = releases(close).length > 0 ? releases(close) : releases(matching);
  const earliest = _.first(_.sortBy(candidates, 'date'));
  return earliest ? { album: earliest.album, year: earliest.date.slice(0, 4) } : null;
};

const wait = ms =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

/**
 * Looks up { album, year } for an artist and title (duration in seconds, for preferring recordings of
 * that length); null when MusicBrainz has no original release of it. MusicBrainz answers 503 to a client
 * asking more than about once a second: such a request is tried again retries times, retryMs apart.
 * Throws on a failed request.
 */
const lookupRelease = async (
  { artist, title, duration },
  { fetchImpl = fetch, retries = 2, retryMs = 1500, sleep = wait, timeoutMs = 30000 } = {}
) => {
  if (!artist || !title) {
    return null;
  }
  const query = `recording:${phrase(title)} AND artist:${phrase(artist)}`;
  const url = `${searchUrl}?fmt=json&limit=50&query=${encodeURIComponent(query)}`;
  const request = () =>
    fetchImpl(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
  let response = await request();
  for (let attempt = 0; response.status === 503 && attempt < retries; attempt += 1) {
    await sleep(retryMs);
    response = await request();
  }
  if (!response.ok) {
    throw new Error(`MusicBrainz search failed: HTTP ${response.status}`);
  }
  const body = await response.json();
  return pickRelease(body.recordings || [], { artist, title, duration });
};

module.exports = { comparable, lookupRelease, pickRelease, userAgent, userAgentOf };
