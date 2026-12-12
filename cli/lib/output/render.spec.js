const _ = require('lodash');
const { expect } = require('chai');
const { fitWidths, renderColumns, renderKeyValues } = require('./render.js');

describe('Column Rendering', () => {
  describe('renderColumns', () => {
    const columns = [{}, {}, {}];
    const head = ['a', 'b', 'c'];
    const rows = [['xxxx', 'yyyy', 'zzzz']];

    it('should render borderless columns separated by the splitter', () => {
      const lines = renderColumns({ head, rows, columns, splitter: ' | ' }).split('\n');
      expect(lines).to.deep.equal(['a    | b    | c   ', 'xxxx | yyyy | zzzz']);
    });

    it('should apply minWidth and maxWidth', () => {
      const lines = renderColumns({
        rows,
        columns: [{ minWidth: 6 }, { maxWidth: 3 }, {}]
      }).split('\n');
      expect(lines).to.deep.equal(['xxxx   yy… zzzz']);
    });

    it('should align cells', () => {
      const lines = renderColumns({
        rows: [
          ['a', 'b'],
          ['xxxx', 'yyyy']
        ],
        columns: [{ align: 'right' }, { align: 'center' }]
      }).split('\n');
      expect(lines[0]).to.equal('   a  b  ');
    });

    it('should fit columns within maxLineWidth', () => {
      const lines = renderColumns({ head, rows, columns, maxLineWidth: 7 }).split('\n');
      expect(lines).to.deep.equal(['a    b ', 'xxxx y…']);
    });

    it('should return an empty string when no columns fit', () => {
      expect(renderColumns({ rows, columns, maxLineWidth: 0 })).to.equal('');
    });
  });

  describe('fitWidths', () => {
    it('should shrink the widest columns first and leave narrow ones whole', () => {
      expect(fitWidths([6, 30, 8, 30], 60, 1)).to.deep.equal([6, 21, 8, 22]);
    });

    it('should drop the rightmost columns rather than shrink any below 10', () => {
      const widths = fitWidths([6, 20, 30, 30, 8, 50, 26, 14, 300, 17, 19], 90, 1);
      expect(_.sum(widths) + widths.length - 1).to.be.at.most(90);
      expect(widths.length).to.be.below(11);
      expect(_.min(widths.slice(0, -1))).to.be.at.least(6);
      _.each(widths.slice(1, -1), width => width !== 8 && expect(width).to.be.at.least(10));
    });

    it('should keep a column narrower than the floor at its own width', () => {
      expect(fitWidths([3, 40], 20, 1)).to.deep.equal([3, 16]);
    });
  });

  describe('renderKeyValues', () => {
    it('should render aligned key/value pairs', () => {
      const lines = renderKeyValues([
        ['artist', 'Artist'],
        ['title', '']
      ]).split('\n');
      expect(lines).to.deep.equal(['artist Artist', 'title        ']);
    });

    it('should truncate values to maxLineWidth', () => {
      const [line] = renderKeyValues([['title', 'A Long Title']], 12).split('\n');
      expect(line).to.equal('title A Lon…');
    });
  });
});
