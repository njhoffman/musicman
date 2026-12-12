const _ = require('lodash');
const { expect } = require('chai');

const { completionModel } = require('../completion/model.js');
const { completionCommand } = require('../completion/index.js');
const { renderZsh } = require('../completion/zsh.js');

describe('Descriptions of switch values', () => {
  const model = completionModel({
    completionCommand,
    shells: ['zsh', 'bash'],
    tags: [{ name: 'context', id: 'TXXX.Context', multi: true }]
  });

  it('should describe every value a switch completes', () => {
    _.each(model.switches, ({ value }, name) => {
      if (!value) {
        return;
      }
      const words = _.uniq([
        ...value.words,
        ..._.flatMap(model.commands, command => _.get(command, ['switchValues', name], []))
      ]);
      _.each(words, word => {
        const text = _.get(model.valueHelp, [value.name, word]);
        expect(text, `--${name}=${word}`).to.be.a('string').and.not.be.empty;
        expect(text.length, `--${name}=${word}`).to.be.at.most(70);
      });
    });
  });

  it('should complete values with their descriptions in zsh', () => {
    const script = renderZsh(model, { version: '1.0.0' });
    expect(script).to.include(':repeat:((off\\:"Do not repeat" playlist\\:"Repeat the songs"');
    expect(script).to.include('arc\\:"By energy, rising to a peak at two thirds and down again"');
    expect(script).to.include('"drift[Database and files differ]"');
    expect(script).to.include('"context[Multi-value tags that describe the activity or scenario]"');
  });
});
