// the player bar at the foot of the library pages, the queue, and the buttons that play songs
import { html, useEffect, useRef, useState } from '../vendor/htm-preact.js';
import { api } from '../dom.js';
import { clock, coverUrl, href, plural } from './format.js';
import { Image, pending } from './parts.js';

// how often a visible page asks what plays, and moves the time on by itself
const pollMs = 2000;
const tickMs = 500;

const names = { mpd: 'MPD', spotify: 'Spotify' };
const shuffleLabels = {
  off: 'Off',
  on: 'On',
  albums: 'By album',
  ratings: 'Best rated first',
  smart: 'Smart'
};
const repeatLabels = {
  off: 'Off',
  playlist: 'All',
  track: 'This song',
  consume: 'Remove once played',
  back: 'Go back after this song'
};

const time = seconds => clock(seconds) || '0:00';
const songName = ({ artist, title }) => [artist, title].filter(Boolean).join(' - ');

// what playing or adding songs did, in a line
const doneText = (action, { source, count, detour = 0 }) => {
  if (action === 'play') {
    return `Playing ${plural(count, 'song')} in ${names[source]}`;
  }
  return [
    count > 0 && `Added ${plural(count, 'song')} to the ${names[source]} queue`,
    detour > 0 &&
      `${plural(detour, 'song')} not on Spotify will play in MPD after the current one, then Spotify goes on`
  ]
    .filter(Boolean)
    .join('. ');
};

/**
 * What the players do and commanding them. shown is the player of the bar: the one in use, or the one
 * chosen there until another comes into use. An answer asked for before a command is dropped, since it
 * would show the state before it.
 */
export const usePlayer = tell => {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(null);
  const commands = useRef(0);
  const active = state ? state.active : null;

  const take = answer => setState({ ...answer, at: Date.now() });
  useEffect(() => {
    let timer = null;
    let stopped = false;
    const ask = async () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'hidden') {
        const before = commands.current;
        try {
          const answer = await api('/api/player');
          if (!stopped && before === commands.current) {
            take(answer);
          }
        } catch {
          // the bar shows what it has until the server is back
        }
      }
      if (!stopped) {
        clearTimeout(timer);
        timer = setTimeout(ask, pollMs);
      }
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, []);
  useEffect(() => setChosen(null), [active]);

  const send = async (url, body = {}) => {
    commands.current += 1;
    const mine = commands.current;
    setBusy(true);
    let answer = null;
    try {
      answer = await api(`/api/player/${url}`, body);
      if (mine === commands.current) {
        commands.current += 1;
        take(answer);
        setBusy(false);
      }
    } catch (err) {
      tell({ text: err.message, error: true });
      if (mine === commands.current) {
        setBusy(false);
      }
    }
    return answer;
  };
  const load = async (action, body) => {
    const answer = await send(action, body);
    if (answer && answer.done) {
      tell({ text: doneText(action, answer.done) });
    }
  };

  const players = state ? state.players : [];
  const shown = players.find(({ source }) => source === (chosen || active)) || players[0] || null;
  return {
    known: state !== null,
    at: state ? state.at : 0,
    back: state ? state.back : null,
    players,
    shown,
    busy,
    choose: setChosen,
    control: (action, value) =>
      send('control', { source: shown.source, remote: shown.remote, action, value }),
    play: (ids, label, shuffle = false) => load('play', { ids, label, shuffle }),
    add: ids => load('add', { ids }),
    goBack: () => send('back'),
    entry: (id, action) => send(`queue/${id}/${action}`)
  };
};

// plays or adds songs; label names them as the side trip
export const PlayButtons = ({ ids, label, player }) => {
  const disabled = player.busy || ids.length === 0;
  return html`<div class="buttons play" role="group" aria-label="Play">
    <button
      type="button"
      class="action main"
      disabled=${disabled}
      title="Play in MPD, in place of what plays now"
      onClick=${() => player.play(ids, label)}
    >
      Play
    </button>
    ${
      ids.length > 1 &&
      html`<button
        type="button"
        class="action"
        disabled=${disabled}
        title="Play in MPD in random order"
        onClick=${() => player.play(ids, label, true)}
      >
        Shuffle
      </button>`
    }
    <button
      type="button"
      class="action"
      disabled=${disabled}
      title="Play after the current song, in the player in use"
      onClick=${() => player.add(ids)}
    >
      Add to queue
    </button>
  </div>`;
};

const icons = {
  prev: 'M6 5h2v14H6zM19 5v14L9 12z',
  play: 'M7 4v16l13-8z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  next: 'M16 5h2v14h-2zM5 5v14l10-7z'
};

