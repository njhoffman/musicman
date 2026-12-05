const { expect } = require('chai');

const { channelArtist, cleanTitle, guessTags, splitTitle } = require('./tags.js');

describe('YouTube video tags', () => {
  it('should leave out the parts of a title about the video', () => {
    expect(cleanTitle('Mazzy Star - Fade Into You (Official Music Video)')).to.equal(
      'Mazzy Star - Fade Into You'
    );
    expect(cleanTitle('Song [Lyrics] (HD)')).to.equal('Song');
    expect(cleanTitle('Artist - Song (Remastered 2011) | Official Audio')).to.equal(
      'Artist - Song'
    );
    // parts about the song stay: a live version, a remix, a featured artist
    expect(cleanTitle('Artist - Song (Acoustic) (feat. Other)')).to.equal(
      'Artist - Song (Acoustic) (feat. Other)'
    );
    expect(cleanTitle('Mazzy Star - Fade Into You | Live at Shoreline (1994)')).to.equal(
      'Mazzy Star - Fade Into You - Live at Shoreline (1994)'
    );
    expect(cleanTitle(undefined)).to.equal('');
  });

  it('should take a channel name as an artist', () => {
    expect(channelArtist('Mazzy Star - Topic')).to.equal('Mazzy Star');
    expect(channelArtist('MazzyStarVEVO')).to.equal('Mazzy Star');
    expect(channelArtist('Hope Sandoval')).to.equal('Hope Sandoval');
    expect(channelArtist(null)).to.equal('');
  });

  it('should split an artist and title on a dash or quotes', () => {
    expect(splitTitle('Mazzy Star – Into Dust')).to.deep.equal({
      artist: 'Mazzy Star',
      title: 'Into Dust'
    });
    expect(splitTitle('Mazzy Star "Into Dust" live')).to.deep.equal({
      artist: 'Mazzy Star',
      title: 'Into Dust'
    });
    // the first dash splits: the rest belongs to the title
    expect(splitTitle('A - B - C').title).to.equal('B - C');
    expect(splitTitle('Into Dust')).to.equal(null);
  });

  it("should prefer YouTube's song fields, then the title, then the channel", () => {
    expect(
      guessTags({
        title: 'Into Dust',
        artists: ['Mazzy Star'],
        track: 'Into Dust',
        album: 'So Tonight That I Might See',
        release_year: 1993
      })
    ).to.deep.equal({
      artist: 'Mazzy Star',
      title: 'Into Dust',
      album: 'So Tonight That I Might See',
      year: '1993',
      source: 'youtube'
    });
    expect(
      guessTags({ title: 'Song', artist: 'A, B', track: 'Song', release_date: '20200101' })
    ).to.include({ artist: 'A, B', year: '2020', album: null });
    expect(
      guessTags({ title: 'Mazzy Star - Fade Into You (Official Music Video)', channel: 'X' })
    ).to.deep.equal({
      artist: 'Mazzy Star',
      title: 'Fade Into You',
      album: null,
      year: null,
      source: 'title'
    });
    expect(guessTags({ title: 'Into Dust [HD]', channel: 'Mazzy Star - Topic' })).to.deep.equal({
      artist: 'Mazzy Star',
      title: 'Into Dust',
      album: null,
      year: null,
      source: 'channel'
    });
  });
});
