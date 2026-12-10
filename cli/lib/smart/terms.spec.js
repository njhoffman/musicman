const { expect } = require('chai');

const { describeRow, rowsOf, termsOf } = require('./terms.js');

describe('Smart playlist terms', () => {
  const config = {
    library: {
      tags: [{ name: 'context', multi: true }, { name: 'mood', multi: true }, { name: 'genre' }]
    }
  };

  // a term, its row, and the row in words
  const cases = [
    ['context:Mellow', 'context', 'any', ['Mellow'], 'context is Mellow'],
    [
      'context:Mellow|Relax',
      'context',
      'any',
      ['Mellow', 'Relax'],
      'context is any of Mellow, Relax'
    ],
    [
      'context:Mellow,Relax',
      'context',
      'all',
      ['Mellow', 'Relax'],
      'context has all of Mellow, Relax'
    ],
    ['~mood:Sad', 'mood', 'none', ['Sad'], 'mood is not Sad'],
    ['~mood:Sad|Dark', 'mood', 'none', ['Sad', 'Dark'], 'mood is none of Sad, Dark'],
    ['mood:', 'mood', 'any', [''], 'mood is (nothing)'],
    ['genre:Rock, Pop', 'genre', 'any', ['Rock, Pop'], 'genre is Rock, Pop'],
    ['rating:4.5', 'rating', 'any', ['4.5'], 'rating is 4.5 and up'],
    ['rating:4-4.5', 'rating', 'any', ['4-4.5'], 'rating is 4 to 4.5'],
    ['~rating:5-5', 'rating', 'none', ['5-5'], 'rating is not exactly 5'],
    ['rating:', 'rating', 'any', [''], 'rating is unrated']
  ];

  it('should read terms as rows, write rows as terms, and say them', () => {
    cases.forEach(([term, field, match, values, text]) => {
      const rows = rowsOf([term], config);
      expect(rows, term).to.deep.equal([{ field, match, values }]);
      expect(termsOf(rows, config)).to.deep.equal([term]);
      expect(describeRow(rows[0])).to.equal(text);
    });
  });

  it('should read ~a,b as none of them, which it is', () => {
    const rows = rowsOf(['~mood:Sad,Dark'], config);
    expect(termsOf(rows, config)).to.deep.equal(['~mood:Sad|Dark']);
  });

  it('should keep words and filters no row can show in one row of words', () => {
    const terms = ['low', 'mood:Sad', 'context:A,B|C', 'artst:x'];
    const rows = rowsOf(terms, config);
    expect(rows).to.deep.equal([
      { field: 'mood', match: 'any', values: ['Sad'] },
      { field: 'text', match: 'all', values: ['low', 'context:A,B|C', 'artst:x'] }
    ]);
    expect(termsOf(rows, config).sort()).to.deep.equal([...terms].sort());
  });

  it('should leave out rows without values, and refuse a value with a |', () => {
    expect(termsOf([{ field: 'mood', match: 'any', values: [] }], config)).to.deep.equal([]);
    expect(() => termsOf([{ field: 'mood', match: 'any', values: ['a|b'] }], config)).to.throw(
      'cannot hold a |'
    );
  });
});
