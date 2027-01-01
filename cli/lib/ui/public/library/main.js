// the library pages: albums, artists and songs, by the part of the address after #
import { html, render, useEffect, useMemo, useRef, useState } from '../vendor/htm-preact.js';
import { api } from '../dom.js';
import { AlbumPage, AlbumsPage } from './albums.js';
import { ArtistPage, ArtistsPage } from './artists.js';
import { Message, PickedPanel, useEdits } from './edit.js';
import { href, parseHash } from './format.js';
import { HistoryPage } from './history.js';
import { Note } from './parts.js';
import { PlayerBar, QueuePanel, usePlayer } from './player.js';
import { SongPanel } from './song.js';
import { SongsPage } from './songs.js';

// how often a visible page asks whether the library changed
const pollMs = 15000;

const pages = [
  { page: 'albums', label: 'Albums', List: AlbumsPage, One: AlbumPage },
  { page: 'artists', label: 'Artists', List: ArtistsPage, One: ArtistPage },
  { page: 'songs', label: 'Songs', List: SongsPage },
  { page: 'history', label: 'History', List: HistoryPage }
];

const useHash = () => {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  // typing a search changes the address in place: going back leaves the page, not a letter
  const replace = next => {
    window.history.replaceState(null, '', next);
    setHash(next);
  };
  return [hash, replace];
};

// a number that goes up when the library changed since the page was opened, and asking for it now
const useVersion = () => {
  const [version, setVersion] = useState(0);
  const seen = useRef(null);
  const refresh = useRef(async () => {
    const answer = await api('/api/library/version').catch(() => null);
    // the history also changes with what the lists do not show
    seen.current = answer ? answer.version : seen.current;
    setVersion(count => count + 1);
  });
  useEffect(() => {
    const ask = async () => {
      if (document.visibilityState === 'hidden') {
        return;
      }
      try {
        const answer = await api('/api/library/version');
        if (seen.current !== null && seen.current !== answer.version) {
          setVersion(count => count + 1);
        }
        seen.current = answer.version;
      } catch {
        // the pages show what they have until the server is back
      }
    };
    ask();
    const timer = setInterval(ask, pollMs);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, []);
  return [version, refresh.current];
};

const App = () => {
  const [hash, replace] = useHash();
  const [version, refresh] = useVersion();
  const edits = useEdits({ version, refresh });
  const player = usePlayer(edits.tell);
  const [queueOpen, setQueueOpen] = useState(false);
  const [song, setSong] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const pickedIds = useMemo(() => [...picked], [picked]);
  const { page, key, params } = parseHash(hash);
  const current = pages.find(entry => entry.page === page);

  useEffect(() => {
    setSong(null);
    setPicked(new Set());
    window.scrollTo(0, 0);
    document.title = `${current ? current.label : 'Not found'} - musicman`;
  }, [page, key]);

  useEffect(() => {
    const onKey = event => {
      if (event.key === '/' && !event.target.closest('input, select, textarea')) {
        const search = document.getElementById('search');
        if (search) {
          event.preventDefault();
          search.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // one panel at a time beside the list
  const open = id => {
    setQueueOpen(false);
    setSong(id);
  };
  const onPick = (ids, on) => {
    const next = new Set(picked);
    ids.forEach(id => (on ? next.add(id) : next.delete(id)));
    setPicked(next);
    // the panel is for one song or for the picked ones
    open(null);
  };
  const shared = {
    version,
    edits,
    player,
    selected: queueOpen ? null : song,
    onOpen: id => open(id === song && !queueOpen ? null : id),
    picked,
    onPick
  };
  const View = current && (key ? current.One : current.List);
  return html`<header>
      <h1>musicman</h1>
      <nav aria-label="Library">
        ${pages.map(
          entry =>
            html`<a
              key=${entry.page}
              href=${href(entry.page)}
              aria-current=${entry.page === page ? 'page' : null}
              >${entry.label}</a
            >`
        )}
      </nav>
      <nav aria-label="Pages">
        <a href="/smart.html">Smart playlists</a>
        <a href="/spotify.html">Spotify</a>
      </nav>
    </header>
    <div class="body ${page === 'songs' ? 'fixed' : ''}">
      <main>
        ${
          View
            ? html`<${View}
                key=${`${page}/${key}`}
                ...${shared}
                id=${key}
                params=${params}
                onParams=${next => replace(href(page, null, next))}
              />`
            : html`<${Note}>
                There is no such page. <a href=${href('albums')}>Go to the albums</a>
              <//>`
        }
      </main>
      ${
        queueOpen &&
        html`<${QueuePanel}
          key="queue"
          player=${player}
          onOpen=${open}
          onClose=${() => setQueueOpen(false)}
        />`
      }
      ${
        !queueOpen &&
        song !== null &&
        html`<${SongPanel}
          key="panel"
          id=${song}
          version=${version}
          edits=${edits}
          player=${player}
          onClose=${() => setSong(null)}
        />`
      }
      ${
        !queueOpen &&
        song === null &&
        picked.size > 0 &&
        html`<${PickedPanel}
          key="picked"
          ids=${pickedIds}
          edits=${edits}
          player=${player}
          onClear=${() => setPicked(new Set())}
        />`
      }
    </div>
    <${Message} edits=${edits} />
    <${PlayerBar}
      player=${player}
      queueOpen=${queueOpen}
      onQueue=${() => setQueueOpen(!queueOpen)}
      onOpen=${open}
    />`;
};

const root = document.getElementById('app');
render(html`<${App} />`, root);

// for the tests: takes the page down with its timers
export const unmount = () => render(null, root);
