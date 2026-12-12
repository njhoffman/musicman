const _ = require('lodash');

const { describeRow, ratingField, ratingText, textField } = require('./terms.js');

/**
 * Building a smart playlist step by step, in rofi (rofiUi.js) or fzf (fzfUi.js). ui asks the questions:
 *   choose({ title, hint, options: [{ label, disabled }], selected, preview }): the index chosen, or null
 *   pick({ title, options: [{ label, picked }] }): the indexes of all the picked ones, or null
 *   ask({ title, value }): a line of text, or null
 *   tell(text): says what happened
 * service does the work (service.js).
 */

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// choose for options that carry what to do ({ label, run }); resolves to what it returns, null for none
const act = async (ui, menu) => {
  const index = await ui.choose(menu);
  return _.isNil(index) ? null : menu.options[index].run();
};

const ratingSteps = ['5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1'];
const ratingChoices = [...ratingSteps, ..._.map(ratingSteps, step => `${step}-${step}`), ''];

// the values of a row, asked for; null when that is called off
const askValues = async ({ ui, service, row }) => {
  if (row.field === ratingField) {
    const index = await ui.choose({
      title: 'rating',
      options: _.map(ratingChoices, value => ({ label: ratingText(value) })),
      selected: Math.max(0, ratingChoices.indexOf(row.values[0]))
    });
    return _.isNil(index) ? null : [ratingChoices[index]];
  }
  if (row.field === textField) {
    const text = await ui.ask({
      title: 'words in the artist or title',
      value: row.values.join(' ')
    });
    return _.isNil(text) ? null : _.compact(text.split(/\s+/));
  }
  const listed = _.filter(service.values(row.field), ({ value }) => !value.includes('|'));
  const isPicked = value => _.some(row.values, other => _.toLower(other) === _.toLower(value));
  // the values it has come first, also one no song has any more
  const gone = _.reject(
    row.values,
    value => value === '' || _.some(listed, other => _.toLower(other.value) === _.toLower(value))
  );
  const options = [
    ..._.map(gone, value => ({ value, label: `${value}  (0)`, picked: true })),
    ..._.sortBy(
      _.map(listed, ({ value, count }) => ({
        value,
        label: `${value}  (${count})`,
        picked: isPicked(value)
      })),
      ({ picked }) => (picked ? 0 : 1)
    ),
    { value: '', label: '(nothing)', picked: row.values.includes('') }
  ];
  const picked = await ui.pick({ title: row.field, options });
  return picked ? _.map(picked, index => options[index].value) : null;
};

const matchLabels = { any: 'any of these', all: 'all of these', none: 'none of these' };

// edits one row: resolves to the row, or null to take it out
const editRow = async ({ ui, service, row: given }) => {
  let row = given;
  const matches = _.find(service.fields(), { name: row.field }).multi
    ? ['any', 'all', 'none']
    : ['any', 'none'];
  for (;;) {
    const options = [
      { label: 'values', run: () => 'values' },
      ...(row.field === textField
        ? []
        : [{ label: `match: ${matchLabels[row.match]}`, run: () => 'match' }]),
      { label: 'remove this filter', run: () => 'remove' }
    ];
    const step = await act(ui, { title: describeRow(row), options });
    if (step === null) {
      return row;
    }
    if (step === 'remove') {
      return null;
    }
    if (step === 'match') {
      row = { ...row, match: matches[(matches.indexOf(row.match) + 1) % matches.length] };
    } else {
      const values = await askValues({ ui, service, row });
      if (values && values.length === 0) {
        return null;
      }
      row = values ? { ...row, values } : row;
    }
  }
};

// a new row, of a field the draft has none of yet (or only the other way around); null when called off
const addRow = async ({ ui, service, rows }) => {
  const fields = _.reject(
    service.fields(),
    ({ name }) => _.filter(rows, { field: name }).length >= (name === textField ? 1 : 2)
  );
  const index = await ui.choose({
    title: 'filter on',
    options: _.map(fields, ({ name }) => ({
      label: name === textField ? 'words in the artist or title' : name
    }))
  });
  if (_.isNil(index)) {
    return null;
  }
  const field = fields[index].name;
  // a field can be there once for what to find and once for what to leave out
  const found = _.some(rows, row => row.field === field && row.match !== 'none');
  const row = {
    field,
    match: field === textField ? 'all' : found ? 'none' : 'any',
    values: []
  };
  const values = await askValues({ ui, service, row });
  return values && values.length ? { ...row, values } : null;
};

const songLabel = ({ artist, title, rating }) =>
  `${rating ? `${rating}  ` : '     '}${_.compact([artist, title]).join(' - ')}`;

const askOrder = async ({ ui, service, draft }) => {
  const orders = [
    '',
    ..._.flatMap(service.orders, name =>
      ['random', 'arc'].includes(name) ? [name] : [name, `-${name}`]
    )
  ];
  const index = await ui.choose({
    title: 'order',
    options: _.map(orders, name => ({
      label: name.startsWith('-') ? `${name.slice(1)}, turned around` : name || 'none'
    })),
    selected: Math.max(0, orders.indexOf(draft.order || ''))
  });
  return _.isNil(index) ? draft : { ...draft, order: orders[index] || null };
};

const askLimit = async ({ ui, draft }) => {
  const text = await ui.ask({ title: 'most songs (empty for all)', value: `${draft.limit || ''}` });
  if (_.isNil(text)) {
    return draft;
  }
  const limit = _.trim(text);
  if (limit && !/^[1-9]\d*$/.test(limit)) {
    await ui.tell(`'${limit}' is not a count of songs`);
    return draft;
  }
  return { ...draft, limit: limit ? Number(limit) : null };
};

