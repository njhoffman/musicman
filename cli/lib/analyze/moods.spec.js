const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const {
  changedSuggestions,
  genreOf,
  moodSettings,
  moodSongs,
  suggestMoods,
  suggestedName
} = require('./moods.js');

describe('Mood suggestions', () => {
  const config = {
    tags: [
      { name: 'mood', id: 'TXXX.Mood', multi: true },
      { name: 'grouping', id: 'TIT1' }
    ]
  };
  // a song's numbers: happy, sad, relaxed, aggressive, party, danceability
  const calm = [0.1, 0.6, 0.9, 0.05, 0.1, 0.9];
  const loud = [0.4, 0.1, 0.1, 0.85, 0.5, 1.8];
  const song = (songPath, features, moods = [], suggested = [], genre = '') => ({
    path: songPath,
    features,
    moods,
    suggested,
    genre
  });
  const settings = { field: 'mood', neighbours: 3, minVotes: 0.7, minSongs: 2 };

  it('should take analyze.moods over the defaults', () => {
    expect(moodSettings({})).to.deep.equal({
      field: 'mood',
      neighbours: 15,
      minVotes: 0.7,
      minSongs: 40,
      byGenre: true
    });
    expect(moodSettings({ analyze: { moods: { minVotes: 0.5 } } }).minVotes).to.equal(0.5);
  });

  it('should suggest the mood most of the nearest songs with a mood have, when enough agree', () => {
    const songs = [
      song('c1', calm, ['Mellow']),
      song(
        'c2',
        calm.map(v => v + 0.01),
        ['Mellow']
      ),
      song(
        'c3',
        calm.map(v => v + 0.02),
        ['Mellow', 'Dreamy']
      ),
      song(
        'c4',
        calm.map(v => v - 0.01),
        ['Mellow']
      ),
      song('l1', loud, ['Hardcore']),
      song(
        'l2',
        loud.map(v => v + 0.01),
        ['Hardcore']
      ),
      song(
        'l3',
        loud.map(v => v - 0.01),
        ['Hardcore']
      ),
      song(
        'new calm',
        calm.map(v => v + 0.005)
      ),
      song(
        'new loud',
        loud.map(v => v + 0.005)
      ),
      // between the two: the votes split
      song(
        'between',
        calm.map((v, i) => (v + loud[i]) / 2)
      )
    ];
    const byPath = Object.fromEntries(
      suggestMoods(songs, settings).map(({ path: p, suggested }) => [p, suggested])
    );
    expect(byPath['new calm']).to.deep.equal(['Mellow']);
    expect(byPath['new loud']).to.deep.equal(['Hardcore']);
    expect(byPath.between).to.deep.equal([]);
    // a tagged song is suggested from the others, never from itself
    expect(byPath.c1).to.deep.equal(['Mellow']);
    // Dreamy is on one song, under minSongs: never suggested
    expect(Object.values(byPath).flat()).to.not.include('Dreamy');
  });

  it('should take the genre from the grouping', () => {
    expect(genreOf('AlternativeMetal.Artists')).to.equal('AlternativeMetal');
    expect(genreOf('Downbeat')).to.equal('Downbeat');
    expect(genreOf('')).to.equal('');
    expect(genreOf(undefined)).to.equal('');
  });

  it('should vote among the songs of the same genre when it has enough of them', () => {
    // calm metal songs tagged Intense, calm folk songs tagged Mellow; a new calm metal song sits
    // nearest the folk songs, but its genre has enough songs with a mood to vote alone
    const near = offset => calm.map(v => v + offset);
    const songs = [
      song('f1', near(0), ['Mellow'], [], 'Folk'),
      song('f2', near(0.001), ['Mellow'], [], 'Folk'),
      song('f3', near(0.002), ['Mellow'], [], 'Folk'),
      song('f4', near(0.003), ['Mellow'], [], 'Folk'),
      song('m1', near(0.1), ['Intense'], [], 'Metal'),
      song('m2', near(0.11), ['Intense'], [], 'Metal'),
      song('m3', near(0.12), ['Intense'], [], 'Metal'),
      song('m4', near(0.13), ['Intense'], [], 'Metal'),
      song('new metal', near(0.0005), [], [], 'Metal'),
      // a genre with too few songs with a mood, and no genre: all songs vote
      song('new jazz', near(0.0005), [], [], 'Jazz'),
      song('new none', near(0.0005), [], [], '')
    ];
    const byPath = run => Object.fromEntries(run.map(({ path: p, suggested }) => [p, suggested]));
    const byGenre = byPath(suggestMoods(songs, settings));
    expect(byGenre['new metal']).to.deep.equal(['Intense']);
    expect(byGenre['new jazz']).to.deep.equal(['Mellow']);
    expect(byGenre['new none']).to.deep.equal(['Mellow']);
    const across = byPath(suggestMoods(songs, { ...settings, byGenre: false }));
    expect(across['new metal']).to.deep.equal(['Mellow']);
  });

  it('should list only the songs whose suggestion changes', () => {
    expect(
      changedSuggestions([
        { path: 'a', suggested: ['Mellow'], before: ['Mellow'] },
        { path: 'b', suggested: ['Mellow'], before: [] },
        { path: 'c', suggested: [], before: ['Upbeat'] },
        { path: 'd', suggested: [], before: [] }
      ]).map(({ path: p }) => p)
    ).to.deep.equal(['b', 'c']);
  });

  it('should read the numbers, the moods and the suggestions from the database', () => {
    const db = openDatabase(':memory:');
    const add = (id, songPath, frames) => {
      db.prepare('INSERT INTO songs (id, path, mtime, size) VALUES (?, ?, 0, 0)').run(id, songPath);
      Object.entries(frames).forEach(([frame, value]) =>
        []
          .concat(value)
          .forEach(item =>
            db
              .prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)')
              .run(id, frame, item)
          )
      );
    };
    const numbers = {
      'TXXX.es_mood_happy': '0.10',
      'TXXX.es_mood_sad': '0.60',
      'TXXX.es_mood_relaxed': '0.90',
      'TXXX.es_mood_aggressive': '0.05',
      'TXXX.es_mood_party': '0.10',
      'TXXX.es_danceability': '0.90'
    };
    add(1, 'b.mp3', { ...numbers, 'TXXX.Mood': ['Mellow', 'Chill'], TIT1: 'Downbeat.Singles' });
    add(2, 'a.mp3', { ...numbers, [`TXXX.${suggestedName}`]: 'Mellow' });
    // not analysed: left out
    add(3, 'c.mp3', { 'TXXX.Mood': 'Upbeat' });
    const songs = moodSongs(db, config, { field: 'mood' });
    expect(songs).to.deep.equal([
      {
        path: 'a.mp3',
        features: [0.1, 0.6, 0.9, 0.05, 0.1, 0.3],
        moods: [],
        suggested: ['Mellow'],
        genre: ''
      },
      {
        path: 'b.mp3',
        features: [0.1, 0.6, 0.9, 0.05, 0.1, 0.3],
        moods: ['Chill', 'Mellow'],
        suggested: [],
        genre: 'Downbeat'
      }
    ]);
    db.close();
  });
});
