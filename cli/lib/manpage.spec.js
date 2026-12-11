const { spawnSync } = require('child_process');
const _ = require('lodash');

const commands = require('./commands/index.js');
const switchMap = require('./parser/options/switchMap.js');
const { helpOutput } = require('./help.js');
const { manpageOutput } = require('./manpage.js');

const hasMan = spawnSync('man', ['--version']).status === 0;

describe('manpage', () => {
  const page = manpageOutput(['manpage'], { version: '1.2.3' });

  it('should be printed only when asked for', () => {
    expect(manpageOutput(['view'], { version: '1' })).to.equal(null);
    expect(helpOutput(['--help'], '1')).to.include('manpage');
    expect(helpOutput(['manpage', '--help'], '1')).to.include('Usage:\n  musicman manpage\n');
  });

  it('should have every command and switch', () => {
    _.each(commands, ({ name }) => expect(page).to.include(`.SS ${name}\n`));
    _.each(_.keys(switchMap), name =>
      expect(page).to.include(`\\fB\\-\\-${name.replace(/-/g, '\\-')}\\fR`)
    );
    expect(page).to.include('"musicman 1.2.3"');
    // the words of a command, with what --help says of them
    expect(page).to.include('\\fBcheck\\fR\nCarry out what was liked or ignored on Spotify');
  });

  it('should have no text read as a roff request', () => {
    const requests = _.uniq(_.map(page.match(/^[.'][^\s]*/gm)));
    expect(
      _.difference(requests, ['.TH', '.SH', '.SS', '.TP', '.PP', '.br', '.nf', '.fi'])
    ).to.deep.equal([]);
  });

  (hasMan ? it : it.skip)('should be a page man shows without warnings', () => {
    const { stdout, stderr, status } = spawnSync('man', ['--warnings', '-l', '-'], {
      input: page,
      encoding: 'utf8',
      env: { ...process.env, MANPAGER: 'cat', PAGER: 'cat', MANWIDTH: '100', LC_ALL: 'C.UTF-8' }
    });
    expect(status).to.equal(0);
    expect(stderr).to.equal('');
    expect(stdout).to.include('MUSICMAN(1)');
  });
});
