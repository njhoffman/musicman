import {
  html,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from '../vendor/htm-preact.js';
import { clock, coverUrl, plural, sortBy, termsOf, toggleTerm } from './format.js';
import { Image, Note, Pick, Rating, pending, useApi } from './parts.js';
import { PlayButtons } from './player.js';

// the height of a row in library.css, and the rows drawn beyond those in view
const rowHeight = 48;
const spare = 12;
const facetValues = 8;
const typingDelayMs = 250;

const columns = [
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'album', label: 'Album' },
  { key: 'year', label: 'Year', descending: true },
  { key: 'rating', label: 'Rating', descending: true },
  { key: 'addedAt', label: 'Added', descending: true },
  { key: 'duration', label: 'Length' }
];

const Facet = ({ name, values, terms, onToggle }) => {
  const [open, setOpen] = useState(false);
  const active = ({ term }) => terms.includes(term);
  const shown = open ? values : values.filter((value, i) => i < facetValues || active(value));
  if (values.length === 0) {
    return null;
  }
  return html`<section>
    <h2>${name.replace(/_/g, ' ')}</h2>
    <ul>
      ${shown.map(
        value =>
          html`<li key=${value.value}>
            <button
              type="button"
              aria-pressed=${active(value)}
              onClick=${() => onToggle(value.term)}
            >
              <span>${value.value}</span><span class="count">${value.count}</span>
            </button>
          </li>`
      )}
    </ul>
    ${
      values.length > facetValues &&
      html`<button type="button" class="more" onClick=${() => setOpen(!open)}>
        ${open ? 'Show fewer' : `Show all ${values.length}`}
      </button>`
    }
  </section>`;
};

/**
 * The songs, only the rows in view drawn. The arrow keys move between rows; a row is a button that opens
 * the song, x picks it, and a click on its box with Shift picks all from the last one on. list names what is
 * listed: another list starts at its top, the same one with changed songs stays where it is.
 */
