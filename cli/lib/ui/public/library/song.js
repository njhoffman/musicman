import { html, useEffect, useRef } from '../vendor/htm-preact.js';
import { clock, coverUrl, href } from './format.js';
import { Image, Rating, pending, useApi } from './parts.js';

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

const SongBody = ({ song, onClose }) => {
  const own = song.fields.filter(({ name }) => !isFilledIn(name) && !shownAbove.includes(name));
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
    <p class="facts"><${Rating} value=${song.rating} /><span>${clock(song.duration)}</span></p>
    <audio
      key=${song.id}
      controls
      preload="none"
      src=${`/api/songs/${song.id}/audio`}
      aria-label="Listen in the browser"
    ></audio>
    <${Fields} fields=${own} />
    ${
      filledIn.length > 0 &&
      html`<details>
        <summary>From Spotify, Musixmatch and the analysis</summary>
        <${Fields} fields=${filledIn} />
      </details>`
    }
    <p class="path">${song.path}</p>`;
};

// the panel beside a list with everything known of a song
export const SongPanel = ({ id, version, onClose }) => {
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
        ? html`<${SongBody} song=${song} onClose=${onClose} />`
        : pending({ ...state, data: null })
    }
  </aside>`;
};
