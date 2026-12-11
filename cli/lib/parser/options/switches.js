const _ = require('lodash');
const switchMap = require('./switchMap.js');

// --name=value is the same as --name value for switches that take a value
const expandValues = optionList =>
  _.flatMap(optionList, option => {
    const match = option.match(/^--([\w-]+)=(.*)$/);
    return match && _.get(switchMap, [match[1], 'value']) ? [`--${match[1]}`, match[2]] : [option];
  });

/**
 * The switches in args: { switches, names, unknown, remaining }. names are the long names of the switches
 * given, remaining the other words, those that look like a switch but are none (unknown) among them.
 * Everything after a -- is a word, whatever it looks like.
 */
const parseSwitches = args => {
  const switches = {};
  const names = [];
  const used = [];
  const end = args.indexOf('--');
  const optionList = expandValues(end === -1 ? args : args.slice(0, end));
  const words = end === -1 ? [] : args.slice(end + 1);

  optionList.forEach((option, i) => {
    // long form (--update) matches the switch name, short form (-u) matches the alias; bare words
    // are not switches so a target named like a switch (e.g. a "files" directory) still works
    const longName = /^--/.test(option) ? option.slice(2) : null;
    const name = _.has(switchMap, longName) ? longName : _.findKey(switchMap, { alias: option });
    if (name) {
      const foundSwitch = switchMap[name];
      names.push(name);
      used.push(option, foundSwitch.alias);
      _.merge(switches, foundSwitch.func(used, optionList, i));
    }
  });

  const given = _.without(optionList, ...used);
  // a mistyped switch (--dryrun) or one given a value it does not take, for the parser to refuse
  const unknown = _.filter(given, option => /^--\w/.test(option));
  return { remaining: [...given, ...words], switches, names: _.uniq(names), unknown };
};

module.exports = parseSwitches;