const Rows = ({ songs, list, selected, onOpen, picked, onPick }) => {
  const lastPicked = useRef(null);
  const box = useRef(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const [focused, setFocused] = useState(null);

  useLayoutEffect(() => {
    const measure = () =>
      box.current && setView({ top: box.current.scrollTop, height: box.current.clientHeight });
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  useEffect(() => {
    box.current.scrollTop = 0;
    setFocused(null);
    lastPicked.current = null;
  }, [list]);
  useEffect(() => {
    const row = focused !== null && box.current.querySelector(`[data-row="${focused}"]`);
    if (row) {
      row.focus({ preventScroll: true });
    }
  }, [focused]);

  const first = Math.max(0, Math.floor(view.top / rowHeight) - spare);
  const last = Math.min(songs.length, Math.ceil((view.top + view.height) / rowHeight) + spare);

  const pick = (at, on, range = false) => {
    const from = range && lastPicked.current !== null ? lastPicked.current : at;
    lastPicked.current = at;
    onPick(
      songs.slice(Math.min(from, at), Math.max(from, at) + 1).map(({ id }) => id),
      on
    );
  };
  const onKey = event => {
    const at = Number(event.target.dataset.row);
    if (event.key === 'x' && songs[at] && !event.ctrlKey && !event.metaKey && !event.altKey) {
      pick(at, !picked.has(songs[at].id));
      return;
    }
    const page = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const steps = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: at + page,
      PageUp: at - page,
      Home: 0,
      End: songs.length - 1
    };
    if (!(event.key in steps) || Number.isNaN(at)) {
      return;
    }
    event.preventDefault();
    const to = Math.min(songs.length - 1, Math.max(0, steps[event.key]));
    const top = to * rowHeight;
    const { scrollTop, clientHeight } = box.current;
    if (top < scrollTop) {
      box.current.scrollTop = top;
    } else if (top + rowHeight > scrollTop + clientHeight) {
      box.current.scrollTop = top + rowHeight - clientHeight;
    }
    setView({ top: box.current.scrollTop, height: clientHeight });
    setFocused(to);
  };

  return html`<div
    class="rows"
    ref=${box}
    onScroll=${event => setView({ top: event.target.scrollTop, height: event.target.clientHeight })}
    onKeyDown=${onKey}
  >
    <div style=${`height: ${songs.length * rowHeight}px`}>
      ${songs.slice(first, last).map((song, i) => {
        const at = first + i;
        const focusable = at === (focused === null ? first : focused) ? 0 : -1;
        return html`<div key=${song.id} class="line" style=${`top: ${at * rowHeight}px`}>
          <${Pick}
            on=${picked.has(song.id)}
            label=${`Pick ${song.title || 'Untitled'}`}
            tabindex=${focusable}
            onPick=${(on, range) => pick(at, on, range)}
          />
          <button
            type="button"
            class="row ${selected === song.id || picked.has(song.id) ? 'selected' : ''}"
            data-row=${at}
            tabindex=${focusable}
            aria-expanded=${selected === song.id}
            onClick=${() => onOpen(song.id)}
          >
            <${Image} src=${coverUrl(song.id, 96)} />
            <span class="title">${song.title || 'Untitled'}</span>
            <span>${song.artist}</span>
            <span class="dim">${song.album}</span>
            <span class="dim">${(song.year || '').slice(0, 4)}</span>
            <span><${Rating} value=${song.rating} /></span>
            <span class="dim">${(song.addedAt || '').slice(0, 10)}</span>
            <span class="dim length">${clock(song.duration)}</span>
          </button>
        </div>`;
      })}
    </div>
  </div>`;
};

export const SongsPage = ({
  params,
  version,
  selected,
  onOpen,
  picked,
  onPick,
  onParams,
  player
}) => {
  const query = params.q || '';
  const sort = params.sort || 'artist';
  const descending = params.desc === '1';
  const [text, setText] = useState(query);
  const state = useApi(`/api/library/songs?q=${encodeURIComponent(query)}`, version);
  const typing = useRef(null);

  // the query changed by a facet, or by going back
  useEffect(() => setText(query), [query]);
  useEffect(() => () => clearTimeout(typing.current), []);

  const search = next => {
    clearTimeout(typing.current);
    onParams({ ...params, q: next });
  };
  const onType = event => {
    const next = event.target.value;
    setText(next);
    clearTimeout(typing.current);
    typing.current = setTimeout(() => search(next.trim()), typingDelayMs);
  };
  const onSort = ({ key, descending: first = false }) =>
    onParams({ ...params, sort: key, desc: (sort === key ? !descending : first) ? '1' : null });

  const songs = useMemo(
    () => (state.data ? sortBy(state.data.songs, sort, descending) : []),
    [state.data, sort, descending]
  );
  const ids = useMemo(() => songs.map(({ id }) => id), [songs]);
  const terms = termsOf(query);

  return html`<div class="songs">
    <form
      class="tools"
      role="search"
      onSubmit=${event => {
        event.preventDefault();
        search(text.trim());
      }}
    >
      <input
        type="search"
        id="search"
        value=${text}
        onInput=${onType}
        placeholder="Artist or title, or mood:Chill rating:4.5 ~genre:Rock"
        aria-label="Search songs"
      />
      <${PlayButtons} ids=${ids} label=${query || 'the library'} player=${player} />
      <span role="status">${state.data && plural(songs.length, 'song')}</span>
    </form>
    <div class="facets" role="group" aria-label="Filters">
      ${
        state.data &&
        Object.entries(state.data.facets).map(
          ([name, values]) =>
            html`<${Facet}
              key=${name}
              name=${name}
              values=${values}
              terms=${terms}
              onToggle=${term => search(toggleTerm(query, term))}
            />`
        )
      }
    </div>
    <div class="list">
      <div class="heads" role="group" aria-label="Sort by">
        <${Pick}
          on=${songs.length > 0 && songs.every(({ id }) => picked.has(id))}
          label="Pick all songs listed"
          onPick=${on =>
            onPick(
              songs.map(({ id }) => id),
              on
            )}
        />
        ${columns.map(
          column =>
            html`<button
              type="button"
              key=${column.key}
              aria-pressed=${sort === column.key}
              class=${sort === column.key ? (descending ? 'down' : 'up') : ''}
              onClick=${() => onSort(column)}
            >
              ${column.label}
            </button>`
        )}
      </div>
      ${
        pending(state) ||
        (songs.length === 0
          ? html`<${Note}>No songs match. Take a filter out, or search for less.<//>`
          : html`<${Rows}
              songs=${songs}
              list=${`${query}|${sort}|${descending}`}
              selected=${selected}
              onOpen=${onOpen}
              picked=${picked}
              onPick=${onPick}
            />`)
      }
    </div>
  </div>`;
};
