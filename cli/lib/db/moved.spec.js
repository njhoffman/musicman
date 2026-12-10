const { expect } = require('chai');

const { openDatabase } = require('./database.js');
const { keptMoves, movedTo, rememberMoves } = require('./moved.js');

describe('Moved files', () => {
  let db;
  beforeEach(() => {
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  it('should find a file after one move or several, and nothing for one that stayed', () => {
    rememberMoves(db, [['a.mp3', 'b.mp3']]);
    rememberMoves(db, [['b.mp3', 'c.mp3']]);
    expect(movedTo(db, 'a.mp3')).to.equal('c.mp3');
    expect(movedTo(db, 'b.mp3')).to.equal('c.mp3');
    expect(movedTo(db, 'x.mp3')).to.equal(null);
  });

  it('should forget a move when the file is moved back', () => {
    rememberMoves(db, [['a.mp3', 'b.mp3']]);
    rememberMoves(db, [['b.mp3', 'a.mp3']]);
    expect(movedTo(db, 'a.mp3')).to.equal(null);
    expect(movedTo(db, 'b.mp3')).to.equal('a.mp3');
  });

  it('should keep only the newest moves', () => {
    rememberMoves(
      db,
      Array.from({ length: keptMoves + 1 }, (unused, i) => [`${i}.mp3`, `to${i}.mp3`])
    );
    expect(movedTo(db, '0.mp3')).to.equal(null);
    expect(movedTo(db, '1.mp3')).to.equal('to1.mp3');
  });
});
