const path = require('path');

const { pictureById } = require('../artists/store.js');
const { HttpError } = require('./http.js');
const { thumbSizes } = require('./images.js');

const paramsOf = req => new URL(req.url, 'http://localhost').searchParams;

// the size a page asks for, null for the original
const sizeOf = req => {
  const given = paramsOf(req).get('size');
  if (given === null) {
    return null;
  }
  const size = Number(given);
  if (!thumbSizes.includes(size)) {
    throw new HttpError(400, `size must be one of ${thumbSizes.join(', ')}`);
  }
  return size;
};

/**
 * The routes of the library pages, all of them reading only: songs, albums and artists from the library
 * service, covers and artist pictures from the image service.
 */
const libraryRoutes = ({ db, baseDirectory, library, images }) => {
  const get = (pattern, action) => [
    'GET',
    pattern,
    async (req, res, params) => action(req, res, params)
  ];
  return [
    get(/^\/api\/library\/version$/, () => ({ version: library.version() })),
    get(/^\/api\/library\/songs$/, req => {
      const query = paramsOf(req).get('q') || '';
      return { songs: library.songs(query), facets: library.facets(query) };
    }),
    get(/^\/api\/library\/songs\/(\d{1,15})$/, (req, res, [id]) => library.song(Number(id))),
    get(/^\/api\/library\/albums$/, () => ({ albums: library.albums() })),
    get(/^\/api\/library\/albums\/([0-9a-f]{16})$/, (req, res, [key]) => library.album(key)),
    get(/^\/api\/library\/artists$/, () => ({ artists: library.artists() })),
    get(/^\/api\/library\/artists\/([0-9a-f]{16})$/, (req, res, [key]) => library.artist(key)),
    get(/^\/api\/songs\/(\d{1,15})\/cover$/, async (req, res, [id]) => {
      const size = sizeOf(req);
      const row = db.prepare('SELECT path FROM songs WHERE id = ?').get(Number(id));
      const file = row && path.resolve(baseDirectory, row.path);
      if (!file || !file.startsWith(`${baseDirectory}${path.sep}`)) {
        throw new HttpError(404, `No song ${id}`);
      }
      await images.cover(req, res, file, size);
    }),
    get(/^\/api\/pictures\/(\d{1,15})$/, async (req, res, [id]) => {
      const size = sizeOf(req);
      const picture = pictureById(db, Number(id));
      // a banned one only for the list it can be taken out of
      if (!picture || (picture.banned && !paramsOf(req).has('banned'))) {
        throw new HttpError(404, `No picture ${id}`);
      }
      await images.picture(req, res, picture.file, size);
    })
  ];
};

module.exports = { libraryRoutes };
