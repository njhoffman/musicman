const { expect } = require('chai');

const { chooseVideo, findVideo, judgeVideo, searchVideos } = require('./videos.js');

describe('YouTube videos of songs', () => {
  const song = { artist: 'Radiohead', title: 'Burn the Witch', duration: 221 };
  const video = extra => ({
    id: 'yI2oS2hoL0k',
    title: 'Radiohead - Burn The Witch',
    channel: 'Radiohead',
    channel_is_verified: true,
    duration: 240,
    view_count: 44707202,
    ...extra
  });
  const fan = extra => video({ channel: 'A Fan', channel_is_verified: null, ...extra });
  const sureOf = (entry, of = song) => (judgeVideo(entry, of) || { sure: null }).sure;

  it('should be sure of official and live videos, and of those on the verified channel', () => {
    expect(judgeVideo(video(), song)).to.include({
      sure: true,
      url: 'https://www.youtube.com/watch?v=yI2oS2hoL0k',
      reason: "artist's channel"
    });
    expect(sureOf(fan({ title: 'Radiohead - Burn the Witch (Live at Lollapalooza)' }))).to.equal(
      true
    );
    expect(
      sureOf(fan({ title: 'Burn the Witch [Official Video]', channel: 'RadioheadVEVO' }))
    ).to.equal(true);
  });

  it('should leave little seen marked videos and unmarked ones on other channels to review', () => {
    expect(
      sureOf(fan({ title: 'Radiohead - Burn the Witch (Music Video)', view_count: 900 }))
    ).to.equal(false);
    expect(sureOf(video({ channel: 'GetDarker' }))).to.equal(false);
    expect(sureOf(video({ channel_is_verified: null }))).to.equal(false);
    expect(sureOf(fan())).to.equal(null);
  });

  it('should take no lyrics, audio, or generated uploads, covers, or other songs', () => {
    [
      { title: 'Radiohead - Burn the Witch (Lyrics)' },
      { title: 'Radiohead - Burn the Witch (Official Audio)' },
      { title: 'Radiohead - Burn the Witch (Official Lyric Video)' },
      { title: 'Radiohead - Burn the Witch (Visualizer)' },
      { title: 'Radiohead - Burn the Witch (Cello Cover) live' },
      { title: 'Radiohead - Burn the Witch (Someone Remix)' },
      { description: 'Provided to YouTube by XL Recordings' },
      { channel: 'Radiohead - Topic' },
      { title: 'Radiohead - Burn the Witch (fanmade music video)' },
      { title: 'Radiohead - Burn the Witch (unofficial music video)' },
      { title: 'Radiohead - Daydreaming' },
      { duration: 5400 },
      { duration: 60 }
    ].forEach(extra =>
      expect(judgeVideo(video(extra), song), JSON.stringify(extra)).to.equal(null)
    );
  });

  it('should not mistake the words of a song or an artist for markers', () => {
    const named = (artist, title, videoTitle) =>
      sureOf(video({ channel: artist, title: videoTitle }), { artist, title });
    expect(named('Björk', 'Cover Me', 'Bjork - Cover Me')).to.equal(true);
    expect(
      sureOf(fan({ title: 'Oasis - Live Forever' }), { artist: 'Oasis', title: 'Live Forever' })
    ).to.equal(null);
  });

  it('should match titles without release notes, accents, and joining words', () => {
    const title = (songTitle, videoTitle, artist = 'X') =>
      sureOf(video({ channel: artist, title: videoTitle }), { artist, title: songTitle });
    expect(title('Angel from Montgomery - 2008 Remaster', 'X - Angel From Montgomery')).to.equal(
      true
    );
    expect(title('Erase & Rewind', 'The X - Erase / Rewind', 'The X')).to.equal(true);
    expect(title('Song (feat. Y)', 'X: Song ft. Y')).to.equal(true);
    expect(
      title('The Numbers: Jonny, Thom & a CR78', 'X - The Numbers: Jonny, Thom & a CR78')
    ).to.equal(true);
  });

  it('should not be sure of a video whose title only holds the song', () => {
    expect(
      sureOf(video({ channel: 'Nas', title: 'Nas - Seeds of Heaven (Official Video)' }), {
        artist: 'Nas',
        title: 'Heaven'
      })
    ).to.equal(false);
  });

  it('should choose the best sure video, else give the unsure ones', () => {
    const official = video({
      id: 'official0000',
      title: 'Radiohead - Burn the Witch (Official Video)'
    });
    const live = fan({ id: 'live00000000', title: 'Radiohead - Burn the Witch (Live)' });
    const unsure = video({ id: 'unsure000000', channel: 'GetDarker' });
    expect(chooseVideo([live, unsure, official], song).video.id).to.equal('official0000');
    const left = chooseVideo([unsure, unsure], song);
    expect(left.video).to.equal(null);
    expect(left.candidates.map(({ id }) => id)).to.deep.equal(['unsure000000']);
  });

  it('should search for the official video first, and for the song alone when that is not sure', async () => {
    const queries = [];
    const search = results => async query => {
      queries.push(query);
      return results[queries.length - 1];
    };
    await findVideo(song, { search: search([[video()]]) });
    expect(queries).to.deep.equal(['Radiohead Burn the Witch official video']);
    queries.length = 0;
    const { video: found } = await findVideo(song, { search: search([[], [video()]]) });
    expect(queries[1]).to.equal('Radiohead Burn the Witch');
    expect(found.id).to.equal('yI2oS2hoL0k');
  });

  it('should read search results from yt-dlp', async () => {
    let args;
    const found = await searchVideos('a b', {
      exec: async (command, given) => {
        args = given;
        return JSON.stringify({ entries: [{ id: 'x', title: 'X' }, null, { id: 'y' }] });
      }
    });
    expect(args[args.length - 1]).to.equal('ytsearch10:a b');
    expect(found).to.deep.equal([{ id: 'x', title: 'X' }]);
  });
});
