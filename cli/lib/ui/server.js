const _ = require('lodash');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { candidateOf, looseQuery, matchSimilarity, searchQuery } = require('../spotify/match.js');
const { addToManifest, downloadStatus } = require('../sync/pull.js');
const { searchTracks, songFields } = require('../sync/match.js');
const { runningRuns, runsDirectory } = require('../utils/runs.js');
const { editRun } = require('./edit.js');
const { editRoutes } = require('./editRoutes.js');
const { HttpError, readBody, sendFile } = require('./http.js');
const { imageService } = require('./images.js');
const { libraryService } = require('./library.js');
const { libraryRoutes } = require('./libraryRoutes.js');
const { playerRoutes } = require('./playerRoutes.js');
const { smartRoutes } = require('./smart.js');
const { downloadJobs, importJobs } = require('./download.js');
const {
  acceptedList,
  changeMarkers,
  duplicatesList,
  fetchRejected,
  historyList,
  missingList,
  rejectedList,
  reviewList,
  transferLists,
  unknownRejected
} = require('./data.js');

const publicDirectory = path.join(__dirname, 'public');

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav'
};

// API answers are never cached: they change with the library, and one carries an access token
const sendJson = (res, status, body) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(body));
};

// a file of the page, never outside the public directory
const sendStatic = async (res, urlPath) => {
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.resolve(publicDirectory, relative);
  if (!file.startsWith(`${publicDirectory}${path.sep}`) || !fs.existsSync(file)) {
    throw new HttpError(404, `Not found: ${urlPath}`);
  }
  await sendFile(res, file, 200, {
    'Content-Type': contentTypes[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache'
  });
};

/**
 * Streams a library file, the whole of it or the byte range the browser asks for (seeking in an audio
 * element). The file must resolve inside the library directory.
 */
const sendAudio = async (req, res, baseDirectory, songPath) => {
  const file = path.resolve(baseDirectory, songPath);
  if (!file.startsWith(`${baseDirectory}${path.sep}`)) {
    throw new HttpError(403, 'Outside the library');
  }
  if (!fs.existsSync(file)) {
    throw new HttpError(404, `No file ${songPath}`);
  }
  const { size } = fs.statSync(file);
  const type = contentTypes[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!range) {
    await sendFile(res, file, 200, {
      'Content-Type': type,
      'Content-Length': size,
      'Accept-Ranges': 'bytes'
    });
    return;
  }
  // bytes=-500 is the last 500 bytes
  const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
  const end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    res.end();
    return;
  }
  await sendFile(
    res,
    file,
    206,
    {
      'Content-Type': type,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes'
    },
    { start, end }
  );
};

// the names the page is reached by; any other Host is a DNS rebinding site that resolves to 127.0.0.1
const allowedHosts = port => [`127.0.0.1:${port}`, `localhost:${port}`];

/**
 * Refuses requests that do not come from the page itself: a Host other than 127.0.0.1 or localhost at
 * the server's port (DNS rebinding), and POSTs that are not JSON or come from another origin. A web
 * page elsewhere can send a text/plain POST without asking first, but not a JSON one: that needs a CORS
 * preflight, which this server never answers.
 */
const checkOrigin = req => {
  const hosts = allowedHosts(req.socket.localPort);
  if (!hosts.includes(req.headers.host)) {
    throw new HttpError(403, `Host ${req.headers.host || '(none)'} is not this server`);
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return;
  }
  const type = `${req.headers['content-type'] || ''}`.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    throw new HttpError(415, 'Requests that change something must be application/json');
  }
  const { origin } = req.headers;
  if (origin !== undefined && !hosts.map(host => `http://${host}`).includes(origin)) {
    throw new HttpError(403, `Origin ${origin} is not this page`);
  }
};

// the address asked for; GET // is none
const pathOf = req => {
  try {
    return new URL(req.url, 'http://localhost');
  } catch {
    throw new HttpError(400, 'Not an address');
  }
};

const songId = value => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, `Not a song id: ${value}`);
  }
  return id;
};

// Spotify refuses longer queries
const maxQueryLength = 250;
const searchLimit = 10;

const trackIdOf = body => {
  if (!_.isString(body.trackId) || !/^[A-Za-z0-9]{22}$/.test(body.trackId)) {
    throw new HttpError(400, 'trackId must be a Spotify track id');
  }
  return body.trackId;
};

