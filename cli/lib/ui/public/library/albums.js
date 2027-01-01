import { html, useMemo } from '../vendor/htm-preact.js';
import { clock, coverUrl, href, includesText, plural, sortBy } from './format.js';
import { AlbumCard, Image, Note, Rating, TrackTable, pending, useApi } from './parts.js';
import { PlayButtons } from './player.js';

const sorts = {
  artist: { label: 'Artist' },
  name: { label: 'Title' },
  year: { label: 'Newest release', descending: true },
  rating: { label: 'Highest rated', descending: true },
  addedAt: { label: 'Last added', descending: true }
};

export const AlbumsPage = ({ params, version, onParams }) => {
  const state = useApi('/api/library/albums', version);
  const sort = sorts[params.sort] ? params.sort : 'artist';
  const singles = params.singles === '1';
  const albums = useMemo(() => {
    const all = (state.data ? state.data.albums : []).filter(
      album =>
        (singles || !album.single) &&
        includesText(`${album.artist} ${album.name} ${album.year}`, params.q || '')
    );
    // by artist, the albums of each in the order they came out
    return sortBy(sort === 'artist' ? sortBy(all, 'year') : all, sort, sorts[sort].descending);
  }, [state.data, params.q, sort, singles]);

  return html`<div class="tools">
      <input
        type="search"
        id="search"
        value=${params.q || ''}
        onInput=${event => onParams({ ...params, q: event.target.value })}
        placeholder="Album, artist, or year"
        aria-label="Search albums"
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
      <label>
        <input
          type="checkbox"
          checked=${singles}
          onChange=${event => onParams({ ...params, singles: event.target.checked ? '1' : null })}
        />
        Include singles
      </label>
      <span role="status">${state.data && plural(albums.length, 'album')}</span>
    </div>
    ${
      pending(state) ||
      (albums.length === 0
        ? html`<${Note}>
            No albums match.${!singles && ' Songs filed as singles show with Include singles.'}
          <//>`
        : html`<div class="grid">
            ${albums.map(album => html`<${AlbumCard} key=${album.key} album=${album} />`)}
          </div>`)
    }`;
};

export const AlbumPage = ({ id, version, selected, onOpen, picked, onPick, player }) => {
  const state = useApi(`/api/library/albums/${id}`, version);
  const album = state.data && state.data.key === id ? state.data : null;
  if (!album) {
    return pending({ ...state, data: null });
  }
  const length = album.tracks.reduce((sum, { duration }) => sum + (duration || 0), 0);
  return html`<article class="album">
    <header>
      <a href=${coverUrl(album.cover)} target="_blank" rel="noopener" aria-label="Open the cover">
        <${Image} src=${coverUrl(album.cover)} eager className="large" />
      </a>
      <div>
        <h1>${album.name}</h1>
        <p class="by">
          ${
            album.artistKey
              ? html`<a href=${href('artists', album.artistKey)}>${album.artist}</a>`
              : album.artist
          }
        </p>
        <p class="facts">
          ${album.year && html`<span>${album.year}</span>`}
          <span>${plural(album.songs, 'song')}</span>
          <span>${clock(length)}</span>
          <${Rating} value=${album.rating} />
        </p>
        <${PlayButtons}
          ids=${album.tracks.map(track => track.id)}
          label=${album.name}
          player=${player}
        />
      </div>
    </header>
    <${TrackTable}
      tracks=${album.tracks}
      numbered
      selected=${selected}
      onOpen=${onOpen}
      picked=${picked}
      onPick=${onPick}
    />
  </article>`;
};