const IconButton = ({ icon, label, disabled, onClick }) =>
  html`<button
    type="button"
    class="icon ${icon}"
    aria-label=${label}
    title=${label}
    disabled=${disabled}
    onClick=${onClick}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d=${icons[icon]} /></svg>
  </button>`;

// a slider that follows value until it is moved, and calls onSet when it is let go
const Slider = ({ value, max, label, text = null, disabled = false, onSet, onMove = null }) => {
  const [moved, setMoved] = useState(null);
  const move = next => {
    setMoved(next);
    if (onMove) {
      onMove(next);
    }
  };
  return html`<input
    type="range"
    name=${label}
    min="0"
    max=${max}
    step="1"
    value=${Math.round(moved === null ? value : moved)}
    aria-label=${label}
    aria-valuetext=${text}
    disabled=${disabled}
    onInput=${event => move(Number(event.target.value))}
    onChange=${async event => {
      await onSet(Number(event.target.value));
      move(null);
    }}
  />`;
};

// where the song is, moved on between the answers of the server
const Time = ({ player }) => {
  const { shown, at } = player;
  const { track, state } = shown;
  const [now, setNow] = useState(Date.now());
  const [moved, setMoved] = useState(null);
  useEffect(() => {
    setNow(Date.now());
    if (state !== 'playing') {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(timer);
  }, [state, at]);
  const passed = state === 'playing' ? Math.max(0, now - at) / 1000 : 0;
  const position = Math.min(track.duration || Infinity, track.position + passed);
  const shownAt = moved === null ? position : moved;
  return html`<div class="time">
    <span>${time(shownAt)}</span>
    <${Slider}
      value=${position}
      max=${Math.round(track.duration)}
      label="Position in the song"
      text=${`${time(shownAt)} of ${time(track.duration)}`}
      disabled=${!track.duration}
      onMove=${setMoved}
      onSet=${seconds => player.control('seek', seconds)}
    />
    <span>${time(track.duration)}</span>
  </div>`;
};

const Mode = ({ label, modes, labels, value, disabled, onSet }) =>
  html`<label>
    ${label}
    <select
      name=${label}
      value=${value}
      disabled=${disabled}
      onChange=${event => onSet(event.target.value)}
    >
      ${(modes.includes(value) || !value ? modes : [...modes, value]).map(
        mode =>
          html`<option
            key=${mode}
            value=${mode}
            selected=${mode === value}
            disabled=${!modes.includes(mode)}
          >
            ${labels[mode] || mode}
          </option>`
      )}
    </select>
  </label>`;

const backText = ({ artist, title, stopped }) =>
  stopped ? 'the queue as it was' : songName({ artist, title }) || 'what played before';

export const PlayerBar = ({ player, queueOpen, onQueue, onOpen }) => {
  const { known, shown, players, back, busy } = player;
  if (!shown) {
    return html`<footer class="player" aria-label="Player">
      <p class="dim">${known ? 'Neither MPD nor Spotify is running.' : 'Asking the players...'}</p>
    </footer>`;
  }
  const { track, state } = shown;
  const playing = state === 'playing';
  return html`<footer class="player" aria-label="Player">
    <div class="now">
      ${
        track &&
        html`<${Image} src=${track.songId ? coverUrl(track.songId, 96) : track.artUrl || ''} />`
      }
      <div>
        ${
          track
            ? html`${
                  track.songId
                    ? html`<button
                        type="button"
                        class="title"
                        title=${track.title}
                        onClick=${() => onOpen(track.songId)}
                      >
                        ${track.title}
                      </button>`
                    : html`<strong title="Not in the library">${track.title}</strong>`
                }
                <span class="dim">
                  ${
                    track.artistKey
                      ? html`<a href=${href('artists', track.artistKey)}>${track.artist}</a>`
                      : track.artist
                  }
                </span>`
            : html`<span class="dim">Nothing plays in ${shown.name}</span>`
        }
      </div>
    </div>
    <div class="transport">
      <div class="controls">
        <${IconButton}
          icon="prev"
          label="Previous song"
          disabled=${busy || !track}
          onClick=${() => player.control('prev')}
        />
        <${IconButton}
          icon=${playing ? 'pause' : 'play'}
          label=${playing ? 'Pause' : 'Play'}
          disabled=${busy}
          onClick=${() => player.control('toggle')}
        />
        <${IconButton}
          icon="next"
          label="Next song"
          disabled=${busy || !track}
          onClick=${() => player.control('next')}
        />
      </div>
      ${track && html`<${Time} key=${shown.source} player=${player} />`}
    </div>
    <div class="settings">
      ${
        players.length > 1 &&
        html`<div class="choice" role="group" aria-label="Player shown">
          ${players.map(
            ({ source, name }) =>
              html`<button
                type="button"
                key=${source}
                title=${name}
                aria-pressed=${source === shown.source}
                onClick=${() => player.choose(source)}
              >
                ${names[source]}
              </button>`
          )}
        </div>`
      }
      <${Mode}
        label="Shuffle"
        modes=${shown.shuffleModes}
        labels=${shuffleLabels}
        value=${shown.shuffle}
        disabled=${busy}
        onSet=${mode => player.control('shuffle', mode)}
      />
      <${Mode}
        label="Repeat"
        modes=${shown.repeatModes.filter(mode => mode !== 'back' || back)}
        labels=${repeatLabels}
        value=${shown.repeat}
        disabled=${busy}
        onSet=${mode => player.control('repeat', mode)}
      />
      ${
        shown.volume !== null &&
        html`<label class="volume">
          Volume
          <${Slider}
            key=${shown.source}
            value=${shown.volume}
            max=${100}
            label="Volume"
            text=${`${shown.volume}%`}
            onSet=${percent => player.control('vol', percent)}
          />
        </label>`
      }
      ${
        back &&
        html`<button
          type="button"
          class="action"
          disabled=${busy}
          title=${`Back to ${backText(back)} in ${names[back.source]}`}
          onClick=${player.goBack}
        >
          Go back
        </button>`
      }
      <button type="button" class="action" aria-expanded=${queueOpen} onClick=${onQueue}>
        Queue
      </button>
    </div>
  </footer>`;
};

// what comes next in the player shown, asked again when another song plays or the queue changed
export const QueuePanel = ({ player, onOpen, onClose }) => {
  const { shown, back, busy } = player;
  const source = shown ? shown.source : null;
  const [state, setState] = useState({ data: null, error: null });
  const track = (shown && shown.track) || {};
  const place = shown && shown.queue ? `${shown.queue.position}/${shown.queue.length}` : '';
  const [changes, setChanges] = useState(0);
  const close = useRef(null);
  useEffect(() => close.current.focus({ preventScroll: true }), []);
  useEffect(() => {
    let wanted = true;
    if (source) {
      api(`/api/player/queue?source=${source}`).then(
        data => wanted && setState({ data, error: null }),
        err => wanted && setState({ data: null, error: err.message })
      );
    }
    return () => {
      wanted = false;
    };
  }, [source, track.songId, track.title, place, shown && shown.shuffle, changes]);

  const data = state.data && state.data.source === source ? state.data : null;
  const act = async (id, action) => {
    await player.entry(id, action);
    setChanges(count => count + 1);
  };
  const left = data && data.length ? data.length - (data.current || 0) - data.tracks.length : 0;
  return html`<aside
    class="panel queue"
    aria-label="Queue"
    onKeyDown=${event => event.key === 'Escape' && onClose()}
  >
    <button type="button" class="close" ref=${close} onClick=${onClose}>Close</button>
    <h2>${source ? `Next in ${shown.name}` : 'Queue'}</h2>
    ${back && html`<p class="dim">Before this: ${backText(back)}, in ${names[back.source]}</p>`}
    ${
      source === 'mpd' &&
      shown.shuffle === 'on' &&
      html`<p class="dim">
        Shuffle is on: MPD picks from the whole queue, in an order of its own.
      </p>`
    }
    ${!source && html`<p class="dim">Neither MPD nor Spotify is running.</p>`}
    ${source && !data && pending({ data: null, error: state.error })}
    ${
      data &&
      (data.tracks.length === 0
        ? html`<p class="dim">Nothing. Add songs with Add to queue.</p>`
        : html`<ol>
            ${data.tracks.map(
              (entry, i) =>
                html`<li key=${entry.id || i}>
                  ${
                    entry.songId
                      ? html`<button
                          type="button"
                          class="title"
                          onClick=${() => onOpen(entry.songId)}
                        >
                          ${entry.title}
                        </button>`
                      : html`<span class="title">${entry.title}</span>`
                  }
                  <span class="dim"
                    >${[entry.artist, clock(entry.duration)].filter(Boolean).join(', ')}</span
                  >
                  ${
                    entry.id &&
                    html`<span class="buttons">
                      <button
                        type="button"
                        class="action"
                        disabled=${busy}
                        aria-label=${`Play ${entry.title} now`}
                        onClick=${() => act(entry.id, 'jump')}
                      >
                        Play
                      </button>
                      <button
                        type="button"
                        class="action"
                        disabled=${busy}
                        aria-label=${`Remove ${entry.title} from the queue`}
                        onClick=${() => act(entry.id, 'remove')}
                      >
                        Remove
                      </button>
                    </span>`
                  }
                </li>`
            )}
          </ol>`)
    }
    ${left > 0 && html`<p class="dim">And ${plural(left, 'more song')}</p>`}
  </aside>`;
};
