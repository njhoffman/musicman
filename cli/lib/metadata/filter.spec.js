const filterFunc = require('./filter.js').filterFiles;
const filesMetadata = require('./filter.spec.data.json');

describe('Metadata Files Filter', async () => {
  describe('Field Filters', () => {
    it('Should only include files that match provided field filter string', async () => {
      const filters = { include: { album: 'Albums!!' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(4);
    });

    it('Should include files that partially match field filter ', async () => {
      const filters = { include: { album: 'Album' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(10);
    });

    it('Should only include files that intersect field matches for multiple filters', async () => {
      const filters = { include: { album: 'Album', title: 'seconds' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(3);
    });

    it('Should include all files that do not match provided negation field filter', async () => {
      const filters = { exclude: { album: 'Albums!' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(11);
    });

    it('Should include all files that intersect non-matches for multiple negation filters', async () => {
      const filters = { exclude: { album: 'Albums!', title: 'silence' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(4);
    });

    it('Should include files that match empty field values', async () => {
      const filters = { include: { album: '' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(4);
    });

    it('Should include files that match multiple empty field values', async () => {
      const filters = { include: { album: '', title: '' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(2);
    });

    it('Should exclude files that match empty negated field values', async () => {
      const filters = { exclude: { title: '' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(14);
    });

    it('Should exclude files that match multiple empty negated field values', async () => {
      const filters = { exclude: { album: '', title: '' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(12);
    });
  });

  describe('Rating Filters', () => {
    it('should only include files with higher rating if provided with a single number', async () => {
      const filters = { rating: { min: '3.5' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(8);

      const filters2 = { rating: { min: '4.5' } };
      const filtered2 = filesMetadata.filter(filterFunc(filters2));
      expect(filtered2).to.have.length(4);
    });

    it('should only include files that exist within range of provided rating', async () => {
      const filters = { rating: { min: '3.5', max: '4' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(4);
    });

    it('should match an exact rating whether written 4 or 4.0', async () => {
      const ratings = filters =>
        filesMetadata.filter(filterFunc(filters)).map(([, { rating }]) => rating);
      expect(ratings({ rating: { min: '4', max: '4' } })).to.deep.equal(['4.0', '4.0']);
      expect(ratings({ rating: { min: '4.0', max: '4.0' } })).to.deep.equal(['4.0', '4.0']);
      expect(ratings({ rating: { min: '5', max: '5' } })).to.deep.equal(['5.0', '5.0']);
    });

    it('should not match unrated files with a rating range', async () => {
      const filtered = filesMetadata.filter(filterFunc({ rating: { min: '0', max: '5' } }));
      expect(filtered).to.have.length(13);
    });

    it('Should exclude files that match negation rating single number', async () => {
      const filters = { rating: { min: '3.0', exclude: true } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(6);
    });

    it('Should exclude files that match negation rating range ', async () => {
      const filters = { rating: { min: '3.0', max: '4.5', exclude: true } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(8);
    });

    it('Should include all files that have no rating if filter value is empty', () => {
      const filters = { rating: { min: '' } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(3);
    });

    it('Should exclude all files that have no rating if negated filter value is empty', () => {
      const filters = { rating: { min: '', exclude: true } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(13);
    });
  });

  describe('Array Filters', () => {
    it('Should include files that contain array element match', async () => {
      const filters = { include: { mood: ['Sad', 'Gloomy'] } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(2);
    });

    it('Should only include files that do not contain negated array match elements', async () => {
      const filters = { exclude: { mood: ['Sad', 'Gloomy'] } };
      const filtered = filesMetadata.filter(filterFunc(filters));
      expect(filtered).to.have.length(12);
    });

    it('should match songs with any of several values, or with none of them', () => {
      const songs = [
        ['both', { mood: 'Sad,Gloomy', artist: 'Low' }],
        ['one', { mood: 'sad,Calm', artist: 'Nas' }],
        ['none', { mood: 'Calm', artist: 'Air' }],
        ['untagged', { artist: 'low' }]
      ];
      const names = filters => songs.filter(filterFunc(filters)).map(([name]) => name);
      const any = { mood: { any: [['Gloomy'], ['Sad', 'Calm']] } };
      expect(names({ include: any })).to.deep.equal(['both', 'one']);
      expect(names({ exclude: any })).to.deep.equal(['none', 'untagged']);
      expect(names({ include: { mood: { any: ['', ['Calm']] } } })).to.deep.equal([
        'one',
        'none',
        'untagged'
      ]);
      expect(names({ include: { artist: { any: ['low', 'air'] } } })).to.deep.equal([
        'both',
        'none',
        'untagged'
      ]);
    });

    it('should need every value to include a song and none of them to exclude it', () => {
      const songs = [
        ['both', { mood: 'Sad,Gloomy' }],
        ['one', { mood: 'sad,Calm' }],
        ['none', { mood: 'Calm' }]
      ];
      const names = filters => songs.filter(filterFunc(filters)).map(([name]) => name);
      expect(names({ include: { mood: ['Sad', 'Gloomy'] } })).to.deep.equal(['both']);
      expect(names({ exclude: { mood: ['Sad', 'Gloomy'] } })).to.deep.equal(['none']);
    });
  });
});
