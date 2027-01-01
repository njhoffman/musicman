const _ = require('lodash');

// Nerd Font glyphs
const glyphs = {
  spotify: '',
  mpd: '',
  heart: '\uf004',
  starFilled: '',
  starOutline: '',
  // lyrics timed by word (a microphone) and by line (a note)
  wordTimed: '\uf130',
  lineTimed: '\uf001',
  // nf-md-piano
  instrumental: '\u{f067d}',
  pause: ''
};

// what config.bar leaves out
const barDefaults = {
  enabled: true,
  titleLength: 40,
  maxLength: 60,
  colors: {
    spotify: '#1db954',
    mpd: '#7aa2f7',
    text: '#9aa5ce',
    paused: '#666666',
    time: '#777777',
    instrumental: '#7dcfff',
    lyrics: '#5a7db8',
    heart: '#ff8fc7',
    heartDim: '#8f5673',
    unrated: '#555555',
    low: '#666666',
    star: '#c0caf5',
    gold: '#ffd700'
  }
};

const barSettings = config => _.merge({}, barDefaults, _.get(config, 'bar'));

const paint = (color, text) => `%{F${color}}${text}%{F-}`;

/**
 * The one star of a song as [color, glyph]: none (null) outside the library; in it, a gray filled star
 * when unrated, a dim outline below 4.0, a bright outline from 4.0, a bright filled star from 4.5, and a
 * gold one at 5.0.
 */
const starLook = ({ inLibrary, rating }, colors) => {
  if (!inLibrary) {
    return null;
  }
  const value = Number(rating);
  if (!value) {
    return [colors.unrated, glyphs.starFilled];
  }
  if (value >= 5) {
    return [colors.gold, glyphs.starFilled];
  }
  if (value >= 4.5) {
    return [colors.star, glyphs.starFilled];
  }
  return [value >= 4 ? colors.star : colors.low, glyphs.starOutline];
};

// the color of a song's heart: dimmed when only another release of it is liked, null without one
const heartColor = ({ liked, releaseLiked }, colors) => {
  if (liked) {
    return colors.heart;
  }
  return releaseLiked ? colors.heartDim : null;
};

// the star of a song in polybar's color tags, or '' outside the library
const starOf = (song, colors) => {
  const look = starLook(song, colors);
  return look ? paint(...look) : '';
};

// seconds left as -m:ss (-h:mm:ss from an hour), or '' for a track of unknown length
const formatRemaining = seconds => {
  if (_.isNil(seconds)) {
    return '';
  }
  const left = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(left / 60);
  const secs = _.padStart(`${left % 60}`, 2, '0');
  return minutes >= 60
    ? `-${Math.floor(minutes / 60)}:${_.padStart(`${minutes % 60}`, 2, '0')}:${secs}`
    : `-${minutes}:${secs}`;
};

/**
 * Song text on one line, cut to length; "%{" would start a polybar formatting tag, so a song name could
 * otherwise recolor the bar or bind a command to a click, and it gets a space.
 */
const barText = (text, length) =>
  _.truncate(_.trim(`${text}`.replace(/\s+/g, ' ')), { length, omission: '…' })
    // a cut right after a space leaves no gap before the ellipsis
    .replace(/\s+…$/, '…')
    .replace(/%\{/g, '% {');

// text polybar may cut when the bar is short of room (the polybar fork, 3.7.2-nh.54 or later)
const shrinkable = text => (text ? `%{S}${text}%{S-}` : '');

/**
 * The polybar line of a track: its player, a pause glyph when paused, the title and artist, the time
 * left, a piano for an instrumental, the heart when in Liked Songs (dimmed when only another release of the
 * song is), and the library star. Only the title and artist are cut by a bar short of room.
 * view: { source, state, title, artist, remaining, instrumental, liked, releaseLiked, inLibrary, rating };
 * null renders nothing.
 */
const renderBar = (view, config) => {
  if (!view) {
    return '';
  }
  const { colors, maxLength, titleLength } = barSettings(config);
  const paused = view.state === 'paused';
  // the title is cut first, so a long one leaves room for the artist
  const title = view.title ? barText(view.title, titleLength) : '';
  const name = _.compact([title, view.artist]).join(' - ');
  const time = formatRemaining(view.remaining);
  const heart = heartColor(view, colors);
  return _.compact([
    paint(colors[view.source], glyphs[view.source]),
    paused ? paint(colors.paused, glyphs.pause) : '',
    paint(paused ? colors.paused : colors.text, shrinkable(barText(name, maxLength))),
    time ? paint(colors.time, time) : '',
    view.instrumental ? paint(colors.instrumental, glyphs.instrumental) : '',
    heart ? paint(heart, glyphs.heart) : '',
    starOf(view, colors)
  ]).join(' ');
};

module.exports = {
  barDefaults,
  barSettings,
  barText,
  formatRemaining,
  glyphs,
  heartColor,
  renderBar,
  starOf
};
