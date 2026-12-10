const _ = require('lodash');

const { getMeta, setMeta } = require('./database.js');

/**
 * Where library files moved to, newest last, as [from, to] library paths. A player that started a song
 * before it moved still names it by its old path (MPD does until the song ends), which this finds.
 */
const movedPathsKey = 'db.movedPaths';

// moves kept, the oldest are dropped
const keptMoves = 500;

// stores moves ([from, to] pairs); a path that holds a file again no longer leads elsewhere
const rememberMoves = (db, moves) => {
  if (moves.length === 0) {
    return;
  }
  const known = new Map(getMeta(db, movedPathsKey) || []);
  _.each(moves, ([from, to]) => {
    known.delete(to);
    known.delete(from);
    known.set(from, to);
  });
  setMeta(db, movedPathsKey, _.takeRight([...known], keptMoves));
};

// where the file at a library path is now, after one or more moves; null when it is not known to have moved
const movedTo = (db, songPath) => {
  const known = new Map(getMeta(db, movedPathsKey) || []);
  const visited = new Set();
  let current = songPath;
  while (known.has(current) && !visited.has(current)) {
    visited.add(current);
    current = known.get(current);
  }
  return current === songPath ? null : current;
};

module.exports = { keptMoves, movedTo, rememberMoves };
