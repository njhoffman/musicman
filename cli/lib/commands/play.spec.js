const { expect } = require('chai');

const { add, back, play } = require('./play.js');

describe('play, add and back commands', () => {
  it('should run the player action with the terms and switches given', async () => {
    const runs = [];
    for (const command of [play, add, back]) {
      await command.run(
        { options: { terms: ['rating:5'], switches: { shuffle: true } }, config: {} },
        async args => runs.push(args)
      );
    }
    expect(runs.map(({ options }) => options.terms)).to.deep.equal([
      ['play', 'rating:5'],
      ['add', 'rating:5'],
      ['back', 'rating:5']
    ]);
    expect(runs[0].options.switches).to.deep.equal({ shuffle: true });
    expect(runs[0].config).to.deep.equal({});
  });
});
