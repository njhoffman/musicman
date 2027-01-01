const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const {
  envFileText,
  install,
  onPath,
  paths,
  stableNode
} = require('../../scripts/install-daemon.js');

describe('notify daemon install', () => {
  let home;
  const env = {
    SPOTIFY_CLIENT_ID: 'id',
    SPOTIFY_CLIENT_SECRET: 'secret',
    SPOTIFY_REDIRECT_URI: 'http://127.0.0.1:6659/callback'
  };

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-daemon-'));
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const withBuild = () => {
    const { daemonPath } = paths({ home, env: {} });
    fs.mkdirSync(path.dirname(daemonPath), { recursive: true });
    fs.writeFileSync(daemonPath, '');
    return daemonPath;
  };

  it('should run the installed build, not the repo, and load the credentials file', () => {
    const daemonPath = withBuild();
    const runs = [];
    install({
      home,
      env,
      nodePath: '/usr/bin/node',
      run: (...args) => runs.push(args),
      log: () => {}
    });
    const { unitPath, envFile } = paths({ home, env: {} });
    const unit = fs.readFileSync(unitPath, 'utf8');
    expect(unit).to.include(`ExecStart=/usr/bin/node ${daemonPath}`);
    expect(daemonPath).to.include(path.join('.local', 'share', 'musicman', 'current'));
    expect(unit).to.include(`EnvironmentFile=-${envFile}`);
    expect(fs.readFileSync(envFile, 'utf8')).to.equal(envFileText(env));
    expect(fs.statSync(envFile).mode & 0o777).to.equal(0o600);
    expect(runs).to.deep.equal([['systemctl', ['--user', 'daemon-reload']]]);
  });

  it('should write the analyze service and timer, with uv on its PATH, and enable all with enable', () => {
    withBuild();
    const runs = [];
    install({
      home,
      env,
      nodePath: '/opt/node/bin/node',
      uvPath: '/home/u/.local/bin/uv',
      enable: true,
      run: (...args) => runs.push(args),
      log: () => {}
    });
    const { analyzeServicePath, analyzeTimerPath, cliPath } = paths({ home, env: {} });
    const service = fs.readFileSync(analyzeServicePath, 'utf8');
    expect(service).to.include(`ExecStart=/opt/node/bin/node ${cliPath} analyze --idle`);
    expect(service).to.include(
      'Environment=PATH=/home/u/.local/bin:/opt/node/bin:/usr/local/bin:/usr/bin:/bin'
    );
    expect(service).to.include('CPUSchedulingPolicy=idle');
    expect(fs.readFileSync(analyzeTimerPath, 'utf8')).to.include('OnCalendar=*:0/15');
    expect(runs).to.deep.equal([
      ['systemctl', ['--user', 'daemon-reload']],
      ['systemctl', ['--user', 'enable', 'musicman-notify.service']],
      ['systemctl', ['--user', 'restart', 'musicman-notify.service']],
      ['systemctl', ['--user', 'enable', 'musicman-ui.service']],
      ['systemctl', ['--user', 'restart', 'musicman-ui.service']],
      ['systemctl', ['--user', 'enable', '--now', 'musicman-analyze.timer']]
    ]);
  });

  it('should run the page so that what it started survives its restarts', () => {
    const daemonPath = withBuild();
    install({ home, env, nodePath: '/opt/node/bin/node', run: () => {}, log: () => {} });
    const { uiServicePath, cliPath } = paths({ home, env: {} });
    const unit = fs.readFileSync(uiServicePath, 'utf8');
    expect(unit).to.include(`ExecStart=/opt/node/bin/node ${cliPath} ui\n`);
    expect(path.dirname(cliPath)).to.equal(path.dirname(daemonPath));
    expect(unit).to.include('KillMode=process');
    expect(unit).to.include('Environment=PATH=/opt/node/bin:/usr/local/bin:/usr/bin:/bin');
  });

  it('should leave uv off the PATH it cannot find, and put the units under XDG_CONFIG_HOME', () => {
    withBuild();
    const configHome = path.join(home, 'xdg');
    const logs = [];
    install({
      home,
      env: { XDG_CONFIG_HOME: configHome, PATH: '' },
      nodePath: '/usr/bin/node',
      run: () => {},
      log: line => logs.push(line)
    });
    const { analyzeServicePath, unitPath } = paths({ home, env: { XDG_CONFIG_HOME: configHome } });
    expect(unitPath.startsWith(configHome)).to.equal(true);
    expect(fs.readFileSync(analyzeServicePath, 'utf8')).to.include(
      'Environment=PATH=/usr/bin:/usr/local/bin:/usr/bin:/bin'
    );
    expect(logs.join('\n')).to.include('No uv on PATH');
    expect(onPath('uv', { PATH: '/a:/b' }, file => file === '/b/uv')).to.equal('/b/uv');
  });

  it('should write units systemd reads without a complaint', function () {
    const { spawnSync } = require('child_process');
    if (spawnSync('systemd-analyze', ['--version']).status !== 0) {
      this.skip();
    }
    withBuild();
    install({
      home,
      env: { PATH: process.env.PATH },
      nodePath: process.execPath,
      run: () => {},
      log: () => {}
    });
    const { unitPath, uiServicePath, analyzeServicePath, analyzeTimerPath } = paths({
      home,
      env: {}
    });
    const units = [unitPath, uiServicePath, analyzeServicePath, analyzeTimerPath];
    const result = spawnSync('systemd-analyze', ['--user', 'verify', ...units], {
      encoding: 'utf8'
    });
    // verify exits 0 for unknown keys and only says so: every line about these units is a fault
    const complaints = `${result.stdout}${result.stderr}`
      .split('\n')
      .filter(line => units.some(unit => line.includes(path.basename(unit))));
    expect(complaints).to.deep.equal([]);
    expect(result.status).to.equal(0);
  });

  it('should refuse without an installed build, and leave out credentials the shell lacks', () => {
    expect(() => install({ home, env, run: () => {}, log: () => {} })).to.throw(
      /No installed build/
    );
    withBuild();
    const logs = [];
    install({
      home,
      env: { SPOTIFY_CLIENT_ID: 'id' },
      run: () => {},
      log: line => logs.push(line)
    });
    expect(fs.existsSync(paths({ home, env: {} }).envFile)).to.equal(false);
    expect(logs.join('\n')).to.include('are not all set');
    expect(envFileText({})).to.equal(null);
  });

  it('should run the node on PATH outside node_modules and the pnpm store', () => {
    const files = {
      '/repo/node_modules/.bin/node': '/repo/node_modules/.bin/node',
      '/home/u/.local/share/pnpm/store/v11/links/node/24/bin/node':
        '/home/u/.local/share/pnpm/store/v11/links/node/24/bin/node',
      '/home/u/.local/share/pnpm/bin/node': '/home/u/.local/share/pnpm/bin/node'
    };
    const fake = { exists: file => file in files, realpath: file => files[file] };
    const PATH = [
      '/repo/node_modules/.bin',
      '/home/u/.local/share/pnpm/store/v11/links/node/24/bin',
      '/home/u/.local/share/pnpm/bin',
      '/usr/bin'
    ].join(':');
    expect(stableNode({ PATH }, fake)).to.equal('/home/u/.local/share/pnpm/bin/node');
    expect(stableNode({ PATH: '/repo/node_modules/.bin' }, fake)).to.equal(null);
    expect(stableNode({}, fake)).to.equal(null);
  });

  it('should take the builds from MUSICMAN_HOME', () => {
    expect(paths({ home, env: { MUSICMAN_HOME: '/opt/mm' } }).daemonPath).to.equal(
      '/opt/mm/current/cli/lib/notify-daemon.js'
    );
  });
});
