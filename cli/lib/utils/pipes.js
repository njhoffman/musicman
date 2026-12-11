/**
 * Keeps a pipe closed early (musicman view | head -1) from being an error: a command that only shows things
 * exits quietly, one that changes things (busy()) goes on without output.
 */
const survivePipes = ({
  streams = [process.stdout, process.stderr],
  busy,
  exit = () => process.exit(0)
}) =>
  streams.forEach(stream =>
    stream.on('error', err => {
      if (!['EPIPE', 'ERR_STREAM_DESTROYED'].includes(err.code)) {
        throw err;
      }
      if (!busy()) {
        exit();
      }
    })
  );

module.exports = { survivePipes };
