#!/usr/bin/env node
// Installs the musicman systemd user units: the musicman-notify service, the musicman-ui service (the page
// of musicman ui), and the musicman-analyze service and timer (analyze --idle every 15 minutes). `just install` runs it with --enable, which also enables
// them and restarts the daemon. The units run the installed build
// ($MUSICMAN_HOME/current, ~/.local/share/musicman/current by default, which every commit publishes),
// never the repo being worked on, since the daemon opens the library database. The Spotify app
// credentials of the shell running this (SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET,
// SPOTIFY_REDIRECT_URI) are written to ~/.config/musicman/spotify.env, readable by you only, for the
// Web API calls of the daemon (continuing a shuffle past the tracks it started); run it again after
// changing them.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const serviceName = 'musicman-notify.service';
const uiService = 'musicman-ui.service';
const analyzeService = 'musicman-analyze.service';
const analyzeTimer = 'musicman-analyze.timer';
// what the page starts: imports, downloads, the download script's runner
const uiPrograms = ['beet', 'spotdl', 'yt-dlp', 'uv'];
const credentialNames = ['SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'SPOTIFY_REDIRECT_URI'];

// where the pieces go, under home (and MUSICMAN_HOME for the builds)
const paths = ({ home = os.homedir(), env = process.env } = {}) => {
  const musicmanHome = env.MUSICMAN_HOME || path.join(home, '.local', 'share', 'musicman');
  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const units = path.join(configHome, 'systemd', 'user');
  return {
    unitPath: path.join(units, serviceName),
    uiServicePath: path.join(units, uiService),
    analyzeServicePath: path.join(units, analyzeService),
    analyzeTimerPath: path.join(units, analyzeTimer),
    envFile: path.join(configHome, 'musicman', 'spotify.env'),
    daemonPath: path.join(musicmanHome, 'current', 'cli', 'lib', 'notify-daemon.js'),
    cliPath: path.join(musicmanHome, 'current', 'cli', 'lib', 'cli.js')
  };
};

// the unit: a node binary by its path (systemd user services do not inherit the shell's PATH), the
// daemon of the installed build, and the credentials file when there is one (- : optional)
const unitText = ({ nodePath, daemonPath, envFile }) => `[Unit]
Description=musicman song change notifications
After=mpd.service

[Service]
ExecStart=${nodePath} ${daemonPath}
EnvironmentFile=-${envFile}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`;

// PATH of a unit that starts other programs: user units do not get the login shell's
const pathOf = programs =>
  [...new Set(programs.filter(Boolean).map(program => path.dirname(program)))]
    .concat('/usr/local/bin:/usr/bin:/bin')
    .join(':');

// musicman ui on 127.0.0.1, with the programs its buttons start (beets, spotDL) on PATH. KillMode: a
// download or import started from the page goes on when the service is restarted, as every publish does
const uiServiceText = ({ nodePath, cliPath, envFile, programs = [] }) => `[Unit]
Description=musicman page at http://127.0.0.1:6660/ (ui.port)
After=mpd.service

[Service]
ExecStart=${nodePath} ${cliPath} ui
Environment=PATH=${pathOf([...programs, nodePath])}
EnvironmentFile=-${envFile}
KillMode=process
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`;

// analyze --idle starts only when the computer is idle and on AC power (analyze.idle), at idle CPU and IO
// priority for the whole process tree (node, uv, the Essentia workers); uv's directory is on PATH, since
// user units do not get the login shell's
const analyzeServiceText = ({ nodePath, cliPath, uvPath }) => `[Unit]
Description=musicman analyze in the background while the computer is idle

[Service]
Type=oneshot
ExecStart=${nodePath} ${cliPath} analyze --idle
Environment=PATH=${[
  uvPath && path.dirname(uvPath),
  path.dirname(nodePath),
  '/usr/local/bin:/usr/bin:/bin'
]
  .filter(Boolean)
  .join(':')}
Nice=19
CPUSchedulingPolicy=idle
IOSchedulingClass=idle
TimeoutStartSec=infinity
# stopped (systemctl stop) it is archived as interrupted, exit 130
SuccessExitStatus=130
`;

const analyzeTimerText = () => `[Unit]
Description=musicman analyze --idle every 15 minutes

[Timer]
OnCalendar=*:0/15
AccuracySec=1min

[Install]
WantedBy=timers.target
`;

// the first program of that name on PATH, null when there is none
const onPath = (name, env = process.env, exists = fs.existsSync) =>
  `${env.PATH || ''}`
    .split(path.delimiter)
    .filter(Boolean)
    .map(dir => path.join(dir, name))
    .find(candidate => exists(candidate)) || null;

/**
 * The node binary for the unit: the first node on PATH outside node_modules/.bin and the pnpm store,
 * whose paths name a node version (.../store/v11/links/@/node/24.22.0/...) that an upgrade or a store prune
 * removes; pnpm's bin/node stays put across versions. null when PATH has none.
 */
const stableNode = (
  env = process.env,
  { exists = fs.existsSync, realpath = fs.realpathSync } = {}
) => {
  const dirs = `${env.PATH || ''}`.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, 'node');
    if (!dir.split(path.sep).includes('node_modules') && exists(candidate)) {
      let real;
      try {
        real = realpath(candidate);
      } catch {
        continue;
      }
      if (!real.split(path.sep).includes('store')) {
        return candidate;
      }
    }
  }
  return null;
};

