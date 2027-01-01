import { html, useState } from '../vendor/htm-preact.js';
import { plural } from './format.js';
import { Note, pending, useApi } from './parts.js';

const when = at =>
  new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

// what a run was started as; the page's own say it in words already
const nameOf = ({ command, args }) => {
  const own = ['ui', 'ui-edit'].includes(command);
  return (own || args[0] === command ? args : [command, ...args]).join(' ');
};

const countsOf = ({ files, matches, moves, spotify }) =>
  [
    files > 0 && plural(files, 'song'),
    matches > 0 && `${matches} Spotify ${matches === 1 ? 'match' : 'matches'}`,
    moves > 0 && plural(moves, 'moved file'),
    spotify > 0 && plural(spotify, 'playlist change')
  ]
    .filter(Boolean)
    .join(', ');

const RunChanges = ({ id, version }) => {
  const state = useApi(`/api/library/runs/${id}`, version);
  if (!state.data) {
    return pending(state);
  }
  const { changes, more } = state.data;
  return changes.length === 0
    ? html`<p class="dim">No field changes were recorded for it.</p>`
    : html`<ul class="changes">
        ${changes.map(
          ({ path, text }, i) =>
            html`<li key=${i}><span>${text}</span> <span class="dim">${path}</span></li>`
        )}
        ${more && html`<li class="dim">And more: musicman history, or musicman undo ${id} -n</li>`}
      </ul>`;
};

const Run = ({ run, version, edits }) => {
  const [open, setOpen] = useState(false);
  return html`<li class="run">
    <div>
      <button type="button" class="title" aria-expanded=${open} onClick=${() => setOpen(!open)}>
        ${nameOf(run)}
      </button>
      <span class="dim">${when(run.startedAt)}, ${countsOf(run) || 'nothing recorded'}</span>
    </div>
    ${
      run.undoneBy
        ? html`<span class="dim">Undone</span>`
        : run.blocked
          ? html`<span class="dim" title=${`musicman undo ${run.id}`}>
              ${run.blocked}: undo it with musicman undo
            </span>`
          : html`<button
              type="button"
              class="action"
              disabled=${edits.saving}
              aria-label=${`Undo ${nameOf(run)}`}
              onClick=${() => edits.undo(run.id)}
            >
              Undo
            </button>`
    }
    ${open && html`<${RunChanges} id=${run.id} version=${version} />`}
  </li>`;
};

export const HistoryPage = ({ version, edits }) => {
  const state = useApi('/api/library/runs', version);
  return html`<article class="history">
    <h1>History</h1>
    ${
      pending(state) ||
      (state.data.runs.length === 0
        ? html`<${Note}>Nothing has been changed yet.<//>`
        : html`<ol>
            ${state.data.runs.map(
              run => html`<${Run} key=${run.id} run=${run} version=${version} edits=${edits} />`
            )}
          </ol>`)
    }
  </article>`;
};

// the changes of one song, each to put back
export const SongHistory = ({ id, version, edits }) => {
  const state = useApi(`/api/library/songs/${id}/history`, version);
  if (!state.data) {
    return pending(state);
  }
  const changes = state.data.changes.filter(({ filled }) => !filled);
  return changes.length === 0
    ? html`<p class="dim">No changes recorded.</p>`
    : html`<ul class="changes">
        ${changes.map(
          change =>
            html`<li key=${change.id}>
              <span>${change.text}</span>
              <span class="dim">${when(change.at)}</span>
              ${
                change.canPutBack &&
                html`<button
                  type="button"
                  class="action"
                  disabled=${edits.saving}
                  aria-label=${`Put back ${change.text}`}
                  onClick=${() => edits.putBack(id, change.id)}
                >
                  Put back
                </button>`
              }
            </li>`
        )}
      </ul>`;
};
