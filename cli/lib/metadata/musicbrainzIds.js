const _ = require('lodash');

/**
 * MusicBrainz ids in a file's tag, and the Spotify ids beets' spotify match source left in their place:
 * an import beets matched on Spotify wrote the track's, album's and artists' Spotify ids (22 base62
 * characters) into the UFID frame and the TXXX MusicBrainz fields, where a MusicBrainz id (a UUID)
 * belongs. Since 2026-11-01 musicman imports as is (beets import -A), so only older imports and a beets
 * import run by hand hold them. check musicbrainz-ids finds them and check --fix repairs them.
 */

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const spotifyIdPattern = /^[0-9A-Za-z]{22}$/;

const isMbid = value => uuid.test(_.trim(`${value || ''}`));

// a value beets' spotify source left where a MusicBrainz id belongs; other values that are no UUID (a
// MusicBrainz Disc Id, 28 characters from Picard) are no repair's business
const isSpotifyId = value => spotifyIdPattern.test(_.trim(`${value || ''}`));

// a MusicBrainz id, or null for anything else (a Spotify id beets put there)
const mbidOrNull = value => (isMbid(value) ? _.toLower(_.trim(value)) : null);

const ufidOwner = 'http://musicbrainz.org';

// TXXX descriptions of MusicBrainz ids (MusicBrainz Album Id, MUSICBRAINZ_TRACKID); not Album Type etc.
const isIdDescription = description => /^musicbrainz[ _].*id$/i.test(`${description || ''}`);

// what a Spotify id in a MusicBrainz field names, so MusicBrainz can be asked for the real id
const kindOf = frame => {
  if (frame === 'UFID') {
    return 'recording';
  }
  const name = _.toLower(frame.replace(/^TXXX\./, '').replace(/_/g, ' '));
  if (/release ?track ?id|musicbrainz trackid/.test(name)) {
    return 'track';
  }
  if (/artist ?id/.test(name)) {
    return 'artist';
  }
  if (/album ?id/.test(name)) {
    return 'release';
  }
  return null;
};

// the parts of a field value: several artists are written id/id
const partsOf = value => _.compact(_.map(`${value || ''}`.split('/'), _.trim));

const ufidText = frame => {
  const { identifier } = frame || {};
  if (Buffer.isBuffer(identifier)) {
    return identifier.toString();
  }
  if (identifier && identifier.type === 'Buffer') {
    return Buffer.from(identifier.data).toString();
  }
  return identifier === undefined || identifier === null ? '' : `${identifier}`;
};

const isMusicBrainzUfid = frame => /musicbrainz/i.test(_.get(frame, 'ownerIdentifier', ''));

/**
 * The MusicBrainz fields of raw node-id3 tags that hold Spotify ids where MusicBrainz ids belong:
 * [{ frame, value, kind }], frame 'UFID' or 'TXXX.<description>'. An empty UFID is left alone (check
 * frames reports those).
 */
const wrongIds = raw => {
  const ufids = _.filter([].concat(_.get(raw, 'UFID') || []), isMusicBrainzUfid);
  const fromUfid = _.compact(
    _.map(ufids, frame => {
      const value = ufidText(frame);
      return isSpotifyId(value) ? { frame: 'UFID', value, kind: 'recording' } : null;
    })
  );
  const fromText = _.compact(
    _.map([].concat(_.get(raw, 'TXXX') || []), ({ description, value }) =>
      isIdDescription(description) && _.some(partsOf(value), isSpotifyId)
        ? { frame: `TXXX.${description}`, value: `${value}`, kind: kindOf(`TXXX.${description}`) }
        : null
    )
  );
  return [...fromUfid, ...fromText];
};

const shortName = frame => frame.replace(/^TXXX\./, '');

/**
 * Raw tags with the wrong MusicBrainz ids taken out: each Spotify id replaced by the MusicBrainz id
 * found(kind, spotifyId) gives, or dropped when it gives none (null; found may be left out), and a field
 * left with nothing removed. Pure. Returns { raw, changes: [text], replaced, removed }.
 */
const repairIds = (raw, found = () => null) => {
  const tags = _.cloneDeep(raw || {});
  const changes = [];
  let replaced = 0;
  let removed = 0;
  // a Spotify id becomes the MusicBrainz id found, or nothing; any other part stays as it is
  const mbidFor = (kind, part) =>
    isSpotifyId(part) ? found(kind, part) : isMbid(part) ? _.toLower(part) : part;

  if (tags.UFID) {
    const frames = [].concat(tags.UFID);
    const kept = _.compact(
      _.map(frames, frame => {
        const value = ufidText(frame);
        if (!isMusicBrainzUfid(frame) || !isSpotifyId(value)) {
          return frame;
        }
        const mbid = mbidFor('recording', value);
        if (mbid) {
          replaced += 1;
          changes.push(`UFID ${value} to MusicBrainz recording ${mbid}`);
          return {
            ownerIdentifier: frame.ownerIdentifier || ufidOwner,
            identifier: Buffer.from(mbid)
          };
        }
        removed += 1;
        changes.push(`remove UFID ${value} (not a MusicBrainz id)`);
        return null;
      })
    );
    if (kept.length > 0) {
      tags.UFID = kept;
    } else {
      delete tags.UFID;
    }
  }

  if (tags.TXXX) {
    const entries = _.compact(
      _.map([].concat(tags.TXXX), entry => {
        const parts = partsOf(entry.value);
        if (!isIdDescription(entry.description) || !_.some(parts, isSpotifyId)) {
          return entry;
        }
        const kind = kindOf(`TXXX.${entry.description}`);
        const ids = _.uniq(_.compact(_.map(parts, part => mbidFor(kind, part))));
        if (ids.length === 0) {
          removed += 1;
          changes.push(
            `remove ${shortName(`TXXX.${entry.description}`)} ${entry.value} (not a MusicBrainz id)`
          );
          return null;
        }
        replaced += 1;
        const value = ids.join('/');
        changes.push(`${entry.description} ${entry.value} to ${value}`);
        return { ...entry, value };
      })
    );
    if (entries.length > 0) {
      tags.TXXX = entries;
    } else {
      delete tags.TXXX;
    }
  }
  return { raw: tags, changes, replaced, removed };
};

