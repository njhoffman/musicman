const { readBody } = require('./http.js');

// the ids of every song of a large library
const maxPlayBody = 1024 * 1024;

/** The routes of the player bar: see docs/17-web-interface.md. */
const playerRoutes = ({ playback }) => [
  ['GET', /^\/api\/player$/, async () => playback.state()],
  [
    'GET',
    /^\/api\/player\/queue$/,
    async req => playback.queue(new URL(req.url, 'http://localhost').searchParams.get('source'))
  ],
  ['POST', /^\/api\/player\/control$/, async req => playback.control(await readBody(req))],
  ['POST', /^\/api\/player\/play$/, async req => playback.play(await readBody(req, maxPlayBody))],
  ['POST', /^\/api\/player\/add$/, async req => playback.add(await readBody(req, maxPlayBody))],
  ['POST', /^\/api\/player\/back$/, async () => playback.back()],
  [
    'POST',
    /^\/api\/player\/queue\/(\d{1,10})\/(jump|remove)$/,
    async (req, res, [id, action]) => playback.queueEntry(action, Number(id))
  ]
];

module.exports = { playerRoutes };
