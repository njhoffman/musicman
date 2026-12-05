const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const {
  defaultMoodthemeSettings,
  labelStats,
  moodName,
  moodthemeSettings,
  notableMoods
} = require('./moodthemes.js');

describe('Mood and theme labels', () => {
  // es_moodtheme_scores of songs: love high everywhere, dark high on one song
  const scores = (love, dark, film, calm) =>
    `love=${love}; dark=${dark}; film=${film}; calm=${calm}`;
  const library = [
    scores(0.1, 0.01, 0.02, 0.03),
    scores(0.11, 0.012, 0.02, 0.031),
    scores(0.09, 0.011, 0.021, 0.029),
    scores(0.1, 0.09, 0.02, 0.03)
  ];
  const withSongs = values => {
    const db = openDatabase(':memory:');
    values.forEach((value, i) => {
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(
        i + 1,
        `${i}.mp3`
      );
      db.prepare(
        "INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, 'TXXX.es_moodtheme_scores', ?)"
      ).run(i + 1, value);
    });
    return db;
  };

  it('should take analyze.moodthemes over the defaults', () => {
    expect(moodthemeSettings({})).to.deep.equal(defaultMoodthemeSettings);
    expect(defaultMoodthemeSettings.ignore).to.include('film').and.include('advertising');
    const set = moodthemeSettings({ analyze: { moodthemes: { minZ: 2, ignore: [] } } });
    expect(set).to.include({ minZ: 2, count: 2 });
    expect(set.ignore).to.deep.equal([]);
  });

  it("should give each label's mean and spread over the library, none with too few songs", () => {
    const db = withSongs(library);
    expect(labelStats(db, { minSongs: 5 })).to.equal(null);
    const stats = labelStats(db, { minSongs: 4 });
    expect(stats.songs).to.equal(4);
    expect(stats.labels.love.mean).to.be.closeTo(0.1, 1e-9);
    expect(stats.labels.love.std).to.be.closeTo(Math.sqrt(0.00005), 1e-9);
    expect(stats.labels.film.std).to.be.greaterThan(0);
    db.close();
  });

  it('should name the labels well above their library mean, leaving out themes and moods in use', () => {
    const db = withSongs(library);
    const stats = labelStats(db, { minSongs: 1 });
    db.close();
    const settings = { ...defaultMoodthemeSettings, minZ: 1.5 };
    // the fourth song: dark far above its mean; love at its mean despite the highest score
    expect(notableMoods(library[3], stats, settings)).to.deep.equal(['Dark']);
    // a mood the library uses already (any case) is left out
    expect(notableMoods(library[3], stats, settings, ['DARK'])).to.deep.equal([]);
    // film is a theme: ignored however high
    const filmy = scores(0.1, 0.01, 0.5, 0.03);
    expect(notableMoods(filmy, stats, settings)).to.deep.equal([]);
    expect(notableMoods(filmy, stats, { ...settings, ignore: [] })).to.deep.equal(['Film']);
    // most notable first, at most count
    const both = scores(0.2, 0.09, 0.02, 0.05);
    expect(notableMoods(both, stats, { ...settings, count: 1 })).to.have.length(1);
    expect(notableMoods(both, stats, settings)).to.have.members(['Love', 'Calm']);
    // nothing to compare with, or no scores
    expect(notableMoods(library[3], null, settings)).to.deep.equal([]);
    expect(notableMoods('', stats, settings)).to.deep.equal([]);
    expect(moodName(' melancholic')).to.equal('Melancholic');
  });
});
