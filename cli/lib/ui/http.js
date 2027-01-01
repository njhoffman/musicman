const fs = require('fs');
const { pipeline } = require('stream');

// what the routes of the page share: an error with its HTTP status, and answering with a file

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// answers with a file, or a part of it ({ start, end }); rejects when it cannot be opened, and closes it
// when the browser hangs up
const sendFile = (res, file, status, headers, range = {}) =>
  new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file, range);
    stream.once('error', reject);
    stream.once('open', () => {
      res.writeHead(status, headers);
      pipeline(stream, res, () => resolve());
    });
  });

module.exports = { HttpError, sendFile };
