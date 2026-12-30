const { expect } = require('chai');
const sinon = require('sinon');

const { comparable, lookupRelease, pickRelease, userAgentOf } = require('./musicbrainz.js');

describe('MusicBrainz release lookup', () => {
  const release = (title, date, type = 'Album', secondary = [], status = 'Official') => ({
    title,
    date,
    status,
    'release-group': { 'primary-type': type, 'secondary-types': secondary }
  });
  const recording = (length, releases, title = 'Fade Into You', artist = 'Mazzy Star') => ({
    title,
    length,
    'artist-credit': [{ name: artist }],
    releases
  });
  const song = { artist: 'Mazzy Star', title: 'Fade Into You', duration: 295 };

  it('should compare names without case, punctuation or a parenthesized part', () => {
    expect(comparable('Fade Into You (Remastered)')).to.equal(comparable('fade into you'));
    expect(comparable('Sigur Rós')).to.equal('sigurrós');
  });

  it('should pick the earliest original release of the song', () => {
    const recordings = [
      recording(null, [release('Late Night Moods', '2005-06-20', 'Album', ['Compilation'])]),
      recording(257000, [release('Waitin For A Sign', '2024-06-25', 'Album', ['Live'])]),
      recording(295000, [
        release('So Tonight That I Might See', '1993'),
        release('Fade Into You', '1994-01-01', 'Single')
      ]),
      recording(295000, [release('Bootleg', '1990', 'Album', [], 'Bootleg')]),
      recording(295000, [release('Other', '1980')], 'Another Song'),
      recording(295000, [release('Cover', '1979')], 'Fade Into You', 'Someone Else')
    ];
    expect(pickRelease(recordings, song)).to.deep.equal({
      album: 'So Tonight That I Might See',
      year: '1993'
    });
    expect(pickRelease([recordings[0], recordings[1]], song)).to.equal(null);
  });

  it('should prefer recordings of the video length, but take others without one', () => {
    const recordings = [
      recording(200000, [release('Early Edit', '1990')]),
      recording(294000, [release('Album', '1993')])
    ];
    expect(pickRelease(recordings, song).album).to.equal('Album');
    expect(pickRelease(recordings, { ...song, duration: 100 }).album).to.equal('Early Edit');
  });

  it('should search MusicBrainz by artist and title, naming the client', async () => {
    const fetchImpl = sinon.stub().resolves({
      ok: true,
      json: async () => ({ recordings: [recording(295000, [release('So Tonight', '1993')])] })
    });
    const found = await lookupRelease(song, { fetchImpl });
    expect(found).to.deep.equal({ album: 'So Tonight', year: '1993' });
    const [url, { headers, signal }] = fetchImpl.firstCall.args;
    // a server that does not answer gives up the look-up
    expect(signal).to.be.an.instanceof(AbortSignal);
    expect(decodeURIComponent(url)).to.include('recording:"Fade Into You" AND artist:"Mazzy Star"');
    // MusicBrainz throttles a client without a contact part
    expect(headers['User-Agent']).to.match(/^music-library-client\/1\.0 \( \S+ \)$/);
    expect(userAgentOf({})).to.equal('music-library-client/1.0 ( https://github.com )');
    expect(userAgentOf({ MUSICMAN_CONTACT: ' me@example.org ' })).to.equal(
      'music-library-client/1.0 ( me@example.org )'
    );

    expect(await lookupRelease({ artist: '', title: 'x' }, { fetchImpl })).to.equal(null);
    const failing = sinon.stub().resolves({ ok: false, status: 500 });
    let error;
    try {
      await lookupRelease(song, { fetchImpl: failing });
    } catch (err) {
      error = err;
    }
    expect(error.message).to.include('HTTP 500');
    // a 500 is not tried again
    expect(failing.callCount).to.equal(1);
  });

  it('should try again after a 503, the rate limit, and give up after the retries', async () => {
    const busy = { ok: false, status: 503 };
    const found = {
      ok: true,
      json: async () => ({ recordings: [recording(295000, [release('So Tonight', '1993')])] })
    };
    const sleep = sinon.stub().resolves();
    const fetchImpl = sinon.stub();
    fetchImpl.onCall(0).resolves(busy);
    fetchImpl.onCall(1).resolves(found);
    expect(await lookupRelease(song, { fetchImpl, sleep })).to.deep.equal({
      album: 'So Tonight',
      year: '1993'
    });
    expect(sleep.firstCall.args[0]).to.equal(1500);
    const always = sinon.stub().resolves(busy);
    let error;
    try {
      await lookupRelease(song, { fetchImpl: always, sleep });
    } catch (err) {
      error = err;
    }
    expect(error.message).to.include('HTTP 503');
    expect(always.callCount).to.equal(3);
  });
});
