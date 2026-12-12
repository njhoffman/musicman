const _ = require('lodash');
const Table = require('cli-table3');
// string-width is an ES module that takes tens of milliseconds to load: loaded on first use
let measure;
const stringWidth = text => {
  measure = measure || require('string-width').default;
  return measure(text);
};

const borderless = {
  top: '',
  'top-mid': '',
  'top-left': '',
  'top-right': '',
  bottom: '',
  'bottom-mid': '',
  'bottom-left': '',
  'bottom-right': '',
  left: '',
  'left-mid': '',
  mid: '',
  'mid-mid': '',
  right: '',
  'right-mid': ''
};

// the narrowest a column is shrunk to before the rightmost column is dropped: its minWidth, else this,
// or its content when narrower
const shrinkFloor = 10;

/**
 * Widths that fit maxLineWidth: the widest columns are shrunk first, one character at a time, each down
 * to its floor (floors[i]); when even the floors do not fit, the rightmost column is dropped and the rest
 * shrunk again from their own widths, so the leftmost columns stay readable. Room left at the end of the
 * line (2 characters or more) goes to the next column, truncated. One column left is cut to the line.
 */
const fitWidths = (widths, maxLineWidth, splitterWidth, floors = []) => {
  const lineWidth = list => _.sum(list) + splitterWidth * Math.max(list.length - 1, 0);
  const floorOf = i => Math.min(widths[i], floors[i] === undefined ? shrinkFloor : floors[i]);
  for (let count = widths.length; count >= 1; count -= 1) {
    const fitted = widths.slice(0, count);
    while (lineWidth(fitted) > maxLineWidth) {
      const widest = _.maxBy(
        _.filter(_.range(count), i => fitted[i] > floorOf(i)),
        i => fitted[i]
      );
      if (widest === undefined) {
        break;
      }
      fitted[widest] -= 1;
    }
    if (lineWidth(fitted) <= maxLineWidth) {
      const room = maxLineWidth - lineWidth(fitted) - splitterWidth;
      return count < widths.length && room >= 2
        ? [...fitted, Math.min(widths[count], room)]
        : fitted;
    }
  }
  return widths.length > 0 && maxLineWidth > 0 ? [Math.min(widths[0], maxLineWidth)] : [];
};

const truncate = (str, width) => {
  if (stringWidth(str) <= width) {
    return str;
  }
  let truncated = '';
  _.each([...str], char => {
    if (stringWidth(`${truncated}${char}`) + 1 > width) {
      return false;
    }
    truncated += char;
    return true;
  });
  return `${truncated}…`;
};

// render borderless columns from plain text cells, widths and truncation are computed before
// format (header and cell) functions apply colors so ANSI codes never affect measurement,
// cell format functions also receive the row index
const renderColumns = ({
  rows,
  columns,
  head,
  splitter = ' ',
  maxLineWidth = Infinity,
  rowSeparator = null
}) => {
  const contentWidths = _.map(columns, ({ minWidth = 0, maxWidth = Infinity }, i) => {
    const cells = (head ? [head[i]] : []).concat(_.map(rows, row => row[i]));
    const width = Math.max(minWidth, 1, ..._.map(cells, cell => stringWidth(cell)));
    return Math.min(width, maxWidth);
  });

  const colWidths = fitWidths(
    contentWidths,
    maxLineWidth,
    stringWidth(splitter),
    _.map(columns, 'minWidth')
  );
  const colCount = colWidths.length;
  if (colCount === 0) {
    return '';
  }

  const fitColumns = _.map(columns.slice(0, colCount), (column, i) => ({
    ...column,
    width: colWidths[i]
  }));
  const fitCells = (cells, formatKey, rowIndex) =>
    _.map(fitColumns, (column, i) => {
      const { width, [formatKey]: format = _.identity } = column;
      return format(truncate(cells[i], width), rowIndex);
    });

  const table = new Table({
    // rowSeparator draws a rule between rows (views.table.separators.horizontal)
    chars: {
      ...borderless,
      middle: splitter,
      ...(rowSeparator ? { mid: rowSeparator, 'mid-mid': rowSeparator } : {})
    },
    style: { head: [], border: [], 'padding-left': 0, 'padding-right': 0 },
    colWidths,
    colAligns: _.map(fitColumns, ({ align = 'left' }) => align),
    ...(head ? { head: fitCells(head, 'formatHeader') } : {})
  });
  _.each(rows, (row, rowIndex) => table.push(fitCells(row, 'format', rowIndex)));

  return table.toString();
};

const renderKeyValues = (pairs, maxLineWidth, { formatKey, formatValue } = {}) =>
  renderColumns({
    rows: pairs,
    columns: [{ format: formatKey }, { format: formatValue }],
    maxLineWidth
  });

module.exports = { fitWidths, renderColumns, renderKeyValues, truncate };
