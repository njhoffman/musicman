const { reportFailure } = require('./errors.js');

describe('reportFailure', () => {
  let lines;
  let logged;
  const log = {
    error: text => lines.push(text),
    logToFile: (level, text) => logged.push([level, text])
  };
  beforeEach(() => {
    lines = [];
    logged = [];
  });
  afterEach(() => {
    process.exitCode = 0;
  });

  it('should print a plain error as its message, the stack in the log, and fail', () => {
    reportFailure(new Error('No file given and no song playing'), log);
    expect(lines).to.deep.equal(['No file given and no song playing']);
    expect(logged[0][0]).to.equal('debug');
    expect(logged[0][1]).to.match(/^Error: No file given/);
    expect(process.exitCode).to.equal(1);
  });

  it('should show the stack of an error of the code itself', () => {
    reportFailure(new TypeError("Cannot read properties of undefined (reading 'x')"), log);
    expect(lines[0]).to.match(/^TypeError: Cannot read properties[^\n]*\n.*at /s);
  });

  it('should take a rejection that is no Error', () => {
    reportFailure('gone', log);
    expect(lines).to.deep.equal(['gone']);
  });
});
