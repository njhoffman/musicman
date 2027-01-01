# CLAUDE.md

Guidance for Claude Code in this repository. User-facing behavior is in the root `README.md` and `docs/`;
history in the root `CHANGELOG.md`; open work in `TODO.md`.

## Commands

From the repo root (a pnpm workspace: `cli`, `common`):

- `pnpm test`: the cli mocha suite (`cli/.mocharc.yml`, `NODE_ENV=test`), then `node --test scripts/*.test.js`
- `pnpm lint`, `pnpm format` / `pnpm format:check` (prettier); the pre-commit hook refuses staged `.js` files
  that are not formatted
- `pnpm release --release-as patch|minor|major`: commit-and-tag-version; bumps `package.json`, moves the
  committed `CHANGELOG.md` [Unreleased] entries under the new version (`scripts/release-changelog.js`;
  uncommitted ones stay under [Unreleased]), commits, tags. Refuses while anything is staged
- The post-commit hook runs `scripts/publish-local.sh`: every commit is built into
  `~/.local/share/musicman/builds/` and `current` points at it; the `musicman` alias runs that build, and
  the `musicman-notify` daemon and the `musicman-ui` page are restarted on it when they run

From `cli/`: `pnpm test:coverage` (c8), `pnpm config:check`,
`pnpm download` (spotDL, `scripts/spotdl-download.js`), `pnpm daemon:install` (notify daemon service).

A single spec: `NODE_ENV=test npx mocha --no-config --require ./test/setup.js lib/x/y.spec.js` (from `cli/`;
`--no-config` drops the 20 s timeout, so slow specs may time out there but not in `pnpm test`).

## Rules

- Never run dev code against the live database (`db.path` in `~/.musicmanrc.yml`): opening it migrates the
  schema and breaks the installed build. Read it with `sqlite3 "file:...?mode=ro"`; test with temp databases.
  `openDatabase` refuses to migrate a database with data outside the temporary folder from a git
  checkout (`MUSICMAN_MIGRATE=1` allows it).
- CommonJS only (`.js`, no `"type": "module"`); ESM-only dependencies load with `require()` and `.default`.
- Config is loaded explicitly with `loadConfig()` from `musicman-common/config` (always `~/.musicmanrc.yml`);
  nothing reads config on require, tests pass configs in.
- Commits: conventional commits (`feat:`, `fix:`, `chore:`, `docs:`), header at most 72 characters
  (commitlint), each finished change gets a CHANGELOG entry and a release.

## Layout (`cli/lib/`)

| Folder        | What it holds                                                                           |
| ------------- | --------------------------------------------------------------------------------------- |
| `cli.js`      | entry point: parse, run the command, archive the run                                    |
| `parser/`     | command, target, switches (`options/switchMap.js`), filters, assignments                |
| `commands/`   | one module per command (`view`, `edit`, `sync`, `menu`, `player`, `ui`, ...)            |
| `metadata/`   | ID3 read and write (node-id3), tag definitions, filters                                 |
| `db/`         | the library database (`node:sqlite`): migrations, update, search, backups               |
| `analyze/`    | Essentia analysis (`analyze`), the background run (`idle.js`)                           |
| `sync/`       | Spotify sync: plan, push, pull, match, import, local files export, phone mirror         |
| `spotify/`    | Web API client, auth, matching, track fields                                            |
| `beets/`      | the beets layout and sorting of rated songs                                             |
| `check/`      | `musicman check`: library, frames, duplicates, playlists, fixes                         |
| `history/`    | run journal and `musicman undo`                                                         |
| `recommend/`  | songs like others, and Spotify playlists of recommendations                             |
| `discography/` | albums the library lacks (MusicBrainz), downloaded from YouTube Music                   |
| `artists/`    | artist pictures (`musicman artists`): TheAudioDB, Spotify, the artist's own folder       |
| `youtube/`    | songs and their videos from YouTube (`musicman youtube`)                                |
| `scrobble/`   | plays submitted to Last.fm by the notify daemon (`musicman scrobble`)                   |
| `musixmatch/` | songs and charts on Musixmatch, asked through sleeve                                    |
| `menu/`       | the rofi menu (`musicman menu`)                                                         |
| `player/`     | MPD, Spotify MPRIS, and Spotify Connect (Web API) players                               |
| `smart/`      | smart playlist presets (`smart.yml`)                                                    |
| `status/`     | now playing and its Spotify context                                                     |
| `notify/`     | song change notifications (the `musicman-notify` daemon, `notify-daemon.js`)            |
| `ui/`         | `musicman ui`: the local web page (`server.js`, `library.js`, `public/`), docs/17       |
| `output/`     | table, list, stats, and other formatters; `views.table` and `views.list` configure them |
| `completion/` | zsh and bash completion; `help.js`, `helpCache.js`, `manpage.js`: `--help`, the manpage |
| `clients/`    | the MPD connection                                                                      |
| `utils/`      | logger, runs directory, files, paths, clipboard, prompts                                |
| `config/`     | the spec of the config validator (the validator is in `common/`)                        |

`common/` holds the config (`config/`: defaults, validation, `tags.json`) and the MPD protocol helpers.

## Tests

- Mocha, Chai, Sinon (`test/setup.js` puts them on global); specs sit next to the code as `*.spec.js`.
- Command integration tests in `test/integration/` use fixtures from `test/data/` and `test/fakeMpd.js`.
- Dependencies are passed in (players, clients, `spawnProcess`, `exec`, `openDb`) rather than stubbed
  with proxyquire, which only a few older specs use.
- Mock MPD, Spotify, rofi, and the file system; never the live library or a real Spotify account.
