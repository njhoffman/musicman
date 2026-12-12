const _ = require('lodash');
const { Chalk } = require('chalk');

/**
 * The layout of help-format v1 pages, shared by help.js and the topic pages (topics/), which load
 * nothing heavier than this: the painters of each part, wrapped paragraphs, two-column tables,
 * examples, sections.
 */

// a label column wider than this puts its description on the next line
const maxLabelWidth = 28;

const painters = level => {
  const chalk = new Chalk({ level });
  const accent = text => chalk.hex('#55BBDD')(text);
  const dim = text => chalk.dim(text);
  return {
    heading: text => chalk.bold(text),
    accent,
    dim,
    // UPPERCASE placeholders (NAME, FILTER, RUN_ID) dim, the rest of the label in the accent color
    label: text =>
      text
        .split(/((?<!-)\b[A-Z][A-Z0-9_]*\b(?: \.\.\.)?)/)
        .map((part, i) => (i % 2 ? dim(part) : accent(part)))
        .join(''),
    /**
     * The wrapped lines of a description, its closing parenthesis (allowed values, the default) dim,
     * also where it wraps.
     */
    lines: lines => {
      const match = lines.join(' ').match(/\([^()]*\)$/);
      if (!match) {
        return lines;
      }
      let offset = 0;
      return _.map(lines, line => {
        const from = Math.max(match.index - offset, 0);
        offset += line.length + 1;
        return from >= line.length ? line : `${line.slice(0, from)}${dim(line.slice(from))}`;
      });
    }
  };
};

// lines of at most width characters; a word longer than a line stays whole on its own
const wrapText = (text, width) => {
  if (text.length <= width) {
    return [text];
  }
  const lines = [];
  let line = '';
  _.each(_.compact(text.split(/\s+/)), word => {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  });
  return [...lines, line];
};

const section = (title, lines, paint) => [paint.heading(`${title}:`), ...lines];

// paragraphs at indent 2
const paragraph = (text, width, paint = _.identity) =>
  _.map(wrapText(text, width - 2), line => `  ${paint(line)}`);

/**
 * A two-column table at indent 2: labels padded to one width, descriptions in one column, wrapped in it.
 * A label wider than maxLabelWidth has its description start on the next line, in the column.
 */
const table = (rows, width, paint) => {
  const fitting = _.filter(rows, ([label]) => label.length <= maxLabelWidth);
  const labelWidth = _.max(_.map(fitting.length ? fitting : rows, ([label]) => label.length)) || 0;
  const column = Math.min(labelWidth, maxLabelWidth) + 4;
  const textWidth = Math.max(width - column, 20);
  return _.flatMap(rows, ([label, text]) => {
    const lines = paint.lines(wrapText(text, textWidth));
    const head = `  ${paint.label(label)}`;
    if (label.length > column - 4) {
      return [head, ..._.map(lines, line => `${' '.repeat(column)}${line}`)];
    }
    return _.map(lines, (line, i) =>
      i === 0
        ? `${head}${' '.repeat(column - 2 - label.length)}${line}`
        : `${' '.repeat(column)}${line}`
    );
  });
};

const examples = (rows, width, paint) =>
  _.flatMap(rows, ([line, text]) => [
    `  ${paint.accent(line)}`,
    ..._.map(wrapText(text, width - 6), part => `      ${part}`)
  ]);

const joinSections = sections => _.map(_.compact(sections), lines => lines.join('\n')).join('\n\n');

// an argument as typed in a shell: quoted whole when it has spaces or characters the shell reads, or
// a leading ~ (zsh takes ~field:value for a named directory)
const shellArg = arg => (/^[\w.:/?=+-][\w.:/?=+~-]*$/.test(arg) ? arg : `"${arg}"`);

module.exports = {
  examples,
  joinSections,
  painters,
  paragraph,
  section,
  shellArg,
  table,
  wrapText
};
