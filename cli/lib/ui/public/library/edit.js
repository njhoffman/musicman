import { html, useEffect, useState } from '../vendor/htm-preact.js';
import { api } from '../dom.js';
import { plural } from './format.js';
import { PlayButtons } from './player.js';

// songs of a preview that are listed
const listedSongs = 200;

const label = name => name.replace(/_/g, ' ');

/** A button per half step, as the rating bar fills; onRate(rating) as the server takes it. */
export const RatingButtons = ({ value, max = 5, none = 'Unrated', disabled, onRate }) =>
  html`<div class="rate" role="group" aria-label="Rating">
    ${Array.from({ length: max * 2 }, (_, i) => (i + 1) / 2).map(step => {
      const filled = value !== null && value !== undefined && step <= value;
      return html`<button
        type="button"
        key=${step}
        class=${filled ? 'filled' : ''}
        title=${step.toFixed(1)}
        aria-label=${`Rate ${step.toFixed(1)}`}
        aria-pressed=${Number(value) === step && value !== null}
        disabled=${disabled}
        onClick=${() => onRate(step.toFixed(1))}
      ></button>`;
    })}
    <output>${value === null || value === undefined ? none : Number(value).toFixed(1)}</output>
  </div>`;

// a text field that gives a value with Enter or its button, and is empty again
export const ValueInput = ({ field, action, disabled, onValue }) => {
  const [text, setText] = useState('');
  const list = `values-${field.name}-${action.toLowerCase()}`;
  return html`<form
    class="value"
    onSubmit=${event => {
      event.preventDefault();
      if (text.trim()) {
        onValue(text.trim());
        setText('');
      }
    }}
  >
    <input
      name=${list}
      list=${list}
      value=${text}
      onInput=${event => setText(event.target.value)}
      aria-label=${`${action} ${label(field.name)}`}
      autocomplete="off"
      disabled=${disabled}
    />
    <datalist id=${list}>
      ${field.values.map(value => html`<option key=${value} value=${value}></option>`)}
    </datalist>
    <button type="submit" class="action" disabled=${disabled || !text.trim()}>${action}</button>
  </form>`;
};

// the values of a field with several, each to take out, and one to add
export const Tags = ({ field, value, disabled, onChange }) =>
  html`<section class="tag-field" aria-label=${label(field.name)}>
    <h3>${label(field.name)}</h3>
    ${
      value.length > 0 &&
      html`<ul class="chips">
        ${value.map(
          item =>
            html`<li key=${item}>
              ${item}
              <button
                type="button"
                aria-label=${`Remove ${item}`}
                title="Remove"
                disabled=${disabled}
                onClick=${() => onChange({ remove: [item] })}
              >
                ×
              </button>
            </li>`
        )}
      </ul>`
    }
    <${ValueInput}
      field=${field}
      action="Add"
      disabled=${disabled}
      onValue=${item => onChange({ add: [item] })}
    />
  </section>`;

/** The fields of one value as a form; onSave gets those that changed. */
export const FieldsForm = ({ fields, values, disabled, onSave, onCancel }) => {
  const [texts, setTexts] = useState({});
  const changes = Object.fromEntries(
    Object.entries(texts).filter(([name, text]) => text.trim() !== (values[name] || ''))
  );
  return html`<form
    class="fields-form"
    onSubmit=${event => {
      event.preventDefault();
      onSave(changes);
    }}
  >
    ${fields.map(
      ({ name, values: known }) =>
        html`<label key=${name}>
          <span>${label(name)}</span>
          <input
            name=${name}
            list=${known.length ? `known-${name}` : null}
            value=${name in texts ? texts[name] : values[name] || ''}
            onInput=${event => setTexts({ ...texts, [name]: event.target.value })}
            autocomplete="off"
          />
          ${
            known.length > 0 &&
            html`<datalist id=${`known-${name}`}>
              ${known.map(value => html`<option key=${value} value=${value}></option>`)}
            </datalist>`
          }
        </label>`
    )}
    <p class="buttons">
      <button
        type="submit"
        class="action main"
        disabled=${disabled || Object.keys(changes).length === 0}
      >
        Save
      </button>
      <button type="button" class="action" onClick=${onCancel}>Cancel</button>
    </p>
  </form>`;
};

const Preview = ({ preview }) =>
  html`<section class="preview" aria-label="Preview">
    <h3>${plural(preview.songs.length, 'song')} will change</h3>
    ${
      preview.unchanged > 0 &&
      html`<p class="dim">${plural(preview.unchanged, 'song')} already as asked.</p>`
    }
    ${
      preview.missing.length > 0 &&
      html`<p class="error">${plural(preview.missing.length, 'song')} without a file.</p>`
    }
    ${
      preview.later &&
      html`<p class="dim">Spotify gets a change of this many songs with the next sync.</p>`
    }
    <ol>
      ${preview.songs.slice(0, listedSongs).map(
        song =>
          html`<li key=${song.id}>
            <strong>${song.title}</strong> <span class="dim">${song.artist}</span>
            ${song.changes.map(
              change =>
                html`<div key=${change.field}>
                  <span class="dim">${label(change.field)}</span>${' '}
                  <del>${change.before || 'none'}</del>${' '}
                  <ins>${change.after || 'none'}</ins>
                </div>`
            )}
          </li>`
      )}
    </ol>
    ${
      preview.songs.length > listedSongs &&
      html`<p class="dim">And ${preview.songs.length - listedSongs} more.</p>`
    }
  </section>`;

