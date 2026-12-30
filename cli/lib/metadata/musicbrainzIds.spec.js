const { expect } = require('chai');

const {
  isIdDescription,
  kindOf,
  lookUpIds,
  mbidOrNull,
  repairIds,
  spotifyLookup,
  wrongIds
} = require('./musicbrainzIds.js');

const recording = 'dddfe41c-2cc1-478d-85da-b88bec2d858a';
const release = '3bd4a4ba-2b37-4a4f-9e10-5c7f3e0f2b11';
const artist = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const track = '0f1e2d3c-4b5a-4968-8776-655443322110';
const spotifyTrack = '7J8ZDAO1aEDxuWSYVWDi4n';
const spotifyAlbum = '1rE0gQZ9AWm8dPZeH5kYQS';
const spotifyArtist = '3IqoFUpoJi1qvebL8Vi2aK';
const otherArtist = '05RZIdfz59ZW2FvFuwnmNK';

const ufid = id => ({ ownerIdentifier: 'http://musicbrainz.org', identifier: Buffer.from(id) });
const txxx = (description, value) => ({ description, value });

// tags as beets' Spotify match left them, beside an id an earlier MusicBrainz match wrote
const beetsSpotify = () => ({
  TIT2: 'Layover',
  UFID: [ufid(spotifyTrack)],
  TXXX: [
    txxx('MusicBrainz Release Track Id', spotifyTrack),
    txxx('MusicBrainz Album Id', spotifyAlbum),
    txxx('MusicBrainz Album Artist Id', spotifyArtist),
    txxx('MusicBrainz Artist Id', `${spotifyArtist}/${otherArtist}`),
    txxx('MusicBrainz Release Group Id', 'c859f195-7987-3077-b741-95fb255a9e06'),
    txxx('MusicBrainz Album Type', 'album'),
    txxx('sp_track_id', spotifyTrack)
  ]
});

