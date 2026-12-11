const { EventEmitter } = require('events');
const assert = require('assert');

const MPD_SENTINEL = /^(OK|ACK|list_OK)(.*)$/m;
const OK_MPD = /^OK MPD /;

class BaseClient extends EventEmitter {
  constructor() {
    super();
    this.buffer = '';
    this.msgHandlerQueue = [];
    this.idling = false;
    this.closed = false;
    // how long MPD may take to answer a command
    this.commandTimeout = 30000;
  }

  noop(err) {
    if (err) {
      this.emit('error', err);
    }
  }

  sendCommand(command, callback) {
    const self = this;
    assert.ok(self.idling);
    if (!self.closed) {
      self.send('noidle\n');
    }
    const done = callback || (err => self.noop(err));
    // a silent MPD would keep the caller waiting forever: the connection is given up, which fails it
    const timer = setTimeout(() => self.socket.destroy(), self.commandTimeout);
    self.sendWithCallback(command, (err, msg) => {
      clearTimeout(timer);
      done(err, msg);
    });
    self.sendIdle();
  }

  // asks to be told of changes; no one waits for the answer, so it does not fail with the connection
  sendIdle() {
    const told = (err, msg) => this.handleIdleResultsLoop(err, msg);
    told.idle = true;
    this.sendWithCallback('idle', told);
  }

  // fails the commands a connection that closed will not answer any more
  handleClose() {
    this.closed = true;
    const waiting = this.msgHandlerQueue.filter(({ idle }) => !idle);
    this.msgHandlerQueue = [];
    waiting.forEach(handler => handler(new Error('MPD closed the connection')));
  }

  sendWithCallback(cmd, cb) {
    if (this.closed) {
      if (!cb.idle) {
        process.nextTick(() => cb(new Error('MPD closed the connection')));
      }
      return;
    }
    this.msgHandlerQueue.push(cb);
    this.send(`${cmd}\n`);
  }

  send(data) {
    this.socket.write(data);
  }

  handleIdleResultsLoop(err, msg) {
    const self = this;
    if (err) {
      self.emit('error', err);
      return;
    }
    self.handleIdleResults(msg);
    if (self.msgHandlerQueue.length === 0) {
      self.sendIdle();
    }
  }

  handleIdleResults(msg) {
    const self = this;
    msg.split('\n').forEach(system => {
      if (system.length > 0) {
        const name = system.substring(9);
        self.emit(`system-${name}`);
        self.emit('system', name);
      }
    });
  }

  receive(data) {
    let m;
    this.buffer += data;
    while (this.buffer.match(MPD_SENTINEL)) {
      m = this.buffer.match(MPD_SENTINEL);
      const msg = this.buffer.substring(0, m.index);
      const line = m[0];
      const code = m[1];
      const str = m[2];
      if (code === 'ACK') {
        const err = new Error(str);
        this.handleMessage(err);
      } else if (OK_MPD.test(line)) {
        this.setupIdling();
      } else {
        this.handleMessage(null, msg);
      }

      this.buffer = this.buffer.substring(msg.length + line.length + 1);
    }
  }

  handleMessage(err, msg) {
    const handler = this.msgHandlerQueue.shift();
    // an answer after the connection was given up
    if (handler) {
      handler(err, msg);
    }
  }

  setupIdling() {
    const self = this;
    self.sendIdle();
    self.idling = true;
    self.emit('ready');
  }
}

module.exports = BaseClient;
