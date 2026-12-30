# Host sync

Status: written 2026-11-14; being built (TODO.md section 15). Built so far: the audio hash
(`songs.audio_hash`, step 1) and the change log (the `changes` table, step 2), 2026-11-15; the bucket and
its credentials, 2026-11-21; `sync --hosts` with `--init`, push and `--status`, 2026-12-12; pull, apply,
conflicts and a pull's `--dry-run`, `sync --push` pulling first, and the notify daemon running it, 2026-12-29;
new songs through S3 (`add-song`), 2026-12-30. Not yet: deletes (`delete`).

Two computers keep a full copy of the library and both play, rate, tag, review matches, and import:
**charon** (laptop, leaves the house) and **minerva** (desktop, stays home). Host sync keeps them the same.
Each host keeps its own files and its own database; what they share is a **change log** in S3, plus the
audio of songs one host imported and the other has not seen.

## Why not a shared copy of the library

- A tag edit rewrites the whole mp3, so a file mirror (rclone, `aws s3 sync`, Syncthing) can only keep one
  side's file: a rating made on charon and a mood added on minerva to the same song lose one of the two.
- Paths are not stable: a song with a rating and a grouping moves into Rated (beets), which a mirror sees as
  a delete and an add.
- The database cannot be shared or copied around: WAL mode, the notify daemon writing to it, and opening it
  with another build migrates it.
- A mirror does not know why a file changed, so it cannot merge two changes field by field.

The NAS share (`/mnt/nfs`) is not the central place either: charon is away from it, and its CIFS mount has
caused two real bugs already (mtimes stamped on close, case-insensitive names).

## What is shared

| State                                       | Where it lives today        | Shared as                                                  |
| ------------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| tags (rating, grouping, context, mood, ...) | the files' ID3 frames       | change log entries                                         |
| Spotify matches and review decisions        | `spotify_matches` (db only) | change log entries                                         |
| new songs (imports)                         | the files                   | an entry plus the audio in S3                              |
| deleted songs (removed from the library)    | gone                        | change log entries                                         |
| file layout (Rated, groupings)              | beets, from the tags        | not shared: each host's beets files songs by the same tags |
| Spotify playlist cache, sync state          | db tables                   | not shared: each host reads Spotify                        |
| undo history, run reports                   | db, runs directory          | not shared: undo on one host makes new entries             |

## Song identity

Paths differ between hosts and change on a move, so entries name songs by an **audio hash**: SHA-256 of the
audio data with the ID3v2 tag at the start and the ID3v1 tag at the end left out, so tag writes and moves do
not change it. Stored per song in the database (`songs.audio_hash`, filled by `db --update` for new and
changed files; hashing all 47 GB once takes a few minutes). The MusicBrainz track id (4725 of 7253 songs) and
the Spotify match (5282) do not cover every song, so they are kept in entries as hints for a song whose hash
is unknown, not used as the identity.

A re-encoded or retagged-by-another-tool file whose audio bytes changed gets a new hash: it shows up as an
unknown song in `sync --hosts --status`, and `--relink HASH FILE` points the old hash at it.

## Change log entries

One JSON object per change, written by the paths every change already goes through (the undo journal's
`journaledWrite` and `journaledMatch`, `cli/lib/history/changes.js`; imports and removed duplicates come with
step 5), so nothing new can skip it. Locally they are rows of the `changes` table, which is not pruned with
the undo history. Entries of fields analyze and sync fill in (`es_*`, `sp_*`, `mx_*`, `rb_*`, key, bpm, gain,
video_url) are removed after `history.changeDays` (14) by the background analyze, once a day, or by
`musicman db --compact`: their values are in the files' tags. Host sync does not send them (decided
2026-12-29): each host fills them in for itself, with its own background analyze and `sync --features`, so an
analyze run on one host does not rewrite every file on the other. An entry of one that an older build pushed is
skipped. Changes made by hand are kept for good. `origin` marks a row that applied another computer's entry, so it is not pushed back:

```json
{
  "id": "charon-000123",
  "host": "charon",
  "at": "2026-11-14T22:31:05.120Z",
  "song": { "hash": "9f2c...", "mbid": "…", "spotify": "4uLU6hMCjMI75M1A2tKUQC" },
  "kind": "set",
  "field": "rating",
  "value": "4.5",
  "previous": "4"
}
```

- Entries name library fields, not ID3 frames (`rating`, not POPM with its email and play counter), so
  applying one is a `musicman edit` assignment (`rating=4.5`, `mood=+Calm`, `mood=-Sad`).