/**
 * The panel for the songs picked: changes are gathered, shown as before and after, and only then written.
 * edits is useEdits'; ids the songs picked.
 */
export const PickedPanel = ({ ids, edits, player, onClear }) => {
  const [changes, setChanges] = useState({});
  const [field, setField] = useState('');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(false);
  const { fields, ratingMax, saving } = edits;
  const several = fields.filter(({ multi }) => multi);
  const single = fields.filter(({ multi }) => !multi);

  // what was previewed is no longer what would be written
  useEffect(() => {
    setPreview(null);
    setError(null);
  }, [changes, ids]);

  const without = name =>
    Object.fromEntries(Object.entries(changes).filter(([key]) => key !== name));
  const toggle = (name, kind, value) => {
    const other = kind === 'add' ? 'remove' : 'add';
    const before = { add: [], remove: [], ...changes[name] };
    const same = item => item.toLowerCase() === value.toLowerCase();
    const next = {
      [kind]: [...before[kind].filter(item => !same(item)), value],
      [other]: before[other].filter(item => !same(item))
    };
    setChanges({ ...changes, [name]: next });
  };
  const drop = (name, kind, value) => {
    const next = { ...changes[name], [kind]: changes[name][kind].filter(item => item !== value) };
    setChanges(next.add.length + next.remove.length ? { ...changes, [name]: next } : without(name));
  };
  const ask = async () => {
    setAsking(true);
    setError(null);
    const asked = changes;
    try {
      const answer = await api('/api/library/preview', { ids, changes: asked });
      setPreview({ ...answer, changes: asked, ids });
    } catch (err) {
      setError(err.message);
    }
    setAsking(false);
  };
  const write = async () => {
    if (await edits.save(ids, changes)) {
      setChanges({});
    }
  };
  const shown = preview && preview.changes === changes && preview.ids === ids ? preview : null;

  return html`<aside class="panel picked" aria-label="Edit the picked songs">
    <button type="button" class="close" onClick=${onClear}>Clear</button>
    <h2>${plural(ids.length, 'song')} picked</h2>
    <${PlayButtons} ids=${ids} label="picked songs" player=${player} />
    <section class="tag-field">
      <h3>Rating</h3>
      <${RatingButtons}
        value=${changes.rating ? Number(changes.rating) : null}
        max=${ratingMax}
        none="No change"
        disabled=${saving}
        onRate=${rating =>
          setChanges(changes.rating === rating ? without('rating') : { ...changes, rating })}
      />
    </section>
    ${several.map(
      item =>
        html`<section key=${item.name} class="tag-field" aria-label=${label(item.name)}>
          <h3>${label(item.name)}</h3>
          ${
            changes[item.name] &&
            html`<ul class="chips">
              ${['add', 'remove'].flatMap(kind =>
                changes[item.name][kind].map(
                  value =>
                    html`<li key=${kind + value} class=${kind}>
                      ${kind === 'add' ? 'Add' : 'Remove'} ${value}
                      <button
                        type="button"
                        aria-label=${`Do not ${kind} ${value}`}
                        onClick=${() => drop(item.name, kind, value)}
                      >
                        ×
                      </button>
                    </li>`
                )
              )}
            </ul>`
          }
          ${['Add', 'Remove'].map(
            action =>
              html`<${ValueInput}
                key=${action}
                field=${item}
                action=${action}
                disabled=${saving}
                onValue=${value => toggle(item.name, action.toLowerCase(), value)}
              />`
          )}
        </section>`
    )}
    <section class="tag-field" aria-label="Other fields">
      <h3>Other fields</h3>
      ${
        single.some(({ name }) => name in changes) &&
        html`<ul class="chips">
          ${single
            .filter(({ name }) => name in changes)
            .map(
              ({ name }) =>
                html`<li key=${name}>
                  ${label(name)}: ${changes[name] || 'none'}
                  <button
                    type="button"
                    aria-label=${`Do not change ${label(name)}`}
                    onClick=${() => setChanges(without(name))}
                  >
                    ×
                  </button>
                </li>`
            )}
        </ul>`
      }
      <form
        class="value"
        onSubmit=${event => {
          event.preventDefault();
          setChanges({ ...changes, [field]: text.trim() });
          setText('');
          setField('');
        }}
      >
        <select
          name="field"
          value=${field}
          aria-label="Field to set"
          disabled=${saving}
          onChange=${event => setField(event.target.value)}
        >
          <option value="">Field</option>
          ${single.map(
            ({ name }) =>
              html`<option key=${name} value=${name} selected=${name === field}>
                ${label(name)}
              </option>`
          )}
        </select>
        <input
          name="field-value"
          list="field-values"
          value=${text}
          placeholder="Value"
          title="Leave it empty to clear the field"
          aria-label="New value"
          autocomplete="off"
          disabled=${saving || !field}
          onInput=${event => setText(event.target.value)}
        />
        <datalist id="field-values">
          ${(single.find(({ name }) => name === field) || { values: [] }).values.map(
            value => html`<option key=${value} value=${value}></option>`
          )}
        </datalist>
        <button type="submit" class="action" disabled=${saving || !field}>Set</button>
      </form>
    </section>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <p class="buttons">
      ${
        shown && shown.songs.length > 0
          ? html`<button type="button" class="action main" disabled=${saving} onClick=${write}>
              ${saving ? 'Changing...' : `Change ${plural(shown.songs.length, 'song')}`}
            </button>`
          : html`<button
              type="button"
              class="action main"
              disabled=${asking || saving || Object.keys(changes).length === 0}
              onClick=${ask}
            >
              ${asking ? 'Comparing...' : 'Preview'}
            </button>`
      }
    </p>
    ${shown && html`<${Preview} preview=${shown} />`}
  </aside>`;
};

