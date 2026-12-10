const _ = require('lodash');
const { execFile } = require('child_process');

const { channelArtist } = require('./tags.js');

/**
 * The YouTube video of a song: its music video or a live performance, never a lyrics video or an upload
 * of the audio alone. YouTube does not say which a video is, so its title, channel, description and length
 * decide (judgeVideo): a video is sure, unsure (for review), or not one at all. The url is kept in the
 * song's video_url field.
 */

const videoUrlName = 'video_url';
const videoUrlFrame = `TXXX.${videoUrlName}`;

const videoUrl = id => `https://www.youtube.com/watch?v=${id}`;

// views that make another channel's video likely a real one, not a fan's
const trustedViews = 10000;

// results read per search
const searchCount = 10;

// lowercase words with single spaces, without accents, punctuation, and "and" (Erase & Rewind, Erase/Rewind)
const words = text =>
  _.trim(
    `${text || ''}`
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\band\b/g, ' ')
      .replace(/ +/g, ' ')
  );

const hasWords = (text, part) => part !== '' && ` ${text} `.includes(` ${part} `);

// what a song title says about its release, which a video title leaves out: (2008 Remaster), feat. X
const releaseWords =
  /remaster|\b(feat|ft)\b|featuring|^\d{4}$|(single|album|radio) (version|edit)|mono|stereo|bonus/;
const songTitle = title => {
  const parts = `${title || ''}`
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (part, inside) =>
      releaseWords.test(words(inside)) ? '' : part
    )
    .replace(/\s(feat\.?|ft\.?|featuring)\s.*$/i, '')
    .split(/\s+-\s+/);
  return words(
    [parts[0], ..._.reject(parts.slice(1), part => releaseWords.test(words(part)))].join(' ')
  );
};

// the names an artist field can go by: as a whole, and its first artist
const artistNames = artist =>
  _.uniq(
    _.compact(
      _.map(
        [artist, `${artist || ''}`.split(/\s*[/;,]\s*|\s+(?:feat\.?|ft\.?|featuring|&)\s+/i)[0]],
        name => words(name).replace(/^the /, '')
      )
    )
  );

// the artist a channel belongs to, e.g. MazzyStarVEVO or Radiohead Official
const channelName = channel =>
  words(channelArtist(channel))
    .replace(/^the /, '')
    .replace(/ (official|music|band|tv|channel)$/, '');

// titles of the audio alone, and of something other than the artist playing the song
const audioWords = /\b(lyrics?|letra|audio|visuali[sz]er|full album)\b/;
const otherWords =
  /\b(cover(ed)?|unofficial|fan ?made|fan video|karaoke|instrumental|tutorial|lesson|how to|reaction|reacts?|review|remix|mashup|parody|tribute|nightcore|slowed|sped up|reverb|8d|8 bit|teaser|trailer|behind the scenes|making of|interview|loop|\d+ hours?|full (concert|show|set))\b/;
const officialWords =
  /\bofficial\b.*\b(video|clip)\b|\bmusic video\b|\bvideo ?clip\b|\bvideo oficial\b|\bclip officiel\b|\bmv\b/;
const liveWords =
  /\b(live|sessions?|kexp|tiny desk|unplugged|in concert|performance|performs|performing|from the basement)\b/;

// the words that may follow a song's title in a video's
const markerWord =
  /^(official|video|music|lyrics?|live|hd|hq|4k|remaster(ed)?|acoustic|session|performance|clip|\d{4})$/;

/**
 * Whether a part of a video's title (between dashes, brackets, quotes and the like, or several of them in
 * a row) is the song's title, rather than holding it (Seeds of Heaven is not Heaven).
 */
