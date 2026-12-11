const path = require('path');
const { spawnSync } = require('child_process');
const _ = require('lodash');
const { expect } = require('chai');

const commands = require('./index.js');
const helpText = require('./helpText.js');

// the command modules a fresh node has loaded after running code against the registry
const loadedAfter = code => {
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    [
      '-e',
      `const commands = require(${JSON.stringify(path.join(__dirname, 'index.js'))});
       const _ = require('lodash');
       ${code};
       console.log(JSON.stringify(Object.keys(require.cache)
         .filter(file => file.startsWith(${JSON.stringify(__dirname)}))
         .map(file => path.basename(file))));`
    ],
    { encoding: 'utf8', cwd: __dirname, env: { ...process.env, NODE_PATH: '' } }
  );
  expect(status, stderr).to.equal(0);
  return JSON.parse(stdout.trim().split('\n').pop());
};

describe('the command registry', () => {
  it('should list every command in help order, each with its help', () => {
    expect(_.map(commands, 'name')).to.have.length(31);
    commands.forEach(command =>
      expect(command.description).to.equal(helpText[command.name].description)
    );
  });

  it('should load no command module to find a command or list the help', () => {
    const loaded = loadedAfter(
      "const path = require('path'); _.find(commands, { name: 'player' }); commands.map(c => c.description)"
    );
    expect(_.without(loaded, 'index.js', 'helpText.js')).to.deep.equal([]);
  });

  it('should load only the module of the command whose other properties are read', () => {
    const loaded = loadedAfter(
      "const path = require('path'); _.find(commands, { name: 'player' }).switches"
    );
    expect(loaded).to.include('player.js').and.not.include('view.js').and.not.include('sync.js');
  });

  it('should behave as the module with its help: spread, in, and keys', () => {
    const player = _.find(commands, { name: 'player' });
    const copy = { ...player };
    expect(copy.func).to.be.a('function');
    expect(copy.description).to.equal(helpText.player.description);
    expect('switches' in player).to.be.true;
    expect(Object.keys(player)).to.include('run');
    expect(_.find(commands, { name: 'back' }).switches).to.deep.equal(['peek', 'path', 'format']);
  });
});
