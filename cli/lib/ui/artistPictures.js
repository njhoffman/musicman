const _ = require('lodash');
const fs = require('fs');
const os = require('os');
const path = require('path');

const artists = require('../commands/artists.js');
const { imageSize } = require('../artists/imageSize.js');
const { setBanned } = require('../artists/store.js');
const { HttpError } = require('./http.js');

// the largest picture file the page takes
const maxPictureBytes = 15 * 1024 * 1024;
const pictureName = /\.(jpe?g|png|webp)$/i;

/**
 * What musicman artists does, for the page: pictures banned and unbanned, looked up, and added from a file.
 * artist is { mbid, spotifyId, name }; command runs musicman artists (tests).
 */
const artistPictures = ({ db, config, env = process.env, command = artists.run }) => {
  const queryOf = ({ mbid, spotifyId, name }) => mbid || spotifyId || name;
  const act = (terms, switches = {}) => command({ options: { terms, switches }, config, env });

  return {
    ban: (id, banned) => {
      if (setBanned(db, [id], banned).length === 0) {
        throw new HttpError(404, `No picture ${id}`);
      }
      return { ok: true };
    },

    // asks the picture services again; error tells of one that did not answer
    lookUp: async artist => {
      const result = await act(['pictures', queryOf(artist)], { refresh: true });
      return {
        pictures: _.reject(result.pictures, 'banned').length,
        error: result.artist.status === 'failed' ? result.artist.error || 'A lookup failed' : null
      };
    },

    add: async (artist, { name, data }) => {
      const bytes = Buffer.from(_.isString(data) ? data : '', 'base64');
      if (!pictureName.test(name) || bytes.length > maxPictureBytes || !imageSize(bytes)) {
        throw new HttpError(400, 'A picture is a JPEG, PNG or WebP file of at most 15 MB');
      }
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-picture-'));
      try {
        const file = path.join(directory, `picture${path.extname(name).toLowerCase()}`);
        fs.writeFileSync(file, bytes);
        await act(['add', queryOf(artist), file]);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
      return { ok: true };
    }
  };
};

module.exports = { artistPictures, maxPictureBytes };
