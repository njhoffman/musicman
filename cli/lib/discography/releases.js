const _ = require('lodash');

const { cached } = require('../recommend/store.js');
const { jsonFetcher } = require('../recommend/sources.js');
const { nameKey } = require('./library.js');

/** What artists released, from MusicBrainz, and which of it the library lacks. */

const root = 'https://musicbrainz.org/ws/2';
// MusicBrainz takes one request a second
const spacing = 1100;
// it is often busy for a while
const retries = 5;
const cacheDays = 7;
const pageSize = 100;
// how sure MusicBrainz must be of an artist found by name (its score, up to 100)
const sureScore = 90;

// an album again without its singing
const instrumental = /[([]instrumentals?[)\]]/i;

const phrase = text => `"${`${text}`.replace(/[\\"]/g, '\\$&')}"`;

// what offline lookups throw for an answer not kept
const notKept = () => Object.assign(new Error('not looked up yet'), { notKept: true });

/**
 * Asks MusicBrainz: artist(name) resolves to { id, name } or null, groups(artistId) to everything the artist
 * released (release groups), releases(groupId) to the official releases of one with their tracks. Answers are kept
 * for a week; refresh asks again. offline asks nothing: an answer kept at any time is used, and one never
 * kept rejects (notKept).
 */
const createMusicBrainz = ({
  db,
  refresh = false,
  offline = false,
  json = jsonFetcher({ spacing, retries })
}) => {
  const days = offline ? 36500 : refresh ? 0 : cacheDays;
  const get = (path, params) =>
    cached(db, `musicbrainz:${path}?${new URLSearchParams(params)}`, days, async () => {
      if (offline) {
        throw notKept();
      }
      const body = await json(
        `${root}/${path}?${new URLSearchParams({ ...params, fmt: 'json' })}`,
        'MusicBrainz'
      );
      if (!body || body.error) {
        throw new Error(`MusicBrainz: ${_.get(body, 'error', 'no answer')}`);
      }
      return body;
    });
  const pages = async (path, params) => {
    const found = [];
    for (;;) {
      const body = await get(path, { ...params, limit: pageSize, offset: found.length });
      const page = body[`${path}s`] || [];
      found.push(...page);
      if (page.length === 0 || found.length >= body[`${path}-count`]) {
        return found;
      }
    }
  };
  return {
    artist: async name => {
      const { artists = [] } = await get('artist', {
        query: `artist:${phrase(name)} OR alias:${phrase(name)}`,
        limit: 5
      });
      const best =
        _.find(artists, artist => nameKey(artist.name) === nameKey(name)) ||
        _.find(artists, ({ score }) => score >= sureScore);
      return best ? _.pick(best, ['id', 'name']) : null;
    },
    // website-default leaves out what was only ever released unofficially
    groups: artistId =>
      pages('release-group', {
        artist: artistId,
        type: 'album|ep',
        'release-group-status': 'website-default'
      }),
    releases: groupId =>
      pages('release', {
        'release-group': groupId,
        status: 'official',
        inc: 'recordings+media+artist-credits'
      })
  };
};

/**
 * The releases among groups (MusicBrainz release groups) the library lacks, oldest first: { id, title, year, type
 * (album, ep or live), songs }, songs being how many of its songs the library has as singles. Studio albums, with ep
 * EPs and with live live albums too; compilations, remixes, soundtracks and the like never, nor what is not out yet.
 * own are the artist's songs in the library (library.js). An album is in the library when songs in an album's folder
 * carry its MusicBrainz id; or its title, when they carry no id of the artist's releases.
 */
const missingReleases = (
  groups,
  own,
  { ep = false, live = false, today = new Date().toISOString().slice(0, 10) } = {}
) => {
  const known = new Set(_.map(groups, 'id'));
  const [albums, singles] = _.partition(own, 'inAlbum');
  const ids = new Set(_.map(albums, 'groupId'));
  const titles = new Set(
    _.map(
      _.reject(albums, ({ groupId }) => known.has(groupId)),
      ({ album }) => nameKey(album)
    )
  );
  const typeOf = group => {
    if (instrumental.test(group.title)) {
      return null;
    }
    const primary = _.toLower(group['primary-type']);
    const secondary = group['secondary-types'] || [];
    if (!['album', 'ep'].includes(primary) || (primary === 'ep' && !ep)) {
      return null;
    }
    if (_.isEqual(secondary, ['Live'])) {
      return live ? 'live' : null;
    }
    return secondary.length === 0 ? primary : null;
  };
  return _.sortBy(
    _.compact(
      _.map(groups, group => {
        const { id, title } = group;
        const date = group['first-release-date'];
        const type = typeOf(group);
        if (!type || !date || date > today || ids.has(id) || titles.has(nameKey(title))) {
          return null;
        }
        const songs = _.filter(singles, song =>
          song.groupId && known.has(song.groupId)
            ? song.groupId === id
            : nameKey(song.album) === nameKey(title)
        ).length;
        return { id, title, date, year: date.slice(0, 4), type, songs };
      })
    ),
    'date'
  );
};

module.exports = { createMusicBrainz, missingReleases };
