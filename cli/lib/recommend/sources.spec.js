const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { createSources, jsonFetcher, lastfmKey, lastfmSource } = require('./sources.js');

describe('Recommend sources', () => {
  let db;
  let urls;
  beforeEach(() => {
    db = openDatabase(':memory:');
    urls = [];
  });
  afterEach(() => db.close());

  const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const none = { XDG_CONFIG_HOME: '/nowhere' };
  const sources = (reply, { env = none, warnings = [] } = {}) =>
    createSources({
      db,
      env,
      sleep: async () => {},
      warn: text => warnings.push(text),
      fetchImpl: async url => {
        urls.push(new URL(url));
        return reply(new URL(url));
      }
    });
  const seed = { artist: 'Air', title: 'Sexy Boy', mbid: 'f0000000-0000-4000-8000-000000000001' };

  const replies = url => {
    if (url.hostname === 'labs.api.listenbrainz.org') {
      return answer([
        { artist_credit_name: 'Zero 7', recording_name: 'Destiny', score: 40 },
        { artist_credit_name: 'Moby', recording_name: 'Porcelain', score: 20 }
      ]);
    }
    if (url.pathname === '/search/artist') {
      return answer({
        data: [
          { id: 1, name: 'Air Supply' },
          { id: 2, name: 'AIR' }
        ]
      });
    }
    return answer({ data: [{ title: 'Glory Box', artist: { name: 'Portishead' } }] });
  };

  it('should ask ListenBrainz and Deezer without a Last.fm key, and keep the answers', async () => {
    const asked = sources(replies);
    expect(asked.names).to.deep.equal(['ListenBrainz', 'Deezer']);
    const found = await asked.similarTo([seed]);
    expect(found).to.deep.include({
      source: 'ListenBrainz',
      weight: 0.9,
      seed,
      songs: [
        { artist: 'Zero 7', title: 'Destiny', score: 1 },
        { artist: 'Moby', title: 'Porcelain', score: 0.5 }
      ]
    });
    expect(urls.map(String)).to.include('https://api.deezer.com/artist/2/radio?limit=25');
    const count = urls.length;
    expect(await sources(replies).similarTo([seed])).to.have.length(2);
    expect(urls).to.have.length(count);
  });

  it('should not ask ListenBrainz about a song without a MusicBrainz id', async () => {
    await sources(replies).similarTo([{ artist: 'Air', title: 'x' }]);
    expect(urls.filter(url => /listenbrainz/.test(url.hostname))).to.be.empty;
  });

  it('should ask ListenBrainz for artists like its own when it knows no similar songs', async () => {
    const found = await sources(url => {
      if (url.hostname === 'labs.api.listenbrainz.org') {
        return answer([]);
      }
      if (url.pathname.startsWith('/1/lb-radio/artist/')) {
        return answer({ x: [{ recording_mbid: 'r1' }], y: [{ recording_mbid: 'r2' }] });
      }
      if (url.pathname.startsWith('/1/metadata/')) {
        expect(url.searchParams.get('recording_mbids')).to.equal('r1,r2');
        return answer({
          r1: { artist: { name: 'Morcheeba' }, recording: { name: 'The Sea' } }
        });
      }
      return answer({ data: [] });
    }).similarTo([{ ...seed, artistMbid: 'a1' }]);
    expect(found).to.have.length(1);
    expect(found[0].songs).to.deep.equal([{ artist: 'Morcheeba', title: 'The Sea', score: 0.5 }]);
  });

  it('should leave a source out after three failures in a row and keep the others', async () => {
    const warnings = [];
    const asked = sources(url => (/deezer/.test(url.hostname) ? answer(null, 400) : replies(url)), {
      warnings
    });
    const seeds = ['A', 'B', 'C', 'D', 'E'].map((artist, i) => ({
      ...seed,
      artist,
      mbid: `${i}`
    }));
    const found = await asked.similarTo(seeds);
    expect(found.map(({ source }) => source)).to.deep.equal(Array(5).fill('ListenBrainz'));
    expect(warnings).to.deep.equal(['Deezer answered 400; Deezer is left out']);
    expect(urls.filter(url => /deezer/.test(url.hostname))).to.have.length(3);
  });

  it('should throw for a service still busy after its retries, also with an error body', async () => {
    const replies = [];
    const json = jsonFetcher({
      fetchImpl: async () => {
        replies.push(1);
        return answer({ error: 'Your requests are exceeding the allowable rate limit' }, 503);
      },
      sleep: async () => {},
      spacing: 0,
      retries: 2
    });
    let error;
    await json('https://musicbrainz.org/ws/2/url', 'MusicBrainz').catch(err => {
      error = err;
    });
    expect(error.message).to.equal('MusicBrainz answered 503');
    expect(replies).to.have.length(3);
    // an address it does not know is an answer: nothing there
    const notFound = jsonFetcher({
      fetchImpl: async () => answer({ error: 'Not Found' }, 404),
      sleep: async () => {},
      spacing: 0
    });
    expect(await notFound('https://musicbrainz.org/ws/2/url', 'MusicBrainz')).to.deep.equal({
      error: 'Not Found'
    });
  });

  describe('Last.fm', () => {
    it('should take its key from the environment or the file', () => {
      expect(lastfmKey({ LASTFM_API_KEY: 'abc' })).to.equal('abc');
      expect(lastfmKey({}, () => '# key\nexport LASTFM_API_KEY="def"\n')).to.equal('def');
      expect(lastfmKey(none)).to.equal(null);
    });

    it('should give its similar songs, a single one too', async () => {
      const source = lastfmSource({
        key: 'k',
        db,
        json: async () => ({
          similartracks: { track: { name: 'Teardrop', match: '0.7', artist: { name: 'Massive' } } }
        })
      });
      expect(await source.similar(seed)).to.deep.equal([
        { artist: 'Massive', title: 'Teardrop', score: 0.7 }
      ]);
    });

    it('should fall back to the top songs of similar artists', async () => {
      const source = lastfmSource({
        key: 'k',
        db,
        json: async url => {
          const method = new URL(url).searchParams.get('method');
          return {
            'track.getSimilar': { error: 6, message: 'Track not found' },
            'artist.getSimilar': { similarartists: { artist: [{ name: 'Moby', match: '1' }] } },
            'artist.getTopTracks': { toptracks: { track: [{ name: 'Porcelain' }] } }
          }[method];
        }
      });
      expect(await source.similar(seed)).to.deep.equal([
        { artist: 'Moby', title: 'Porcelain', score: 0.5 }
      ]);
    });

    it('should be left out at once when it refuses the key, without naming the key', async () => {
      const warnings = [];
      const asked = sources(
        url =>
          /audioscrobbler/.test(url.hostname)
            ? answer({ error: 26, message: 'API Key Suspended' }, 403)
            : replies(url),
        { env: { LASTFM_API_KEY: 'sekrit' }, warnings }
      );
      const found = await asked.similarTo([seed, { ...seed, artist: 'B' }]);
      expect(found.some(({ source }) => source === 'Last.fm')).to.equal(false);
      expect(warnings).to.deep.equal(['Last.fm: API Key Suspended; Last.fm is left out']);
    });
  });
});
