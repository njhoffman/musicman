const { expect } = require('chai');
const parseSwitches = require('./switches.js');

describe('Switch Parsing', () => {
  it('should give every switch its own alias, which help and completion list', () => {
    const aliases = Object.values(require('./switchMap.js')).map(({ alias }) => alias);
    expect(aliases.every(Boolean)).to.be.true;
    expect(new Set(aliases).size).to.equal(aliases.length);
    expect(parseSwitches(['-e']).switches).to.deep.equal({ export: true });
  });

  it('should read a value from --name=value, --name value, and the alias', () => {
    expect(parseSwitches(['--format=csv']).switches).to.deep.equal({ format: 'csv' });
    expect(parseSwitches(['--format', 'json']).switches).to.deep.equal({ format: 'json' });
    expect(parseSwitches(['-o', 'html']).switches).to.deep.equal({ format: 'html' });
  });

  it('should read --name=value for include, exclude, and write', () => {
    expect(parseSwitches(['--include=artist,title']).switches).to.deep.equal({
      include: ['artist', 'title']
    });
    expect(parseSwitches(['--exclude=album artist']).switches).to.deep.equal({
      exclude: ['album artist']
    });
    const { remaining, switches } = parseSwitches(['--write=Folder/Party', 'rating:4']);
    expect(switches).to.deep.equal({ write: 'Folder/Party' });
    expect(remaining).to.deep.equal(['rating:4']);
  });

  it('should leave the value out of the remaining arguments', () => {
    const { remaining, switches } = parseSwitches([
      'rating:4',
      '--format=oneline',
      '--fzf',
      'Doors'
    ]);
    expect(switches).to.deep.equal({ format: 'oneline', fzf: true });
    expect(remaining).to.deep.equal(['rating:4', 'Doors']);
  });

  it('should take a word out only where it is a value', () => {
    expect(parseSwitches(['a', '-w', 'a']).remaining).to.deep.equal(['a']);
    const { remaining, switches } = parseSwitches(['--write', '-r', '-r']);
    expect(switches).to.deep.equal({ write: '-r', recursive: true });
    expect(remaining).to.deep.equal([]);
  });

  it('should say which switch lacks its value', () => {
    expect(() => parseSwitches(['-i'])).to.throw('--include needs a value: --include=<fields>');
    expect(() => parseSwitches(['--limit', '--refresh'])).to.throw('--limit needs a value');
  });

  it('should not split = in switches without a value or in other arguments', () => {
    const { remaining, switches } = parseSwitches(['--fzf=1', 'mood=Upbeat']);
    expect(switches).to.deep.equal({});
    expect(remaining).to.deep.equal(['--fzf=1', 'mood=Upbeat']);
  });
});
