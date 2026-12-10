// the smart playlists page: the saved ones, a draft of one to edit, and the songs the draft finds
import { $, api, h, showMessage } from './dom.js';

const previewDelayMs = 300;

const state = {
  playlists: [],
  fields: [],
  orders: [],
  // field to its values in the library, asked for when a row is of that field
  values: {},
  draft: null,
  // the saved playlist the draft is of, null for a new one, and the draft as it was saved
  saved: null,
  original: '',
  preview: null,
  error: null
};

const emptyDraft = () => ({
  name: '',
  rows: [{ field: 'rating', match: 'any', values: ['4.5'] }],
  order: null,
  limit: null,
  spotify: false
});

const isDirty = () => Boolean(state.draft) && JSON.stringify(state.draft) !== state.original;

// the rows that say something: a row just added has no value yet
const sentDraft = () => ({
  ...state.draft,
  rows: state.draft.rows.filter(({ values }) => values.length > 0)
});

const songCount = count => `${count} ${count === 1 ? 'song' : 'songs'}`;

// runs an action of the page; an error is shown
const attempt = async action => {
  try {
    showMessage('');
    await action();
  } catch (err) {
    showMessage(err.message, true);
  }
};

// the songs found

let previewTimer = null;
let previewCount = 0;

const renderSongs = () => {
  const { preview, error } = state;
  if (error) {
    $('songs').replaceChildren(h('p', { className: 'note error' }, error));
    return;
  }
  if (!preview) {
    $('songs').replaceChildren(h('p', { className: 'note' }, 'Add a filter to see its songs.'));
    return;
  }
  const of = preview.found > preview.count ? ` of ${preview.found}` : '';
  $('songs').replaceChildren(
    h('h2', {}, `${songCount(preview.count)}${of}`),
    h(
      'p',
      { className: 'note' },
      `${preview.onSpotify} on Spotify`,
      preview.songs.length < preview.count ? `, the first ${preview.songs.length} listed` : ''
    ),
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h('tr', {}, h('th', {}, 'Rating'), h('th', {}, 'Artist'), h('th', {}, 'Title'))
      ),
      h(
        'tbody',
        {},
        preview.songs.map(({ rating, artist, title, file }) =>
          h(
            'tr',
            { title: file },
            h('td', { className: 'num' }, rating),
            h('td', {}, artist),
            h('td', {}, title)
          )
        )
      )
    )
  );
};

const runPreview = async () => {
  previewCount += 1;
  const mine = previewCount;
  const draft = sentDraft();
  let preview = null;
  let error = null;
  if (draft.rows.length > 0) {
    try {
      preview = await api('/api/smart/preview', { draft });
    } catch (err) {
      error = err.message;
    }
  }
  // a later change has its own answer coming
  if (mine === previewCount) {
    Object.assign(state, { preview, error });
    renderSongs();
  }
};

const schedulePreview = () => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, previewDelayMs);
};

// the editor

const ratingSteps = ['5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1'];
const ratingOptions = [
  ...ratingSteps.map(step => [step, `${step} and up`]),
  ...ratingSteps.map(step => [`${step}-${step}`, `exactly ${step}`]),
  ['', 'unrated']
];

const matchOptions = field => {
  if (field.name === 'rating') {
    return [
      ['any', 'is'],
      ['none', 'is not']
    ];
  }
  return [
    ['any', 'is any of'],
    ...(field.multi ? [['all', 'has all of']] : []),
    ['none', 'is none of']
  ];
};

const fieldLabel = name => (name === 'text' ? 'words' : name);

const select = ({ label, value, options, onchange }) =>
  h(
    'select',
    { 'aria-label': label, onchange: event => onchange(event.target.value) },
    options.map(([name, text]) => h('option', { value: name, selected: name === value }, text))
  );

const loadValues = async field => {
  if (!state.values[field]) {
    state.values[field] = [];
    const { values } = await api(`/api/smart/values/${field}`);
    state.values[field] = values;
    const list = $(`values-${field}`);
    if (list) {
      list.replaceChildren(...valueOptions(field));
    }
  }
};

const valueOptions = field =>
  (state.values[field] || []).map(({ value, count }) =>
    h('option', { value, label: songCount(count) })
  );

// a change of the draft; typed keeps the editor as it is (its inputs have the focus)
const change = (changes, { typed = false } = {}) => {
  state.draft = { ...state.draft, ...changes };
  if (typed) {
    renderButtons();
  } else {
    renderEditor();
  }
  schedulePreview();
};

const changeRow = (index, changes, options) =>
  change(
    { rows: state.draft.rows.map((row, i) => (i === index ? { ...row, ...changes } : row)) },
    options
  );