/**
 * The request handler of musicman ui: the page from lib/ui/public, and a JSON API:
 *   GET  /api/review                     review, accepted, and rejected lists, with their marker
 *   GET  /api/transfers[?fresh]          tracks to bring from Spotify, songs missing on Spotify, marker
 *                                        (kept until the database changes, fresh computes them again)
 *   GET  /api/status                     change markers of the lists, the runs going on now, and the
 *                                        download and the import (downloadJobs, importJobs status)
 *   GET  /api/spotify/search?song=<id>&q= Spotify tracks for a song: q, or the queries sync --match uses
 *   GET  /api/songs/<id>/audio           the song's file, with byte ranges
 *   POST /api/songs/<id>/accept          { trackId } accept the track for the song
 *   POST /api/songs/<id>/reject          { trackId } reject the track for the song
 *   POST /api/spotify/open               { trackId } play the track in the Spotify desktop app
 *   GET  /api/spotify/token              the user's access token for the Web Playback SDK in the page
 *   POST /api/downloads                  { trackIds } add Spotify to local tracks to the download manifest
 *   POST /api/downloads/run              { limit } start downloading the manifest (the download script,
 *                                        detached), the first limit queued tracks only when given
 *   POST /api/imports/run                start sync --import (detached)
 *   POST /api/downloads/cancel           stop the download the page started
 *   POST /api/spotify/refresh            refresh the cached Spotify playlists, as sync does first
 *   GET  /api/history                    the runs of the page with what undoing each would do
 *   POST /api/history/<run id>/undo      { force } undo a run, its Spotify changes too
 * Only requests from the page itself are answered (checkOrigin), so another site can neither read
 * the access token nor act. getUserToken() resolves to { accessToken, scope } of the logged in user.
 * Dependencies: db, config, actions (reviewActions), getClient() a Spotify app client or null without
 * credentials, librarySongs() the songs with their targets (songTargets), plan(songs) syncPlan,
 * player (spotifyPlayer), running() the runs going on, downloads (downloadJobs), and imports (importJobs).
 */
