const { expect } = require('chai');

const { openDatabase } = require('../db/database.js');
const {
  changedSuggestions,
  moodSettings,
  moodSongs,
  suggestMoods,
  suggestedName
} = require('./moods.js');

describe('Mood suggestions', () => {
  const config = { tags: [{ name: 'mood', id: 'TXXX.Mood', multi: true }] };
  // a song's numbers: happy, sad, relaxed, aggressive, party, danceability
  const calm = [0.1, 0.6, 0.9, 0.05, 0.1, 0.9];
  const loud = [0.4, 0.1, 0.1, 0.85, 0.5, 1.8];
  const song = (songPath, features, moods = [], suggested = []) => ({
    path: songPath,
    features,
    moods,
    suggested
  });
  const settings = { field: 'mood', neighbours: 3, minVotes: 0.7, minSongs: 2 };

  it('should take analyze.moods over the defaults', () => {
    expect(moodSettings({})).to.deep.equal({
      field: 'mood',
      neighbours: 15,
      minVotes: 0.7,
      minSongs: 40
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
    add(1, 'b.mp3', { ...numbers, 'TXXX.Mood': ['Mellow', 'Chill'] });
    add(2, 'a.mp3', { ...numbers, [`TXXX.${suggestedName}`]: 'Mellow' });
    // not analysed: left out
    add(3, 'c.mp3', { 'TXXX.Mood': 'Upbeat' });
    const songs = moodSongs(db, config, { field: 'mood' });
    expect(songs).to.deep.equal([
      {
        path: 'a.mp3',
        features: [0.1, 0.6, 0.9, 0.05, 0.1, 0.3],
        moods: [],
        suggested: ['Mellow']
      },
      {
        path: 'b.mp3',
        features: [0.1, 0.6, 0.9, 0.05, 0.1, 0.3],
        moods: ['Chill', 'Mellow'],
        suggested: []
      }
    ]);
    db.close();
  });
});
