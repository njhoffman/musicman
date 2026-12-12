const _ = require('lodash');

// single quoted zsh word
const quote = text => `'${String(text).replace(/'/g, `'\\''`)}'`;

// text inside the [description] of an _arguments or _values spec
const bracketed = text => String(text).replace(/[\\[\]]/g, '\\$&');

// smart.yml as name<TAB>terms lines: a top level name with its terms, or with a map whose filter has them
const smartAwk = [
  '/^[A-Za-z0-9][A-Za-z0-9_.-]*:/ { if (n != "") print n "\t" d; n = $0; sub(/:.*/, "", n);',
  'd = $0; sub(/^[^:]*:[ ]*/, "", d); next }',
  '/^[ ]+filter:/ { d = $0; sub(/^[ ]+filter:[ ]*/, "", d) }',
  'END { if (n != "") print n "\t" d }'
].join(' ');

// a description inside double quotes, in an action zsh evaluates
const doubleQuoted = text => `"${String(text).replace(/[\\"$`]/g, '\\$&')}"`;

/**
 * The _arguments action that completes a switch value: the words with their descriptions
 * ((word\:"description" ...)), a list of them with _values (word[description]), or a function.
 */
const valueAction = ({ name, words, separator, complete }, help = {}) => {
  if (complete) {
    return complete;
  }
  if (words.length === 0) {
    return ' ';
  }
  const escaped = word => String(word).replace(/[\\:[\],]/g, '\\$&');
  if (separator) {
    const items = _.map(words, word =>
      help[word] ? doubleQuoted(`${escaped(word)}[${bracketed(help[word])}]`) : escaped(word)
    );
    return `_values -s ${separator} ${name} ${items.join(' ')}`;
  }
  return _.some(words, word => help[word])
    ? `((${_.map(words, word => `${escaped(word)}\\:${doubleQuoted(help[word] || word)}`).join(' ')}))`
    : `(${_.map(words, escaped).join(' ')})`;
};

// _arguments specs of a switch, long form and alias; a value can follow = or come as the next word
const switchSpecs = ({ name, alias, description, value }, valueHelp = {}) => {
  const exclusive = `(--${name} ${alias})`;
  const desc = `[${bracketed(description)}]`;
  if (!value) {
    return [`${exclusive}--${name}${desc}`, `${exclusive}${alias}${desc}`];
  }
  const arg = `:${value.name}:${valueAction(value, valueHelp[value.name])}`;
  return [`${exclusive}--${name}=${desc}${arg}`, `${exclusive}${alias}${desc}${arg}`];
};

// the _musicman_terms arguments for completes, words, and pairs
const termArgs = ({ name, completes, words, pairs }) => [
  ...completes,
  // with pairs, the words come with the settings (pairsFunction)
  ...(words.length > 0 && !pairs ? [`words:${name}`] : []),
  ...(pairs ? [`pairs:${name}`] : [])
];

// a _describe entry: the word, then its description (its : escaped)
const described = (word, wordHelp = {}) =>
  quote(wordHelp[word] ? `${String(word).replace(/:/g, '\\:')}:${wordHelp[word]}` : word);

// the function completing a command's words, each with its description (wordHelp)
const wordsFunction = ({ name, words, wordHelp }) => [
  `_musicman_words_${name}() {`,
  `  local -a words=(${_.map(words, word => described(word, wordHelp)).join(' ')})`,
  '  _describe -t words word words "$@"',
  '}'
];

