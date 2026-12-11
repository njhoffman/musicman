const _ = require('lodash');

const viewCommand = require('./view.js');
const editCommand = require('./edit.js');
const playlistCommand = require('./playlist.js');
const statsCommand = require('./stats.js');
const dbCommand = require('./db.js');
const searchCommand = require('./search.js');
const syncCommand = require('./sync.js');
const sortCommand = require('./sort.js');
const logsCommand = require('./logs.js');
const undoCommand = require('./undo.js');
const historyCommand = require('./history.js');
const menuCommand = require('./menu.js');
const shuffleCommand = require('./shuffle.js');
const spotifyCommand = require('./spotify.js');
const playerCommand = require('./player.js');
const saveCommand = require('./save.js');
const { play, add, back } = require('./play.js');
const checkCommand = require('./check.js');
const statusCommand = require('./status.js');
const uiCommand = require('./ui.js');
const valuesCommand = require('./values.js');
const analyzeCommand = require('./analyze.js');
const smartCommand = require('./smart.js');
const youtubeCommand = require('./youtube.js');
const musixmatchCommand = require('./musixmatch.js');
const chartsCommand = require('./charts.js');
const scrobbleCommand = require('./scrobble.js');
const discographyCommand = require('./discography.js');
const recommendCommand = require('./recommend.js');
const { withHelp } = require('./describe.js');

// each command with its help (helpText.js): description, usage, commands, args, examples, ...
module.exports = _.map(
  [
    viewCommand,
    editCommand,
    playlistCommand,
    statsCommand,
    valuesCommand,
    dbCommand,
    searchCommand,
    syncCommand,
    sortCommand,
    logsCommand,
    undoCommand,
    historyCommand,
    menuCommand,
    shuffleCommand,
    spotifyCommand,
    play,
    add,
    back,
    saveCommand,
    playerCommand,
    smartCommand,
    checkCommand,
    statusCommand,
    uiCommand,
    analyzeCommand,
    youtubeCommand,
    musixmatchCommand,
    chartsCommand,
    recommendCommand,
    discographyCommand,
    scrobbleCommand
  ],
  withHelp
);
