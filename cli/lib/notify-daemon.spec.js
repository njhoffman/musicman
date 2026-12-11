const sinon = require('sinon');
const { expect } = require('chai');

const configModule = require('musicman-common/config');

describe('Notify daemon', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('should start nothing when required: no config read, no handlers, no players', () => {
    const loadConfig = sinon.stub(configModule, 'loadConfig').throws(new Error('not to be read'));
    const signals = ['SIGTERM', 'SIGINT', 'unhandledRejection', 'uncaughtException'];
    const before = signals.map(signal => process.listenerCount(signal));
    delete require.cache[require.resolve('./notify-daemon.js')];
    const daemon = require('./notify-daemon.js');
    expect(daemon.main).to.be.a('function');
    expect(loadConfig).to.not.have.been.called;
    expect(signals.map(signal => process.listenerCount(signal))).to.deep.equal(before);
  });
});
