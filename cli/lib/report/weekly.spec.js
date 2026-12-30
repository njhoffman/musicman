const _ = require('lodash');
const { expect } = require('chai');

const { openDatabase, getMeta } = require('../db/database.js');
const {
  digestNotice,
  digestSafely,
  dueSince,
  sendNotice,
  weekDue,
  weeklyDigest
} = require('./weekly.js');

describe('The weekly digest', () => {
  // local times: 2026-12-14 is a Monday
  const at = text => new Date(text);

  it('should be due from Monday at 9:00, once a week, and later in a week missed', () => {
    expect(dueSince(at('2026-12-14T09:30:00')).getDate()).to.equal(14);
    // before 9:00 on Monday, the week before is the last one due
    expect(dueSince(at('2026-12-14T08:00:00')).getDate()).to.equal(7);
    expect(dueSince(at('2026-12-17T20:00:00')).getDate()).to.equal(14);
    expect(weekDue(at('2026-12-14T09:30:00'), '2026-12-07')).to.equal('2026-12-14');
    expect(weekDue(at('2026-12-14T09:30:00'), '2026-12-14')).to.be.null;
    // the host was off on Monday: sent on Wednesday
    expect(weekDue(at('2026-12-16T11:00:00'), '2026-12-07')).to.equal('2026-12-14');
    expect(weekDue(at('2026-12-16T11:00:00'), null)).to.equal('2026-12-14');
  });

  it('should say in a few lines what was done and what waits', () => {
    const report = {
      rated: { first: 10, again: 1 },
      imported: { count: 1 },
      plays: { count: 0 },
      waiting: { unrated: 1154, review: 67, missing: 786, manifest: 0, downloads: 5 }
    };
    expect(digestNotice(report)).to.equal(
      [
        '11 songs rated, 1 imported',
        'Waiting: 1154 unrated, 67 to review, 5 to import',
        'musicman report for the rest'
      ].join('\n')
    );
  });

  it('should send it once a week with report.notify on, and never with it off', async () => {
    const db = openDatabase(':memory:');
    const sent = [];
    const send = async (config, text) => sent.push(text);
    const config = { report: { notify: true }, sync: {} };
    const monday = at('2026-12-14T10:00:00');
    try {
      expect(await weeklyDigest({ config: { sync: {} }, db, now: monday, send })).to.be.null;
      expect(await weeklyDigest({ config, db, now: monday, send })).to.match(/0 songs rated/);
      expect(getMeta(db, 'report.notified')).to.equal('2026-12-14');
      expect(await weeklyDigest({ config, db, now: at('2026-12-15T10:00:00'), send })).to.be.null;
      expect(sent).to.have.length(1);
      await weeklyDigest({ config, db, now: at('2026-12-21T09:00:00'), send });
      expect(sent).to.have.length(2);
    } finally {
      db.close();
    }
  });

  it('should keep the week due when the notice was not shown', async () => {
    const db = openDatabase(':memory:');
    const config = { report: { notify: true }, sync: {} };
    const monday = at('2026-12-14T08:00:00');
    try {
      const failing = (cfg, text) =>
        sendNotice(cfg, text, {
          exec: (bin, args, done) => done(new Error('Cannot autolaunch D-Bus'))
        });
      await weeklyDigest({ config, db, now: monday, send: failing }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('the notice was not shown: Cannot autolaunch D-Bus')
      );
      expect(getMeta(db, 'report.notified')).to.equal(null);
      const sent = [];
      await weeklyDigest({
        config,
        db,
        now: at('2026-12-14T09:00:00'),
        send: async (cfg, text) => sent.push(text)
      });
      expect(sent).to.have.length(1);
    } finally {
      db.close();
    }
  });

  describe('digestSafely', () => {
    it('should warn about a library that cannot be opened, never throw', async () => {
      const warned = [];
      const ran = await digestSafely({
        config: {},
        openDb: () => {
          throw new Error('the database schema is newer than this build');
        },
        warn: message => warned.push(message)
      });
      expect(ran).to.equal(false);
      expect(warned).to.deep.equal(['Weekly digest: the database schema is newer than this build']);
    });

    it('should send the digest and close the library, also after a failure', async () => {
      let closed = 0;
      const db = { close: () => (closed += 1) };
      const sent = [];
      expect(
        await digestSafely({
          config: {},
          openDb: () => db,
          digest: args => sent.push(args),
          warn: _.noop
        })
      ).to.equal(true);
      expect(sent[0].db).to.equal(db);
      expect(
        await digestSafely({
          config: {},
          openDb: () => db,
          digest: async () => {
            throw new Error('notify-send failed');
          },
          warn: _.noop
        })
      ).to.equal(false);
      expect(closed).to.equal(2);
      expect(await digestSafely({ config: {}, openDb: () => null, warn: _.noop })).to.equal(true);
    });
  });
});