/**
 * Builds a smart playlist: a new one, or the one named name. Resolves to the name it is saved under, or
 * null when it is left unsaved.
 */
const buildSmart = async ({ ui, service, name = null }) => {
  const start = name
    ? service.get(name)
    : { name: '', rows: [], order: null, limit: null, spotify: false };
  let draft = start;
  let previous = name;
  let selected = 0;
  // the songs of the draft, asked for again only when it changes
  let shown = { draft: null, preview: null };

  const save = async () => {
    const asked = await ui.ask({ title: 'name', value: draft.name });
    if (_.isNil(asked)) {
      return draft;
    }
    const named = { ...draft, name: _.trim(asked) };
    const { text } = await service.save(named, previous);
    previous = named.name;
    await ui.tell(`Saved ${named.name}: ${text}`);
    return { saved: named.name };
  };

  for (;;) {
    if (shown.draft !== draft) {
      try {
        shown = { draft, preview: draft.rows.length ? await service.preview(draft) : null };
      } catch (err) {
        // a change that cannot be searched for is not made; a draft that starts that way can be edited
        await ui.tell(err.message);
        draft = shown.draft || draft;
        shown = shown.draft ? shown : { draft, preview: null };
      }
    }
    const { preview } = shown;
    const current = draft;
    const songs = preview
      ? `${plural(preview.count, 'song')}${preview.found > preview.count ? ` of ${preview.found}` : ''}, ${preview.onSpotify} on Spotify`
      : 'no filter yet';
    const options = [
      ..._.map(current.rows, (row, i) => ({
        label: describeRow(row),
        run: async () => {
          const edited = await editRow({ ui, service, row });
          return {
            ...current,
            rows: _.compact(_.map(current.rows, (other, j) => (i === j ? edited : other)))
          };
        }
      })),
      {
        label: '+ add a filter',
        run: async () => {
          const row = await addRow({ ui, service, rows: current.rows });
          return row ? { ...current, rows: [...current.rows, row] } : current;
        }
      },
      {
        label: `order: ${current.order || 'none'}`,
        run: () => askOrder({ ui, service, draft: current })
      },
      { label: `limit: ${current.limit || 'all'}`, run: () => askLimit({ ui, draft: current }) },
      {
        label: `keep on Spotify: ${current.spotify ? 'yes' : 'no'}`,
        run: () => ({ ...current, spotify: !current.spotify })
      },
      {
        label: 'list the songs',
        disabled: !preview || preview.count === 0,
        run: async () => {
          await ui.choose({
            title: songs,
            options: _.map(preview.songs, song => ({ label: songLabel(song) }))
          });
          return current;
        }
      },
      {
        label: 'play',
        disabled: !preview || preview.count === 0,
        run: async () => {
          await service.play(current);
          return current;
        }
      },
      { label: 'save', disabled: !preview, run: save }
    ];
    const index = await ui.choose({
      title: current.name || 'new smart playlist',
      hint: songs,
      options,
      selected,
      preview: preview ? _.map(preview.songs, songLabel).join('\n') : songs
    });
    if (_.isNil(index)) {
      if (
        _.isEqual(current, start) ||
        (await ui.choose({
          title: 'leave without saving?',
          options: [{ label: 'go on editing' }, { label: 'leave without saving' }]
        })) === 1
      ) {
        return null;
      }
      continue;
    }
    if (options[index].disabled) {
      continue;
    }
    const rows = current.rows.length;
    try {
      const result = await options[index].run();
      if (result.saved) {
        return result.saved;
      }
      draft = result;
      // a row added leaves the highlight on adding another
      selected = index + (index === rows ? draft.rows.length - rows : 0);
    } catch (err) {
      await ui.tell(err.message);
    }
  }
};

/**
 * Lists the smart playlists to play, edit, remove or make. Resolves once one plays, or none is
 * chosen.
 */
const browseSmart = async ({ ui, service }) => {
  for (;;) {
    const presets = await service.list({ counts: false });
    const index = await ui.choose({
      title: 'smart playlists',
      options: [
        ..._.map(presets, ({ name, text }) => ({ label: `${name}   ${text}` })),
        { label: '+ new smart playlist' }
      ]
    });
    if (_.isNil(index)) {
      return;
    }
    const preset = presets[index];
    if (!preset) {
      await buildSmart({ ui, service });
      continue;
    }
    const done = await act(ui, {
      title: preset.name,
      hint: preset.text,
      options: [
        { label: 'play', run: () => service.play(preset).then(() => true) },
        {
          label: 'play in random order',
          run: () => service.play(preset, { shuffle: true }).then(() => true)
        },
        {
          label: 'edit',
          run: () => buildSmart({ ui, service, name: preset.name }).then(() => false)
        },
        ...(preset.spotify
          ? [
              {
                label: 'update on Spotify',
                run: async () => {
                  const [result] = await service.push(preset.name);
                  await ui.tell(result.error || `${preset.name} is up to date on Spotify`);
                  return false;
                }
              }
            ]
          : []),
        {
          label: 'remove',
          run: async () => {
            const sure = await ui.choose({
              title: `remove ${preset.name}?`,
              options: [{ label: 'keep it' }, { label: 'remove it' }]
            });
            if (sure === 1) {
              await service.remove(preset.name);
            }
            return false;
          }
        }
      ]
    }).catch(async err => {
      await ui.tell(err.message);
      return false;
    });
    if (done) {
      return;
    }
  }
};

module.exports = { browseSmart, buildSmart };
