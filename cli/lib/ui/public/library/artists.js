import { html, useMemo } from '../vendor/htm-preact.js';
import { api } from '../dom.js';
import { includesText, pictureUrl, plural, sortBy } from './format.js';
import { AlbumCard, ArtistCard, Image, Note, TrackTable, pending, useApi } from './parts.js';
import { PlayButtons } from './player.js';

const sorts = {
  name: { label: 'Name' },
  songs: { label: 'Most songs', descending: true },
  rating: { label: 'Highest rated', descending: true }
};

export const ArtistsPage = ({ params, version, onParams }) => {
  const state = useApi('/api/library/artists', version);
  const sort = sorts[params.sort] ? params.sort : 'name';
  const artists = useMemo(
    () =>
      sortBy(
        (state.data ? state.data.artists : []).filter(({ name }) =>
          includesText(name, params.q || '')
        ),
        sort,
        sorts[sort].descending
      ),
    [state.data, params.q, sort]
  );
  return html`<div class="tools">
      <input
        type="search"
        id="search"
        value=${params.q || ''}
        onInput=${event => onParams({ ...params, q: event.target.value })}
        placeholder="Artist"
        aria-label="Search artists"
      />
      <label>
        Sort by
        <select
          value=${sort}
          onChange=${event => onParams({ ...params, sort: event.target.value })}
        >
          ${Object.entries(sorts).map(
            ([key, { label }]) =>
              html`<option key=${key} value=${key} selected=${key === sort}>${label}</option>`
          )}
        </select>
      </label>
      <span role="status">${state.data && plural(artists.length, 'artist')}</span>
    </div>
    ${
      pending(state) ||
      (artists.length === 0
        ? html`<${Note}>No artists match.<//>`
        : html`<div class="grid">
            ${artists.map(artist => html`<${ArtistCard} key=${artist.key} artist=${artist} />`)}
          </div>`)
    }`;
};

// a file as base64, as the server takes it
const readFile = file =>
  new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result.replace(/^[^,]*,/, ''));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

const Picture = ({ picture, edits }) => {
  const query = picture.banned ? '&banned=1' : '';
  const action = picture.banned ? 'unban' : 'ban';
  return html`<figure class=${picture.kind}>
    <a
      href=${`${pictureUrl(picture.id)}${picture.banned ? '?banned=1' : ''}`}
      target="_blank"
      rel="noopener"
      aria-label=${`Open ${picture.kind} ${picture.id} from ${picture.source}`}
    >
      <${Image} src=${`${pictureUrl(picture.id, 320)}${query}`} />
    </a>
    <figcaption>
      <span class="dim">${picture.source}</span>
      <button
        type="button"
        class="action"
        disabled=${edits.saving}
        aria-label=${`${picture.banned ? 'Unban' : 'Ban'} ${picture.kind} ${picture.id}`}
        onClick=${() =>
          edits.act(
            () => api(`/api/pictures/${picture.id}/${action}`, {}),
            () => ({ text: picture.banned ? 'Picture unbanned' : 'Picture banned' })
          )}
      >
        ${picture.banned ? 'Unban' : 'Ban'}
      </button>
    </figcaption>
  </figure>`;
};

const Pictures = ({ artist, edits }) => {
  const url = `/api/library/artists/${artist.key}`;
  const lookUp = () =>
    edits.act(
      () => api(`${url}/look-up`, {}),
      ({ pictures, error }) => ({
        text: `${plural(pictures, 'picture')}${error ? `. ${error}` : ''}`,
        error: Boolean(error)
      })
    );
  const add = event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) {
      edits.act(
        async () => api(`${url}/pictures`, { name: file.name, data: await readFile(file) }),
        () => ({ text: 'Picture added' })
      );
    }
  };
  const shown = pictures =>
    html`<div class="pictures">
      ${pictures.map(
        picture => html`<${Picture} key=${picture.id} picture=${picture} edits=${edits} />`
      )}
    </div>`;
  return html`<section>
    <h2>Pictures</h2>
    ${shown(artist.pictures)}
    <p class="buttons">
      <button type="button" class="action" disabled=${edits.saving} onClick=${lookUp}>
        ${edits.saving ? 'Working...' : 'Look for pictures'}
      </button>
      <label class="action">
        Add a picture
        <input
          type="file"
          name="picture"
          accept="image/jpeg,image/png,image/webp"
          disabled=${edits.saving}
          onChange=${add}
        />
      </label>
    </p>
    ${
      artist.banned.length > 0 &&
      html`<details>
        <summary>${plural(artist.banned.length, 'banned picture')}</summary>
        ${shown(artist.banned)}
      </details>`
    }
  </section>`;
};

export const ArtistPage = ({ id, version, selected, onOpen, picked, onPick, edits, player }) => {
  const state = useApi(`/api/library/artists/${id}`, version);
  const artist = state.data && state.data.key === id ? state.data : null;
  if (!artist) {
    return pending({ ...state, data: null });
  }
  const background = artist.pictures.find(({ kind }) => kind === 'background');
  return html`<article class="artist-page">
    <header class=${background ? 'pictured' : ''}>
      ${background && html`<img src=${pictureUrl(background.id)} alt="" />`}
      <div>
        <h1>${artist.name}</h1>
        <p>
          ${plural(artist.songs, 'song')}${
            artist.albums.length > 0 && html`, ${plural(artist.albums.length, 'album')}`
          }
        </p>
      </div>
    </header>
    ${
      artist.albums.length > 0 &&
      html`<section>
        <h2>Albums</h2>
        <div class="grid">
          ${artist.albums.map(
            album => html`<${AlbumCard} key=${album.key} album=${album} artist=${false} />`
          )}
        </div>
      </section>`
    }
    <section>
      <h2>Songs</h2>
      <${PlayButtons}
        ids=${artist.tracks.map(track => track.id)}
        label=${artist.name}
        player=${player}
      />
      <${TrackTable}
        tracks=${artist.tracks}
        selected=${selected}
        onOpen=${onOpen}
        picked=${picked}
        onPick=${onPick}
      />
    </section>
    <${Pictures} artist=${artist} edits=${edits} />
  </article>`;
};
