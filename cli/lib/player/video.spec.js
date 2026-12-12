const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { loadLead, openVideo, videoOf } = require('./video.js');
const { videoButton } = require('../commands/menu.js');

describe('Song videos', () => {
  const config = { mpd: { baseDirectory: '/music' } };
  const url = 'https://www.youtube.com/watch?v=abc';
  let db;
  let launched;
  const launch = (...args) => launched.push(args);
  const mpd = { source: 'mpd' };
  const playing = (file, position = 60, state = 'playing') => ({
    state,
    track: { file, title: 'Song', position }
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
    launched = [];
    const song = db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)');
    const id = song.run('Rock/a.mp3').lastInsertRowid;
    db.prepare(
      "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.video_url', ?)"
    ).run(id, url);
    song.run('Rock/b.mp3');
  });
  afterEach(() => db.close());

  it('should open the video of the song playing in mpv, ahead by the time it takes to load', () => {
    const opened = openVideo({
      player: mpd,
      status: playing('/music/Rock/a.mp3'),
      config,
      db,
      launch
    });
    expect(opened).to.deep.equal({ url, file: '/music/Rock/a.mp3', position: 60 + loadLead });
    expect(launched).to.deep.equal([[url, 60 + loadLead]]);
    // paused, it opens where the song stands
    openVideo({
      player: mpd,
      status: playing('/music/Rock/a.mp3', 30, 'paused'),
      config,
      db,
      launch
    });
    expect(launched[1]).to.deep.equal([url, 30]);
  });

  it('should say when nothing plays, or the song has no video', () => {
    const fails = status => () => openVideo({ player: mpd, status, config, db, launch });
    expect(fails({ state: 'stopped', track: null })).to.throw('Nothing is playing');
    expect(fails(playing('/music/Rock/b.mp3'))).to.throw(
      /b.mp3 has no video_url: musicman youtube/
    );
    expect(launched).to.be.empty;
    expect(videoOf(db, config, '/music/Rock/b.mp3')).to.be.null;
  });

  it('should show the menu button only for a song with a video, and close the menu when pressed', async () => {
    const button = videoButton(config, { readDb: () => db, launch });
    const active = file => ({
      player: { ...mpd, state: async () => playing(file, 10) },
      status: playing(file)
    });
    expect(await button.available(active('/music/Rock/a.mp3'))).to.be.true;
    expect(await button.available(active('/music/Rock/b.mp3'))).to.be.false;
    const result = await button.run(active('/music/Rock/a.mp3'));
    expect(result.quit).to.be.true;
    expect(result.notice).to.match(/^Video at /);
    // where the song is when pressed, not when the menu was drawn
    expect(launched).to.deep.equal([[url, 10 + loadLead]]);
  });
});
