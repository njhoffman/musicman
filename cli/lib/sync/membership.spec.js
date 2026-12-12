const _ = require('lodash');
const { expect } = require('chai');
const { filterTag, membershipChanges, playlistGenre, playlistRating } = require('./membership.js');

describe('Spotify Membership Changes', () => {
  const config = {
    library: {
      tags: [
        { name: 'context', id: 'TXXX.Context', multi: true },
        { name: 'picks', id: 'TXXX.Picks', multi: true },
        { name: 'grouping', id: 'TIT1' }
      ]
    },
    sync: {
      playlists: [
        { filter: 'context:Study', playlist: '6hik9wlDckKrPZ9FTusxJH' },
        { filter: 'picks:Hot', playlist: '0n9JG8Dm0RUQZohcEsfVfu' },
        { filter: 'grouping:IndieRock.Artists', playlist: '25khvbDJw6mVwq4sxA6Tje' }
      ]
    }
  };

  it('should invert only filters on one value of a multi value field', () => {
    expect(filterTag('context:Study', config)).to.deep.equal({ field: 'context', value: 'Study' });
    expect(filterTag('grouping:IndieRock.Artists', config)).to.be.null;
    expect(filterTag('context:Study,Run', config)).to.be.null;
    expect(filterTag('context:Study picks:Hot', config)).to.be.null;
    expect(filterTag('context:Study ~picks:Hot', config)).to.be.null;
    expect(filterTag('context:Study rating:4', config)).to.be.null;
  });

  it('should keep the library over playlist tag changes to the paths asked, once per track', () => {
    const plan = [
      {
        id: '6hik9wlDckKrPZ9FTusxJH',
        name: 'Study',
        spotifyAdded: [
          {
            file: '/m/Purity Ring - x.mp3',
            files: ['/m/Purity Ring - x.mp3', '/m/Album/Purity Ring - x.mp3'],
            libraryId: 7,
            name: 'x',
            artists: 'Purity Ring'
          },
          { file: '/m/a.mp3', name: 'A', artists: 'X' }
        ],
        spotifyRemoved: []
      }
    ];
    const { assignments, keep } = membershipChanges(plan, config, [], {
      keepLocal: ['purity ring']
    });
    expect(assignments).to.deep.equal({ '/m/a.mp3': { context: ['+Study'] } });
    expect(
      _.map(keep, ({ targetId, trackId, change }) => [targetId, trackId, change])
    ).to.deep.equal([['6hik9wlDckKrPZ9FTusxJH', 7, 'added']]);
  });

  it('should add and remove filter values, and list the changes that need a decision', () => {
    const plan = [
      {
        id: '6hik9wlDckKrPZ9FTusxJH',
        name: 'Study',
        spotifyAdded: [{ file: '/m/a.mp3', name: 'A', artists: 'X' }],
        spotifyRemoved: [{ file: '/m/b.mp3' }]
      },
      {
        id: '0n9JG8Dm0RUQZohcEsfVfu',
        name: 'Hot',
        spotifyAdded: [{ file: '/m/a.mp3', name: 'A', artists: 'X' }],
        spotifyRemoved: []
      },
      {
        id: '25khvbDJw6mVwq4sxA6Tje',
        name: 'Indie',
        spotifyAdded: [{ file: '/m/c.mp3', name: 'C', artists: 'Z' }],
        spotifyRemoved: []
      },
      { id: 'liked', name: 'Liked Songs', spotifyAdded: [], spotifyRemoved: [{ file: '/m/d.mp3' }] }
    ];
    const songs = [
      { file: '/m/c.mp3', meta: { rating: '4.0', grouping: 'Ambient.Artists' } },
      { file: '/m/d.mp3', meta: { rating: '5.0', grouping: 'Ambient.Artists' } }
    ];
    const { assignments, decide, keep } = membershipChanges(plan, config, songs);
    expect(assignments).to.deep.equal({
      '/m/a.mp3': { context: ['+Study'], picks: ['+Hot'] },
      '/m/b.mp3': { context: ['-Study'] },
      '/m/d.mp3': { rating: '4.0' }
    });
    // an album track put in another genre's playlist: the library wins
    expect(keep.map(({ file, target, change }) => [file, target, change])).to.deep.equal([
      ['/m/c.mp3', 'Indie', 'added']
    ]);
    expect(decide).to.deep.equal([]);
  });

  it('should tag every copy of a song and ask once per track', () => {
    const track = { file: '/m/a.mp3', files: ['/m/a.mp3', '/m/a.1.mp3'], name: 'A', artists: 'X' };
    const plan = [
      { id: '0n9JG8Dm0RUQZohcEsfVfu', name: 'Hot', spotifyAdded: [track], spotifyRemoved: [] },
      { id: 'liked', name: 'Liked Songs', spotifyAdded: [track], spotifyRemoved: [] }
    ];
    const { assignments, decide } = membershipChanges(plan, config, [
      { file: '/m/a.mp3', meta: { rating: '4.0' } }
    ]);
    expect(assignments).to.deep.equal({
      '/m/a.mp3': { picks: ['+Hot'] },
      '/m/a.1.mp3': { picks: ['+Hot'] }
    });
    expect(decide).to.deep.equal([]);
  });

  it('should tell the rating of Rating playlists and the genre of grouping playlists', () => {
    expect(playlistRating('rating:4.5-4.5')).to.equal(4.5);
    expect(playlistRating('rating:5.0')).to.equal(5);
    expect(playlistRating('rating:4.0-5.0')).to.be.null;
    expect(playlistRating('context:Study')).to.be.null;
    expect(playlistGenre(['grouping:IndieRock.Artists', 'grouping:IndieRock.Singles'])).to.equal(
      'IndieRock'
    );
    expect(playlistGenre(['grouping:IndieRock.Artists', 'grouping:PopRock.Singles'])).to.be.null;
    expect(playlistGenre(['grouping:IndieRock.Artists rating:4'])).to.be.null;
  });

  describe('ratings, Liked Songs and genres', () => {
    const ids = {
      r40: '4000000000000000000000',
      r45: '4500000000000000000000',
      r50: '5000000000000000000000',
      indie: '1nd1e00000000000000000',
      ambient: 'amb1ent000000000000000'
    };
    const rules = {
      ...config,
      sync: {
        likedRating: 4.5,
        playlists: [
          { filter: 'rating:4.0-4.0', playlist: ids.r40 },
          { filter: 'rating:4.5-4.5', playlist: ids.r45 },
          { filter: 'rating:5.0-5.0', playlist: ids.r50 },
          { filter: 'grouping:IndieRock.Artists', playlist: ids.indie },
          { filter: 'grouping:IndieRock.Singles', playlist: ids.indie },
          { filter: 'grouping:Ambient.Artists', playlist: ids.ambient },
          { filter: 'grouping:Ambient.Singles', playlist: ids.ambient }
        ]
      }
    };
    const names = {
      liked: 'Liked Songs',
      [ids.r40]: 'Rating 4.0',
      [ids.r45]: 'Rating 4.5',
      [ids.r50]: 'Rating 5.0',
      [ids.indie]: 'indie',
      [ids.ambient]: 'ambient'
    };
    // plan targets from [target id, 'added' | 'removed', file] changes
    const planOf = changes =>
      ['liked', ..._.values(ids)].map(id => {
        const of = change =>
          changes
            .filter(([target, kind]) => target === id && kind === change)
            .map(([, , file]) => ({
              file,
              trackId: `t-${file}`,
              libraryId: `t-${file}`,
              name: 'N',
              artists: 'A'
            }));
        return {
          id,
          name: names[id] || id,
          spotifyAdded: of('added'),
          spotifyRemoved: of('removed')
        };
      });
    const run = (changes, songs, options) =>
      membershipChanges(
        planOf(changes),
        rules,
        _.map(songs, (meta, file) => ({ file, meta })),
        options
      );
    const keepOf = result => result.keep.map(({ file, target, change }) => [file, target, change]);
    const decideOf = result =>
      result.decide.map(({ file, target, change }) => [file, target, change]);

    it('should set the rating of a song moved between Rating playlists, not of one only taken out', () => {
      const result = run(
        [
          [ids.r50, 'removed', '/m/a.mp3'],
          [ids.r45, 'added', '/m/a.mp3'],
          [ids.r45, 'removed', '/m/b.mp3'],
          [ids.r50, 'added', '/m/c.mp3']
        ],
        {
          '/m/a.mp3': { rating: '5.0' },
          '/m/b.mp3': { rating: '4.5' },
          '/m/c.mp3': { rating: '4.0' }
        }
      );
      expect(result.assignments).to.deep.equal({
        '/m/a.mp3': { rating: '4.5' },
        '/m/c.mp3': { rating: '5.0' }
      });
      expect(decideOf(result)).to.deep.equal([['/m/b.mp3', 'Rating 4.5', 'removed']]);
    });

    it('should rate an unliked song 4.0, unless it also left its Rating playlist alone', () => {
      const result = run(
        [
          ['liked', 'removed', '/m/a.mp3'],
          ['liked', 'removed', '/m/b.mp3'],
          [ids.r50, 'removed', '/m/b.mp3'],
          ['liked', 'removed', '/m/c.mp3'],
          [ids.r45, 'removed', '/m/c.mp3'],
          [ids.r40, 'added', '/m/c.mp3']
        ],
        {
          '/m/a.mp3': { rating: '5.0' },
          '/m/b.mp3': { rating: '5.0' },
          '/m/c.mp3': { rating: '4.5' }
        }
      );
      expect(result.assignments).to.deep.equal({
        '/m/a.mp3': { rating: '4.0' },
        '/m/c.mp3': { rating: '4.0' }
      });
      expect(decideOf(result)).to.deep.equal([
        ['/m/b.mp3', 'Liked Songs', 'removed'],
        ['/m/b.mp3', 'Rating 5.0', 'removed']
      ]);
    });

    it('should rate an unrated liked song, and keep the library for a liked song rated lower', () => {
      const result = run(
        [
          ['liked', 'added', '/m/a.mp3'],
          ['liked', 'added', '/m/b.mp3']
        ],
        { '/m/a.mp3': {}, '/m/b.mp3': { rating: '4.0' } }
      );
      expect(result.assignments).to.deep.equal({ '/m/a.mp3': { rating: '4.5' } });
      expect(keepOf(result)).to.deep.equal([['/m/b.mp3', 'Liked Songs', 'added']]);
      expect(result.keep[0].trackId).to.equal('t-/m/b.mp3');
      expect(result.decide).to.deep.equal([]);
    });

    it('should regroup a rated or liked single that changed genre, or had none', () => {
      const result = run(
        [
          [ids.ambient, 'removed', '/m/Singles/a.mp3'],
          [ids.indie, 'added', '/m/Singles/a.mp3'],
          [ids.indie, 'added', '/m/Singles/b.mp3'],
          ['liked', 'added', '/m/Singles/b.mp3'],
          [ids.indie, 'added', '/m/Singles/c.mp3'],
          [ids.indie, 'added', '/m/Unrated/_Singles/d.mp3']
        ],
        {
          '/m/Singles/a.mp3': { rating: '4.0', grouping: 'Ambient.Singles' },
          '/m/Singles/b.mp3': {},
          '/m/Singles/c.mp3': {},
          // beets files ungrouped singles under _Singles
          '/m/Unrated/_Singles/d.mp3': { rating: '4.5' }
        }
      );
      expect(result.assignments).to.deep.equal({
        '/m/Singles/a.mp3': { grouping: 'IndieRock.Singles' },
        '/m/Singles/b.mp3': { grouping: 'IndieRock.Singles', rating: '4.5' },
        '/m/Unrated/_Singles/d.mp3': { grouping: 'IndieRock.Singles' }
      });
      expect(result.regroup).to.have.members([
        '/m/Singles/a.mp3',
        '/m/Singles/b.mp3',
        '/m/Unrated/_Singles/d.mp3'
      ]);
      // unrated and not liked: left to decide
      expect(decideOf(result)).to.deep.equal([['/m/Singles/c.mp3', 'indie', 'added']]);
    });

    it('should leave a single in two genre playlists, or only taken out of one, to decide', () => {
      const result = run(
        [
          [ids.indie, 'added', '/m/Singles/a.mp3'],
          [ids.ambient, 'removed', '/m/Singles/b.mp3']
        ],
        {
          '/m/Singles/a.mp3': { rating: '5.0', grouping: 'Ambient.Singles' },
          '/m/Singles/b.mp3': { rating: '5.0', grouping: 'Ambient.Singles' }
        }
      );
      expect(result.assignments).to.deep.equal({});
      expect(decideOf(result)).to.deep.equal([
        ['/m/Singles/a.mp3', 'indie', 'added'],
        ['/m/Singles/b.mp3', 'ambient', 'removed']
      ]);
    });

    it('should keep the library for an album track in another genre, and for the paths asked', () => {
      const result = run(
        [
          [ids.indie, 'added', '/m/Artists/a.mp3'],
          [ids.ambient, 'removed', '/m/Artists/a.mp3'],
          [ids.indie, 'added', '/m/Singles/Purity Ring - Bodyache.mp3']
        ],
        {
          '/m/Artists/a.mp3': { rating: '5.0', grouping: 'Ambient.Artists' },
          '/m/Singles/Purity Ring - Bodyache.mp3': { rating: '5.0', grouping: 'Ambient.Singles' }
        },
        { keepLocal: ['purity ring'] }
      );
      expect(result.assignments).to.deep.equal({});
      expect(keepOf(result)).to.have.deep.members([
        ['/m/Singles/Purity Ring - Bodyache.mp3', 'indie', 'added'],
        ['/m/Artists/a.mp3', 'indie', 'added']
      ]);
      // an album track taken out of its own genre's playlist is still yours to decide
      expect(decideOf(result)).to.deep.equal([['/m/Artists/a.mp3', 'ambient', 'removed']]);
    });
  });
});