// text inside a single quoted SQL string
const sqlText = text => String(text).replace(/'/g, "''");

// the function completing a command's setting words, then the modes of the setting before; line
// (from _arguments) has the arguments up to the current one
const pairsFunction = ({ name, pairs, words = [], wordHelp }) => [
  `_musicman_pairs_${name}() {`,
  '  local -a words',
  '  case ${line[-2]} in',
  ..._.map(
    pairs,
    (modes, setting) =>
      `    ${quote(setting)}) words=(${_.map(modes, mode => described(mode, wordHelp)).join(' ')}) ;;`
  ),
  `    *) words=(${_.map(_.union(_.keys(pairs), words), setting => described(setting, wordHelp)).join(' ')}) ;;`,
  '  esac',
  '  _describe -t settings setting words "$@"',
  '}'
];

// functions completing values from the library database (through the sqlite3 command), the rating
// steps, run ids, and playlist names
const valueFunctions = ({
  db,
  frames,
  ratings,
  runsDirectory,
  backupDirectory,
  baseDirectory,
  smartFile,
  artistFolders = [],
  countries = []
}) => [
  '# a query of the library database, nothing without the database or the sqlite3 command',
  '_musicman_sql() {',
  `  local db=${quote(db || '')}`,
  '  [[ -r $db ]] && (( $+commands[sqlite3] )) || return 1',
  '  sqlite3 -readonly -batch -noheader -list "$db" "$1" 2>/dev/null',
  '}',
  '',
  '# adds the names of an array, called with compadd options and the array name: those that need quoting',
  "# in single quotes ('[Rock] Folk-Rock') rather than backslashes; after a quote typed, zsh quotes them.",
  '# -U matches here, so the prefix compset moved aside (mood:, --genre=) is given back with -i.',
  '# The array NAME_desc, when set, holds a description of each name, shown as name -- description',
  '_musicman_quoted() {',
  '  setopt localoptions extendedglob',
  '  local list=${@[-1]}',
  '  local -a names=("${(@P)list}") descs=("${(@P)${:-${list}_desc}}")',
  '  (( $#names )) || return 1',
  '  local typed= i width=0',
  '  [[ -z $compstate[quote] ]] && typed=${(Q)PREFIX}',
  '  local -a picked=() shown=()',
  '  for i in {1..$#names}; do',
  '    [[ -n $typed && $names[i] != (#i)${(b)typed}* ]] && continue',
  '    picked+=("$names[i]")',
  '    (( ${#names[i]} > width )) && width=${#names[i]}',
  '  done',
  '  (( $#picked )) || return 1',
  '  for i in {1..$#names}; do',
  '    [[ -n $typed && $names[i] != (#i)${(b)typed}* ]] && continue',
  '    if [[ -n $descs[i] ]]; then',
  '      shown+=("${(r:width:)names[i]}  -- $descs[i]")',
  '    else',
  '      shown+=("$names[i]")',
  '    fi',
  '  done',
  '  if [[ -n $compstate[quote] ]]; then',
  '    compadd "${@[1,-2]}" -l -d shown -a picked',
  '  else',
  '    compadd "${@[1,-2]}" -U -Q -i "$IPREFIX" -l -d shown -- ${(q-)picked}',
  '  fi',
  '}',
  '',
  '# splits lines of name<TAB>description into the array named by $1 and its NAME_desc',
  '_musicman_split() {',
  '  local -a lines=(${(f)2})',
  "  : ${(PA)1::=${lines%%$'\\t'*}}",
  "  : ${(PA)${:-${1}_desc}::=${lines#*$'\\t'}}",
  '}',
  '',
  '# values of a field, in a group named for it (fzf-tab previews mood:Chill with musicman help',
  '# mood:Chill): rating steps, others from the library database with the songs holding each',
  '_musicman_values() {',
  '  local field=${@[-1]} expl',
  '  local -a values values_desc',
  `  local -A frames=(${_.map(frames, (id, name) => `${quote(name)} ${quote(sqlText(id))}`).join(' ')})`,
  '  if [[ $field == rating ]]; then',
  `    values=(${ratings.join(' ')})`,
  '    values_desc=(${values/%/ or more})',
  '  elif (( $+frames[$field] )); then',
  "    local sql=\"SELECT value || char(9) || count(DISTINCT song_id) || ' songs' FROM song_tags WHERE frame_id = '${frames[$field]}' AND value <> '' GROUP BY value ORDER BY value COLLATE NOCASE\"",
  '    _musicman_split values "$(_musicman_sql $sql)"',
  '  fi',
  '  _wanted values expl $field _musicman_quoted values',
  '}',
  '',
  '# ids of archived runs (undo, logs), oldest first like their names, with their date and command',
  '_musicman_runs() {',
  `  local dir=${quote(runsDirectory || '')} expl id`,
  '  local -a runs=($dir/*.json(N:t:r)) runs_desc=()',
  '  (( $#runs )) || return 1',
  '  for id in $runs; do runs_desc+=("${id[1,4]}-${id[5,6]}-${id[7,8]} ${id[10,11]}:${id[12,13]} ${id[17,-1]}"); done',
  "  _wanted runs expl 'run id' _musicman_quoted runs",
  '}',
  '',
  '# names of the database backups (db --restore), only after --restore, newest first',
  '_musicman_backups() {',
  '  (( ${words[(I)--restore|-D]} )) || return 1',
  `  local dir=${quote(backupDirectory || '')} expl n`,
  '  local -a names=($dir/musicman-*.sqlite(NOn:t:r)) names_desc=()',
  '  (( $#names )) || return 1',
  '  for n in $names; do names_desc+=("the database of ${n[10,13]}-${n[14,15]}-${n[16,17]} ${n[19,20]}:${n[21,22]}"); done',
  '  _wanted -V backups expl backup _musicman_quoted names',
  '}',
  '',
  '# ids of the changes history --put-back writes back, newest first: of the file on the line, else of',
  '# the whole library',
  '_musicman_changes() {',
  `  local word file= q="'"`,
  '  for word in ${words[2,-1]}; do',
  '    word=${(Q)word/#\\~/$HOME}',
  '    [[ $word != -* && -f $word ]] && file=${word:A} && break',
  '  done',
  "  local where=\"kind IN ('set', 'add', 'remove') AND field IS NOT NULL\"",
  "  [[ -n $file ]] && where+=\" AND '${file//$q/$q$q}' LIKE '%/' || song_path\"",
  "  local sql=\"SELECT id || ':' || substr(at, 1, 10) || ' ' || song_path || '  ' || field || ' ' || coalesce(previous, '') || ' -> ' || coalesce(value, '') FROM changes WHERE $where ORDER BY id DESC LIMIT 40\"",
  '  local -a changes=(${(f)"$(_musicman_sql $sql)"})',
  '  (( $#changes )) || return 1',
  '  _describe -V -t changes change changes "$@"',
  '}',
  '',
  '# paths in the library, relative to it (sync --keep-local)',
  '_musicman_library_paths() {',
  `  _files "$@" -W ${quote(baseDirectory || '.')}`,
  '}',
  '',
  '# the countries of the charts, with their names',
  '_musicman_countries() {',
  `  local -a countries=(${_.map(countries, ([code, name]) => quote(`${code}:${name}`)).join(' ')})`,
  '  _describe -t countries country countries "$@"',
  '}',
  '',
  '# names of the Spotify playlists cached by sync (shuffle), with their tracks',
  '_musicman_playlists() {',
  '  local sql="SELECT p.name || char(9) || count(t.playlist_id) || \' tracks\' FROM spotify_playlists p LEFT JOIN spotify_playlist_tracks t ON t.playlist_id = p.id WHERE p.name IS NOT NULL GROUP BY p.id ORDER BY p.name"',
  '  local expl',
  '  local -a names names_desc',
  '  _musicman_split names "$(_musicman_sql $sql)"',
  '  _wanted playlists expl playlist _musicman_quoted names',
  '}',
  '',
  '# labels of what recommend found songs like (recommend play, save, --label), with their songs',
  '_musicman_labels() {',
  '  local sql="SELECT s.label || char(9) || count(r.track_id) || \' songs\' FROM recommend_sources s LEFT JOIN recommendations r ON r.source_id = s.id GROUP BY s.label ORDER BY s.label COLLATE NOCASE"',
  '  local expl',
  '  local -a names names_desc',
  '  _musicman_split names "$(_musicman_sql $sql)"',
  '  _wanted labels expl label _musicman_quoted names',
  '}',
  '',
  '# recommended:LABEL (shuffle): the prefix, then the labels after it',
  '_musicman_recommended() {',
  "  if compset -P 'recommended:'; then",
  '    _musicman_labels "$@"',
  '  else',
  '    compadd "$@" -S \'\' -- recommended:',
  '  fi',
  '}',
  '',
  '# artists of the discography: the folders in the Artists folders of the beets layout, else the album',
  '# artists of the library',
  '_musicman_artists() {',
  `  local -a folders=(${_.map(artistFolders, quote).join(' ')})`,
  '  local -aU names=()',
  '  local folder',
  '  for folder in $folders; do names+=($folder/*(N/:t)); done',
  '  names=(${(oi)names})',
  '  local expl',
  "  local sql=\"SELECT value || char(9) || count(DISTINCT song_id) || ' songs' FROM song_tags WHERE frame_id = 'TPE2' AND value <> '' GROUP BY value ORDER BY value COLLATE NOCASE\"",
  '  local -a library library_desc names_desc=()',
  '  _musicman_split library "$(_musicman_sql $sql)"',
  '  (( $#names )) || names=($library)',
  '  local -A songs=(${library:^library_desc})',
  '  local name',
  '  for name in $names; do names_desc+=("${songs[$name]:-no songs yet}"); done',
  '  _wanted artists expl artist _musicman_quoted names',
  '}',
  '',
  '',
  '# Spotify genres of the library (recommend --genre), in a group named for their field: fzf-tab',
  '# previews them with musicman help sp_genres:GENRE',
  '_musicman_genres() {',
  "  local sql=\"SELECT value || char(9) || count(DISTINCT song_id) || ' songs' FROM song_tags WHERE frame_id = 'TXXX.sp_genres' AND value <> '' GROUP BY value ORDER BY value\"",
  '  local expl',
  '  local -a names names_desc',
  '  _musicman_split names "$(_musicman_sql $sql)"',
  '  _wanted sp_genres expl sp_genres _musicman_quoted names',
  '}',
  '',
  '# names of the smart playlists (the top level keys of smart.yml), with their terms',
  '_musicman_smart() {',
  `  local file=${quote(smartFile || '')} expl`,
  '  [[ -r $file ]] || return 1',
  '  local -a names names_desc',
  `  _musicman_split names "$(awk ${quote(smartAwk)} $file)"`,
  '  (( $#names )) || return 1',
  "  _wanted smart expl 'smart playlist' _musicman_quoted names",
  '}'
];

const argumentsCall = (switchNames, model, rest, switchHelp = {}, switchValues = {}) => {
  const specs = _.flatMap(switchNames, name => {
    const { value } = model.switches[name];
    return switchSpecs(
      {
        ...model.switches[name],
        description: switchHelp[name] || model.switches[name].description,
        ...(switchValues[name] ? { value: { ...value, words: switchValues[name] } } : {})
      },
      model.valueHelp
    );
  });
  return [
    '  _arguments \\',
    ..._.map([...specs.map(quote), ...(rest ? [rest] : [])], (spec, i, all) =>
      i < all.length - 1 ? `    ${spec} \\` : `    ${spec}`
    )
  ].join('\n');
};

const commandFunction = (command, model) => {
  const args = termArgs(command);
  const rest = args.length > 0 ? quote(`*: :_musicman_terms ${args.join(' ')}`) : null;
  return [
    `_musicman_cmd_${command.name}() {`,
    argumentsCall(command.switches, model, rest, command.switchHelp, command.switchValues),
    '}'
  ].join('\n');
};

/**
 * The zsh completion script for the model. It works from $fpath as _musicman (#compdef) and when
 * sourced (compdef). Field names are fixed when the script is generated.
 */
const renderZsh = (model, { version }) => {
  const { program } = model;
  const commandEntries = _.map(
    model.commands,
    ({ name, description }) => `    ${quote(`${name.replace(/:/g, '\\:')}:${description}`)}`
  );
  const fieldWords = _.map(model.fields, quote).join(' ');
  // each field with its summary as compadd -d shows it (name -- summary), aligned like _describe; a field
  // the catalog does not know shows its name alone
  // the filter and assignment rows show their separator (context: and context=), so the two groups
  // do not read as the same row twice
  const summaries = model.fieldSummaries || {};
  const nameWidth = (_.max(_.map(model.fields, 'length')) || 0) + 1;
  const rowsWith = sep =>
    _.map(model.fields, name =>
      quote(
        summaries[name]
          ? `${`${name}${sep}`.padEnd(nameWidth)}  -- ${summaries[name]}`
          : `${name}${sep}`
      )
    ).join(' ');
  const fieldRows = rowsWith('');
  const defaultArgs = model.default.completes.join(' ');
  const firstArgs = model.default.first.join(' ');

  return `${[
    `#compdef ${program} -tilde-`,
    `# zsh completion for ${program} ${version}, generated by ${program} completion zsh. Field names, the`,
    '# library database, and the runs directory are those of the config when it was generated, generate',
    '# it again after changing them. Tag values and playlist names are read from the library database',
    '# with the sqlite3 command at Tab time. It also completes the -tilde- context, so ~field: works',
    '# without quoting; other commands get the standard _tilde completion there.',
    '',
    '# commands with their descriptions',
    '_musicman_commands() {',
    '  local -a commands=(',
    ...commandEntries,
    '  )',
    '  _describe -t commands command commands',
    '}',
    '',
    ...valueFunctions(model.values),
    '',
    '# field names, called with compadd options and filter (field:, also ~field: that excludes) or',
    '# assign (field=); after the : or = the values of the field, one more after each comma, and after',
    '# + or - for an assignment',
    '_musicman_fields() {',
    '  local kind=${@[-1]} sep=: other==',
    `  local -a fields=(${fieldWords})`,
    `  local -a rows=(${rowsWith(':')})`,
    '  if [[ $kind == filter ]]; then',
    "    compset -P '\\\\~' || compset -P '\\~'",
    '  else',
    '    sep== other=:',
    `    rows=(${rowsWith('=')})`,
    '  fi',
    '  local name=${PREFIX%%[:=]*}',
    '  if [[ $PREFIX == $name$sep* ]]; then',
    '    compset -P "[^:=]##$sep"',
    "    compset -P '*,'",
    "    [[ $kind == assign ]] && compset -P '[+-]'",
    '    _musicman_values "${@[1,-2]}" $name',
    '    return',
    '  fi',
    '  [[ $PREFIX == *$other* ]] && return 1',
    '  compadd "${@[1,-2]}" -S $sep -l -d rows -a fields',
    '}',
    '',
    '# field names on their own (values)',
    '_musicman_fieldnames() {',
    `  local -a fields=(${fieldWords})`,
    `  local -a rows=(${fieldRows})`,
    '  compadd "$@" -l -d rows -a fields',
    '}',
    '',
    '# arguments that are not switches, by kind: commands, paths, assignments, filters, word:<word>;',
    '# filters come last since ~ is taken off the prefix for them',
    '_musicman_terms() {',
    '  local -a alts filters',
    '  local kind',
    '  for kind in "$@"; do',
    '    case $kind in',
    "      commands) alts+=('commands:command:_musicman_commands') ;;",
    "      paths) alts+=('files:file:_files') ;;",
    "      assignments) alts+=('assignments:assignment:_musicman_fields assign') ;;",
    "      filters) filters=('filters:filter:_musicman_fields filter') ;;",
    "      runs) alts+=('runs:run id:_musicman_runs') ;;",
    "      playlists) alts+=('playlists:playlist:_musicman_playlists') ;;",
    "      artists) alts+=('artists:artist:_musicman_artists') ;;",
    "      labels) alts+=('labels:label:_musicman_labels') ;;",
    "      backups) alts+=('backups:backup:_musicman_backups') ;;",
    "      countries) alts+=('countries:country:_musicman_countries') ;;",
    "      recommended) alts+=('recommended:recommended songs:_musicman_recommended') ;;",
    "      fieldnames) alts+=('fields:field:_musicman_fieldnames') ;;",
    "      smart) alts+=('smart:smart playlist:_musicman_smart') ;;",
    '      pairs:*) alts+=("settings:setting:_musicman_pairs_${kind#pairs:}") ;;',
    '      words:*) alts+=("words:word:_musicman_words_${kind#words:}") ;;',
    '    esac',
    '  done',
    '  _alternative $alts $filters',
    '}',
    '',
    ..._.flatMap(_.filter(model.commands, 'pairs'), command => [...pairsFunction(command), '']),
    ..._.flatMap(
      _.filter(model.commands, ({ words, pairs }) => words.length > 0 && !pairs),
      command => [...wordsFunction(command), '']
    ),
    ..._.flatMap(model.commands, command => [commandFunction(command, model), '']),
    '# no command word: view, or edit when an argument assigns',
    '_musicman_default() {',
    `  local -a kinds=(${defaultArgs})`,
    `  (( CURRENT == 2 )) && kinds=(${firstArgs} $kinds)`,
    argumentsCall(model.default.switches, model, '"*: :_musicman_terms $kinds"'),
    '}',
    '',
    '_musicman() {',
    '  # ~ starting an unquoted word: fields that exclude for musicman, home directories for the rest',
    '  if [[ $service == -tilde- ]]; then',
    `    if [[ \${words[1]:t} == ${program} ]]; then`,
    '      _musicman_fields filter',
    '    else',
    '      _tilde "$@"',
    '    fi',
    '    return',
    '  fi',
    '  if (( CURRENT > 2 )); then',
    '    case $words[2] in',
    `      ${_.map(model.commands, 'name').join('|')})`,
    '        local cmd=$words[2]',
    '        curcontext="${curcontext%:*:*}:musicman-$cmd:"',
    '        shift words',
    '        (( CURRENT-- ))',
    '        _musicman_cmd_$cmd',
    '        return',
    '        ;;',
    '    esac',
    '  fi',
    '  _musicman_default',
    '}',
    '',
    '# autoloaded from $fpath the first call defines the functions above, sourced it registers them',
    'if [[ $funcstack[1] == _musicman ]]; then',
    '  _musicman "$@"',
    'else',
    `  compdef _musicman ${program} -tilde-`,
    'fi'
  ].join('\n')}\n`;
};

module.exports = { renderZsh };
