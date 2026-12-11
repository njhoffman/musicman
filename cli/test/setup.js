// ran once before all tests
const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const chai = require('chai');
// chai 5+ and sinon-chai 4 are ES modules, loaded through require(esm); the plugin is the default export
const sinonChai = require('sinon-chai').default;

chai.config.includeStack = true;
chai.use(sinonChai);

// files published for other programs (now-playing, the player back point) go to a directory of the run,
// never the session's $XDG_RUNTIME_DIR/musicman
process.env.XDG_RUNTIME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-test-runtime-'));
// nor are the user's own smart playlists (smart.yml) read or written
process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-test-config-'));
// nor the menu's press queue and other state under ~/.local/state
process.env.XDG_STATE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-test-state-'));
// the --help cache (helpCache.js) too
process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-test-cache-'));

global.sinon = sinon;
global.expect = chai.expect;
global.assert = chai.assert;
global.should = chai.should();

console.clear();
console.log(new Date().toLocaleTimeString());