const focusRow = index => {
  const input = $('editor').querySelector(`[data-row="${index}"] .value`);
  if (input) {
    input.focus();
  }
};

const ratingValue = (row, index) => {
  const value = row.values.length ? row.values[0] : null;
  const known = ratingOptions.some(([name]) => name === value);
  return select({
    label: 'Rating',
    value,
    options: [
      ...(value === null ? [[null, 'choose']] : []),
      ...ratingOptions,
      ...(value === null || known ? [] : [[value, value.replace('-', ' to ')]])
    ],
    onchange: picked => changeRow(index, { values: [picked] })
  });
};

const textValue = (row, index) =>
  h('input', {
    className: 'value',
    type: 'text',
    value: row.values.join(' '),
    placeholder: 'in the artist or title',
    'aria-label': 'Words in the artist or title',
    oninput: event =>
      changeRow(index, { values: event.target.value.split(/\s+/).filter(Boolean) }, { typed: true })
  });

const chipValues = (row, index) => {
  const add = input => {
    const value = input.value.trim();
    const has = row.values.some(other => other.toLowerCase() === value.toLowerCase());
    if (value && !has) {
      changeRow(index, { values: [...row.values, value] });
      focusRow(index);
    } else {
      input.value = '';
    }
  };
  // what is typed counts once it is a value of the library, or with Enter or leaving the input
  const isListed = value => (state.values[row.field] || []).some(listed => listed.value === value);
  return [
    row.values.map(value =>
      h(
        'button',
        {
          type: 'button',
          className: 'chip',
          'aria-label': `Remove ${value || 'nothing'}`,
          onclick: () => {
            changeRow(index, { values: row.values.filter(other => other !== value) });
            focusRow(index);
          }
        },
        `${value || '(nothing)'} ×`
      )
    ),
    h('input', {
      className: 'value',
      type: 'text',
      list: `values-${row.field}`,
      placeholder: 'add a value',
      'aria-label': `Value of ${row.field}`,
      oninput: event => {
        // picked from the list rather than typed
        if (!event.inputType || event.inputType === 'insertReplacementText') {
          if (isListed(event.target.value)) {
            add(event.target);
          }
        }
      },
      onkeydown: event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          add(event.target);
        }
      },
      onchange: event => add(event.target)
    }),
    h('datalist', { id: `values-${row.field}` }, valueOptions(row.field))
  ];
};

const rowView = (row, index) => {
  const field = state.fields.find(({ name }) => name === row.field) || {
    name: row.field,
    multi: false
  };
  const plain = ['rating', 'text'].includes(row.field);
  if (!plain) {
    attempt(() => loadValues(row.field));
  }
  return h(
    'li',
    { 'data-row': index },
    select({
      label: 'Field',
      value: row.field,
      options: state.fields.map(({ name }) => [name, fieldLabel(name)]),
      onchange: name => {
        changeRow(index, { field: name, match: name === 'text' ? 'all' : 'any', values: [] });
        focusRow(index);
      }
    }),
    row.field === 'text'
      ? null
      : select({
          label: 'Match',
          value: row.match,
          options: matchOptions(field),
          onchange: match => changeRow(index, { match })
        }),
    h(
      'span',
      { className: 'values' },
      row.field === 'rating' ? ratingValue(row, index) : null,
      row.field === 'text' ? textValue(row, index) : null,
      plain ? null : chipValues(row, index)
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'remove',
        'aria-label': `Remove the filter on ${fieldLabel(row.field)}`,
        onclick: () => change({ rows: state.draft.rows.filter((other, i) => i !== index) })
      },
      '×'
    )
  );
};

const addRow = () => {
  const used = state.draft.rows.map(({ field }) => field);
  const free = state.fields.find(({ name }) => !used.includes(name)) || state.fields[0];
  change({ rows: [...state.draft.rows, { field: free.name, match: 'any', values: [] }] });
  focusRow(state.draft.rows.length - 1);
};

const load = async name => {
  Object.assign(state, await api('/api/smart'));
  if (name) {
    edit(state.playlists.find(playlist => playlist.name === name));
  }
  renderPlaylists();
};

const save = () =>
  attempt(async () => {
    const { name } = await api('/api/smart/save', { draft: sentDraft(), previous: state.saved });
    await load(name);
    showMessage(`Saved ${name}`);
  });

const play = shuffle =>
  attempt(async () => {
    await api('/api/smart/play', { draft: sentDraft(), shuffle });
    showMessage(`Playing ${state.draft.name || 'the songs'}`);
  });