- `kind`: `set` (a single value field, `value` and `previous`, null for none), `add` / `remove` (one value
  of a multi value field: context, mood, picks), `match` (the song's `spotify_matches` decision: status,
  track id, source, reviewed, rejected ids, as JSON), `add-song` (a new song, with `object`, the S3 key of
  its audio), `delete` (not built: a song deleted on one host stays on the other).
- `add-song` is logged for every song `db --update` adds on a computer started with `--init`, whatever
  brought it (`sync --import`, `youtube`, a discography download, a file copied in), once per audio hash. The
  push sends the file as it is then to `audio/<hash[0:2]>/<hash>.mp3` (skipped when the key exists) before the
  entry; a song gone since it was added is left out. The other host's pull downloads it into
  `<sync.downloadDirectory>/host-sync/`, imports it with beets as is (`beet import -s -q -A`, as `sync
  --import` does, so beets files it by its tags), updates the database, and logs it with the entry as its
  origin, so it is not sent back; this comes before the rest of the pull, so the song's tag changes apply in
  the same run. A song whose audio hash is here already is only logged. A download or import that fails waits
  (reason `failed`); a song beets skips as a duplicate is given up.
- `id`: the host and a counter of its own, so entries never collide and a host knows how far it read.
- An undo is not special: it writes the entries that put the old values back.

## S3 layout

One bucket in the project's selected Region, private, versioning on (a bad push can be rolled back):

```
musicman-sync/
  log/charon/000000123.jsonl      entries, in batches; a host writes only under its own name
  log/minerva/000000045.jsonl
  audio/9f/9f2c....mp3            imported songs by audio hash, written once, never changed
  hosts/charon.json               where the host has read up to in each other log, its build, last push
```

Nothing is ever rewritten or deleted by a push, so two hosts can never overwrite each other and there is no
locking. Costs at this size: the log is kilobytes; audio is about $1/month if the whole library ever ended
up there (S3 Standard, 47 GB), but only imports go there; transfer stays well inside the 100 GB/month free
allowance. Check the account plan first (`aws freetier get-account-plan-state`): on the free plan S3's free
tier is 5 GB.

Credentials: one IAM role or user scoped to this bucket only (`s3:GetObject`, `s3:PutObject`,
`s3:ListBucket`), profile name in config (`hostSync.profile`), so musicman never sees other credentials.

As created (2026-11-21, paid plan): bucket `musicman-sync` in us-east-2 with Block Public Access, versioning,
SSE-S3 (bucket key), and a lifecycle rule that expires noncurrent versions after 30 days (the rewritten
`hosts/<host>.json` files) and aborts multipart uploads left after 7 days. The IAM user `musicman-sync` has
one inline policy, `musicman-sync-bucket`, with exactly the three actions above; its access key is the
profile `musicman-sync` (region us-east-2) in `~/.aws/credentials`. It cannot delete objects: a bad entry
is fixed by a later one, and an old version is restored with the owner's credentials.

## Pull, apply, push

`musicman sync --hosts` (also run by the notify daemon two minutes after it starts and every
`hostSync.interval`, 15 minutes, on a computer started with `--init`: as a musicman command of its own, so it
is a run like any other, in `musicman logs` and undone with `musicman undo`; a run that pulled and pushed
nothing leaves no report, and host syncs count apart from other runs in undo's `history.keep`; `musicman db`
shows the changes waiting to go and the last push and pull). One runs at a time on a computer (a lock in
`$XDG_RUNTIME_DIR/musicman/host-sync.lock`): another, the daemon's, one by hand or the pull of `sync --push`,
refuses while it holds it.

1. **Pull** the other hosts' new batches: where each was read up to is kept in the database (meta
   `hostSync.pulled`: the last batch key and entry counter per host) and copied to `hosts/<me>.json`. The
   last batch read is read again, since a push that failed before marking its entries sends that batch
   again with more in it; entries already read are skipped. A song is found by its audio hash, else its
   MusicBrainz or Spotify id, else its path (relative to the music directory), sent only for a song the
   other host knew by nothing else.
2. **Apply** each entry in time order through the normal edit path (tags written to the file, the database
   updated, the change recorded for undo as a run named `sync --hosts`), so beets files songs the same way on
   both hosts. `add` downloads the audio and imports it the way `sync --import` does.
3. **Push** this host's entries made since its last push, then update `hosts/<me>.json`.