describe('MusicBrainz ids', () => {
  it('should tell MusicBrainz ids from anything else', () => {
    expect(mbidOrNull(recording.toUpperCase())).to.equal(recording);
    expect(mbidOrNull(spotifyTrack)).to.equal(null);
    expect(mbidOrNull(null)).to.equal(null);
    expect(isIdDescription('MusicBrainz Album Id')).to.equal(true);
    expect(isIdDescription('MUSICBRAINZ_TRACKID')).to.equal(true);
    expect(isIdDescription('MusicBrainz Album Type')).to.equal(false);
    expect(isIdDescription('sp_track_id')).to.equal(false);
  });

  it('should name what each field identifies', () => {
    expect(kindOf('UFID')).to.equal('recording');
    expect(kindOf('TXXX.MusicBrainz Release Track Id')).to.equal('track');
    expect(kindOf('TXXX.MUSICBRAINZ_TRACKID')).to.equal('track');
    expect(kindOf('TXXX.MusicBrainz Album Id')).to.equal('release');
    expect(kindOf('TXXX.MusicBrainz Album Artist Id')).to.equal('artist');
    expect(kindOf('TXXX.MusicBrainz Artist Id')).to.equal('artist');
    expect(kindOf('TXXX.MusicBrainz Work Id')).to.equal(null);
  });

  it('should find the fields holding Spotify ids and leave real ids, other owners and empty UFIDs', () => {
    const raw = beetsSpotify();
    raw.UFID.push(
      { ownerIdentifier: 'http://example.org', identifier: Buffer.from('x') },
      { ownerIdentifier: 'http://musicbrainz.org', identifier: undefined }
    );
    expect(wrongIds(raw).map(({ frame, kind }) => [frame, kind])).to.deep.equal([
      ['UFID', 'recording'],
      ['TXXX.MusicBrainz Release Track Id', 'track'],
      ['TXXX.MusicBrainz Album Id', 'release'],
      ['TXXX.MusicBrainz Album Artist Id', 'artist'],
      ['TXXX.MusicBrainz Artist Id', 'artist']
    ]);
    expect(wrongIds({ UFID: [ufid(recording)], TXXX: [txxx('MusicBrainz Album Id', release)] })).to
      .be.empty;
    // a UFID frame as the database keeps it (JSON of a Buffer)
    const stored = JSON.parse(JSON.stringify(ufid(spotifyTrack)));
    expect(wrongIds({ UFID: [stored] })).to.have.length(1);
  });

  it('should remove the Spotify ids when MusicBrainz links none, keeping the rest', () => {
    const raw = beetsSpotify();
    const { raw: repaired, changes, replaced, removed } = repairIds(raw);
    expect(repaired).to.not.have.property('UFID');
    expect(repaired.TXXX.map(({ description }) => description)).to.deep.equal([
      'MusicBrainz Release Group Id',
      'MusicBrainz Album Type',
      'sp_track_id'
    ]);
    expect([replaced, removed, changes.length]).to.deep.equal([0, 5, 5]);
    expect(changes[0]).to.equal(`remove UFID ${spotifyTrack} (not a MusicBrainz id)`);
    // its input is left as it was
    expect(raw.UFID).to.have.length(1);
  });

  it('should leave MusicBrainz fields that hold no Spotify id alone, a Disc Id among them', () => {
    const discId = 'Wn8eRBtfLDfM0qjYPdxrz.2sVVg-';
    const raw = {
      UFID: [ufid('not-an-id-of-any-kind')],
      TXXX: [
        txxx('MusicBrainz Disc Id', discId),
        txxx('MusicBrainz TRM Id', 'f9809ab1-2b0f-4d78-8862-fb425ade8ab9'),
        txxx('MusicBrainz Artist Id', `${spotifyArtist}/${discId}`)
      ]
    };
    expect(wrongIds(raw)).to.deep.equal([
      { frame: 'TXXX.MusicBrainz Artist Id', value: `${spotifyArtist}/${discId}`, kind: 'artist' }
    ]);
    const { raw: repaired, removed, replaced } = repairIds(raw, () => artist);
    expect(repaired.UFID).to.deep.equal(raw.UFID);
    // the Spotify part replaced, the other part kept
    expect(repaired.TXXX).to.deep.equal([
      txxx('MusicBrainz Disc Id', discId),
      txxx('MusicBrainz TRM Id', 'f9809ab1-2b0f-4d78-8862-fb425ade8ab9'),
      txxx('MusicBrainz Artist Id', `${artist}/${discId}`)
    ]);
    expect([replaced, removed]).to.deep.equal([1, 0]);
  });

  it('should put the MusicBrainz ids found in place of the Spotify ids', () => {
    const ids = {
      [`recording:${spotifyTrack}`]: recording,
      [`track:${spotifyTrack}`]: track,
      [`release:${spotifyAlbum}`]: release,
      [`artist:${spotifyArtist}`]: artist
    };
    const { raw, replaced, removed } = repairIds(
      beetsSpotify(),
      (kind, id) => ids[`${kind}:${id}`] || null
    );
    expect(raw.UFID[0].identifier.toString()).to.equal(recording);
    const fields = Object.fromEntries(
      raw.TXXX.map(({ description, value }) => [description, value])
    );
    expect(fields).to.include({
      'MusicBrainz Release Track Id': track,
      'MusicBrainz Album Id': release,
      'MusicBrainz Album Artist Id': artist,
      // the artist MusicBrainz has no link for is left out of the list
      'MusicBrainz Artist Id': artist,
      sp_track_id: spotifyTrack
    });
    expect([replaced, removed]).to.deep.equal([5, 0]);
  });

  describe('spotifyLookup', () => {
    const answers = {
      [`track/${spotifyTrack}`]: { relations: [{ recording: { id: recording } }] },
      [`album/${spotifyAlbum}`]: { relations: [{ release: { id: release } }] },
      [`artist/${spotifyArtist}`]: { relations: [{ artist: { id: artist } }] },
      // a page linked to two artists says nothing sure about one
      [`artist/${otherArtist}`]: {
        relations: [{ artist: { id: artist } }, { artist: { id: recording } }]
      }
    };
    const fakeJson = asked => async url => {
      asked.push(url);
      if (url.includes('/ws/2/release/')) {
        return {
          media: [
            { tracks: [{ id: 'other', recording: { id: 'other' } }] },
            { tracks: [{ id: track, recording: { id: recording } }] }
          ]
        };
      }
      const resource = new URL(url).searchParams.get('resource');
      return answers[resource.replace('https://open.spotify.com/', '')] || { error: 'Not Found' };
    };

    it('should ask MusicBrainz for the page of each Spotify id once', async () => {
      const asked = [];
      const lookup = spotifyLookup({ json: fakeJson(asked) });
      expect(await lookup('recording', spotifyTrack)).to.equal(recording);
      expect(await lookup('recording', spotifyTrack)).to.equal(recording);
      expect(await lookup('release', spotifyAlbum)).to.equal(release);
      expect(await lookup('artist', otherArtist)).to.equal(null);
      expect(await lookup('artist', '0000000000000000000000')).to.equal(null);
      expect(await lookup('artist', 'not an id')).to.equal(null);
      expect(asked).to.have.length(4);
      expect(asked[0]).to.include('inc=recording-rels').and.include('fmt=json');
    });

    it('should ask again after a question that failed', async () => {
      let calls = 0;
      const lookup = spotifyLookup({
        json: async () => {
          calls += 1;
          if (calls === 1) {
            throw new Error('MusicBrainz answered 503');
          }
          return answers[`artist/${spotifyArtist}`];
        }
      });
      let error;
      await lookup('artist', spotifyArtist).catch(err => {
        error = err;
      });
      expect(error.message).to.equal('MusicBrainz answered 503');
      expect(await lookup('artist', spotifyArtist)).to.equal(artist);
      expect(calls).to.equal(2);
    });

    it('should find the track on the release that holds the recording', async () => {
      const lookup = spotifyLookup({ json: fakeJson([]) });
      expect(await lookup('track', spotifyTrack, { release })).to.equal(track);
      expect(await lookup('track', spotifyTrack)).to.equal(null);
    });

    it("should look up a file's ids, the release before the track on it", async () => {
      const asked = [];
      const found = await lookUpIds(beetsSpotify(), spotifyLookup({ json: fakeJson(asked) }));
      expect(found('recording', spotifyTrack)).to.equal(recording);
      expect(found('track', spotifyTrack)).to.equal(track);
      expect(found('release', spotifyAlbum)).to.equal(release);
      expect(found('artist', spotifyArtist)).to.equal(artist);
      expect(found('artist', otherArtist)).to.equal(null);
      // album, track, two artists and the release's tracks; the recording asked once
      expect(asked).to.have.length(5);
    });
  });
});
