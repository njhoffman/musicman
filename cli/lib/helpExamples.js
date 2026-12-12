const _ = require('lodash');

/**
 * What is wrong with the Examples section of a help page (help-format v1), as messages: each example a
 * whole command starting with program, copyable as typed (quotes balanced, a value starting with ~
 * quoted), with its explanation under it at indent 6; 1 to 5 of them. fzf-tab offers the examples as
 * completions, their explanations as descriptions. An empty list when the page has none or all is well.
 */
const examplesProblems = (text, program = 'musicman') => {
  const lines = text.split('\n');
  const from = lines.indexOf('Examples:');
  if (from < 0) {
    return [];
  }
  const end = lines.indexOf('', from);
  const body = lines.slice(from + 1, end < 0 ? undefined : end);
  const commandLine = line => /^ {2}\S/.test(line);
  const problems = [];
  _.each(body, (line, i) => {
    if (!commandLine(line)) {
      if (!/^ {6}\S/.test(line)) {
        problems.push(`not a command at indent 2 or an explanation at indent 6: ${line}`);
      }
      return;
    }
    const command = line.slice(2);
    if (command !== program && !command.startsWith(`${program} `)) {
      problems.push(`does not start with ${program}: ${command}`);
    }
    if (!/^ {6}\S/.test(body[i + 1] || '')) {
      problems.push(`no explanation under it: ${command}`);
    }
    // quotes outside the other kind of quote come in pairs
    const unquoted = command.replace(/"[^"]*"|'[^']*'/g, '');
    if (/["']/.test(unquoted)) {
      problems.push(`unbalanced quotes: ${command}`);
    }
    // ~field:value unquoted; ~/path is a home path the shell should expand
    if (/(^| )~\w+:/.test(unquoted)) {
      problems.push(`an unquoted ~ (zsh reads a named directory): ${command}`);
    }
    if (/^\$ /.test(command)) {
      problems.push(`a prompt before the command: ${command}`);
    }
  });
  const count = _.filter(body, commandLine).length;
  if (count < 1 || count > 5) {
    problems.push(`${count} examples, not 1 to 5`);
  }
  return problems;
};

module.exports = { examplesProblems };
