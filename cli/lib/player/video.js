const _ = require('lodash');
const path = require('path');
const { spawn } = require('child_process');

const { libraryFileForPlaying } = require('./library.js');

const videoFrame = 'TXXX.video_url';
// mpv takes a few seconds to open a video from YouTube: it starts this far ahead of the song, so the two
// meet once it plays
const loadLead = 3;

// the video_url of a library file (absolute path), or null
const videoOf = (db, config, file) => {
  const relative = path.relative(path.resolve(config.mpd.baseDirectory), file);
  const row = db
    .prepare(
      `SELECT t.value FROM song_tags t JOIN songs s ON s.id = t.song_id
       WHERE s.path = ? AND t.frame_id = ? AND t.value <> '' LIMIT 1`
    )
    .get(relative, videoFrame);
  return row ? row.value : null;
};

// starts mpv on its own (it outlives musicman), muted, at a position in seconds
const launchMpv = (url, position) => {
  const child = spawn(
    'mpv',
    [
      '--mute=yes',
      `--start=${Math.max(0, Math.round(position))}`,
      '--force-window=immediate',
      '--no-terminal',
      '--',
      url
    ],
    { detached: true, stdio: 'ignore' }
  );
  // a missing mpv is said where it is reported, not thrown from here
  child.on('error', _.noop);
  child.unref();
  return child;
};

/**
 * The video of the song a player plays ({ player, status }), opened in mpv muted at the song's place
 * (and the time mpv takes to load it): { url, file, position }. Throws when nothing plays, the song is
 * not in the library, or it has no video_url (musicman youtube).
 */
const openVideo = ({ player, status, config, db, launch = launchMpv }) => {
  const track = _.get(status, 'track');
  if (!track) {
    throw new Error('Nothing is playing');
  }
  const relative = libraryFileForPlaying(db, config, player, track);
  const file = relative && path.resolve(config.mpd.baseDirectory, relative);
  if (!file) {
    throw new Error(`${track.title || 'The song playing'} is not a library song`);
  }
  const url = db ? videoOf(db, config, file) : null;
  if (!url) {
    throw new Error(
      `${path.basename(file)} has no video_url: musicman youtube finds the video of a song`
    );
  }
  const position = (Number(track.position) || 0) + (status.state === 'playing' ? loadLead : 0);
  launch(url, position);
  return { url, file, position };
};

module.exports = { launchMpv, loadLead, openVideo, videoOf };
