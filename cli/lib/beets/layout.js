const _ = require('lodash');
const fs = require('fs');
const path = require('path');

// $album or ${album} as a template variable, not $albumartist or $albumtype
const albumVariable = /\$(?:\{album\}|album(?![A-Za-z0-9_]))/;

// beets template variables ($title, ${title}) and functions (%aunique{}, %if{$a,b}) inside one segment
const templateToken = /\$\{[A-Za-z0-9_]+\}|\$[A-Za-z0-9_]+|%[A-Za-z0-9_]+\{[^{}]*\}/g;

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A regex for the paths a beets path template produces, relative to the beets directory: literal text
 * as it is, every variable or function as any text within its path segment, and the file extension
 * beets appends to the last segment.
 */
const templatePattern = template => {
  const segments = _.map(`${template}`.split('/'), segment => {
    const literals = segment.split(templateToken);
    const tokens = segment.match(templateToken) || [];
    return _.map(
      literals,
      (literal, i) => escapeRegExp(literal) + (i < tokens.length ? '[^/]*' : '')
    ).join('');
  });
  return new RegExp(`^${segments.join('/')}\\.[^/.]+$`, 'u');
};

// characters of a template outside its variables and functions, how specific a matching template is
const literalLength = template => `${template}`.replace(templateToken, '').length;

/**
 * Layouts of the beets path rules (paths in the beets config): each template with its pattern and
 * whether it puts songs in album folders (it has $album).
 */
const pathLayouts = paths =>
  _.map(_.toPairs(paths || {}), ([query, template]) => ({
    query,
    template: `${template}`,
    pattern: templatePattern(template),
    album: albumVariable.test(`${template}`),
    specificity: literalLength(template)
  }));

/**
 * How a song is organized from its path relative to the beets directory: 'album' when the beets path
 * rule its path matches puts songs in album folders, 'single' when it does not, null when no rule
 * matches. When several rules match, the one with the most literal text wins, then the first in the
 * config.
 */
const songLayout = (layouts, songPath) => {
  const normalized = `${songPath}`.split('\\').join('/');
  const matching = _.filter(layouts, ({ pattern }) => pattern.test(normalized));
  if (matching.length === 0) {
    return null;
  }
  const best = _.reduce(matching, (found, layout) =>
    layout.specificity > found.specificity ? layout : found
  );
  return best.album ? 'album' : 'single';
};

// the path rules of the beets config sync.beetsConfig, which tell songs organized in albums from singles
// (none without a beets config); read again only when the file changes
const layoutCache = new Map();
const beetsLayouts = config => {
  const file = _.get(config, 'sync.beetsConfig');
  let mtime;
  try {
    mtime = file ? fs.statSync(file).mtimeMs : null;
  } catch {
    mtime = null;
  }
  const cached = layoutCache.get(file);
  if (cached && cached.mtime === mtime) {
    return cached.layouts;
  }
  // required here, spotify/beets.js opens the beets database
  const { readBeetsConfig } = require('../spotify/beets.js');
  const layouts = pathLayouts(_.get(readBeetsConfig(file), 'paths'));
  layoutCache.set(file, { mtime, layouts });
  return layouts;
};

// whether a song (path relative to the music directory) is a single by the layouts: a beets path rule
// without $album files it
const isSingle = (layouts, songPath) => songLayout(layouts, songPath) === 'single';

/**
 * The Artists folders of the beets layout: the folder before $albumartist in each path rule of a
 * grouping:*.Artists, under the beets directory (Rated/Rock/Indie-Rock/Artists), in rule order.
 */
const artistFolders = beets => {
  if (!beets) {
    return [];
  }
  const folders = _.map(_.get(beets, 'paths', {}), (template, key) => {
    if (!/^grouping:.*\.Artists$/.test(key)) {
      return null;
    }
    const segments = `${template}`.split('/');
    const at = _.findIndex(segments, segment => /^\$(\{albumartist\}|albumartist)$/.test(segment));
    return at > 0 ? path.join(beets.directory, ...segments.slice(0, at)) : null;
  });
  return _.uniq(_.compact(folders));
};

/**
 * The album the singles of each grouping are filed under: the genre folder before Singles in the path
 * rule of a grouping:*.Singles (Rated/Electronica/Downbeat & Chillout/Singles/...), with Singles after
 * it: { 'Downbeat.Singles': 'Downbeat & Chillout Singles' }.
 */
const singlesAlbums = beets =>
  _.fromPairs(
    _.compact(
      _.map(_.get(beets, 'paths', {}), (template, key) => {
        const grouping = (/^grouping:(.+\.Singles)$/.exec(key) || [])[1];
        const segments = `${template}`.split('/');
        const at = segments.indexOf('Singles');
        return grouping && at > 0 ? [grouping, `${segments[at - 1]} Singles`] : null;
      })
    )
  );

module.exports = {
  artistFolders,
  beetsLayouts,
  isSingle,
  pathLayouts,
  singlesAlbums,
  songLayout,
  templatePattern
};
