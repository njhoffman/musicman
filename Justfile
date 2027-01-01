# musicman: install publishes a build, runs its notification daemon and its page, and sets up the
# background analyze timer. The command itself is ~/.shell's scripts/musicman, which runs
# ~/.local/share/musicman/current.

home := env_var_or_default("MUSICMAN_HOME", env_var("HOME") / ".local/share/musicman")
units := env_var_or_default("XDG_CONFIG_HOME", env_var("HOME") / ".config") / "systemd/user"
unit := units / "musicman-notify.service"

# list recipes
default:
    @just --list

# workspace dependencies (pnpm, frozen lock), a build of HEAD as `current` (scripts/publish-local.sh), the musicman-notify and musicman-ui units, enabled and restarted, and the musicman-analyze timer (analyze --idle every 15 minutes), enabled
install:
    #!/usr/bin/env bash
    set -euo pipefail
    command -v pnpm >/dev/null || { echo "install: pnpm not found (~/.shell's deploy installs it)" >&2; exit 1; }
    pnpm install --frozen-lockfile
    MUSICMAN_RESTART_DAEMON=0 scripts/publish-local.sh
    # the units, written by the same script as pnpm daemon:install (also the Spotify credentials of this
    # shell, when it has them), enabled, and the daemon restarted on the new build
    node cli/scripts/install-daemon.js --enable
    echo "current -> $(readlink "{{ home }}/current")"

# exit 1 when the current build, a unit or its enablement is missing (deploy reinstalls then)
install-check:
    #!/usr/bin/env bash
    set -euo pipefail
    [[ -f "{{ home }}/current/BUILD.json" ]]
    [[ -f "{{ unit }}" ]]
    [[ -f "{{ units }}/musicman-analyze.service" && -f "{{ units }}/musicman-analyze.timer" ]]
    systemctl --user is-enabled --quiet musicman-notify.service
    [[ -f "{{ units }}/musicman-ui.service" ]]
    systemctl --user is-enabled --quiet musicman-ui.service
    systemctl --user is-enabled --quiet musicman-analyze.timer

# ~/.shell's test-progress, when installed, runs each step, keeps the run and shows it live
tp := if path_exists(home_directory() / ".shell/scripts/test-progress") == "true" { home_directory() / ".shell/scripts/test-progress run --" } else { "" }

# the test suite: the cli's mocha tests, then the scripts' node --test tests
test:
    cd cli && {{ tp }} NODE_ENV=test node_modules/.bin/mocha
    {{ tp }} node --test 'scripts/*.test.js'
