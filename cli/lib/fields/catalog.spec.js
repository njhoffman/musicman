const _ = require('lodash');
const { expect } = require('chai');

const { loadConfig } = require('musicman-common/config');
const { fields, sources } = require('./catalog.js');
const { helpOutput } = require('../help.js');
const { completionModel } = require('../completion/model.js');
const { renderZsh } = require('../completion/zsh.js');

describe('The field catalog', () => {
  const page = name => helpOutput(['help', name], '1.0.0', { env: { NO_COLOR: '1' }, columns: 80 });

  it('should give every field a one-line summary, what it holds, a source and an example value', () => {
    _.each(fields, entry => {
      expect(entry.summary, entry.name).to.be.a('string').and.not.be.empty;
      // line 1 of a help page: the summary at most 70 characters, no final period
      expect(entry.summary.length, entry.name).to.be.at.most(70);
      expect(entry.summary, entry.name).not.to.match(/\.$/);
      expect(entry.holds, entry.name).to.be.a('string').and.not.be.empty;
      expect(sources, entry.name).to.have.property(entry.source);
      expect(entry.values, entry.name).to.be.an('array').that.is.not.empty;
    });
    expect(_.uniq(_.map(fields, 'name'))).to.have.length(fields.length);
  });

  it('should cover every field the default config defines, multi value where it is', () => {
    const config = loadConfig({ userConfig: {} });
    const tagsByName = _.keyBy(config.tags, 'name');
    _.each(['rating', ..._.map(config.library.tags, tag => tag.name || tag)], name => {
      const entry = _.find(fields, { name });
      expect(entry, `${name} has no catalog entry`).to.exist;
      if (tagsByName[name]) {
        expect(entry.multi, `${name} multi`).to.equal(Boolean(tagsByName[name].multi));
      }
    });
  });

  it('should have a help page for every field in the help-format layout', () => {
    _.each(fields, ({ name, summary, multi }) => {
      const text = page(name);
      const lines = text.split('\n');
      expect(lines[0], name).to.equal(`musicman ${name} - ${summary}`);
      const headings = _.filter(lines, line => /^[A-Z][a-z ]+:$/.test(line));
      expect(headings, name).to.deep.equal(['Usage:', 'Description:', 'Examples:', 'See also:']);
      // line 1 is not wrapped; the summary is held to 70 characters above
      expect(_.max(_.map(lines.slice(1), 'length')), name).to.be.at.most(80);
      const from = lines.indexOf('Examples:') + 1;
      const section = lines.slice(from, lines.indexOf('', from));
      // each example: the command at indent 2, its explanation at indent 6
      const examples = _.filter(section, line => /^ {2}musicman /.test(line));
      expect(
        _.every(section, line => /^ {2}musicman /.test(line) || /^ {6}\S/.test(line)),
        name
      ).to.be.true;
      expect(section[0], name).to.match(/^ {2}musicman /);
      expect(examples.length, name).to.be.within(2, 5);
      if (name !== 'rating') {
        expect(text, name).to.include(`  musicman [COMMAND] ${name}:VALUE`);
        expect(text, name).to.include(`  musicman edit [TARGET] ${name}=VALUE`);
        expect(text.includes(`${name}=+A,-B`), name).to.equal(multi);
      }
    });
  });

  it('should list the forms fzf-tab matches in the examples of a multi value field', () => {
    const text = page('context');
    expect(text).to.include('  musicman context:Study\n');
    expect(text).to.include('  musicman edit context=+Study\n');
    expect(text).to.include('  musicman edit context=-Run\n');
    expect(page('grouping')).to.include('  musicman edit grouping=IndieRock.Singles\n');
  });

  it('should refuse a topic that is neither a command nor a field', () => {
    expect(() => page('nofield')).to.throw("Unknown command or field 'nofield'");
  });

  it('should describe each field in the zsh completion, by the form it completes', () => {
    const model = completionModel({
      tags: [
        { name: 'context', id: 'TXXX.Context', multi: true },
        { name: 'custom', id: 'TXXX.custom' }
      ],
      shells: ['zsh'],
      completionCommand: { name: 'completion', switches: [] }
    });
    expect(model.fieldSummaries).to.include({
      context: _.find(fields, { name: 'context' }).summary
    });
    const script = renderZsh(model, { version: '1.0.0' });
    expect(script).to.match(
      /'context: +-- Multi-value tags that describe the activity or scenario'/
    );
    expect(script).to.match(
      /'context= +-- Multi-value tags that describe the activity or scenario'/
    );
    // a field the catalog does not know completes without a description
    expect(script).to.include("'custom:'");
  });
});
