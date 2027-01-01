const fs = require('fs');
const { pipeline } = require('stream');

// what the routes of the page share: an error with its HTTP status, and answering with a file

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// the JSON of a request, {} without one; maxLength in characters
const readBody = (req, maxLength = 64 * 1024) =>
  new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      text += chunk;
      if (text.length > maxLength) {
        reject(new HttpError(413, 'Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new HttpError(400, 'Request body is not JSON'));
      }
    });
    req.on('error', reject);
  });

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

module.exports = { HttpError, readBody, sendFile };
