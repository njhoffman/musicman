import { html, useEffect, useRef, useState } from '../vendor/htm-preact.js';
import { FieldsForm, RatingButtons, Tags } from './edit.js';
import { clock, coverUrl, href } from './format.js';
import { SongHistory } from './history.js';
import { Image, pending, useApi } from './parts.js';
import { PlayButtons } from './player.js';

// fields that musicman fills in by itself, folded away below the tags set by hand
const isFilledIn = name => /^(sp|es|mx|rb)_/.test(name);
const shownAbove = ['artist', 'title', 'album', 'rating'];

const Fields = ({ fields }) =>
  html`<dl class="fields">
    ${fields.map(
      ({ name, value, multi }) =>
        html`<dt>${name.replace(/_/g, ' ')}</dt>
          <dd>${multi ? value.split(',').join(', ') : value}</dd>`
    )}
  </dl>`;

const SongBody = ({ song, version, edits, player, onClose }) => {
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  const save = changes => edits.save([song.id], changes);
  const values = Object.fromEntries(song.fields.map(({ name, value }) => [name, value]));
  const several = edits.fields.filter(({ multi }) => multi);
  const single = edits.fields.filter(({ multi }) => !multi);
  const isTag = name => several.some(field => field.name === name);
  const own = song.fields.filter(
    ({ name }) => !isFilledIn(name) && !shownAbove.includes(name) && !isTag(name)
  );
  const filledIn = song.fields.filter(({ name }) => isFilledIn(name));
  return html`<${Image} src=${coverUrl(song.id)} eager className="large" />
    <h2>${song.title || 'Untitled'}</h2>
    <p>
      ${
        song.artistKey
          ? html`<a href=${href('artists', song.artistKey)} onClick=${onClose}>${song.artist}</a>`
          : song.artist
      }
    </p>
    ${
      song.albumKey &&
      html`<p>
        <a href=${href('albums', song.albumKey)} onClick=${onClose}>${song.album}</a>
      </p>`
    }
    <${PlayButtons} ids=${[song.id]} label=${song.title} player=${player} />
    <${RatingButtons}
      value=${song.rating}
      max=${edits.ratingMax}
      disabled=${edits.saving}
      onRate=${rating => save({ rating })}
    />
    <audio
      key=${song.id}
      controls
      preload="none"
      src=${`/api/songs/${song.id}/audio`}
      aria-label="Listen in the browser"
    ></audio>
    ${several.map(
      field =>
        html`<${Tags}
          key=${field.name}
          field=${field}
          value=${(values[field.name] || '')
            .split(',')
            .map(item => item.trim())
            .filter(Boolean)}
          disabled=${edits.saving}
          onChange=${change => save({ [field.name]: change })}
        />`
    )}
    ${
      editing
        ? html`<${FieldsForm}
            fields=${single}
            values=${values}
            disabled=${edits.saving}
            onSave=${async changes => (await save(changes)) && setEditing(false)}
            onCancel=${() => setEditing(false)}
          />`
        : html`<${Fields} fields=${own} />
            <p class="buttons">
              <button type="button" class="action" onClick=${() => setEditing(true)}>
                Edit fields
              </button>
            </p>`
    }
    ${
      filledIn.length > 0 &&
      html`<details>
        <summary>From Spotify, Musixmatch and the analysis</summary>
        <${Fields} fields=${filledIn} />
      </details>`
    }
    <details onToggle=${event => setHistory(event.target.open)}>
      <summary>History</summary>
      ${history && html`<${SongHistory} id=${song.id} version=${version} edits=${edits} />`}
    </details>
    <p class="path">${clock(song.duration)}, ${song.path}</p>`;
};

// the panel beside a list with everything known of a song
export const SongPanel = ({ id, version, edits, player, onClose }) => {
  const state = useApi(`/api/library/songs/${id}`, version);
  const close = useRef(null);
  // what had the focus (the song's row) gets it back
  useEffect(() => {
    const before = document.activeElement;
    close.current.focus({ preventScroll: true });
    return () => before && before.isConnected && before.focus({ preventScroll: true });
  }, []);
  const song = state.data && state.data.id === id ? state.data : null;
  return html`<aside
    class="panel"
    aria-label="Song"
    onKeyDown=${event => event.key === 'Escape' && onClose()}
  >
    <button type="button" class="close" ref=${close} onClick=${onClose}>Close</button>
    ${
      song
        ? html`<${SongBody}
            key=${song.id}
            song=${song}
            version=${version}
            edits=${edits}
            player=${player}
            onClose=${onClose}
          />`
        : pending({ ...state, data: null })
    }
  </aside>`;
};
