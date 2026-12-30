const _ = require('lodash');
const switchMap = require('./switchMap.js');

// --name=value is the same as --name value for switches that take a value
const expandValues = optionList =>
  _.flatMap(optionList, option => {
    const match = option.match(/^--([\w-]+)=(.*)$/);
    return match && _.get(switchMap, [match[1], 'value']) ? [`--${match[1]}`, match[2]] : [option];
  });

// whether a word is the long form of a switch, so no value of another
const isSwitch = word => /^--/.test(word) && _.has(switchMap, word.slice(2));

/**
 * The switches in args: { switches, names, unknown, remaining }. names are the long names of the switches
 * given, remaining the other words, those that look like a switch but are none (unknown) among them.
 * Everything after a -- is a word, whatever it looks like.
 */
const parseSwitches = args => {
  const switches = {};
  const names = [];
  const end = args.indexOf('--');
  const optionList = expandValues(end === -1 ? args : args.slice(0, end));
  const words = end === -1 ? [] : args.slice(end + 1);

  const given = [];
  // the form each switch was given in (-N or --reject), for messages
  const typed = {};
  for (let i = 0; i < optionList.length; i += 1) {
    const option = optionList[i];
    // long form (--update) matches the switch name, short form (-u) matches the alias; bare words
    // are not switches so a target named like a switch (e.g. a "files" directory) still works
    const longName = /^--/.test(option) ? option.slice(2) : null;
    const name = _.has(switchMap, longName) ? longName : _.findKey(switchMap, { alias: option });
    if (!name) {
      given.push(option);
      continue;
    }
    const { func, value } = switchMap[name];
    if (value && (i + 1 >= optionList.length || isSwitch(optionList[i + 1]))) {
      throw new Error(`--${name} needs a value: --${name}=<${value}>`);
    }
    names.push(name);
    typed[name] = typed[name] || option;
    _.merge(switches, func([], optionList, i));
    if (value) {
      i += 1;
    }
  }

  // a mistyped switch (--dryrun) or one given a value it does not take, for the parser to refuse
  // also a single dash word that is no short form (-dry-run, -rn): it would be dropped as a term
  const unknown = _.filter(given, option => /^--\w/.test(option) || /^-[A-Za-z]/.test(option));
  return { remaining: [...given, ...words], switches, names: _.uniq(names), unknown, typed };
};

module.exports = parseSwitches;
