const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, describe, it } = require('node:test');

describe('publish-local.sh', () => {
  let root;
  let repo;
  let home;
  let env;

  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
  const commit = name => {
    fs.writeFileSync(path.join(repo, 'cli', 'name.txt'), name);
    git('add', '-A');
    git('commit', '-q', '-m', name);
    return git('rev-parse', '--short', 'HEAD');
  };
  const script = () => path.join(repo, 'scripts', 'publish-local.sh');
  const publish = (...args) =>
    execFileSync('bash', [script(), ...args], { cwd: repo, env, encoding: 'utf8' });
  const current = () =>
    JSON.parse(fs.readFileSync(path.join(home, 'current', 'BUILD.json'), 'utf8')).commit;
  const builds = () => fs.readdirSync(path.join(home, 'builds')).filter(name => name[0] !== '.');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-publish-'));
    repo = path.join(root, 'repo');
    home = path.join(root, 'home');
    const bin = path.join(root, 'bin');
    ['cli/lib', 'common', 'scripts'].forEach(dir =>
      fs.mkdirSync(path.join(repo, dir), { recursive: true })
    );
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\n', { mode: 0o755 });
    fs.copyFileSync(path.join(__dirname, 'publish-local.sh'), script());
    fs.writeFileSync(path.join(repo, 'package.json'), '{"version":"1.0.0"}');
    fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), '');
    fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
    fs.writeFileSync(path.join(repo, 'common/a.js'), '');
    fs.writeFileSync(
      path.join(repo, 'cli/lib/cli.js'),
      'setTimeout(() => {}, +process.argv[3] || 0);'
    );
    const gitless = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
    );
    env = {
      ...gitless,
      PATH: `${bin}:${process.env.PATH}`,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@localhost',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@localhost',
      MUSICMAN_HOME: home,
      MUSICMAN_RESTART_DAEMON: '0'
    };
    delete env.MUSICMAN_BUILDS;
    git('init', '-q', '-b', 'master');
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('should publish the newest commit, whichever publish ends last', async () => {
    commit('one');
    const run = () =>
      new Promise(resolve => spawn('bash', [script()], { cwd: repo, env }).on('close', resolve));
    const first = run();
    const second = commit('two');
    assert.deepEqual(await Promise.all([first, run()]), [0, 0]);
    assert.equal(current(), second);
  });

  it('should not go back to an older commit, unless told to', () => {
    const one = commit('one');
    const two = commit('two');
    publish();
    git('reset', '-q', '--hard', one);
    assert.match(publish(), /newer/);
    assert.equal(current(), two);
    publish(one);
    assert.equal(current(), one);
  });

  it('should publish from master only, unless told to', () => {
    const one = commit('one');
    publish();
    git('checkout', '-q', '-b', 'topic');
    const two = commit('two');
    assert.match(publish(), /not on master/);
    assert.equal(current(), one);
    publish('HEAD');
    assert.equal(current(), two);
  });

  it('should remove old builds, but none a process still runs', async () => {
    env.MUSICMAN_KEEP_BUILDS = '1';
    const ids = [];
    const age = seconds => {
      const when = new Date(Date.now() - seconds * 1000);
      fs.utimesSync(fs.realpathSync(path.join(home, 'current')), when, when);
    };
    ids.push(commit('one'));
    publish();
    age(90);
    ids.push(commit('two'));
    publish();
    age(60);
    const running = spawn(process.execPath, [
      path.join(home, 'current/cli/lib/cli.js'),
      'x',
      '60000'
    ]);
    try {
      await new Promise(resolve => setTimeout(resolve, 1100));
      ids.push(commit('three'));
      publish();
      age(0);
      ids.push(commit('four'));
      await new Promise(resolve => setTimeout(resolve, 1100));
      publish();
      assert.ok(builds().includes(`1.0.0-${ids[1]}`));
      assert.ok(!builds().includes(`1.0.0-${ids[0]}`));
      assert.ok(!builds().includes(`1.0.0-${ids[2]}`));
    } finally {
      running.kill();
      await new Promise(resolve => running.on('close', resolve));
    }
    ids.push(commit('five'));
    publish();
    assert.deepEqual(builds(), [`1.0.0-${ids[4]}`]);
  });
});
