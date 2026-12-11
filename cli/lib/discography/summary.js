const _ = require('lodash');

const { albumArtists, albumSongs, songsBy } = require('./library.js');
const { createMusicBrainz, missingReleases } = require('./releases.js');

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * How much of the wanted artists' catalogues the library lacks, from the MusicBrainz answers kept by
 * musicman discography (asking nothing): the artists are those of musicman discography without an
 * artist, those with a directory of albums. Resolves to { albums, artists (with albums missing), unknown
 * (never looked up), of (artists) }.
 */
const missingSummary = async ({ db, layouts }) => {
  const songs = albumSongs(db, layouts);
  const artists = albumArtists(songs);
  const musicbrainz = createMusicBrainz({ db, offline: true });
  const summary = { albums: 0, artists: 0, unknown: 0, of: artists.length };
  for (const { name, id } of artists) {
    try {
      const artist = id ? { id, name } : await musicbrainz.artist(name);
      if (artist) {
        const releases = missingReleases(
          await musicbrainz.groups(artist.id),
          songsBy(songs, { name, id: artist.id })
        );
        summary.albums += releases.length;
        summary.artists += releases.length ? 1 : 0;
      }
    } catch (err) {
      if (!err.notKept) {
        throw err;
      }
      summary.unknown += 1;
    }
  }
  return summary;
};

/** The notice of a summary (missingSummary), or null when nothing is missing or known. */
const missingNotice = ({ albums, artists, unknown }) => {
  const parts = _.compact([
    albums && `${plural(albums, 'album')} across ${plural(artists, 'artist')} are not imported yet`,
    unknown && `${plural(unknown, 'artist')} not looked up yet`
  ]);
  return parts.length ? `${parts.join('; ')} (musicman discography --fzf)` : null;
};

/**
 * Says at the start of sync --pull and in musicman db how many albums are missing (missingNotice); a
 * failure is no error, the command goes on.
 */
const noteMissing = async (db, config, { logger = require('../utils/logger.js') } = {}) => {
  try {
    const { beetsLayouts } = require('../beets/layout.js');
    const notice = missingNotice(await missingSummary({ db, layouts: beetsLayouts(config) }));
    if (notice) {
      logger.info(`notice: ${notice}`);
    }
    return notice;
  } catch (err) {
    logger.debug(`Missing albums not counted: ${err.message}`);
    return null;
  }
};

module.exports = { missingNotice, missingSummary, noteMissing };
