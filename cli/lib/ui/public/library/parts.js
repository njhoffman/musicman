import { html, useEffect, useState } from '../vendor/htm-preact.js';
import { api } from '../dom.js';
import { clock, coverUrl, href, pictureUrl, plural } from './format.js';

/**
 * The answer of the server at url: { data, error }. The data shown stays while newer is fetched for the
 * same page (version changed); answers that come after another url was asked for are dropped.
 */
export const useApi = (url, version) => {
  const [state, setState] = useState({ url: null, data: null, error: null });
  useEffect(() => {
    let wanted = true;
    api(url).then(
      data => wanted && setState({ url, data, error: null }),
      err => wanted && setState({ url, data: null, error: err.message })
    );
    return () => {
      wanted = false;
    };
  }, [url, version]);
  return state;
};

export const Note = ({ children }) => html`<p class="empty">${children}</p>`;

// what to show until the data is there, null when it is
export const pending = ({ data, error }) => {
  if (error) {
    return html`<p class="empty error" role="alert">${error}</p>`;
  }
  return data ? null : html`<p class="empty" role="status">Reading the library...</p>`;
};

// an image that leaves its plain square when it cannot be loaded
export const Image = ({ src, alt = '', className = '', eager = false }) => {
  const [failed, setFailed] = useState(null);
  return html`<span class="image ${className}">
    ${
      failed !== src &&
      html`<img
        src=${src}
        alt=${alt}
        loading=${eager ? 'eager' : 'lazy'}
        decoding="async"
        onError=${() => setFailed(src)}
      />`
    }
  </span>`;
};

export const Rating = ({ value }) =>
  value === null || value === undefined
    ? html`<span class="rating none">Unrated</span>`
    : html`<span class="rating" style=${`--rating: ${value}`} aria-label=${`Rated ${value} of 5`}>
        <span class="rating-bar" aria-hidden="true"></span>
        <span aria-hidden="true">${Number(value).toFixed(1)}</span>
      </span>`;

// the box that picks a song, or all; onPick(on, range) with range when Shift was held
export const Pick = ({ on, label, tabindex = 0, onPick }) =>
  html`<input
    type="checkbox"
    class="pick"
    name="pick"
    checked=${on}
    aria-label=${label}
    tabindex=${tabindex}
    onClick=${event => onPick(event.target.checked, event.shiftKey)}
  />`;

// a bar per song in album order, as high as its rating: what an album is like at a glance
export const Profile = ({ ratings }) => {
  const rated = ratings.filter(rating => rating !== null);
  const label = rated.length
    ? `${rated.length} of ${plural(ratings.length, 'song')} rated`
    : `${plural(ratings.length, 'song')}, none rated`;
  return html`<span class="profile" role="img" aria-label=${label} title=${label}>
    ${ratings.map(
      rating =>
        html`<i
          class=${rating === null ? 'unrated' : rating >= 4.5 ? 'high' : ''}
          style=${`height: ${rating === null ? 12 : Math.max(12, rating * 20)}%`}
        ></i>`
    )}
  </span>`;
};

export const AlbumCard = ({ album, artist = true }) =>
  html`<a class="card" href=${href('albums', album.key)}>
    <${Image} src=${coverUrl(album.cover, 320)} />
    <${Profile} ratings=${album.ratings} />
    <strong>${album.name}</strong>
    ${artist && html`<span>${album.artist || 'Unknown artist'}</span>`}
    ${album.year && html`<span class="dim">${album.year}</span>`}
  </a>`;

export const ArtistCard = ({ artist }) =>
  html`<a class="card artist" href=${href('artists', artist.key)}>
    <${Image}
      src=${artist.picture ? pictureUrl(artist.picture, 320) : coverUrl(artist.cover, 320)}
    />
    <strong>${artist.name}</strong>
    <span class="dim">
      ${plural(artist.songs, 'song')}${
        artist.albums > 0 && html`, ${plural(artist.albums, 'album')}`
      }
    </span>
  </a>`;

// a table of some songs, all of its rows drawn: for an album or an artist
export const TrackTable = ({ tracks, numbered = false, onOpen, selected, picked, onPick }) =>
  html`<table class="tracks">
    <thead>
      <tr>
        <th class="picks" scope="col">
          <${Pick}
            on=${tracks.length > 0 && tracks.every(({ id }) => picked.has(id))}
            label="Pick all songs"
            onPick=${on =>
              onPick(
                tracks.map(({ id }) => id),
                on
              )}
          />
        </th>
        ${numbered && html`<th class="number" scope="col">No.</th>`}
        <th scope="col">Title</th>
        <th scope="col">${numbered ? 'Artist' : 'Album'}</th>
        <th scope="col">Rating</th>
        <th class="tags" scope="col">Tags</th>
        <th class="length" scope="col">Length</th>
      </tr>
    </thead>
    <tbody>
      ${tracks.map(
        song =>
          html`<tr
            key=${song.id}
            class=${selected === song.id || picked.has(song.id) ? 'selected' : ''}
          >
            <td class="picks">
              <${Pick}
                on=${picked.has(song.id)}
                label=${`Pick ${song.title || 'Untitled'}`}
                onPick=${on => onPick([song.id], on)}
              />
            </td>
            ${
              numbered &&
              html`<td class="number">
                ${song.disc > 1 ? `${song.disc}-` : ''}${song.number || ''}
              </td>`
            }
            <td>
              <button
                type="button"
                class="title"
                aria-expanded=${selected === song.id}
                onClick=${() => onOpen(song.id)}
              >
                ${song.title || 'Untitled'}
              </button>
            </td>
            <td class="dim">${numbered ? song.artist : song.album}</td>
            <td><${Rating} value=${song.rating} /></td>
            <td class="tags dim">${song.tags.join(', ')}</td>
            <td class="length dim">${clock(song.duration)}</td>
          </tr>`
      )}
    </tbody>
  </table>`;