const createHandler = ({
  db,
  config,
  actions,
  getClient,
  librarySongs,
  plan,
  player,
  refreshPlaylists = async () => {
    throw new Error('Not logged in to Spotify, run: musicman sync --login');
  },
  getUserToken = async () => {
    throw new Error('Not logged in to Spotify, run: musicman sync --login');
  },
  running = () => runningRuns(runsDirectory(config)),
  downloads = downloadJobs({ config, running }),
  imports = importJobs({ config, running }),
  // the smart playlists (smart/service.js), null to leave their page without data
  smart = null,
  library = libraryService({ db, config }),
  images = imageService(),
  // editService and artistPictures, null to leave the library pages reading only
  edits = null,
  artistPictures = null,
  // playerService, null to leave the page without its player bar
  playback = null
}) => {
  const baseDirectory = path.resolve(config.mpd.baseDirectory);

  // runs of other commands going on now, without the page's own
  const otherRuns = () =>
    _.map(
      _.reject(running(), ({ command }) => ['ui', editRun].includes(command)),
      run => _.pick(run, ['id', 'command', 'args', 'startedAt'])
    );

  /**
   * The transfer lists read the whole library from disk and compute the sync plan (seconds), so they
   * are kept until the transfers marker changes (a sync, a database update, an accept); fresh computes
   * them again, for changes the database does not know of yet. Requests during a computation share it.
   */
  let transfersCache = null;
  const transfers = fresh => {
    const marker = changeMarkers(db).transfers;
    if (fresh || !transfersCache || transfersCache.marker !== marker) {
      const computing = (async () => {
        const syncPlan = plan(await librarySongs());
        return {
          plan: syncPlan,
          body: {
            ...transferLists(db, config, syncPlan),
            marker,
            computedAt: new Date().toISOString()
          }
        };
      })();
      transfersCache = { marker, computing };
      computing.catch(() => {
        if (transfersCache && transfersCache.computing === computing) {
          transfersCache = null;
        }
      });
    }
    return transfersCache.computing;
  };

  const reviewLists = async () => {
    // taken before the lists, so a change while they are read shows as a change afterwards
    const marker = changeMarkers(db).review;
    let rejected = rejectedList(db);
    const unknown = unknownRejected(rejected);
    const client = unknown.length > 0 ? getClient() : null;
    let fetchError = null;
    if (client) {
      try {
        await fetchRejected(db, client, unknown);
        rejected = rejectedList(db);
      } catch (err) {
        fetchError = err.message;
      }
    }
    return {
      review: reviewList(db, config),
      accepted: acceptedList(db),
      rejected,
      missing: missingList(db),
      marker,
      ...(fetchError ? { warning: `Rejected tracks could not be looked up: ${fetchError}` } : {})
    };
  };

  const routes = [
    ...libraryRoutes({ db, baseDirectory, library, images }),
    ...(edits ? editRoutes({ library, edits, artistPictures }) : []),
    ...(playback ? playerRoutes({ playback }) : []),
    ...(smart
      ? smartRoutes({ service: smart, readBody, invalid: message => new HttpError(400, message) })
      : []),
    ['GET', /^\/api\/review$/, async () => reviewLists()],
    [
      'GET',
      /^\/api\/transfers$/,
      async req => {
        const { body } = await transfers(
          new URL(req.url, 'http://localhost').searchParams.has('fresh')
        );
        // read each time: the manifest and the download directory change outside the database
        const status = downloadStatus(config);
        return {
          ...body,
          toLocal: _.map(body.toLocal, entry => ({
            ...entry,
            download: status.get(entry.track.id) || null
          }))
        };
      }
    ],
    [
      'POST',
      /^\/api\/downloads$/,
      async req => {
        const body = await readBody(req);
        const ids = _.isArray(body.trackIds) ? body.trackIds : [];
        if (
          ids.length === 0 ||
          !_.every(ids, id => _.isString(id) && /^[A-Za-z0-9]{22}$/.test(id))
        ) {
          throw new HttpError(400, 'trackIds must be Spotify track ids');
        }
        const { plan: syncPlan } = await transfers(false);
        const result = addToManifest(config, syncPlan, ids);
        if (result.unknown.length > 0 && result.added.length === 0) {
          throw new HttpError(409, 'The tracks are not in the Spotify to local list any more');
        }
        return { ok: true, ...result };
      }
    ],
    [
      'POST',
      /^\/api\/spotify\/refresh$/,
      async () => {
        let summary;
        try {
          summary = await refreshPlaylists();
        } catch (err) {
          throw new HttpError(err.status || 503, err.message);
        }
        return {
          ok: true,
          refreshed: summary.refreshed.length,
          unchanged: summary.unchanged.length
        };
      }
    ],
    [
      'GET',
      /^\/api\/spotify\/search$/,
      async req => {
        const params = new URL(req.url, 'http://localhost').searchParams;
        const row = db
          .prepare('SELECT id, path, duration FROM songs WHERE id = ?')
          .get(songId(params.get('song')));
        if (!row) {
          throw new HttpError(404, `No song ${params.get('song')}`);
        }
        const query = (params.get('q') || '').trim();
        if (query.length > maxQueryLength) {
          throw new HttpError(400, `The query is longer than ${maxQueryLength} characters`);
        }
        const client = getClient();
        if (!client) {
          throw new HttpError(503, 'Spotify credentials are missing, so the page cannot search');
        }
        const song = songFields(db, row);
        // without a query, the strict query of sync --match, then its loose one when that finds nothing
        // a song without a title tag is searched for by its file name
        const fileName = path.basename(row.path, path.extname(row.path)).replace(/[_.]+/g, ' ');
        const queries = query
          ? [query]
          : song.title
            ? _.uniq(_.compact([searchQuery(song), looseQuery(song)]))
            : [fileName.slice(0, maxQueryLength)];
        let used = queries[0];
        let found = [];
        for (const candidateQuery of queries) {
          used = candidateQuery;
          found = await searchTracks(client, candidateQuery, searchLimit);
          if (found.length > 0) {
            break;
          }
        }
        const candidates = _.map(_.compact(found), candidateOf);
        if (actions.remember) {
          actions.remember(candidates);
        }
        const match = db
          .prepare('SELECT rejected FROM spotify_matches WHERE song_id = ?')
          .get(row.id);
        const rejected = new Set(match && match.rejected ? JSON.parse(match.rejected) : []);
        return {
          query: used,
          tracks: _.map(candidates, candidate => ({
            track: {
              id: candidate.id,
              name: candidate.name || null,
              artists: candidate.artists || null,
              album: candidate.album || null,
              durationMs: candidate.durationMs || null
            },
            similarity: candidate.name ? matchSimilarity(song, candidate) : null,
            rejected: rejected.has(candidate.id)
          }))
        };
      }
    ],
    [
      'GET',
      /^\/api\/spotify\/token$/,
      async () => {
        let token;
        try {
          token = await getUserToken();
        } catch (err) {
          throw new HttpError(503, err.message);
        }
        if (!`${token.scope || ''}`.split(' ').includes('streaming')) {
          throw new HttpError(
            409,
            'Playing in the page needs the streaming permission: run musicman sync --login again'
          );
        }
        return { accessToken: token.accessToken };
      }
    ],
    [
      'GET',
      /^\/api\/history$/,
      async () => {
        const marker = changeMarkers(db).history;
        return { runs: historyList(db, config), marker };
      }
    ],
    [
      'POST',
      /^\/api\/history\/([\w-]+)\/undo$/,
      async (req, res, [runId]) => {
        const body = await readBody(req);
        const result = await actions.undo(runId, { force: body.force === true });
        const failed = _.get(result, 'failed', []);
        if (failed.length > 0) {
          throw new HttpError(500, failed[0].error);
        }
        return {
          ok: true,
          // false when something changed since was kept as it is
          complete: _.get(result, 'complete', true),
          files: _.get(result, 'tags.restored.length', 0),
          matches: _.get(result, 'matches.length', 0),
          moves: _.get(result, 'moves.restored.length', 0),
          spotify:
            _.get(result, 'spotify.removed.length', 0) + _.get(result, 'spotify.added.length', 0)
        };
      }
    ],
    [
      'GET',
      /^\/api\/duplicates$/,
      async () => {
        const marker = changeMarkers(db).duplicates;
        return { groups: await duplicatesList(db, config), marker };
      }
    ],
    [
      'POST',
      /^\/api\/duplicates$/,
      async req => {
        const body = await readBody(req);
        const groups = _.isArray(body.groups) ? body.groups : [];
        const valid = group =>
          _.isPlainObject(group) &&
          _.isArray(group.files) &&
          group.files.length > 1 &&
          _.every(group.files, _.isString) &&
          (group.keep === undefined || group.keep === null || _.isString(group.keep));
        if (groups.length === 0 || !_.every(groups, valid)) {
          throw new HttpError(400, 'groups must list the files of each group and the copy to keep');
        }
        const result = await actions.duplicates(groups);
        return {
          ok: result.failed.length === 0,
          removed: result.removed.length,
          excluded: result.excluded.length,
          unrated: (result.unrated || []).length,
          cleared: result.cleared.length,
          merged: result.merged.length,
          failed: result.failed
        };
      }
    ],
    [
      'GET',
      /^\/api\/status$/,
      async () => ({
        markers: changeMarkers(db),
        running: otherRuns(),
        download: downloads.status(),
        import: imports.status()
      })
    ],
    [
      'POST',
      /^\/api\/downloads\/run$/,
      async req => {
        const { limit = null } = await readBody(req);
        return downloads.start({ limit });
      }
    ],
    ['POST', /^\/api\/imports\/run$/, async () => imports.start()],
    ['POST', /^\/api\/downloads\/cancel$/, async () => downloads.cancel()],
    [
      'GET',
      /^\/api\/songs\/(\d+)\/audio$/,
      async (req, res, [id]) => {
        const row = db.prepare('SELECT path FROM songs WHERE id = ?').get(songId(id));
        if (!row) {
          throw new HttpError(404, `No song ${id}`);
        }
        await sendAudio(req, res, baseDirectory, row.path);
        return undefined;
      }
    ],
    [
      'POST',
      /^\/api\/songs\/(\d+)\/(accept|reject)$/,
      async (req, res, [id, action]) => {
        const trackId = trackIdOf(await readBody(req));
        const result = await actions[action](songId(id), trackId);
        const failed = _.get(result, 'failed', []);
        if (failed.length > 0) {
          throw new HttpError(500, failed[0].error);
        }
        return { ok: true, action, trackId, detailsError: _.get(result, 'detailsError') || null };
      }
    ],
    [
      'POST',
      /^\/api\/spotify\/open$/,
      async req => {
        const trackId = trackIdOf(await readBody(req));
        await player.open(`spotify:track:${trackId}`);
        return { ok: true };
      }
    ]
  ];

  return async (req, res) => {
    try {
      checkOrigin(req);
      const { pathname } = pathOf(req);
      const route = _.find(
        routes,
        ([method, pattern]) => method === req.method && pattern.test(pathname)
      );
      if (route) {
        const params = route[1].exec(pathname).slice(1);
        const body = await route[2](req, res, params);
        if (body !== undefined) {
          sendJson(res, 200, body);
        }
        return;
      }
      if (req.method !== 'GET' || pathname.startsWith('/api/')) {
        throw new HttpError(404, `No route ${req.method} ${pathname}`);
      }
      await sendStatic(res, pathname);
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err);
        return;
      }
      sendJson(res, err.status || 500, { error: err.message });
    }
  };
};

// an HTTP server for the handler, listening on 127.0.0.1 only; resolves when it listens
const startServer = (handler, { port, host = '127.0.0.1' }) =>
  new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });

module.exports = { createHandler, startServer };
