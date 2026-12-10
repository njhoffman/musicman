// Keys a pinned tag button of the menu (menu.buttons[].key, bound as Alt+<key>) cannot have: the ones
// rofi binds with Alt by default (`rofi -list-keybindings`), which keep it from opening ("Binding is
// already bound")
const rofiAltKeys = [
  ...'bfS',
  'period',
  'grave',
  ...'0123456789',
  'exclam',
  'at',
  'numbersign',
  'dollar',
  'percent',
  'dead_circumflex',
  'ampersand',
  'asterisk',
  'parenleft'
];

module.exports = { rofiAltKeys };
