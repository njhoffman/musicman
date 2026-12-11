const _ = require('lodash');

/**
 * A song's entries in the change log (lib/history/changes.js), oldest first: those naming its audio hash,
 * which follow it through moves, and those naming its path (entries written before it had a hash).
 */
const songChanges = (db, { hash, path: songPath }) =>
  db
    .prepare(
      `SELECT id, at, host, kind, field, value, previous, run_id AS runId, origin
       FROM changes WHERE (? IS NOT NULL AND song_hash = ?) OR song_path = ? ORDER BY id`
    )
    .all(hash, hash, songPath)
    .map(row => ({ ...row }));

/**
 * The assignment that puts one change back, as edit takes them: a set gets its previous value (an empty
 * one clears the field), an added value is removed, a removed one added. Throws for a match decision,
 * which sync --review changes, and for a rating the song had none before, since ratings are never cleared.
 */
const putBackAssignment = change => {
  if (change.kind === 'match') {
    throw new Error(
      `Change ${change.id} is a Spotify match decision: change it with sync --review`
    );
  }
  if (change.kind === 'add') {
    return { [change.field]: [`-${change.value}`] };
  }
  if (change.kind === 'remove') {
    return { [change.field]: [`+${change.value}`] };
  }
  if (change.field === 'rating' && _.isNil(change.previous)) {
    throw new Error(`Change ${change.id} gave the song its first rating: ratings are not cleared`);
  }
  return { [change.field]: _.isNil(change.previous) ? '' : change.previous };
};

// one change as a line: what the field went from and to
const describeChange = change => {
  if (change.kind === 'add') {
    return `${change.field} +${change.value}`;
  }
  if (change.kind === 'remove') {
    return `${change.field} -${change.value}`;
  }
  if (change.kind === 'match') {
    return `match ${change.value ? _.get(JSON.parse(change.value), 'status', 'changed') : 'cleared'}`;
  }
  const shown = value => (_.isNil(value) || value === '' ? '(none)' : value);
  return `${change.field} ${shown(change.previous)} -> ${shown(change.value)}`;
};

module.exports = { describeChange, putBackAssignment, songChanges };
