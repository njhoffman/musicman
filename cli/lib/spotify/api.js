const _ = require('lodash');

const apiUrl = 'https://api.spotify.com/v1';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// a JSON response body; a text body is null for a success, the error message for a failure
const parseBody = (text, ok) => {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return ok ? null : { message: text };
  }
};

// errors of a request that never reached Spotify
const unsent = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH']);

// a 429 whose Retry-After is too long to wait for, e.g. Spotify's multi-hour app bans
class RateLimitError extends Error {
  constructor(retryAfter) {
    super(`Spotify rate limit reached, retry after ${retryAfter}s`);
    this.rateLimited = true;
    this.retryAfter = retryAfter;
  }
}

/**
 * Spotify Web API client. Requests are spaced to at most requestsPerSecond and time out after
 * timeoutMs. Timeouts, network errors, rate limits (429), and server errors (5xx) are retried, waiting
 * Retry-After when Spotify sends it, otherwise backing off exponentially; onWait(seconds, reason) is
 * called before each wait. A Retry-After longer than maxRetryAfter seconds throws a RateLimitError
 * instead of waiting. A POST that may have been carried out (it timed out, or Spotify failed) is not sent
 * again: it would add the same tracks twice.
 */
const createClient = ({
  getToken,
  fetchImpl = fetch,
  retries = 4,
  sleep = wait,
  baseDelayMs = 500,
  timeoutMs = 15000,
  maxRetryAfter = 60,
  requestsPerSecond = 0,
  now = Date.now,
  onWait = _.noop
}) => {
  // start time of the next request, every request takes the next free slot
  let nextSlot = 0;
  const throttle = async () => {
    if (!requestsPerSecond) {
      return;
    }
    const slot = Math.max(now(), nextSlot);
    nextSlot = slot + 1000 / requestsPerSecond;
    if (slot > now()) {
      await sleep(slot - now());
    }
  };

  const backoff = async (attempt, seconds, reason) => {
    const delay = seconds > 0 ? seconds * 1000 : baseDelayMs * 2 ** attempt;
    onWait(delay / 1000, reason);
    await sleep(delay);
  };

  const request = async (method, url, body) => {
    const fullUrl = url.startsWith('http') ? url : `${apiUrl}${url}`;
    for (let attempt = 0; ; attempt += 1) {
      await throttle();
      const token = await getToken();
      let res;
      try {
        res = await fetchImpl(fullUrl, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
        const reason = timedOut ? `timed out after ${timeoutMs / 1000}s` : err.message;
        const resend = method !== 'POST' || unsent.has(_.get(err, 'cause.code'));
        if (attempt >= retries || !resend) {
          throw new Error(`Spotify API ${method} ${url} ${reason}`, { cause: err });
        }
        await backoff(attempt, 0, reason);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after'));
        if (res.status === 429 && retryAfter > maxRetryAfter) {
          throw new RateLimitError(retryAfter);
        }
        if (attempt < retries && (method !== 'POST' || [429, 503].includes(res.status))) {
          await backoff(attempt, retryAfter, res.status === 429 ? 'rate limited' : `${res.status}`);
          continue;
        }
      }
      const text = await res.text();
      // some endpoints answer a success with a bare text body (player commands), kept as null
      const json = parseBody(text, res.ok);
      if (!res.ok) {
        const error = json && json.error;
        // errors come as { error: { status, message } }, { error: 'code' }, or { message }
        const message =
          (_.isPlainObject(error) ? error.message || JSON.stringify(error) : error) ||
          (json && json.message);
        const err = new Error(
          `Spotify API ${method} ${url} failed (${res.status}): ${message || 'no details'}`
        );
        err.status = res.status;
        throw err;
      }
      return json;
    }
  };

  // every item of a paged endpoint, following next links
  // every item of a paged list; onPage(items so far, total items) after each page
  const paginate = async (url, { onPage = () => {} } = {}) => {
    const items = [];
    let next = url;
    while (next) {
      const page = await request('GET', next);
      items.push(...page.items);
      onPage(items.length, page.total);
      next = page.next;
    }
    return items;
  };

  return { request, get: url => request('GET', url), paginate };
};

module.exports = { RateLimitError, createClient };