// the credentials file, or null when the environment lacks one of them
const envFileText = env =>
  credentialNames.every(name => env[name])
    ? `${credentialNames.map(name => `${name}=${env[name]}`).join('\n')}\n`
    : null;

const install = ({
  home = os.homedir(),
  env = process.env,
  nodePath = stableNode(env) || process.execPath,
  uvPath = onPath('uv', env),
  enable = false,
  run = execFileSync,
  log = console.log
} = {}) => {
  const {
    unitPath,
    uiServicePath,
    analyzeServicePath,
    analyzeTimerPath,
    envFile,
    daemonPath,
    cliPath
  } = paths({ home, env });
  if (!fs.existsSync(daemonPath)) {
    throw new Error(
      `No installed build at ${daemonPath}: commit (the post-commit hook publishes one) or run scripts/publish-local.sh`
    );
  }
  if (nodePath.split(path.sep).includes('store')) {
    log(
      `No node on PATH outside the pnpm store: the unit runs ${nodePath}, which a node upgrade removes`
    );
  }
  const credentials = envFileText(env);
  if (credentials) {
    fs.mkdirSync(path.dirname(envFile), { recursive: true });
    fs.writeFileSync(envFile, credentials, { mode: 0o600 });
    // the mode of writeFileSync applies only to a new file
    fs.chmodSync(envFile, 0o600);
    log(`Wrote the Spotify credentials to ${envFile} (readable by you only)`);
  } else {
    log(
      `${credentialNames.join(', ')} are not all set: no ${envFile}, so the daemon cannot use the Spotify Web API`
    );
  }
  if (!uvPath) {
    log('No uv on PATH: musicman-analyze fails until it is there');
  }
  fs.mkdirSync(path.dirname(unitPath), { recursive: true });
  fs.writeFileSync(unitPath, unitText({ nodePath, daemonPath, envFile }));
  fs.writeFileSync(
    uiServicePath,
    uiServiceText({
      nodePath,
      cliPath,
      envFile,
      programs: uiPrograms.map(name => onPath(name, env))
    })
  );
  fs.writeFileSync(analyzeServicePath, analyzeServiceText({ nodePath, cliPath, uvPath }));
  fs.writeFileSync(analyzeTimerPath, analyzeTimerText());
  run('systemctl', ['--user', 'daemon-reload']);
  log(`Installed ${unitPath}, running ${daemonPath}, ${uiService}, and ${analyzeTimer}`);
  if (enable) {
    run('systemctl', ['--user', 'enable', serviceName]);
    run('systemctl', ['--user', 'restart', serviceName]);
    run('systemctl', ['--user', 'enable', uiService]);
    run('systemctl', ['--user', 'restart', uiService]);
    run('systemctl', ['--user', 'enable', '--now', analyzeTimer]);
    log(`${serviceName} and ${uiService} enabled and restarted, ${analyzeTimer} enabled`);
  } else {
    log(
      `Start with: systemctl --user enable --now ${serviceName} ${uiService} ${analyzeTimer} (or restart the daemon)`
    );
  }
};

if (require.main === module) {
  try {
    install({ enable: process.argv.includes('--enable') });
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = {
  analyzeServiceText,
  analyzeTimerText,
  envFileText,
  install,
  onPath,
  paths,
  stableNode,
  uiServiceText,
  unitText
};
