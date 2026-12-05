const _ = require('lodash');

/**
 * Artist, title, album and year of a YouTube video, from its yt-dlp info (yt-dlp -J). Videos YouTube
 * knows as songs (the auto-generated "Artist - Topic" uploads, many official audio uploads) carry
 * artist, track, album and release_year; for the rest they come from the video title ("Artist - Title
 * (Official Video)"), else the channel is taken as the artist.
 */

// words that mark a bracketed or | separated part of a video title as about the video, not the song
const clutterWords =
  /\b(official|lyrics?|audio|video|visuali[sz]er|music video|hd|hq|4k|1080p|720p|remaster(ed)?|explicit|clean|full song|mv|m\/v)\b/i;

// a video title without the parts about the video: (Official Music Video), [Lyrics], | Official Audio;
// other | parts are kept after a dash (Song | Live at X -> Song - Live at X)
const cleanTitle = text => {
  const withoutBrackets = `${text || ''}`.replace(
    /\s*[([{【]([^)\]}】]*)[)\]}】]/g,
    (part, inside) => (clutterWords.test(inside) ? '' : part)
  );
  const parts = withoutBrackets.split(/\s+[|｜]\s+/);
  const kept = [parts[0], ..._.reject(parts.slice(1), part => clutterWords.test(part))];
  return _.trim(kept.join(' - ').replace(/\s{2,}/g, ' '), ' -–—');
};

// a channel name as an artist: without " - Topic"; a VEVO channel (MazzyStarVEVO) split into words
const channelArtist = channel => {
  const name = _.trim(`${channel || ''}`.replace(/\s+-\s+Topic$/i, ''));
  const vevo = name.match(/^(.+?)\s*VEVO$/i);
  return vevo ? _.trim(vevo[1].replace(/([a-z])([A-Z])/g, '$1 $2')) : name;
};

// "Artist - Title" (also with an en or em dash), or Artist "Title"; null when the title has neither
const splitTitle = title => {
  const dashed = `${title}`.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashed) {
    return { artist: _.trim(dashed[1]), title: _.trim(dashed[2]) };
  }
  const quoted = `${title}`.match(/^(.+?)\s+["“](.+?)["”]/);
  return quoted ? { artist: _.trim(quoted[1]), title: _.trim(quoted[2]) } : null;
};

const yearOf = info => {
  const year = info.release_year || `${info.release_date || ''}`.slice(0, 4);
  return /^\d{4}$/.test(`${year}`) ? `${year}` : null;
};

/**
 * { artist, title, album, year, source } of a video's info: source youtube (YouTube's own song fields),
 * title (split out of the video title) or channel (the video title cleaned, the channel as the artist).
 * album and year are null without YouTube's song fields.
 */
const guessTags = info => {
  const artists = _.compact([].concat(info.artists || []));
  const artist = artists.length > 0 ? artists.join(', ') : info.artist;
  if (info.track && artist) {
    return {
      artist: _.trim(artist),
      title: _.trim(info.track),
      album: info.album ? _.trim(info.album) : null,
      year: yearOf(info),
      source: 'youtube'
    };
  }
  const cleaned = cleanTitle(info.title);
  const split = splitTitle(cleaned);
  if (split) {
    return { ...split, title: cleanTitle(split.title), album: null, year: null, source: 'title' };
  }
  return {
    artist: channelArtist(info.channel || info.uploader),
    title: cleaned,
    album: null,
    year: null,
    source: 'channel'
  };
};

module.exports = { channelArtist, cleanTitle, guessTags, splitTitle };