const push = () =>
  attempt(async () => {
    showMessage('Updating the playlist on Spotify…');
    const name = state.saved;
    const { action, songs } = await api('/api/smart/push', { name });
    await load(name);
    showMessage(
      action === 'empty'
        ? `None of the songs of ${name} is on Spotify, its playlist is left as it is`
        : `${name} has ${songCount(songs)} on Spotify`
    );
  });

const remove = () => {
  const name = state.saved;
  if (!window.confirm(`Remove the smart playlist ${name}?`)) {
    return;
  }
  attempt(async () => {
    await api('/api/smart/remove', { name });
    edit(null);
    await load();
    showMessage(`Removed ${name}`);
  });
};

const renderButtons = () => {
  const saved = state.saved && state.playlists.find(({ name }) => name === state.saved);
  const empty = sentDraft().rows.length === 0;
  const button = (label, onclick, attrs = {}) =>
    h('button', { type: 'button', onclick, ...attrs }, label);
  $('editor-actions').replaceChildren(
    button('Save', save, {
      className: 'accept',
      disabled: empty || !state.draft.name || !isDirty()
    }),
    button('Play', () => play(false), { disabled: empty }),
    button('Shuffle', () => play(true), { disabled: empty }),
    ...(saved && saved.spotify
      ? [
          button('Update on Spotify', push, { disabled: isDirty() }),
          ...(saved.url
            ? [h('a', { href: saved.url, target: '_blank', rel: 'noreferrer' }, 'Open on Spotify')]
            : [])
        ]
      : []),
    ...(saved ? [button('Remove', remove, { className: 'reject' })] : [])
  );
};

const renderEditor = () => {
  const { draft } = state;
  const order = draft.order || '';
  const orderName = order.replace(/^-/, '');
  const labelled = (label, input) => h('label', {}, h('span', {}, label), input);
  $('editor').replaceChildren(
    labelled(
      'Name',
      h('input', {
        id: 'name',
        type: 'text',
        value: draft.name,
        placeholder: 'letters, digits, _ . -',
        oninput: event => change({ name: event.target.value.trim() }, { typed: true })
      })
    ),
    h('h2', {}, 'Songs that match all of'),
    h('ul', { className: 'rows' }, draft.rows.map(rowView)),
    h('button', { type: 'button', id: 'add-row', onclick: addRow }, 'Add a filter'),
    h(
      'div',
      { className: 'settings' },
      labelled(
        'Order',
        select({
          label: 'Order',
          value: orderName,
          options: [['', 'none'], ...state.orders.map(name => [name, name])],
          onchange: name => change({ order: name || null })
        })
      ),
      labelled(
        'Reversed',
        h('input', {
          type: 'checkbox',
          checked: order.startsWith('-'),
          disabled: !orderName || orderName === 'random',
          onchange: event => change({ order: `${event.target.checked ? '-' : ''}${orderName}` })
        })
      ),
      labelled(
        'Most songs',
        h('input', {
          type: 'number',
          min: '1',
          value: draft.limit,
          placeholder: 'all',
          oninput: event => change({ limit: Number(event.target.value) || null }, { typed: true })
        })
      ),
      labelled(
        'Keep on Spotify',
        h('input', {
          type: 'checkbox',
          checked: draft.spotify,
          onchange: event => change({ spotify: event.target.checked })
        })
      )
    ),
    h('div', { className: 'actions', id: 'editor-actions' })
  );
  renderButtons();
};

const edit = playlist => {
  const { name, rows, order, limit, spotify } = playlist || emptyDraft();
  state.draft = { name, rows, order, limit, spotify };
  state.saved = playlist ? name : null;
  state.original = JSON.stringify(state.draft);
  renderEditor();
  clearTimeout(previewTimer);
  runPreview();
};

const open = playlist => {
  if (isDirty() && !window.confirm('Leave the changes unsaved?')) {
    return;
  }
  showMessage('');
  edit(playlist);
  renderPlaylists();
};

const renderPlaylists = () => {
  $('playlists').replaceChildren(
    h('button', { type: 'button', id: 'new', onclick: () => open(null) }, 'New smart playlist'),
    h(
      'ul',
      {},
      state.playlists.map(playlist =>
        h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              'aria-current': playlist.name === state.saved ? 'true' : null,
              onclick: () => open(playlist)
            },
            h('strong', {}, playlist.name),
            h('span', { className: 'dim' }, ` ${playlist.songs}`),
            h('br'),
            h('span', { className: 'dim' }, playlist.text)
          )
        )
      )
    )
  );
};

window.addEventListener('beforeunload', event => {
  if (isDirty()) {
    event.preventDefault();
  }
});

export const ready = attempt(async () => {
  await load();
  open(state.playlists[0] || null);
});