const relationKey = { recording: 'recording', release: 'release', artist: 'artist' };
const spotifyPath = { recording: 'track', release: 'album', artist: 'artist' };

/**
 * MusicBrainz ids by Spotify id, from MusicBrainz's links of Spotify pages (/ws/2/url): lookup(kind,
 * spotifyId) resolves to the MusicBrainz id of a recording (from a Spotify track), release (album) or
 * artist linked to that page, or null when none is or several are; kind 'track' (a track on a release)
 * resolves through the recording and the release: lookup('track', trackSpotifyId, { release }) with the
 * release's MusicBrainz id. Each answer is asked once. json is a jsonFetcher (recommend/sources.js),
 * spaced for MusicBrainz' one request a second.
 */
const spotifyLookup = ({ json }) => {
  const answers = new Map();
  // a failed question is forgotten, so the next file asks again
  const once = (key, ask) => {
    if (!answers.has(key)) {
      answers.set(
        key,
        ask().catch(err => {
          answers.delete(key);
          throw err;
        })
      );
    }
    return answers.get(key);
  };
  const linked = (kind, spotifyId) =>
    once(`${kind}:${spotifyId}`, async () => {
      const resource = `https://open.spotify.com/${spotifyPath[kind]}/${spotifyId}`;
      const body = await json(
        `https://musicbrainz.org/ws/2/url?${new URLSearchParams({ resource, inc: `${relationKey[kind]}-rels`, fmt: 'json' })}`,
        'MusicBrainz'
      );
      // an address MusicBrainz does not know is a 404 with { error }
      const ids = _.uniq(_.compact(_.map(_.get(body, 'relations'), `${relationKey[kind]}.id`)));
      // a page linked to several says nothing sure about one
      return ids.length === 1 ? ids[0] : null;
    });
  // the id of the track on the release that holds the recording, when exactly one does
  const releaseTrack = (release, recording) =>
    once(`track:${release}:${recording}`, async () => {
      const body = await json(
        `https://musicbrainz.org/ws/2/release/${release}?${new URLSearchParams({ inc: 'recordings', fmt: 'json' })}`,
        'MusicBrainz'
      );
      const tracks = _.filter(
        _.flatMap(_.get(body, 'media') || [], 'tracks'),
        track => _.get(track, 'recording.id') === recording
      );
      return tracks.length === 1 ? tracks[0].id : null;
    });
  return async (kind, spotifyId, { release = null } = {}) => {
    if (!spotifyIdPattern.test(`${spotifyId || ''}`)) {
      return null;
    }
    if (kind === 'track') {
      const recording = await linked('recording', spotifyId);
      return recording && release ? releaseTrack(release, recording) : null;
    }
    return relationKey[kind] ? linked(kind, spotifyId) : null;
  };
};

/**
 * Looks up, through lookup (spotifyLookup), the MusicBrainz ids of the Spotify ids in one file's wrong
 * fields (wrongIds), and resolves to found(kind, spotifyId) for repairIds. The release is looked up
 * first, so the track on it can be.
 */
const lookUpIds = async (raw, lookup) => {
  const wrong = wrongIds(raw);
  const answers = new Map();
  const ask = async (kind, spotifyId, options) => {
    const key = `${kind}:${spotifyId}`;
    if (!answers.has(key)) {
      answers.set(key, await lookup(kind, spotifyId, options));
    }
    return answers.get(key);
  };
  const spotifyParts = kind =>
    _.uniq(
      _.flatMap(_.filter(wrong, { kind }), ({ value }) =>
        _.filter(partsOf(value), part => spotifyIdPattern.test(part))
      )
    );
  for (const kind of ['release', 'recording', 'artist']) {
    for (const id of spotifyParts(kind)) {
      await ask(kind, id);
    }
  }
  const releases = _.compact(_.map(spotifyParts('release'), id => answers.get(`release:${id}`)));
  const release = releases.length === 1 ? releases[0] : null;
  for (const id of spotifyParts('track')) {
    await ask('track', id, { release });
  }
  return (kind, spotifyId) => answers.get(`${kind}:${spotifyId}`) || null;
};

module.exports = {
  isIdDescription,
  isMbid,
  kindOf,
  lookUpIds,
  mbidOrNull,
  repairIds,
  spotifyIdPattern,
  spotifyLookup,
  ufidText,
  wrongIds
};
