const logger = require('./logger.js');

// errors of the code itself, whose stack says where to look: shown whole
const bugNames = ['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError'];

/**
 * A command that failed: its message, plainly (a stack only for an error of the code itself, a TypeError
 * and the like), the stack in the log file, and exit status 1. log is the logger.
 */
const reportFailure = (err, log = logger) => {
  const message = err && err.message ? err.message : String(err);
  const bug = Boolean(err && bugNames.includes(err.name));
  log.error(bug ? `${err.name}: ${message}\n${err.stack}` : message);
  if (err && err.stack) {
    log.logToFile('debug', err.stack);
  }
  process.exitCode = 1;
};

module.exports = { reportFailure };
