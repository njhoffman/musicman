const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { createSuggester, offeredTags } = require('./suggestions.js');

describe('Suggested tags', () => {
  describe('offeredTags', () => {
    it('should offer the suggested moods and known tags the song lacks, each once', () => {
      const meta = { mood: 'Mellow', context: 'Study', es_mood_suggested: 'mellow,Upbeat,' };
      const newMoods = [
        { field: 'context', value: 'Relax', known: true },
        { field: 'context', value: 'study', known: true },
        { field: 'mood', value: 'upbeat', known: true },
        { field: 'mood', value: 'Epic' }
      ];
      expect(offeredTags(meta, { newMoods })).to.deep.equal([
        { field: 'mood', value: 'Upbeat' },
        { field: 'context', value: 'Relax' }
      ]);
      expect(offeredTags({}, {})).to.deep.equal([]);
      expect(offeredTags(null)).to.deep.equal([]);
    });
  });

  describe('createSuggester', () => {
    const fields = [
      { name: 'context', id: 'TXXX.context' },
      { name: 'mood', id: 'TXXX.mood' }
    ];
    const config = { library: { tags: fields } };
    let db;
    let opened;
    let closed;
    const openDb = () => {
      opened += 1;
      return { prepare: sql => db.prepare(sql), close: () => (closed += 1) };
    };
    const tag = (path, frame, value) => {
      db.prepare('INSERT OR IGNORE INTO songs (path, mtime, size) VALUES (?, 1, 1)').run(path);
      db.prepare(
        'INSERT INTO song_tags (song_id, frame_id, value) SELECT id, ?, ? FROM songs WHERE path = ?'
      ).run(frame, value, path);
    };

    beforeEach(() => {
      db = openDatabase(':memory:');
      opened = 0;
      closed = 0;
      tag('a.mp3', 'TXXX.context', 'Hope');
    });

    afterEach(() => db.close());

    it('should suggest a mood of the lyrics the library has as a tag, not one it lacks', () => {
      const { suggested, newMoods } = createSuggester({ config, fields, openDb });
      const meta = { mx_moods: 'hope,angst', es_mood_suggested: 'Mellow' };
      expect(suggested(meta)).to.deep.equal([
        { field: 'mood', value: 'Mellow' },
        { field: 'context', value: 'Hope' }
      ]);
      expect(newMoods(meta)).to.deep.include({ field: 'mood', value: 'Angst' });
      expect(suggested({ ...meta, context: 'Hope', mood: 'Mellow' })).to.deep.equal([]);
      expect([opened, closed]).to.deep.equal([1, 1]);
    });

    it('should read the library again once its figures are keepMs old', () => {
      let time = 1000;
      const now = () => time;
      const { suggested } = createSuggester({ config, fields, openDb, keepMs: 100, now });
      const meta = { mx_moods: 'angst' };
      expect(suggested(meta)).to.deep.equal([]);
      tag('b.mp3', 'TXXX.mood', 'Angst');
      time += 99;
      expect(suggested(meta)).to.deep.equal([]);
      time += 1;
      expect(suggested(meta)).to.deep.equal([{ field: 'mood', value: 'Angst' }]);
      expect([opened, closed]).to.deep.equal([2, 2]);
    });

    it('should not open the library for a song without labels, and do without a library', () => {
      const { suggested } = createSuggester({ config, fields, openDb });
      expect(suggested({ es_mood_suggested: 'Mellow' })).to.have.length(1);
      expect(opened).to.equal(0);
      const none = createSuggester({ config, fields, openDb: () => null });
      expect(none.suggested({ mx_moods: 'hope', es_mood_suggested: 'Mellow' })).to.deep.equal([
        { field: 'mood', value: 'Mellow' }
      ]);
    });
  });
});
