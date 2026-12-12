const { expect } = require('chai');

const { parseSince } = require('./libraryChanges.js');

describe('parseSince', () => {
  const now = new Date('2026-12-12T12:00:00Z');

  it('should count back units from now, written short or out', () => {
    expect(parseSince('12h', now).toISOString()).to.equal('2026-12-12T00:00:00.000Z');
    expect(parseSince('7d', now).toISOString()).to.equal('2026-12-05T12:00:00.000Z');
    expect(parseSince('2 weeks', now).toISOString()).to.equal('2026-11-28T12:00:00.000Z');
    expect(parseSince('1m', now).toISOString()).to.equal('2026-11-12T12:00:00.000Z');
  });

  it('should take a date as its local midnight, and refuse anything else', () => {
    expect(parseSince('2026-12-01', now).getTime()).to.equal(new Date(2026, 11, 1).getTime());
    expect(() => parseSince('2026-02-30', now)).to.throw(/--since takes a period/);
    expect(() => parseSince('7x', now)).to.throw(/not '7x'/);
    expect(() => parseSince('', now)).to.throw(/--since takes a period/);
  });
});
