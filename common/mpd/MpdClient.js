const net = require('net');

const BaseClient = require('./BaseClient');
const { argEscape, parseMpdReply } = require('./utils');

const defaultConnectOpts = {
  host: 'localhost',
  port: 6600
};

function Command(name, args) {
  this.name = name;
  this.args = [].concat(args);
}

Command.prototype.toString = function toString() {
  return [this.name, ...this.args.map(argEscape)].join(' ');
};

// convenience
const cmd = (name, args) => new Command(name, args);

class MpdClient extends BaseClient {
  static connect(options = defaultConnectOpts) {
    const client = new MpdClient();
    client.socket = net.connect(options, () => {
      client.emit('connect');
    });
    client.socket.setEncoding('utf8');
    // a connection that died without a word (suspend, a network change) is noticed: the notify daemon's
    // idle connection otherwise waits on it for ever
    client.socket.setKeepAlive(true, 30000);
    client.socket.on('data', data => {
      client.receive(data);
    });
    client.socket.on('close', () => {
      client.handleClose();
      client.emit('end');
    });
    client.socket.on('error', err => {
      client.emit('error', err);
    });
    return client;
  }

  constructor() {
    super();
    this.currentState = { song: {}, stats: {}, status: {} };
  }

  // send commands as one command list, resolves when MPD has run all of them
  async sendCommandListAsync(commands) {
    const list = ['command_list_begin', ...commands.map(String), 'command_list_end'].join('\n');
    return new Promise((resolve, reject) => {
      this.sendCommand(list, err => (err ? reject(err) : resolve()));
    });
  }

  async sendCommandAsync(commandName) {
    return new Promise((resolve, reject) => {
      this.sendCommand(cmd(commandName, []), (err, msg) => {
        if (err) {
          return reject(err);
        }
        return resolve(parseMpdReply(msg));
      });
    });
  }
}

module.exports = { MpdClient, cmd };
