const { expect } = require('chai');

const { lyricsReader, sleeveKind, tagKind } = require('./lyrics.js');

describe('Menu lyrics', () => {
  const line = { time: 1, text: 'la' };

  it("should read how sleeve's lyrics are timed", () => {
    expect(sleeveKind(null)).to.equal(null);
    expect(sleeveKind({ synced: false, lines: [] })).to.equal(null);
    expect(sleeveKind({ instrumental: true, lines: [] })).to.equal('instrumental');
    expect(sleeveKind({ synced: false, lines: [line] })).to.equal('plain');
    expect(sleeveKind({ synced: true, lines: [line] })).to.equal('lines');
    expect(
      sleeveKind({ synced: true, lines: [line, { ...line, words: [{ time: 1, text: 'la' }] }] })
    ).to.equal('words');
  });

  it('should read how the lyrics tags of a file are timed', () => {
    const uslt = text => [{ frame_id: 'USLT', value: JSON.stringify({ text }) }];
    expect(tagKind([])).to.equal(null);
    expect(tagKind(uslt(''))).to.equal(null);
    expect(tagKind(uslt('la la'))).to.equal('plain');
    expect(tagKind(uslt('[00:01.20] la'))).to.equal('lines');
    expect(tagKind(uslt('[00:01.20] <00:01.20> la'))).to.equal('words');
    const sylt = { frame_id: 'SYLT', value: JSON.stringify({ synchronisedText: [{ text: 'x' }] }) };
    expect(tagKind([sylt])).to.equal('lines');
  });

  describe('reader', () => {
    const track = { trackId: 't1', title: 'Song', artist: 'Band' };
    const answer = (theirs, lyrics) => ({
      track: theirs,
      lyrics: { best: lyrics && { lyrics, provider: 'lrclib' } }
    });
    const sleeves = { kind: 'words', source: 'lrclib' };
    const tagged = { kind: 'plain', source: 'file' };
    const words = { synced: true, lines: [{ ...line, words: [{}] }] };
    const tags = () => [{ frame_id: 'USLT', value: 'la' }];

    it('should ask sleeve once per track', async () => {
      let asked = 0;
      const read = lyricsReader({
        ask: async () => {
          asked += 1;
          return answer({ spotifyId: 't1' }, words);
        },
        tags
      });
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(sleeves);
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(sleeves);
      expect(asked).to.equal(1);
    });

    it("should go by the file's tags without an answer, or one about another track", async () => {
      let theirs = { spotifyId: 't2' };
      const read = lyricsReader({ ask: async () => theirs && answer(theirs, words), tags });
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(tagged);
      expect(await read({ track })).to.equal(null);
      theirs = null;
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(tagged);
      // caught up since
      theirs = { title: 'song', artist: 'band' };
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(sleeves);
    });

    it('should name where word times are from, and ask again while sleeve finds nothing', async () => {
      let best = null;
      const read = lyricsReader({
        ask: async () => ({ track: { spotifyId: 't1' }, lyrics: { best } }),
        tags
      });
      expect(await read({ track })).to.equal(null);
      best = { lyrics: words, provider: 'lrclib', wordsFrom: { provider: 'musixmatch' } };
      expect(await read({ track })).to.eql({ kind: 'words', source: 'musixmatch' });
    });

    it('should not wait long for sleeve', async () => {
      const read = lyricsReader({ ask: () => new Promise(() => {}), tags, waitMs: 5 });
      expect(await read({ track }, { file: '/a.mp3' })).to.eql(tagged);
    });
  });
});
