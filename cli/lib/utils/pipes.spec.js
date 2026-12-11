const { EventEmitter } = require('events');
const { expect } = require('chai');

const { survivePipes } = require('./pipes.js');

describe('Closed pipes', () => {
  const closed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });

  it('should end a command that only shows things, and let one that changes things go on', () => {
    const stream = new EventEmitter();
    let busy = true;
    let exits = 0;
    survivePipes({
      streams: [stream],
      busy: () => busy,
      exit: () => {
        exits += 1;
      }
    });
    stream.emit('error', closed);
    expect(exits).to.equal(0);
    busy = false;
    stream.emit('error', closed);
    expect(exits).to.equal(1);
  });

  it('should leave other errors as they are', () => {
    const stream = new EventEmitter();
    survivePipes({ streams: [stream], busy: () => false, exit: () => {} });
    expect(() => stream.emit('error', new Error('ENOSPC'))).to.throw('ENOSPC');
  });
});
