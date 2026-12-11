const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const { instrumentalFrame, instrumentalOf, instrumentalTags } = require('./instrumental.js');

describe('Instrumentals', () => {
  const uslt = text => ({ frame_id: 'USLT', value: JSON.stringify({ text }) });
  const field = value => ({ frame_id: instrumentalFrame, value });

  it('should tell an instrumental from a song with words and one without lyrics', () => {
    expect(instrumentalOf([])).to.equal(null);
    expect(instrumentalOf([uslt(' ')])).to.equal(null);
    ['Instrumental', '[Instrumental]', '[00:00.00] (instrumental)\n'].forEach(text =>
      expect(instrumentalOf([uslt(text)]), text).to.equal(true)
    );
    ['Instrumental break\nla la', 'la la'].forEach(text =>
      expect(instrumentalOf([uslt(text)]), text).to.equal(false)
    );
    const sylt = {
      frame_id: 'SYLT',
      value: JSON.stringify({ synchronisedText: [{ text: 'la' }] })
    };
    expect(instrumentalOf([sylt])).to.equal(false);
  });

  it('should go by the field before the lyrics', () => {
    expect(instrumentalOf([uslt('la la'), field('Yes')])).to.equal(true);
    expect(instrumentalOf([uslt('Instrumental'), field('no')])).to.equal(false);
    expect(instrumentalOf([field('')])).to.equal(null);
  });

  it('should read the tags of a library file', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO songs (id, path, mtime, size) VALUES (1, 'a.mp3', 0, 0)").run();
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (1, ?, ?)');
    tag.run('TIT2', 'A');
    tag.run(instrumentalFrame, 'yes');
    const config = { mpd: { baseDirectory: '/music' } };
    expect(instrumentalOf(instrumentalTags(db, config, '/music/a.mp3'))).to.equal(true);
    expect(instrumentalOf(instrumentalTags(db, config, '/music/b.mp3'))).to.equal(null);
    db.close();
  });
});
