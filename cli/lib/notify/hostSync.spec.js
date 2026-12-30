const { expect } = require('chai');

const { intervalOf, startHostSync } = require('./hostSync.js');

describe('notify daemon host sync', () => {
  const timers = [];
  const delays = [];
  const setTimer = (fn, ms) => {
    timers.push(ms);
    return null;
  };
  beforeEach(() => {
    timers.length = 0;
    delays.length = 0;
  });

  it('should take hostSync.interval in minutes, 15 without one', () => {
    expect(intervalOf({})).to.equal(15);
    expect(intervalOf({ hostSync: { interval: 5 } })).to.equal(5);
    expect(intervalOf({ hostSync: { interval: 0 } })).to.equal(0);
    // past a day it would overflow setInterval, which then fires every millisecond
    expect(intervalOf({ hostSync: { interval: 100000 } })).to.equal(1440);
  });

  it('should be off with an interval of 0', () => {
    const runs = [];
    const sync = startHostSync({
      config: { hostSync: { interval: 0 } },
      isStarted: () => true,
      run: async () => runs.push(1),
      setTimer
    });
    expect(sync).to.equal(null);
    expect(runs).to.be.empty;
    expect(timers).to.be.empty;
  });

  it('should run at start and on each tick, on a started computer only, one at a time', async () => {
    let started = false;
    let runs = 0;
    let finish;
    const sync = startHostSync({
      config: { hostSync: { interval: 10 } },
      isStarted: () => started,
      run: () => {
        runs += 1;
        return new Promise(resolve => {
          finish = resolve;
        });
      },
      setTimer,
      later: (fn, ms) => delays.push(ms)
    });
    expect(timers).to.deep.equal([10 * 60 * 1000]);
    // the first run waits two minutes: every publish restarts the daemon
    expect(delays).to.deep.equal([2 * 60 * 1000]);
    expect(runs).to.equal(0);
    started = true;
    const first = sync.tick();
    // a tick while a run goes on waits for that run instead of starting another
    expect(sync.tick()).to.equal(first);
    expect(runs).to.equal(1);
    finish();
    expect(await first).to.equal(true);
    sync.tick();
    expect(runs).to.equal(2);
  });

  it('should warn about a run that failed and try again on the next tick', async () => {
    const warned = [];
    let runs = 0;
    const sync = startHostSync({
      config: {},
      isStarted: () => true,
      run: async () => {
        runs += 1;
        throw new Error('The bucket did not answer');
      },
      setTimer,
      later: () => null,
      warn: message => warned.push(message)
    });
    expect(await sync.tick()).to.equal(false);
    expect(warned[0]).to.equal('Host sync: The bucket did not answer');
    await sync.tick();
    expect(runs).to.equal(2);
  });
});
