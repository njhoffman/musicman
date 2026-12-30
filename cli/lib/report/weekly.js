const _ = require('lodash');
const { execFile } = require('child_process');

const { getMeta, setMeta } = require('../db/database.js');
const { libraryDigest } = require('./digest.js');

// the meta key holding the Monday (YYYY-MM-DD) of the last week whose digest was sent
const sentKey = 'report.notified';
// the hour of Monday from which the week's digest is due
const dueHour = 9;
const day = 24 * 60 * 60 * 1000;

const localDate = date =>
  `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;

// the last Monday at dueHour, local time, at or before now
const dueSince = now => {
  const monday = new Date(now);
  monday.setHours(dueHour, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday > now ? new Date(monday.getTime() - 7 * day) : monday;
};

/**
 * Whether the week's digest is due: from Monday at 9:00, once a week; a host that was off on Monday sends
 * it at its first check after. Resolves to the Monday's date it would be sent for, or null.
 */
const weekDue = (now, lastSent) => {
  const monday = localDate(dueSince(now));
  return lastSent && lastSent >= monday ? null : monday;
};

const count = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// the digest in a few lines for a notification: what was done, what waits
const digestNotice = report => {
  const done = _.compact([
    `${count(report.rated.first + report.rated.again, 'song')} rated`,
    `${report.imported.count} imported`,
    report.plays.count > 0 && count(report.plays.count, 'play')
  ]).join(', ');
  const { waiting } = report;
  const waits = _.compact([
    waiting.unrated > 0 && `${waiting.unrated} unrated`,
    waiting.review > 0 && `${waiting.review} to review`,
    waiting.manifest > 0 && `${waiting.manifest} to download`,
    waiting.downloads > 0 && `${waiting.downloads} to import`
  ]).join(', ');
  return [done, waits && `Waiting: ${waits}`, 'musicman report for the rest']
    .filter(Boolean)
    .join('\n');
};

// rejects when the notice could not be shown (no notification server yet at login), so the week stays due
const sendNotice = (config, text, { exec = execFile } = {}) =>
  new Promise((resolve, reject) =>
    exec(
      _.get(config, 'daemon.bin') || 'notify-send',
      ['-u', 'normal', '-a', 'musicman', '--', 'musicman: the week', text],
      err => (err ? reject(new Error(`the notice was not shown: ${err.message}`)) : resolve())
    )
  );

/**
 * Sends the week's digest (the seven days before now) as a notification when report.notify is on and it
 * is due (weekDue), and records the week in the database's meta once the notice is shown: a notice that
 * failed is tried again the next hour. Resolves to the text sent, or null.
 */
const weeklyDigest = async ({ config, db, now = new Date(), send = sendNotice }) => {
  if (!_.get(config, 'report.notify')) {
    return null;
  }
  const monday = weekDue(now, getMeta(db, sentKey));
  if (!monday) {
    return null;
  }
  const text = digestNotice(libraryDigest(db, config, new Date(now.getTime() - 7 * day)));
  await send(config, text);
  setMeta(db, sentKey, monday);
  return text;
};

/**
 * The daemon's hourly look at the digest: the library opened (openDb, null when there is none), the digest
 * sent when due, and anything that fails on the way, opening included (a newer schema, a busy database),
 * only warned about, so it never ends the daemon. Resolves to true when it ran, false when it failed.
 */
const digestSafely = async ({ config, openDb, digest = weeklyDigest, warn }) => {
  let db = null;
  try {
    db = openDb();
    if (db) {
      await digest({ config, db });
    }
    return true;
  } catch (err) {
    warn(`Weekly digest: ${err.message}`);
    return false;
  } finally {
    if (db) {
      db.close();
    }
  }
};

module.exports = { digestNotice, digestSafely, dueSince, sendNotice, weekDue, weeklyDigest };