// what an edit did on Spotify, in a few words; null when nothing
const spotifyText = spotify => {
  if (!spotify) {
    return null;
  }
  const { changes, later, error } = spotify;
  const names = action => [
    ...new Set(changes.filter(change => change.action === action).map(({ name }) => name))
  ];
  const listed = list => (list.length > 3 ? plural(list.length, 'playlist') : list.join(', '));
  const [added, removed, skipped] = ['add', 'remove', 'skip'].map(names);
  return (
    [
      added.length > 0 && `Added to ${listed(added)} on Spotify`,
      removed.length > 0 && `Removed from ${listed(removed)} on Spotify`,
      skipped.length > 0 &&
        `Not added to ${listed(skipped)}: copies of it belong in different playlists there`,
      later && 'Spotify gets this with the next sync',
      error && `Spotify does not have all of it until the next sync: ${error}`
    ]
      .filter(Boolean)
      .join('. ') || null
  );
};

// what an edit did, in a line
const savedText = ({ changed, failed, sorted, spotify }) => {
  const moved = sorted.filter(({ status }) => status === 'sorted').length;
  const stuck = sorted.filter(({ status }) => status !== 'sorted');
  return [
    changed > 0 ? `${plural(changed, 'song')} changed` : failed.length === 0 && 'Nothing to change',
    moved > 0 && `${moved} filed by beets`,
    spotifyText(spotify),
    stuck.length > 0 && `${stuck.length} not filed: ${stuck[0].error}`,
    failed.length > 0 && `${failed.length} failed: ${failed[0].title}, ${failed[0].error}`
  ]
    .filter(Boolean)
    .join('. ');
};

/**
 * Editing for every page: the fields, and save, putBack and undo, which say what they did in message and
 * call refresh. save and the others resolve to whether the server did it.
 */
export const useEdits = ({ version, refresh }) => {
  const [known, setKnown] = useState({ fields: [], ratingMax: 5 });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    api('/api/library/fields').then(setKnown, () => {});
  }, [version]);

  const act = async (work, describe) => {
    setSaving(true);
    let done = true;
    try {
      setMessage(describe(await work()));
    } catch (err) {
      setMessage({ text: err.message, error: true });
      done = false;
    }
    await refresh();
    setSaving(false);
    return done;
  };
  const saved = result => ({
    text: savedText(result),
    runId: result.runId,
    error:
      result.failed.length > 0 ||
      Boolean(result.spotify && result.spotify.error) ||
      result.sorted.some(({ status }) => status !== 'sorted')
  });

  return {
    ...known,
    saving,
    message,
    act,
    tell: setMessage,
    dismiss: () => setMessage(null),
    save: (ids, changes) => act(() => api('/api/library/edit', { ids, changes }), saved),
    putBack: (id, change) =>
      act(() => api(`/api/library/songs/${id}/history/${change}/put-back`, {}), saved),
    undo: runId =>
      act(
        () => api(`/api/history/${encodeURIComponent(runId)}/undo`, {}),
        ({ complete, files, spotify }) => ({
          text: complete
            ? `Undone${files ? `, ${plural(files, 'song')} as before` : ''}${spotify ? `, ${plural(spotify, 'change')} taken back on Spotify` : ''}`
            : `Undone in part, ${plural(files, 'song')} as before: what changed since, or is gone, was left`
        })
      )
  };
};

export const Message = ({ edits }) => {
  const { message, saving, undo, dismiss } = edits;
  return html`<div class="message" role="status">
    ${
      message &&
      html`<p class=${message.error ? 'error' : ''}>
        <span>${message.text}</span>
        ${
          message.runId &&
          html`<button
            type="button"
            class="action"
            disabled=${saving}
            onClick=${() => undo(message.runId)}
          >
            Undo
          </button>`
        }
        <button type="button" class="action" onClick=${dismiss}>Dismiss</button>
      </p>`
    }
  </div>`;
};
