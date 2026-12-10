const _ = require('lodash');

const { escapeMarkup } = require('../menu/rofi.js');

// rows of options shown at once, the rest scroll
const shownRows = 12;

/**
 * The builder's questions (builder.js) as rofi menus of the music menu's view (menu/rofi.js), which tell
 * announces what happened with.
 */
const rofiUi = ({ view, tell = async () => {} }) => {
  const menu = ({ title, hint = '', options, selected = 0 }) => ({
    title,
    message: escapeMarkup(hint) || ' ',
    plain: true,
    bare: true,
    columns: 1,
    height: 1,
    align: 'left',
    maxLines: shownRows,
    selected,
    entries: options
  });
  const ask = async given => {
    const picked = await view(menu(given));
    return _.isNumber(picked) ? picked : null;
  };
  return {
    choose: ask,
    ask: ({ title, value }) => view.prompt({ ...menu({ title, options: [] }), value }),
    // one press per option, until Escape
    pick: async ({ title, options }) => {
      const picked = new Set(_.filter(_.range(options.length), i => options[i].picked));
      let selected = 0;
      for (;;) {
        const index = await ask({
          title,
          hint: 'Enter adds or removes one, Escape is done',
          options: _.map(options, (option, i) => ({
            label: `${picked.has(i) ? '✓' : ' '} ${option.label}`
          })),
          selected
        });
        if (index === null) {
          return [...picked].sort((a, b) => a - b);
        }
        picked[picked.has(index) ? 'delete' : 'add'](index);
        selected = index;
      }
    },
    tell
  };
};

module.exports = { rofiUi };