A write that fails (a file moved since the database last saw it, a read-only file, a Spotify match that cannot be
read) fails that song's entries alone: the pull goes on with the rest, and keeps them waiting (reason `failed`,
shown by `--status`) to try again at the next pull. A file moved by beets is found again after `musicman db
--update`.

Offline (charon on a plane), changes queue locally and go out on the next run; nothing blocks on S3.

### Conflicts

Both hosts changed the same thing since they last synced:

- Single value fields (rating, grouping, ...): the newest `at` wins. The losing change stays in the log and
  is listed in the run report (`musicman logs`).
- Multi value fields: adds and removes merge (a `+Upbeat` on charon and a `+Study` on minerva give both); an
  add and a remove of the same value: the newest wins.
- Matches: the newest decision wins; a song reviewed on both is listed.
- An entry for a song this host does not have (not imported yet, deleted here), or of a field it cannot
  write (one that is not a library field or the rating, such as `title`): kept in `host_sync_pending` and
  tried again on every run (a field it cannot write only after the host's fields change); `--status` counts
  them. One that waits over `hostSync.pendingDays` (30) is given up: no longer tried, listed by `--status
  --verbose`, dropped by `--forget` (`--forget --all` drops every waiting one).

As built: a song is found by its audio hash, else by the MusicBrainz track id or the Spotify id when exactly
one song has it. An entry loses when a change made here (not one applied from another host) is newer: a
`set` of the same field, an `add` or `remove` of the same value of the field (case aside), or a `match` of the
song. Each song's entries are written to its file at once; the changes they make are recorded with the id
of the entry each came from (`changes.origin`), so they are never pushed back and are not applied twice.
Losers and failed writes are listed in the run's output (`musicman logs`).

Clocks: both hosts run NTP; entries more than a minute in the future are applied but flagged.

### Spotify

`sync --push` writes Liked Songs and playlists from the library, so a host must not push before it has the
other host's changes. On a computer started for host sync (`--init`), `sync --push` runs a host pull first
(with `--dry-run`, only shows what it would apply), and refuses when the pull fails; `--force` pushes anyway.

## Setting up minerva

1. Copy the library over the LAN: `rsync -a charon:Music/Sorted/ ~/Music/Sorted/` (not from S3).
2. Copy charon's database once, with both hosts on the same musicman build, so matches, review decisions and
   history come along (a database rebuilt from the files has none of them).
3. `musicman sync --hosts --init`: names the host, records the log position as "everything so far", and
   pushes nothing old.
4. The fields analyze and `sync --features` fill in are not synced: the copied database and files hold
   charon's so far, and minerva's own background analyze and `sync --features` keep its songs filled after.

## Audio: S3 or rsync

Decided (2026-11-14): imported audio goes to S3, so a song imported on either host reaches the other one anywhere. The
alternative, rsync when both are home, keeps nothing in AWS but leaves songs imported on the road on one host
until both are home; the `add` entry would then carry no `object` and the other host would list the song as
missing until `sync --hosts --fetch charon` copies it over the LAN. Switching later only changes step 2's
`add` handling.

## Commands and config

```
musicman sync --hosts             pull and apply the other hosts' changes, then push this host's
musicman sync --hosts --status    this host's start, last push, changes waiting to go, how far it read
                                  each other host, entries waiting to apply; each host in the bucket
musicman sync --hosts --status --verbose   the same, and every change waiting to apply here
musicman sync --hosts --forget    drop the changes given up after hostSync.pendingDays (--all: every one)
musicman sync --hosts --init      first run on a host: its changes so far stay local
musicman sync --hosts --dry-run   what a pull would apply, lose or keep waiting, and what a push would send
```

`--init` marks every change made so far as pushed without sending it: both hosts start from the same
database. On minerva's copy of charon's database it replaces charon's start with minerva's own. It refuses a
name the bucket already has a log of (`hostSync.name` gives another). A push sends batches of 1000 entries
as `log/<host>/<first id>.jsonl`, marking each pushed once written, so a failure leaves the rest for the next
push and a batch sent again lands on the same key. Only the profile's credentials are used, never
`AWS_ACCESS_KEY_ID` from the environment.

```yaml
hostSync:
  name: # this host's name in the log, default the hostname
  bucket: musicman-sync
  profile: musicman-sync
  region: # when the profile has none
  interval: 15 # minutes between the notify daemon's runs; 0: none
  pendingDays: 30 # days a change waits to be applied before it is given up
```