const namesSong = (text, title, names) => {
  const parts = _.compact(
    _.map(`${text}`.split(/[-–—|｜:"“”()[\]{}•~/,]+|\s(?:feat|ft)\.?\s/i), words)
  );
  const isTitle = part => {
    if (part === title) {
      return true;
    }
    return (
      part.startsWith(`${title} `) && markerWord.test(part.slice(title.length + 1).split(' ')[0])
    );
  };
  return _.some(parts, (unused, start) =>
    _.some(_.range(start + 1, parts.length + 1), end => {
      const run = parts.slice(start, end).join(' ');
      return _.some(
        [run, ..._.map(names, name => run.replace(new RegExp(`^(the )?${name} `), ''))],
        isTitle
      );
    })
  );
};

// an auto-generated upload of a release's audio; those can be on the artist's own channel
const isGenerated = video =>
  /\s-\sTopic$/i.test(video.channel || '') ||
  /^Provided to YouTube by/i.test(video.description || '');

// whether a video's title or channel says that it is only the song's audio or lyrics
const isAudioOnly = (video, song = {}) =>
  isGenerated(video) || audioWords.test(titleRest(video, song));

// the words of a video's title without the song's and the artist's, which may look like markers (Live
// Forever, Cover Me)
const titleRest = (video, { artist, title } = {}) => {
  let rest = ` ${words(video.title)} `;
  _.each(_.compact([songTitle(title), ...artistNames(artist)]), part => {
    rest = rest.replace(` ${part} `, ' ');
  });
  return _.trim(rest);
};

// a music video can be longer than its song (an intro), a whole concert is not a video of one
const fitsLength = (seconds, songSeconds) =>
  !seconds ||
  (seconds <= 1200 &&
    (!songSeconds || (seconds >= songSeconds * 0.6 && seconds <= songSeconds * 2.5 + 60)));

/**
 * What a video (yt-dlp info, or a search result) is to a song { artist, title, duration }: null when it is
 * not its music video or a performance, else { id, url, title, channel, duration, views, sure, reason,
 * score }. Sure are those titled as the song that are marked as official or live (on a channel that is
 * not verified nor the artist's: with trustedViews views), or on the artist's verified channel. Unsure are
 * the other marked ones, and unmarked ones on a verified channel or one named like the artist.
 */
const judgeVideo = (video, song) => {
  const names = artistNames(song.artist);
  const title = songTitle(song.title);
  const videoTitle = words(video.title);
  const channel = channelName(video.channel || video.uploader);
  const joined = text => text.replace(/ /g, '');
  const sameName = name => _.includes([joined(name), `the${joined(name)}`], joined(channel));
  const ownChannel = _.some(names, sameName);
  if (
    !hasWords(videoTitle, title) ||
    !(ownChannel || _.some(names, name => hasWords(videoTitle, name)))
  ) {
    return null;
  }
  const rest = titleRest(video, song);
  if (
    isAudioOnly(video, song) ||
    otherWords.test(rest) ||
    !fitsLength(video.duration, song.duration)
  ) {
    return null;
  }
  const verified = Boolean(video.channel_is_verified) || /vevo$/i.test(video.channel || '');
  const official = officialWords.test(rest);
  const live = liveWords.test(rest);
  const ownVerified = ownChannel && verified;
  if (!official && !live && !ownChannel && !verified) {
    return null;
  }
  const views = video.view_count || 0;
  return {
    id: video.id,
    url: videoUrl(video.id),
    title: video.title,
    channel: video.channel || video.uploader || '',
    duration: video.duration || null,
    views,
    sure:
      namesSong(video.title, title, names) &&
      (ownVerified || ((official || live) && (ownChannel || verified || views >= trustedViews))),
    reason: _.compact([
      official && 'official',
      live && 'live',
      ownChannel ? "artist's channel" : verified && 'verified channel'
    ]).join(', '),
    score:
      (ownVerified ? 8 : ownChannel ? 3 : 0) +
      (official ? 4 : 0) +
      (live ? 2 : 0) +
      (verified ? 1 : 0) +
      Math.log10(views + 1) / 10
  };
};

/**
 * The best of videos for a song: { video } when one is sure, else { candidates }, the unsure ones, best
 * first (none: no video found).
 */
const chooseVideo = (videos, song) => {
  const judged = _.orderBy(
    _.uniqBy(_.compact(_.map(videos, video => judgeVideo(video, song))), 'id'),
    'score',
    'desc'
  );
  const video = _.find(judged, 'sure') || null;
  return { video, candidates: video ? [] : judged };
};

const execOutput = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { maxBuffer: 64 * 1024 * 1024, timeout: 60000 },
      (err, stdout, stderr) =>
        err
          ? reject(
              new Error(`${command} failed: ${(stderr || err.message).trim().split('\n').pop()}`)
            )
          : resolve(stdout)
    );
  });

// the videos a YouTube search finds, with their title, channel, length and views
const searchVideos = async (query, { exec = execOutput } = {}) => {
  const found = JSON.parse(
    await exec('yt-dlp', [
      '-J',
      '--flat-playlist',
      '--no-warnings',
      '--',
      `ytsearch${searchCount}:${query}`
    ])
  );
  return _.filter(found.entries, entry => entry && entry.id && entry.title);
};

/**
 * Searches YouTube for a song's video: for its official video, then for the song alone when that finds no
 * sure one. Resolves as chooseVideo.
 */
const findVideo = async (song, { search = searchVideos } = {}) => {
  const query = `${song.artist} ${song.title}`;
  const official = await search(`${query} official video`);
  const first = chooseVideo(official, song);
  if (first.video) {
    return first;
  }
  return chooseVideo([...official, ...(await search(query))], song);
};

module.exports = {
  artistNames,
  chooseVideo,
  findVideo,
  isAudioOnly,
  judgeVideo,
  searchVideos,
  songTitle,
  videoUrl,
  videoUrlFrame,
  videoUrlName
};
