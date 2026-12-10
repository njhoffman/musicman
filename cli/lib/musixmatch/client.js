const _ = require('lodash');
const { execFile } = require('child_process');

/**
 * Musixmatch through sleeve (github.com/njhoffman/sleeve): `sleeve musixmatch METHOD name=value ...`, which
 * has the API key, spaces the calls out, and counts them against the plan's daily limits along with its
 * own for lyrics. One call at a time: calls of several processes are not spaced out.
 */

// what the exit codes of sleeve musixmatch mean for a run: 6 and 4, 5 stop it
const limitCode = 6;
const refusedCodes = [2, 4, 5];

const runSleeve = args =>
  new Promise(resolve => {
    execFile(
      'sleeve',
      ['musixmatch', ...args],
      { maxBuffer: 16 * 1024 * 1024, timeout: 60000 },
      (err, stdout, stderr) =>
        resolve({ code: err ? err.code : 0, killed: Boolean(err && err.killed), stdout, stderr })
    ).stdin.end();
  });

const callError = ({ code, killed, stderr }) => {
  if (code === 'ENOENT') {
    return Object.assign(
      new Error('sleeve is not installed: musicman asks Musixmatch through it'),
      {
        fatal: true
      }
    );
  }
  let failure;
  try {
    failure = JSON.parse(_.last(_.trim(stderr).split('\n')));
  } catch {
    failure = { error: _.trim(stderr) || (killed ? 'no answer in time' : `exit code ${code}`) };
  }
  return Object.assign(new Error(`Musixmatch: ${failure.error}`), {
    status: failure.status || null,
    limit: code === limitCode,
    until: failure.until || null,
    fatal: refusedCodes.includes(code)
  });
};

/**
 * call(method, params, switches): the body of Musixmatch's answer, null when it has none. A failure throws
 * with Musixmatch's status, and limit (a daily limit is reached, until when) or fatal (no sleeve, no key, or not in the plan) set,
 * after which further calls fail too. Dependency (tests): run.
 */
const musixmatchClient = ({ run = runSleeve } = {}) => ({
  call: async (method, params = {}, switches = {}) => {
    const result = await run([
      method,
      ..._.map(params, (value, name) => `${name}=${value}`),
      ..._.flatMap(switches, (value, name) => [`--${name}`, `${value}`])
    ]);
    if (result.code !== 0) {
      throw callError(result);
    }
    return JSON.parse(result.stdout);
  }
});

module.exports = { musixmatchClient };
