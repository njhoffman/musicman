const _ = require('lodash');
const { expect } = require('chai');

const { pages } = require('./subHelp.js');
const { helpOutput } = require('../help.js');
const { askedFor } = require('../helpCache.js');
const { examplesProblems } = require('../helpExamples.js');
const { completionModel } = require('../completion/model.js');
const { completionCommand } = require('../completion/index.js');
const commands = require('./index.js');

describe('Help pages of the words a command takes', () => {
  const model = completionModel({ completionCommand, shells: ['zsh', 'bash'] });
  // every word completion offers after a command: its words and the settings of its pairs
  const offered = _.flatMap(model.commands, command =>
    _.map([...command.words, ..._.keys(command.pairs)], word => ({ command, word }))
  );
  const render = (...args) => helpOutput(args, '1.0.0', { env: { NO_COLOR: '1' }, columns: 80 });

  it('should have a page and a one-line summary for every word completion offers', () => {
    expect(offered.length).to.be.above(40);
    _.each(offered, ({ command, word }) => {
      const key = `${command.name} ${word}`;
      expect(pages, `${key} has no page`).to.have.property(key);
      const summary = command.wordHelp[word];
      expect(summary, `${key} summary`).to.be.a('string').and.not.be.empty;
      expect(summary.length, `${key} summary`).to.be.at.most(70);
      expect(summary, key).not.to.match(/\.$/);
    });
  });

  it('should have no page for a word no command takes', () => {
    const keys = _.map(offered, ({ command, word }) => `${command.name} ${word}`);
    expect(_.difference(_.keys(pages), keys)).to.deep.equal([]);
  });

  it('should render each page in the help-format layout', () => {
    _.each(offered, ({ command, word }) => {
      const key = `${command.name} ${word}`;
      const text = render(command.name, word, '--help');
      expect(render('help', command.name, word), key).to.equal(text);
      const lines = text.split('\n');
      expect(lines[0], key).to.equal(`musicman ${key} - ${command.wordHelp[word]}`);
      const headings = _.filter(lines, line => /^[A-Z][a-z ]+:$/.test(line));
      const order = ['Usage:', 'Description:', 'Arguments:', 'Switches:', 'Examples:', 'See also:'];
      expect(headings, key).to.deep.equal(_.filter(order, heading => headings.includes(heading)));
      expect(headings, key).to.include.members(['Usage:', 'Examples:']);
      const usage = lines.slice(
        lines.indexOf('Usage:') + 1,
        lines.indexOf('', lines.indexOf('Usage:'))
      );
      _.each(usage, line => {
        expect(line, key).to.match(new RegExp(`^  musicman ${command.name} `));
        expect(line.length, key).to.be.at.most(78);
      });
      expect(_.max(_.map(lines.slice(1), 'length')), key).to.be.at.most(80);
      expect(examplesProblems(text), key).to.deep.equal([]);
    });
  });

  it("should name only the command's own switches", () => {
    _.each(pages, (page, key) => {
      const command = _.find(commands, { name: key.split(' ')[0] });
      expect(
        _.difference(page.switches || [], (command && command.switches) || []),
        key
      ).to.deep.equal([]);
    });
  });

  it('should ask for the page of the word after the command, and the command help otherwise', () => {
    expect(askedFor(['player', 'seek', '--help'])).to.equal('player seek');
    expect(askedFor(['help', 'player', 'seek'])).to.equal('player seek');
    expect(askedFor(['help', 'smart:study'])).to.equal('smart:study');
    expect(askedFor(['player', '+30', '--help'])).to.equal('player');
    expect(render('search', 'radiohead', '--help').split('\n')[0]).to.match(/^musicman search - /);
  });
});
