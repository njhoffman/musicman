#!/usr/bin/env bash
# Builds the committed state of the repo (HEAD, never uncommitted edits) into
# $MUSICMAN_BUILDS/<version>-<commit> and points $MUSICMAN_BUILDS/../current at it, so the musicman
# alias can run a stable build while the repo is being changed. Run by the post-commit hook after every
# commit: one at a time, only on master, and current never goes back to an older commit. Given a commit, it
# is published whatever it is. Keeps the newest $MUSICMAN_KEEP_BUILDS builds (30), and those still running. When current moves to another build, the
# musicman-notify daemon, which runs current, is restarted if it runs or failed, once a burst of publishes
# settles ($MUSICMAN_RESTART_DELAY seconds, 5; MUSICMAN_RESTART_DAEMON=0: never).
#
#   scripts/publish-local.sh [commit]
set -euo pipefail

repo="$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
root="${MUSICMAN_HOME:-$HOME/.local/share/musicman}"
if [[ $# -eq 0 && "$(git -C "$repo" symbolic-ref --short -q HEAD || true)" != master ]]; then
  echo "not on master, nothing published"
  exit 0
fi
mkdir -p "$root"
exec 9>"$root/.publish.lock"
flock -w 600 9 || { echo "another publish is still running" >&2; exit 1; }
# after the wait, so the last of several commits is the one published
commit="$(git -C "$repo" rev-parse --short "${1:-HEAD}")"
builds="${MUSICMAN_BUILDS:-$root/builds}"
keep="${MUSICMAN_KEEP_BUILDS:-30}"
version="$(git -C "$repo" show "$commit:package.json" | node -e \
  'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')"
id="$version-$commit"
target="$builds/$id"

if [[ -e "$target/BUILD.json" ]]; then
  echo "musicman build $id already exists"
else
  mkdir -p "$builds"
  staging="$(mktemp -d "$builds/.staging-$id-XXXXXX")"
  trap 'rm -rf "$staging"' EXIT
  git -C "$repo" archive "$commit" package.json pnpm-workspace.yaml pnpm-lock.yaml cli common |
    tar -x -C "$staging"
  # production dependencies only, from the local pnpm store when it has them
  (cd "$staging" && { pnpm install --frozen-lockfile --prod --offline --ignore-scripts >/dev/null 2>&1 ||
    pnpm install --frozen-lockfile --prod --ignore-scripts >/dev/null; })
  # a build that cannot start is not published
  node "$staging/cli/lib/cli.js" --version >/dev/null
  # commits before the manpage command have none
  if [[ -e "$staging/cli/lib/manpage.js" ]]; then
    node "$staging/cli/lib/cli.js" manpage >"$staging/musicman.1"
  fi
  git -C "$repo" log -1 --format='%h%n%cI%n%s' "$commit" | node -e '
    const [commit, committedAt, ...subject] = require("fs").readFileSync(0, "utf8").trimEnd().split("\n");
    const build = { version: process.argv[1], commit, subject: subject.join("\n"), committedAt,
      builtAt: new Date().toISOString() };
    console.log(JSON.stringify(build, null, 2));' "$version" >"$staging/BUILD.json"
  mv "$staging" "$target"
  trap - EXIT
  echo "built musicman $id"
fi

# swap the current link atomically
previous="$(readlink -f "$root/current" 2>/dev/null || true)"
published="$(sed -n 's/.*"commit": "\([0-9a-f]*\)".*/\1/p' "$previous/BUILD.json" 2>/dev/null || true)"
if [[ $# -eq 0 && -n "$published" && "$published" != "$commit" ]] &&
  git -C "$repo" merge-base --is-ancestor "$commit" "$published" 2>/dev/null; then
  echo "current is the newer $published already"
  exit 0
fi
ln -sfn "$target" "$root/.current.tmp"
mv -T "$root/.current.tmp" "$root/current"
echo "current -> $target"

# man musicman shows the page of the current build; a file of another origin is left alone
man="${XDG_DATA_HOME:-$HOME/.local/share}/man/man1/musicman.1"
if [[ -z "${MUSICMAN_HOME:-}" && -e "$target/musicman.1" && (-L "$man" || ! -e "$man") ]]; then
  mkdir -p "$(dirname "$man")"
  ln -sfn "$root/current/musicman.1" "$man"
fi

# the builds running musicman processes load their files from: what was current when each started. They
# are named by the current link, so by time: the two newest builds of then, in case one was being swapped in
in_use() {
  local pid started
  for pid in $(pgrep -f "$root/(current|builds)/" || true); do
    started="$(stat -c %Y "/proc/$pid" 2>/dev/null)" || continue
    find "$builds" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%Ts %p\n' |
      awk -v t="$started" '$1 <= t' | sort -rn | head -2 | cut -d' ' -f2-
  done | sort -u
}

# remove the oldest builds beyond $keep, never the current one or one in use
mapfile -t old < <(ls -1dt "$builds"/*/ 2>/dev/null | tail -n +"$((keep + 1))")
if [[ ${#old[@]} -gt 0 ]]; then
  used="$(in_use || true)"
  for dir in "${old[@]}"; do
    dir="${dir%/}"
    [[ "$(readlink -f "$dir")" == "$(readlink -f "$target")" ]] || grep -qxF "$dir" <<<"$used" ||
      rm -rf "$dir"
  done
fi

# the next publish need not wait for the daemon
exec 9>&-

# the daemon keeps running the build it started with: restart it on the new one, when it runs (or failed;
# a daemon stopped by hand is left alone). Several commits in a row publish one build each within seconds,
# and a restart per build trips systemd's start limit, so after a pause only the build still current
# restarts it, after clearing a failed state.
daemon_state() { systemctl --user is-active musicman-notify.service 2>/dev/null || true; }
if [[ "${MUSICMAN_RESTART_DAEMON:-1}" != 0 && "$previous" != "$(readlink -f "$target")" ]] &&
  [[ "$(daemon_state)" =~ ^(active|activating|failed)$ ]]; then
  sleep "${MUSICMAN_RESTART_DELAY:-5}"
  if [[ "$(readlink -f "$root/current")" == "$(readlink -f "$target")" ]]; then
    systemctl --user reset-failed musicman-notify.service 2>/dev/null || true
    if systemctl --user restart musicman-notify.service 2>/dev/null; then
      echo "restarted musicman-notify on $id"
    else
      echo "could not restart musicman-notify, restart it by hand" >&2
    fi
  else
    echo "musicman-notify left to the newer build"
  fi
fi
