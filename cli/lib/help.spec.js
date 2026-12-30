const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const _ = require('lodash');
const { expect } = require('chai');

const { stripAnsi } = require('./utils/logger.js');
const { helpOutput } = require('./help.js');
const { examplesProblems } = require('./helpExamples.js');
const { cachedHelp, colorLevel, helpWidth, storeHelp } = require('./helpCache.js');
const commands = require('./commands/index.js');
const { completionCommand } = require('./completion/index.js');
const { manpageCommand } = require('./manpage.js');
const switchMap = require('./parser/options/switchMap.js');
const globalSwitches = require('./parser/options/globalSwitches.js');
const { switchText } = require('./commands/describe.js');

// help-format v1: the layout fzf-tab previews rely on
const all = [...commands, completionCommand, manpageCommand];
const plain = { env: {}, isTTY: false };
const help = (args, options = {}) => helpOutput(args, '1.2.3', { ...plain, ...options });
const order = [
  'Usage',
  'Description',
  'Commands',
  'Arguments',
  'Switches',
  'Environment',
  'Files',
  'Examples',
  'See also'
];
const headings = text => _.filter(text.split('\n'), line => /^[A-Z][a-z ]+:$/.test(line));

describe('Help and Version', () => {
  it('should print the version for --version or -V', () => {
    expect(helpOutput(['--version'], '1.2.3')).to.equal('1.2.3');
    expect(helpOutput(['view', '-V'], '1.2.3')).to.equal('1.2.3');
  });

  it('should return null when neither is asked for', () => {
    expect(helpOutput(['view', 'rating:4'], '1.2.3')).to.be.null;
  });

  describe('the top-level help', () => {
    const text = help(['--help']);
    const lines = text.split('\n');

    it('should start with the summary, list every command by it and end pointing at the commands', () => {
      expect(lines[0]).to.match(/^musicman - \S/);
      expect(lines[2]).to.equal('Usage:');
      all.forEach(({ name, description }) =>
        expect(text).to.match(
          new RegExp(`\\n  ${name} +${_.escapeRegExp(description.split(' ')[0])}`)
        )
      );
      expect(_.last(lines)).to.equal(
        'Run musicman COMMAND [WORD] --help, or musicman help FIELD, for details.'
      );
    });

    it('should have its sections in order, the filters among them, and only the global switches', () => {
      expect(headings(text)).to.deep.equal([
        'Usage:',
        'Commands:',
        'Filters:',
        'Switches:',
        'Examples:'
      ]);
      expect(text).to.include('  -h, --help').and.include('  -V, --version');
      expect(text).to.not.include('--dry-run');
    });

    it('should be the same for --help, -h, help and a filter before --help', () => {
      expect(help(['-h'])).to.equal(text);
      expect(help(['help'])).to.equal(text);
      expect(help(['rating:4', '--help'])).to.equal(text);
    });
  });

  describe('a command', () => {
    it('should give the same help for CMD --help, CMD -h and help CMD', () => {
      expect(help(['db', '-h'])).to.equal(help(['db', '--help']));
      expect(help(['help', 'db'])).to.equal(help(['db', '--help']));
    });

    it('should refuse an unknown command', () => {
      expect(() => help(['help', 'bogus'])).to.throw("Unknown command or field 'bogus'");
      expect(() => help(['bogus', '--help'])).to.throw("Unknown command or field 'bogus'");
      // a command that takes only its own words refuses another; one that takes a search does not
      expect(() => help(['player', 'bogus', '--help'])).to.throw("Unknown player command 'bogus'");
      expect(() => help(['help', 'artists', 'bogus'])).to.throw("Unknown artists command 'bogus'");
      expect(help(['player', 'spotify', '--help'])).to.match(/^musicman player spotify - /);
      expect(help(['recommend', 'radiohead', '--help'])).to.equal(help(['recommend', '--help']));
    });

    it('should show only its own switches, short form first, then the global switches line', () => {
      const text = help(['db', '--help']);
      expect(text.split('\n')[0]).to.equal(
        'musicman db - Show, update, back up, compact or restore the library database'
      );
      expect(text).to.match(/\n {2}-u, --update {2,}Read the files/);
      expect(text).to.include('  -cp, --compact').and.not.include('--push');
      expect(text).to.include('\n  Global switches: musicman --help\n');
    });

    all.forEach(command => {
      describe(command.name, () => {
        const text = help([command.name, '--help']);
        const lines = text.split('\n');

        it('should have a summary of at most 70 characters without a final period', () => {
          expect(command.description).to.be.a('string');
          expect(command.description.length).to.be.at.most(70);
          expect(command.description).to.not.match(/\.$/);
          expect(lines[0]).to.equal(`musicman ${command.name} - ${command.description}`);
        });

        it('should have its sections in order, one blank line apart, bodies indented 2', () => {
          const titles = _.map(headings(text), heading => heading.slice(0, -1));
          expect(titles[0]).to.equal('Usage');
          expect(titles).to.deep.equal(_.filter(order, title => titles.includes(title)));
          lines.slice(1).forEach((line, i) => {
            const previous = lines[i];
            if (line === '') {
              expect(lines[i + 2], `after ${previous}`).to.match(/^[A-Z][a-z ]+:$/);
            } else if (!/^[A-Z][a-z ]+:$/.test(line)) {
              expect(line, line).to.match(/^ {2}\S/.test(line) ? /^ {2}\S/ : /^ {4,}\S/);
            }
          });
        });

        it('should have usage lines that start with the command and explain nothing', () => {
          expect(command.usage).to.be.an('array').that.is.not.empty;
          command.usage.forEach(line => {
            expect(line).to.match(/^musicman /);
            expect(line).to.not.match(/[:;] [a-z]/);
            expect(line.length, line).to.be.at.most(78);
          });
        });

        it('should have examples that run with switches it takes', () => {
          const single = command.usage.length === 1 && _.isEmpty(command.switches);
          expect(_.size(command.examples)).to.be.within(single ? 1 : 2, 5);
          const takes = _.flatMap(
            [...(command.switches || []), ..._.keys(globalSwitches)],
            name => [`--${name}`, (switchMap[name] || globalSwitches[name]).alias]
          );
          command.examples.forEach(([line, what]) => {
            expect(line)
              .to.match(/^musicman /)
              .and.not.match(/^\$/);
            expect(line.length, line).to.be.at.most(78);
            expect(what).to.be.a('string').that.is.not.empty;
            _.filter(line.split(' '), word => /^-[-a-zA-Z]/.test(word)).forEach(word =>
              expect(takes, `${command.name}: ${line}`).to.include(word.split('=')[0])
            );
          });
        });

        it('should name only known switches and commands, and reword only its own switches', () => {
          (command.switches || []).forEach(name =>
            expect(switchMap, `${command.name} ${name}`).to.have.property(name)
          );
          _.keys(command.switchHelp).forEach(name =>
            expect(command.switches, `${command.name} ${name}`).to.include(name)
          );
          (command.seeAlso || []).forEach(other =>
            expect(_.map(all, ({ name }) => `musicman ${name}`)).to.include(other)
          );
        });

        it('should describe its switches without pointing at other commands', () => {
          // its own sub-actions (player back, player add) are no other command
          const others = _.without(_.map(all, 'name'), command.name, ..._.keys(command.commands));
          const elsewhere = new RegExp(
            `\\b(With (${others.join('|')}),|(${others.join('|')})( --|:))`
          );
          (command.switches || []).forEach(name =>
            expect(switchText(name, command), `${command.name} --${name}`).to.not.match(elsewhere)
          );
        });

        it('should fit 80 and 60 columns, wrapped lines in the description column', () => {
          [80, 60].forEach(width => {
            const wrapped = help([command.name, '--help'], { env: { COLUMNS: `${width}` } });
            // line 1 stays one line: previews and the command list read it
            wrapped
              .split('\n')
              .slice(1)
              .forEach(line => {
                const long = command.usage.includes(line.trim()) || /^ {2}musicman /.test(line);
                expect(line.length, line).to.be.at.most(long ? 80 : width);
              });
          });
        });
      });
    });

    it('should list every check in the description of check', () => {
      const { checkNames } = require('./check/index.js');
      const check = all.find(({ name }) => name === 'check');
      expect(check.details).to.include(`Checks: ${checkNames.join(', ')}.`);
    });

    it('should wrap a description in its column and lose no words', () => {
      const lines = help(['sync', '--help'], { env: { COLUMNS: '70' } }).split('\n');
      const first = lines.find(line => line.startsWith('  -N, --reject'));
      const column = first.indexOf('With --review');
      const next = lines[lines.indexOf(first) + 1];
      expect(next.slice(0, column).trim()).to.equal('');
      expect(next[column]).to.not.equal(' ');
      const words = text => text.split(/\s+/).join(' ');
      expect(words(lines.join('\n'))).to.equal(
        words(help(['sync', '--help'], { env: { COLUMNS: '100' } }))
      );
    });
  });

  describe('width and color', () => {
    it('should take the width from the fzf preview, then COLUMNS, then the terminal, at most 100', () => {
      expect(
        helpWidth({ env: { FZF_PREVIEW_COLUMNS: '50', COLUMNS: '90' }, columns: 70 })
      ).to.equal(50);
      expect(helpWidth({ env: { COLUMNS: '90' }, columns: 70 })).to.equal(90);
      expect(helpWidth({ env: {}, columns: 70 })).to.equal(70);
      expect(helpWidth({ env: { COLUMNS: '200' } })).to.equal(100);
      expect(helpWidth({ env: {} })).to.equal(80);
    });

    it('should color on a terminal or with CLICOLOR_FORCE, never with NO_COLOR', () => {
      expect(colorLevel({ env: {}, isTTY: false })).to.equal(0);
      expect(colorLevel({ env: {}, isTTY: true })).to.be.above(0);
      expect(colorLevel({ env: { CLICOLOR_FORCE: '1' }, isTTY: false })).to.equal(3);
      expect(colorLevel({ env: { CLICOLOR_FORCE: '1', NO_COLOR: '1' }, isTTY: true })).to.equal(0);
    });

    it('should keep the layout the same with colors', () => {
      ['--help', 'db --help', 'back --help', 'recommend --help'].forEach(given => {
        const args = given.split(' ');
        const colored = help(args, { env: { CLICOLOR_FORCE: '1', COLUMNS: '70' } });
        expect(colored).to.include('\u001b[');
        expect(stripAnsi(colored)).to.equal(help(args, { env: { COLUMNS: '70' } }));
      });
      expect(help(['--help'])).to.not.include('\u001b[');
    });

    it('should color headings, names and placeholders, and dim a trailing parenthesis only', () => {
      const colored = help(['back', '--help'], { env: { CLICOLOR_FORCE: '1' } });
      expect(colored).to.include('\u001b[1mUsage:\u001b[22m');
      expect(colored).to.include('\u001b[2mFORMAT\u001b[22m');
      // -Z is a switch, not a placeholder
      expect(colored).to.not.include('-\u001b[39m\u001b[2mZ');
      expect(colored).to.include('back point (player, artist, title, saved at)');
      expect(colored).to.include('\u001b[2m(json)\u001b[22m');
    });
  });

  describe('the cache', () => {
    let cache;
    let options;

    beforeEach(() => {
      cache = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-help-cache-'));
      options = { env: { XDG_CACHE_HOME: cache }, isTTY: false };
    });

    afterEach(() => fs.rmSync(cache, { recursive: true, force: true }));

    it('should keep help by command, width and color, and nothing for the version', () => {
      expect(cachedHelp(['db', '--help'], options)).to.be.null;
      expect(storeHelp(['db', '--help'], 'db help\n', options)).to.be.true;
      expect(cachedHelp(['db', '-h'], options)).to.equal('db help\n');
      expect(cachedHelp(['help', 'db'], options)).to.equal('db help\n');
      expect(cachedHelp(['sync', '--help'], options)).to.be.null;
      expect(cachedHelp(['db', '--help'], { ...options, env: { ...options.env, COLUMNS: '60' } }))
        .to.be.null;
      expect(cachedHelp(['db', '--help'], { ...options, isTTY: true })).to.be.null;
      expect(storeHelp(['--version'], '1', options)).to.be.false;
      expect(cachedHelp(['view', 'rating:4'], options)).to.be.null;
    });

    it('should drop the help of other code when it writes', () => {
      const base = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-help-code-'));
      try {
        storeHelp(['db', '--help'], 'old\n', { ...options, base });
        storeHelp(['db', '--help'], 'new\n', options);
        expect(fs.readdirSync(path.join(cache, 'musicman', 'help'))).to.have.length(1);
        expect(cachedHelp(['db', '--help'], options)).to.equal('new\n');
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });
  });

  describe('the cli', function cli() {
    this.timeout(60000);
    let home;
    const run = (args, env = {}) => {
      const started = process.hrtime.bigint();
      const result = spawnSync(process.execPath, [path.join(__dirname, 'cli.js'), ...args], {
        env: { PATH: process.env.PATH, HOME: home, NODE_ENV: 'test', XDG_CACHE_HOME: home, ...env },
        encoding: 'utf8'
      });
      return { ...result, ms: Number(process.hrtime.bigint() - started) / 1e6 };
    };

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-help-'));
    });

    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    it('should answer --version and --help without a config, and cache the help', () => {
      const { version } = require('../../package.json');
      expect(run(['--version']).stdout.trim()).to.equal(version);
      const first = run(['--help']);
      expect(first.status).to.equal(0);
      expect(first.stdout).to.match(/^musicman - /);
      expect(first.stdout).to.not.include('\u001b[');
      expect(fs.existsSync(path.join(home, '.musicmanrc.yml'))).to.be.false;
      expect(run(['--help']).stdout).to.equal(first.stdout);
      expect(fs.readdirSync(path.join(home, 'musicman', 'help'))).to.have.length(1);
      expect(run(['--help'], { CLICOLOR_FORCE: '1' }).stdout).to.include('\u001b[');
    });

    it('should print an unknown command to stderr and fail', () => {
      const { status, stdout, stderr } = run(['help', 'bogus']);
      expect(status).to.not.equal(0);
      expect(stdout).to.equal('');
      expect(stderr).to.include("Unknown command or field 'bogus'");
    });

    // the first run renders and caches the help, the next ones (an fzf preview's) read the cache
    it('should print every help fast: a warning above 300 ms, a failure above 2 s', () => {
      const slow = [];
      ['', ..._.map(all, 'name')].forEach(name => {
        const args = name ? [name, '--help'] : ['--help'];
        const rendered = run(args);
        expect(rendered.status, args.join(' ')).to.equal(0);
        expect(rendered.ms, `${args.join(' ')} took ${Math.round(rendered.ms)} ms`).to.be.below(
          2000
        );
        const cached = run(args);
        expect(cached.stdout).to.equal(rendered.stdout);
        expect(cached.ms, `${args.join(' ')} took ${Math.round(cached.ms)} ms`).to.be.below(2000);
        if (cached.ms > 300) {
          slow.push(`${args.join(' ')} ${Math.round(cached.ms)} ms`);
        }
      });
      if (slow.length) {
        console.warn(`      help slower than 300 ms: ${slow.join(', ')}`);
      }
    });

    it('should print the page of each word a command takes, and a topic of the data, as fast', function words() {
      this.timeout(180000);
      const { pages } = require('./commands/subHelp.js');
      const slow = [];
      const timed = args => {
        const result = run(args);
        expect(result.status, args.join(' ')).to.equal(0);
        expect(result.stdout.split('\n')[0], args.join(' ')).to.match(/^musicman \S+[ :]\S+ - /);
        expect(result.ms, `${args.join(' ')} took ${Math.round(result.ms)} ms`).to.be.below(2000);
        if (result.ms > 300) {
          slow.push(`${args.join(' ')} ${Math.round(result.ms)} ms`);
        }
        return result;
      };
      _.each(_.keys(pages), key => {
        const args = [...key.split(' '), '--help'];
        const rendered = run(args);
        expect(timed(args).stdout, key).to.equal(rendered.stdout);
      });
      // a topic is never cached: without a config or a database it is the page of its kind
      timed(['help', 'mood:Chill']);
      expect(run(['help', 'smart:none']).status).to.not.equal(0);
      if (slow.length) {
        console.warn(`      help slower than 300 ms: ${slow.join(', ')}`);
      }
    });
  });

  it('should give every Examples entry as a whole copyable musicman command with its explanation', () => {
    const pages = [
      ['--help'],
      ..._.map([...commands, completionCommand, manpageCommand], c => ['help', c.name])
    ];
    _.each(pages, args => {
      const text = helpOutput(args, '1.0.0', { env: { NO_COLOR: '1' }, columns: 80 });
      expect(examplesProblems(text), args.join(' ')).to.deep.equal([]);
    });
  });

  it('should find what is wrong with an Examples section', () => {
    const page = body => `musicman x - y\n\nExamples:\n${body}\n\nSee also:\n  z`;
    expect(examplesProblems(page('  musicman a\n      A'))).to.deep.equal([]);
    expect(examplesProblems(page('  $ musicman a\n      A'))).to.have.length(2);
    expect(examplesProblems(page('  musicman a'))).to.deep.equal([
      'no explanation under it: musicman a'
    ]);
    expect(examplesProblems(page('  musicman ~mood:x\n      A'))[0]).to.match(/unquoted ~/);
    expect(examplesProblems(page('  musicman "~mood:x\n      A'))[0]).to.match(/unbalanced/);
  });
});
