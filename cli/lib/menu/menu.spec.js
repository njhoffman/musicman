const _ = require('lodash');
const { EventEmitter } = require('events');
const { expect } = require('chai');

const { Menu, clock, controlKeys, notifyNotice, progressBar } = require('./menu.js');
const { panelView } = require('./rofi.js');

describe('Menu', () => {
  const track = { title: 'Song', artist: 'Artist', album: 'Album', position: 61, duration: 200 };
  // a player with a fixed state that records the controls used
  const fakePlayer = (source, state, extra = {}) => {
    const calls = [];
    const record =
      name =>
      async (...args) => {
        calls.push([name, ...args]);
      };
    // a playing fake moves on with each read, like a playing player (choosePlayer checks Spotify's)
    let reads = 0;
    const moving = current =>
      state === 'playing' && current
        ? { ...current, position: (current.position || 0) + (reads += 0.06) }
        : current;
    return {
      calls,
      source,
      name: source === 'mpd' ? 'MPD' : 'Spotify',
      state: async () => {
        const result = { state, volume: 50, track, ...extra };
        return { ...result, track: moving(result.track) };
      },
      toggle: record('toggle'),
      next: record('next'),
      prev: record('prev'),
      seek: record('seek'),
      volume: record('volume')
    };
  };
  // a view answering each menu from picks in turn, then dismissing it; menus are kept
  const fakeView = picks => {
    const menus = [];
    const view = async menu => {
      menus.push(menu);
      return picks.length ? picks.shift() : null;
    };
    return { menus, view };
  };
  const menuWith = ({ players, view, ...rest }) =>
    new Menu({
      players,
      view,
      cover: async () => '/cover.jpg',
      settle: 0,
      notify: async () => {},
      ...rest
    });

  it('should show the source, the song and the same controls for MPD and Spotify', async () => {
    const layouts = [];
    for (const source of ['mpd', 'spotify']) {
      const { menus, view } = fakeView([]);
      await menuWith({ players: [fakePlayer(source, 'playing')], view }).open();
      const [menu] = menus;
      expect(menu.title).to.equal(source === 'mpd' ? '  MPD' : '  Spotify');
      const [title, artist, progress] = menu.message.split('\n');
      expect(title).to.equal('<span font_size="large"><b>Song</b></span>');
      expect(artist).to.equal('<b>Artist</b>  ·  <span alpha="65%">Album</span>');
      expect(progress).to.match(/^▶ {2}1:01 {2}<span.*<\/span> {2}3:20$/);
      // the player's own volume is not shown: the audio output's is what matters
      expect(menu.status).to.deep.equal([`<b>${source === 'mpd' ? 'MPD' : 'Spotify'}</b>`]);
      expect(menu.cover).to.equal('/cover.jpg');
      layouts.push(menu.entries.map(({ key, label }) => [key, label]));
    }
    expect(layouts[0]).to.deep.equal(layouts[1]);
    expect(layouts[0].map(([key]) => key)).to.deep.equal([
      'comma',
      't',
      'period',
      'less',
      'greater',
      'p'
    ]);
  });

  it('should open with next selected and the buttons in two rows', async () => {
    const { menus, view } = fakeView([]);
    await menuWith({ players: [fakePlayer('spotify', 'playing')], view }).open();
    expect(menus[0].selected).to.equal(2);
    expect(menus[0].columns).to.equal(3);
  });

  it('should draw the progress bar in accent, the played part filled', () => {
    expect(progressBar(50, 100, '#fff', 11)).to.equal(
      '<span foreground="#fff">━━━━━●</span><span alpha="35%">─────</span>'
    );
    expect(progressBar(0, 0, '#fff', 3)).to.include('●</span><span alpha="35%">──</span>');
  });

  it('should offer back to the song of the back point, hidden without one', async () => {
    const ran = [];
    const back = point => ({
      point: async () => point,
      run: async () => ran.push('back')
    });
    const none = fakeView([]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      view: none.view,
      back: back(null)
    }).open();
    expect(none.menus[0].entries.find(({ key }) => key === 'b')).to.equal(undefined);
    // its key stays bound, for when there is one
    const some = fakeView([{ key: 'b' }, { key: 'q' }]);
    await menuWith({
      players: [fakePlayer('spotify', 'playing')],
      view: some.view,
      back: back('Band - Main')
    }).open();
    expect(some.menus[0].entries.find(({ key }) => key === 'b')).to.include({
      caption: 'back to Band - Main'
    });
    expect(none.menus[0].bound).to.include('b').and.to.deep.equal(some.menus[0].bound);
    expect(ran).to.deep.equal(['back']);
  });

  describe('shuffle, repeat, and reshuffle', () => {
    // a Spotify player with shuffle and repeat, recording the modes set
    const modePlayer = (shuffle, repeat) => {
      const player = fakePlayer('spotify', 'playing', { shuffle, repeat });
      player.shuffle = async mode => player.calls.push(['shuffle', mode]);
      player.repeat = async mode => player.calls.push(['repeat', mode]);
      return player;
    };
    const orderOf = menu => menu.entries.find(({ key }) => key === 'p');
    const modesOf = menu => orderOf(menu).direct;

    it('should show the shuffle and repeat state and highlight modes that are on', async () => {
      const { menus, view } = fakeView([]);
      await menuWith({ players: [modePlayer(true, 'playlist')], view }).open();
      expect(orderOf(menus[0])).to.include({
        label: 'play order',
        caption: 'play order',
        icon: '\uf074 \uf01e',
        active: true,
        disabled: false
      });
      expect(orderOf(menus[0]).hint).to.match(/^shuffle on {3}· {3}repeat playlist/);
      expect(modesOf(menus[0]).map(({ key }) => key)).to.deep.equal(['u', 'r', 'o']);

      const off = fakeView([]);
      await menuWith({ players: [modePlayer(false, 'off')], view: off.view }).open();
      expect(orderOf(off.menus[0])).to.include({ caption: 'in order', active: false });

      const one = fakeView([]);
      await menuWith({ players: [modePlayer(false, 'track')], view: one.view }).open();
      expect(orderOf(one.menus[0])).to.include({ caption: 'repeat 1', icon: '\uf01e' });
    });

    it('should toggle shuffle and step repeat to the next mode', async () => {
      const player = modePlayer(true, 'playlist');
      const { view } = fakeView([{ key: 'u' }, { key: 'r' }]);
      await menuWith({ players: [player], view }).open();
      expect(player.calls).to.deep.equal([
        ['shuffle', 'toggle'],
        ['repeat', 'track']
      ]);
    });

    it('should disable the modes for a player without them (MPD)', async () => {
      const { menus, view } = fakeView([{ key: 'u' }]);
      const reshuffle = { source: async () => 'Liked Songs', run: async () => {} };
      await menuWith({ players: [fakePlayer('mpd', 'playing')], view, reshuffle }).open();
      expect(modesOf(menus[0]).map(({ disabled }) => disabled)).to.deep.equal([true, true, true]);
    });

    it('should reshuffle the last source, disabled until there is one', async () => {
      const runs = [];
      const none = fakeView([]);
      await menuWith({
        players: [modePlayer(false, 'off')],
        view: none.view,
        reshuffle: { source: async () => null, run: async () => runs.push('run') }
      }).open();
      expect(modesOf(none.menus[0])[2]).to.include({ disabled: true });

      const { menus, view } = fakeView([{ key: 'o' }]);
      await menuWith({
        players: [modePlayer(false, 'off')],
        view,
        reshuffle: { source: async () => "Nick's Picks", run: async () => runs.push('run') }
      }).open();
      expect(modesOf(menus[0])[2]).to.include({
        disabled: false
      });
      expect(orderOf(menus[0]).hint).to.include("o reshuffle Nick's Picks");
      expect(runs).to.deep.equal(['run']);
    });
  });

  it('should run the control picked by index or key and stay open until q', async () => {
    const player = fakePlayer('spotify', 'playing');
    const { menus, view } = fakeView([2, { key: 'less' }, { key: 'greater' }, { key: 'q' }]);
    await menuWith({ players: [player], view }).open();
    expect(player.calls).to.deep.equal([['next'], ['seek', -30], ['seek', 30]]);
    expect(menus).to.have.length(4);
  });

  it('should control the player that plays, Spotify when both do, without a switch button', async () => {
    const spotify = fakePlayer('spotify', 'paused');
    const mpd = fakePlayer('mpd', 'playing');
    const { menus, view } = fakeView([{ key: 't' }]);
    await menuWith({ players: [spotify, mpd], view }).open();
    expect(menus[0].title).to.include('MPD');
    expect(mpd.calls).to.deep.equal([['toggle']]);
    expect(menus[0].keys).to.deep.equal(['q', 'H', 'L']);

    const both = fakeView([]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing'), fakePlayer('spotify', 'playing')],
      view: both.view
    }).open();
    expect(both.menus[0].title).to.include('Spotify');
  });

  it('should do nothing for a disabled button, and announce a failed action without closing', async () => {
    const player = fakePlayer('mpd', 'playing', { track: null });
    player.next = async () => {
      throw new Error('MPD went away');
    };
    const notes = [];
    const { menus, view } = fakeView([{ key: 'less' }, { key: 'period' }]);
    await menuWith({
      players: [player],
      view,
      notify: async message => notes.push(message)
    }).open();
    expect(menus[0].entries.find(({ key }) => key === 'less').disabled).to.equal(true);
    expect(player.calls).to.be.empty;
    expect(notes).to.deep.equal(['MPD went away']);
    expect(menus).to.have.length(3);
  });

  it('should announce a notice an action returns once, also from a choice of a second menu', async () => {
    const notes = [];
    const errors = [];
    const { view } = fakeView([{ key: 'g' }, 0, null, { key: 'q' }]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      view,
      notify: async m => errors.push(m),
      notice: async m => notes.push(m),
      songActions: {
        song: async () => ({}),
        entries: async () => [
          {
            key: 'g',
            label: 'Rate',
            choices: async () => [{ label: '5.0', run: async () => ({ notice: 'not moved' }) }]
          }
        ]
      }
    }).open();
    expect(notes).to.deep.equal(['not moved']);
    expect(errors).to.be.empty;
  });

  it('should fail with a notification when neither player is running', async () => {
    const notes = [];
    const stopped = { ...fakePlayer('mpd', null), state: async () => ({ state: null }) };
    await menuWith({
      players: [stopped],
      view: fakeView([]).view,
      notify: async m => notes.push(m)
    })
      .open()
      .then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('Neither MPD nor Spotify is running')
      );
    expect(notes).to.deep.equal(['Neither MPD nor Spotify is running']);
  });

  it('should add the song buttons and details of songActions after the controls and modes', async () => {
    const ran = [];
    const songActions = {
      song: async () => ({ file: '/m/a.mp3', details: ['★★★★  4.0'], status: ['in library'] }),
      entries: async ({ song }) => [
        { label: `tag ${song.file}`, key: 'a', run: async () => ran.push('a') }
      ]
    };
    const { menus, view } = fakeView([{ key: 'a' }]);
    await menuWith({ players: [fakePlayer('spotify', 'playing')], view, songActions }).open();
    expect(menus[0].message).to.include('★★★★  4.0');
    expect(menus[0].status).to.include('in library');
    expect(menus[0].entries[6]).to.include({ label: 'tag /m/a.mp3' });
    expect(ran).to.deep.equal(['a']);
  });

  it("should put the smart and playlist buttons after the song's tags and rating buttons", async () => {
    const songActions = {
      song: async () => ({ file: '/m/a.mp3' }),
      entries: async () =>
        ['details', 'grouping', 'tags', 'rating 4.0', 'rating 5.0', 'like'].map(label => ({
          label,
          run: async () => {}
        }))
    };
    const { menus, view } = fakeView([]);
    view.prompt = async () => null;
    const opener = { open: async () => {} };
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      view,
      songActions,
      smart: opener,
      playlists: opener
    }).open();
    const labels = menus[0].entries.map(({ label }) => label);
    const at = label => labels.indexOf(label);
    expect(at('rating 4.0')).to.equal(at('tags') + 1);
    expect(at('smart')).to.equal(at('rating 5.0') + 1);
    expect(at('playlist')).to.equal(at('rating 5.0') + 2);
    expect(at('like')).to.equal(at('playlist') + 1);
    expect(at('save')).to.be.below(at('details'));
  });

  it('should draw the menu again when the song changes while it is open', async () => {
    const tracks = [
      { ...track, title: 'First', trackId: 't1' },
      { ...track, title: 'Second', trackId: 't2' }
    ];
    let calls = 0;
    const player = {
      ...fakePlayer('spotify', 'playing'),
      // the first draw and its first checks see the first track, later ones the second
      state: async () => {
        calls += 1;
        return { state: 'playing', volume: 50, track: tracks[calls < 4 ? 0 : 1] };
      }
    };
    const menus = [];
    // stays open until aborted for a redraw, the second menu is dismissed
    const view = menu =>
      new Promise(resolve => {
        menus.push(menu);
        if (menus.length > 1) {
          resolve(null);
        } else {
          menu.signal.addEventListener('abort', () => resolve({ redraw: true }));
        }
      });
    await new Menu({
      players: [player],
      view,
      cover: async () => null,
      settle: 0,
      follow: 2,
      notify: async () => {}
    }).open();
    expect(menus.map(menu => /<b>(\w+)<\/b>/.exec(menu.message)[1])).to.deep.equal([
      'First',
      'Second'
    ]);
  });

  it('should leave the menu open without following when follow is 0', async () => {
    const { menus, view } = fakeView([]);
    await menuWith({ players: [fakePlayer('mpd', 'playing')], view, follow: 0 }).open();
    expect(menus[0].signal).to.equal(undefined);
  });

  it('should open the choices of an entry as a second menu, and go back on Escape', async () => {
    const ran = [];
    const songActions = {
      song: async () => ({}),
      entries: async () => [
        {
          label: 'grouping',
          key: 'g',
          choices: async () => [
            { label: 'Rock', run: async () => ran.push('Rock') },
            { label: 'Jazz', disabled: true, run: async () => ran.push('Jazz') }
          ]
        }
      ]
    };
    // g opens the choices, 0 picks Rock; g again, Escape (null) goes back; g, the disabled Jazz
    const { menus, view } = fakeView([
      { key: 'g' },
      0,
      { key: 'g' },
      null,
      { key: 'g' },
      1,
      { key: 'q' }
    ]);
    await menuWith({ players: [fakePlayer('mpd', 'playing')], view, songActions }).open();
    expect(ran).to.deep.equal(['Rock']);
    expect(menus[1].title).to.match(/grouping$/);
    expect(menus[1].entries.map(({ label }) => label)).to.deep.equal(['Rock', 'Jazz']);
    expect(menus[1]).to.include({ columns: 4, plain: true });
    // typing filters a submenu, so q is not bound there
    expect(menus[1].keys).to.deep.equal([]);
    expect(menus).to.have.length(7);
  });

  it('should keep a stay submenu open after a pick, drawn again from the song read anew', async () => {
    let tagged = false;
    const songActions = {
      song: async () => ({ details: [tagged ? 'is-tagged' : 'not-tagged'] }),
      entries: async () => [
        {
          label: 'tags',
          key: 'e',
          stay: true,
          columns: 6,
          choices: async () => [
            {
              label: 'Study',
              active: tagged,
              run: async () => {
                tagged = !tagged;
              }
            },
            { label: 'Off', disabled: true, run: async () => expect.fail('disabled') },
            { label: 'Info' }
          ]
        }
      ]
    };
    // e opens tags, 0 toggles Study (menu stays), 1 is disabled (stays), Escape goes back; e, then 2
    // has no run and goes back
    const { menus, view } = fakeView([{ key: 'e' }, 0, 1, null, { key: 'e' }, 2, { key: 'q' }]);
    await menuWith({ players: [fakePlayer('mpd', 'playing')], view, songActions }).open();
    expect(tagged).to.equal(true);
    expect(menus.map(({ title }) => (title.includes('tags') ? 'tags' : 'main'))).to.deep.equal([
      'main',
      'tags',
      'tags',
      'tags',
      'main',
      'tags',
      'main'
    ]);
    expect(menus[1].message).to.include('not-tagged');
    expect(menus[2].message).to.include('is-tagged');
    expect(menus[2].entries[0].active).to.equal(true);
    expect(menus[1].columns).to.equal(6);
  });

  // a view that can change an open menu: picks are handed out one per next(), each opening kept
  // each after pace ms, with which changes are done before the next pick
  const liveView = (picks, { update = async () => true, pace = null } = {}) => {
    const log = [];
    const view = async menu => {
      log.push(['choices', menu]);
      return picks.length ? picks.shift() : null;
    };
    view.open = menu => {
      log.push(['open', menu]);
      return {
        next: async () => {
          if (pace !== null) {
            await new Promise(resolve => setTimeout(resolve, pace));
          }
          return picks.length ? picks.shift() : null;
        },
        update: async next => {
          log.push(['update', next]);
          return update(next);
        },
        wait: async indexes => {
          log.push(['wait', indexes]);
          return () => log.push(['done']);
        },
        close: async () => log.push(['close'])
      };
    };
    return { log, view, steps: () => log.map(([step]) => step) };
  };

  it('should step the value of the button under the cursor with H and L', async () => {
    const calls = [];
    const player = {
      ...fakePlayer('mpd', 'playing', { shuffle: false, repeat: 'playlist' }),
      shuffleModes: ['off', 'on', 'albums'],
      repeatModes: ['off', 'playlist', 'back'],
      shuffle: async mode => calls.push(['shuffle', mode]),
      repeat: async mode => calls.push(['repeat', mode])
    };
    const step = (key, index) => ({ key, index });
    // play order is the 6th button, which steps shuffle; next has no value
    const picks = [step('L', 5), step('H', 5), step('L', 2)];
    const { view } = fakeView([...picks]);
    await menuWith({ players: [player], view }).open();
    const expected = [
      ['shuffle', 'on'],
      // from the mode just set, though the player still reports the one before
      ['shuffle', 'off']
    ];
    expect(calls).to.deep.equal(expected);
    expect(player.calls).to.deep.equal([]);
    // the same where the menu stays open
    calls.length = 0;
    const live = liveView([...picks]);
    await menuWith({ players: [player], view: live.view }).open();
    expect(calls).to.deep.equal(expected);
  });

  it('should open a menu of every play order on Enter or its key', async () => {
    const calls = [];
    const player = {
      ...fakePlayer('spotify', 'playing', { shuffle: true, repeat: 'playlist' }),
      shuffle: async mode => calls.push(mode),
      repeat: async mode => calls.push(mode)
    };
    const reshuffle = { source: async () => 'Mix', run: async () => calls.push('reshuffled') };
    const picks = [5, 0, { key: 'p' }, 2, 5, 5, { key: 'r' }];
    const { menus, view } = fakeView([...picks]);
    await menuWith({ players: [player], view, reshuffle }).open();
    expect(calls).to.deep.equal(['off', 'reshuffled', 'track', 'off']);
    const labels = menus[1].entries.map(({ label, active }) => [label, active]);
    expect(labels).to.deep.equal([
      ['shuffle off', false],
      ['shuffle on', true],
      ['reshuffle Mix', false],
      ['repeat off', false],
      ['repeat playlist', true],
      ['repeat track', false]
    ]);
    expect(menus[1]).to.include({ columns: 3 });
    // in a menu that stays open a key shows its change on the button
    calls.length = 0;
    const live = liveView([{ key: 'u' }, 5, 4, { key: 'q' }]);
    await menuWith({ players: [player], view: live.view }).open();
    expect(calls).to.deep.equal(['toggle', 'track']);
    expect(live.log.find(([name]) => name === 'wait')[1]).to.deep.equal([5]);
  });

  it("should name musicman's reshuffle and a smart shuffle, and step from them", async () => {
    const calls = [];
    const opened = async ({ shuffle, smart = false, playing = false }, picks = []) => {
      const { menus, view } = fakeView(picks);
      await menuWith({
        players: [
          {
            ...fakePlayer('spotify', 'playing', { shuffle, repeat: 'off' }),
            shuffle: async mode => calls.push(mode),
            repeat: async () => {}
          }
        ],
        view,
        reshuffle: {
          source: async () => 'Mix',
          run: async () => calls.push('reshuffled'),
          playing: () => playing,
          smart: () => smart
        }
      }).open();
      const { caption, active } = menus[0].entries[5];
      return { caption, active };
    };
    expect(await opened({ shuffle: true }, [{ key: 'L', index: 5 }])).to.include({
      caption: 'shuffle'
    });
    expect(await opened({ shuffle: true, smart: true }, [{ key: 'L', index: 5 }])).to.include({
      caption: 'smart shuffle',
      active: true
    });
    expect(await opened({ shuffle: false, playing: true }, [{ key: 'L', index: 5 }])).to.include({
      caption: 'reshuffled'
    });
    expect(calls).to.deep.equal(['off', 'off', 'on']);
  });

  // Spotify reports Smart Shuffle with shuffle_state false; a shuffle set from the menu ends it
  it('should show Smart Shuffle with shuffle off, and forget it once the menu sets shuffle', async () => {
    const calls = [];
    const opened = async picks => {
      const { menus, view } = fakeView(picks);
      await menuWith({
        players: [
          {
            ...fakePlayer('spotify', 'playing', { shuffle: false, repeat: 'off' }),
            shuffle: async mode => calls.push(mode),
            repeat: async () => {}
          }
        ],
        view,
        reshuffle: {
          source: async () => 'Mix',
          run: async () => calls.push('reshuffled'),
          playing: () => true,
          smart: () => true,
          forgetSmart: () => calls.push('forgot')
        }
      }).open();
      return menus[0].entries[5];
    };
    expect(await opened([])).to.include({ caption: 'smart shuffle', active: true });
    expect(calls).to.deep.equal([]);
    await opened([{ key: 'L', index: 5 }]);
    expect(calls).to.deep.equal(['on', 'forgot']);
  });

  it('should show where the song plays from and its timed lyrics in the status', async () => {
    const lines = async answers => {
      const { menus, view } = fakeView([]);
      await menuWith({ players: [fakePlayer('mpd', 'playing')], view, ...answers }).open();
      return menus[0].status.slice(1);
    };
    const lyrics = (kind, source) => async () => ({ kind, source });
    expect(await lines({ from: async () => 'R&B', lyrics: lyrics('words', 'netease') })).to.eql([
      'R&amp;B',
      '\uf130  netease'
    ]);
    expect(await lines({ lyrics: lyrics('lines', 'lrclib') })).to.eql(['\uf001  lrclib']);
    expect(await lines({ lyrics: lyrics('plain', 'file') })).to.eql([]);
    expect(await lines({ lyrics: lyrics('instrumental', 'file') })).to.eql([
      '\u{f067d} (instrumental)'
    ]);
    expect(await lines({})).to.eql([]);
    expect((await lines({ from: async () => 'x'.repeat(50) }))[0]).to.have.length(32);
  });

  it('should edit a line of the details with its key, and stay there', async () => {
    const saved = [];
    const notes = [];
    const songActions = {
      song: async () => ({}),
      entries: async () => [
        {
          label: 'details',
          key: 'i',
          editKey: 'e',
          choices: async () => [
            { label: 'file', field: 'file', run: async () => {} },
            {
              label: 'artist',
              field: 'artist',
              edit: { value: 'Old', save: async text => saved.push(text) }
            },
            {
              label: 'genre',
              field: 'genre',
              edit: { value: 'Pop', clears: true, save: async text => saved.push(['genre', text]) }
            }
          ]
        }
      ]
    };
    const edit = index => ({ key: 'e', index });
    const { menus, view } = fakeView([
      { key: 'i' },
      edit(1),
      edit(1),
      edit(1),
      edit(1),
      edit(2),
      edit(0),
      null,
      { key: 'q' }
    ]);
    const prompts = [];
    const answers = [' New ', 'Old', null, ' ', ' '];
    view.prompt = async menu => {
      prompts.push(menu);
      return answers.shift();
    };
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      view,
      songActions,
      notice: async text => notes.push(text)
    }).open();
    expect(prompts).to.have.length(5);
    expect(prompts[0]).to.include({ title: 'Edit artist', value: 'Old' });
    // an unchanged value and a dismissed prompt write nothing
    // and an empty one takes off a tag that may be
    expect(saved).to.deep.equal(['New', ['genre', '']]);
    expect(notes).to.deep.equal(['file cannot be edited']);
    expect(menus[2]).to.include({ plain: true, selected: 1 });
  });

  it("should save MPD's queue under a name that is asked for", async () => {
    const saved = [];
    const notes = [];
    const { menus, view } = fakeView([{ key: 's' }, 2, { key: 'q' }]);
    view.prompt = async ({ value }) => `${value} night`;
    const open = (player, withView) =>
      menuWith({
        players: [player],
        view: withView,
        save: {
          suggest: async () => 'Rainy',
          run: async (to, name) => {
            saved.push([to, name]);
            return 'saved';
          }
        },
        notice: async text => notes.push(text)
      }).open();
    await open(fakePlayer('mpd', 'playing', { queue: { position: 1, length: 3 } }), view);
    expect(menus[1].entries.map(({ label }) => label)).to.deep.equal(['Spotify', 'MPD', 'both']);
    expect(saved).to.deep.equal([[['spotify', 'mpd'], 'Rainy night']]);
    expect(notes).to.deep.equal(['saved']);
    const spotify = fakeView([]);
    spotify.view.prompt = view.prompt;
    await open(fakePlayer('spotify', 'playing'), spotify.view);
    expect(spotify.menus[0].entries.find(({ key }) => key === 's')).to.equal(undefined);
  });

  it('should close for the smart playlists, then open again', async () => {
    const opened = [];
    const smart = {
      open: async (shownView, tell) => {
        opened.push(shownView);
        await tell('Saved best');
      }
    };
    const notes = [];
    const live = liveView([{ key: 'm' }]);
    live.view.prompt = async () => null;
    const deps = {
      players: [fakePlayer('mpd', 'playing')],
      smart,
      notice: async text => notes.push(text)
    };
    await menuWith({ ...deps, view: live.view }).open();
    expect(opened).to.deep.equal([live.view]);
    expect(notes).to.deep.equal(['Saved best']);
    expect(live.steps().filter(step => step === 'open')).to.have.length(2);
    expect(live.steps()[1]).to.equal('close');
    const { menus, view } = fakeView([{ key: 'm' }, { key: 'q' }]);
    view.prompt = async () => null;
    await menuWith({ ...deps, view }).open();
    expect(menus[0].entries.find(({ key }) => key === 'm').label).to.equal('smart');
    expect(opened).to.have.length(2);
  });

  it('should close for the playlists of both players, then open again', async () => {
    const opened = [];
    const playlists = {
      open: async (shownView, tell, icons) => {
        opened.push(icons);
        await tell('Playing hot in MPD');
      }
    };
    const notes = [];
    const live = liveView([{ key: 'n' }]);
    await menuWith({
      players: [fakePlayer('spotify', 'playing')],
      playlists,
      notice: async text => notes.push(text),
      view: live.view
    }).open();
    expect(opened).to.have.length(1);
    expect(_.keys(opened[0])).to.deep.equal(['spotify', 'mpd']);
    expect(notes).to.deep.equal(['Playing hot in MPD']);
    expect(live.steps().filter(step => step === 'open')).to.have.length(2);
    const { menus, view } = fakeView([{ key: 'q' }]);
    await menuWith({ players: [fakePlayer('mpd', 'paused')], playlists, view }).open();
    expect(menus[0].entries.find(({ key }) => key === 'n').label).to.equal('playlist');
    // without the playlists there is no button
    const without = fakeView([{ key: 'q' }]);
    await menuWith({ players: [fakePlayer('mpd', 'paused')], view: without.view }).open();
    expect(without.menus[0].entries.find(({ key }) => key === 'n')).to.be.undefined;
  });

  it('should undo the last press with z, shown only while there is one', async () => {
    let pressed = true;
    const notes = [];
    const undo = {
      available: () => pressed,
      run: async () => {
        pressed = false;
        return { notice: 'Undid rating=5.0 Artist - Song' };
      }
    };
    const { menus, view } = fakeView([{ key: 'z' }, { key: 'q' }]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      undo,
      notice: async text => notes.push(text),
      view
    }).open();
    const shown = menu => _.find(menu.entries, { key: 'z' });
    expect(shown(menus[0])).to.include({ label: 'undo' });
    expect(notes).to.deep.equal(['Undid rating=5.0 Artist - Song']);
    expect(shown(_.last(menus))).to.satisfy(entry => !entry || entry.hidden);
  });

  it('should open the video with v when the song has one, closing a menu left open', async () => {
    const opened = [];
    const video = {
      available: async () => true,
      run: async () => {
        opened.push('video');
        return { quit: true, notice: 'Video at 1:03' };
      }
    };
    const notes = [];
    // the pick after v is never asked for: the menu closed
    const picks = [{ key: 'v' }, { key: 'n' }];
    const live = liveView(picks);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      video,
      notice: async text => notes.push(text),
      view: live.view
    }).open();
    expect(opened).to.deep.equal(['video']);
    expect(notes).to.deep.equal(['Video at 1:03']);
    expect(live.steps()).to.include('close');
    expect(picks).to.deep.equal([{ key: 'n' }]);
    // without a video there is no button
    const { menus, view } = fakeView([{ key: 'q' }]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      video: { ...video, available: async () => false },
      view
    }).open();
    expect(_.find(menus[0].entries, { key: 'v' })).to.be.undefined;
  });

  it('should escape markup in notices, which dunst would read', async () => {
    const calls = [];
    await notifyNotice('Playing Ambient & Instrumental <live>', {
      exec: (cmd, args, done) => {
        calls.push(args);
        done();
      }
    });
    expect(calls[0].at(-1)).to.equal('Playing Ambient &amp; Instrumental &lt;live&gt;');
  });

  describe('choosing several tags', () => {
    const mark = index => ({ key: 'Shift+Return', index });
    // a tags menu that is opened, takes picks, and is left; what it ran, and the tags menus drawn
    const choosing = async picks => {
      const on = new Set(['Study']);
      const ran = [];
      const songActions = {
        song: async () => ({}),
        entries: async () => [
          {
            label: 'tags',
            key: 'e',
            stay: true,
            apply: async flipped => {
              ran.push(['apply', flipped.map(({ label }) => label)]);
              flipped.forEach(({ label }) => on[on.has(label) ? 'delete' : 'add'](label));
            },
            // the ones that are on come first, which changes the order as they are toggled
            choices: async () =>
              [
                ...['Study', 'Hot'].map(label => ({
                  label,
                  field: 'context',
                  value: label,
                  key: label === 'Hot' ? 'Alt+s' : undefined,
                  active: on.has(label),
                  run: async () => {
                    ran.push(['run', label]);
                    on[on.has(label) ? 'delete' : 'add'](label);
                  }
                })),
                { label: 'Off', disabled: true }
              ].sort((a, b) => Boolean(b.active) - Boolean(a.active))
          }
        ]
      };
      const { log, view } = liveView([{ key: 'e' }, ...picks, null, null], { pace: 15 });
      await menuWith({ players: [fakePlayer('mpd', 'playing')], view, songActions }).open();
      const drawn = log.filter(([, menu]) => menu && menu.plain).map(([, menu]) => menu);
      return { ran, drawn };
    };
    const shown = menu =>
      menu.entries.map(({ label, active, marked }) => [label, Boolean(active), marked]);

    it('should flip one tag per Enter, without boxes', async () => {
      const { ran, drawn } = await choosing([1, 0, 2]);
      expect(ran).to.deep.equal([
        ['run', 'Hot'],
        ['run', 'Study']
      ]);
      expect(drawn.some(({ marking }) => marking)).to.equal(false);
      // the tags keep their places as they change
      expect(shown(drawn[2])).to.deep.equal([
        ['Study', false, false],
        ['Hot', true, false],
        ['Off', false, false]
      ]);
    });

    it('should mark tags with Shift+Enter or their key, and apply them all with Enter', async () => {
      const { ran, drawn } = await choosing([mark(0), { key: 'Alt+s' }, mark(2), 2, 1]);
      expect(drawn[1]).to.include({ marking: true });
      expect(drawn[1].title).to.match(/1 selected: Enter applies/);
      expect(shown(drawn[2])).to.deep.equal([
        ['Study', true, true],
        ['Hot', false, true],
        ['Off', false, false]
      ]);
      // applied, the menu goes back to one tag per Enter
      expect(ran).to.deep.equal([
        ['apply', ['Study', 'Hot']],
        ['run', 'Hot']
      ]);
      expect(drawn[4]).to.include({ marking: false });
    });

    it('should drop the marks on Escape, or when the last one is taken off, without applying', async () => {
      const escaped = await choosing([mark(0), null, 1]);
      expect(escaped.ran).to.deep.equal([['run', 'Hot']]);
      const unmarked = await choosing([mark(0), mark(0), { key: 'Alt+s' }]);
      expect(unmarked.ran).to.deep.equal([['run', 'Hot']]);
    });
  });

  it('should stay open through picks where rofi can, closing only for a second menu', async () => {
    const ran = [];
    const player = fakePlayer('mpd', 'playing');
    const songActions = {
      song: async () => ({}),
      entries: async () => [
        { label: 'one', key: '1', run: async () => ran.push('one') },
        { label: 'off', key: '2', disabled: true, run: async () => ran.push('off') },
        { label: 'genre', key: 'g', choices: async () => [{ label: 'Rock' }] }
      ]
    };
    const { log, view, steps } = liveView([
      { key: '1' },
      { key: '2' },
      2,
      { key: 'g' },
      null,
      null
    ]);
    await menuWith({ players: [player], view, songActions }).open();
    expect(ran).to.deep.equal(['one']);
    expect(player.calls).to.deep.equal([['next']]);
    expect(steps()).to.deep.equal([
      'open',
      // a change waits until it is drawn; next can be pressed again meanwhile
      'wait',
      'update',
      'done',
      'update',
      'close',
      'open',
      'close',
      'close',
      'open',
      'close'
    ]);
    expect(log.find(([step]) => step === 'wait')[1]).to.deep.equal([6]);
  });

  it('should show that a choice waits, and that several marked ones do', async () => {
    const ran = [];
    const songActions = {
      song: async () => ({}),
      entries: async () => [
        {
          label: 'genre',
          key: 'g',
          choices: async () => [
            { label: 'Rock', disabled: true, run: async () => ran.push('Rock') },
            { label: 'Jazz', run: async () => ran.push('Jazz') }
          ]
        },
        {
          label: 'tags',
          key: 'e',
          stay: true,
          apply: async () => ran.push('apply'),
          choices: async () =>
            ['A', 'B', 'C'].map(label => ({ label, run: async () => ran.push(label) }))
        }
      ]
    };
    const mark = index => ({ key: 'Shift+Return', index });
    const picks = [{ key: 'g' }, 1, { key: 'e' }, 2, mark(0), mark(1), 0, null, null];
    const { log, view } = liveView(picks, { pace: 15 });
    await menuWith({ players: [fakePlayer('mpd', 'playing')], view, songActions }).open();
    expect(ran).to.deep.equal(['Jazz', 'C', 'apply']);
    const waits = log.filter(([step]) => step === 'wait').map(([, indexes]) => indexes);
    expect(waits).to.deep.equal([[1], [2], [0, 1]]);
    // a disabled choice runs nothing
    const disabled = liveView([{ key: 'g' }, 0, null]);
    await menuWith({
      players: [fakePlayer('mpd', 'playing')],
      view: disabled.view,
      songActions
    }).open();
    expect(ran).to.have.length(3);
    expect(disabled.steps()).to.not.include('wait');
  });

  describe('picking tags while one is going through', () => {
    // a tags menu whose changes last until released; pick() hands it a pick
    const slow = () => {
      const on = new Set();
      const started = [];
      const waits = [];
      const drawn = [];
      const releases = [];
      const waiting = [];
      const tick = () => new Promise(resolve => setTimeout(resolve, 5));
      const songActions = {
        song: async () => ({}),
        entries: async () => [
          {
            label: 'tags',
            key: 'e',
            stay: true,
            apply: async () => {},
            choices: async () =>
              ['A', 'B', 'C'].map(label => ({
                label,
                active: on.has(label),
                run: async () => {
                  started.push(label);
                  await new Promise(resolve => releases.push(resolve));
                  on[on.has(label) ? 'delete' : 'add'](label);
                }
              }))
          }
        ]
      };
      const view = () => expect.fail('no other menu');
      view.open = () => ({
        next: () => new Promise(resolve => waiting.push(resolve)),
        update: async menu => Boolean(drawn.push(menu)),
        wait: async indexes => {
          waits.push(indexes);
          return () => {};
        },
        close: async () => {}
      });
      const menu = menuWith({ players: [fakePlayer('mpd', 'playing')], view, songActions });
      const pick = async picked => {
        waiting.pop()(picked);
        await tick();
      };
      const release = async () => {
        releases.shift()();
        await tick();
      };
      return { on, started, waits, drawn, menu, pick, release, tick };
    };

    it('should show them all waiting, and carry them out in turn', async () => {
      const { on, started, waits, drawn, menu, pick, release, tick } = slow();
      const opened = menu.open();
      await tick();
      await pick({ key: 'e' });
      await pick(0);
      await pick(2);
      expect(waits).to.deep.equal([[0], [0, 2]]);
      expect(started).to.deep.equal(['A']);
      // one that waits cannot be picked again, nor marked
      await pick(0);
      await pick({ key: 'Shift+Return', index: 2 });
      expect(waits).to.have.length(2);
      await release();
      expect(started).to.deep.equal(['A', 'C']);
      expect(waits[2]).to.deep.equal([2]);
      const { entries } = drawn[drawn.length - 1];
      expect(entries.map(({ active, waiting }) => [active, Boolean(waiting)])).to.deep.equal([
        [true, false],
        [false, false],
        [false, true]
      ]);
      await release();
      expect([...on]).to.deep.equal(['A', 'C']);
      // done, it can be picked again
      await pick(0);
      await release();
      expect([...on]).to.deep.equal(['C']);
      await pick(null);
      await pick({ key: 'q' });
      await opened;
    });

    it('should end the animation when Escape drops the marks', async () => {
      const { on, menu, release, tick } = slow();
      const rofis = [];
      let sent = 0;
      const spawnProcess = (bin, args) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stdin = { end: () => {} };
        child.kill = () => setImmediate(() => child.emit('close', 143));
        const custom = key => /\d+$/.exec(args[args.indexOf(key) - 1])[0];
        rofis.push({
          press: async (key, row = 0) => {
            const event = key === 'Return' ? 'accept' : `kb-custom-${custom(key)}`;
            child.stdout.emit('data', `${event}\t${row}\n`);
            await tick();
            await tick();
          },
          escape: async () => {
            child.emit('close', 1);
            await tick();
            await tick();
          }
        });
        return child;
      };
      menu.view = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess,
        send: async () => {
          sent += 1;
        }
      });
      const opened = menu.open();
      await tick();
      await _.last(rofis).press('e');
      const tags = _.last(rofis);
      await tags.press('Return', 0);
      await tags.press('Shift+Return', 1);
      await tags.escape();
      expect(_.last(rofis)).to.not.equal(tags);
      await release();
      await _.last(rofis).escape();
      await _.last(rofis).press('q');
      await opened;
      expect([...on]).to.deep.equal(['A']);
      const before = sent;
      await new Promise(resolve => setTimeout(resolve, 250));
      expect(sent).to.equal(before);
    });

    it('should finish them all before Escape goes back', async () => {
      const { on, menu, pick, release, tick } = slow();
      const opened = menu.open();
      await tick();
      await pick({ key: 'e' });
      await pick(0);
      await pick(1);
      await pick(null);
      await release();
      await release();
      expect([...on]).to.deep.equal(['A', 'B']);
      await pick({ key: 'q' });
      await opened;
    });
  });

  it('should draw another song in the open menu, and open a new one when it cannot', async () => {
    const tracks = ['First', 'Second', 'Third'].map(title => ({ ...track, title, trackId: title }));
    let playing = 0;
    const player = {
      ...fakePlayer('spotify', 'playing'),
      state: async () => ({ state: 'playing', volume: 50, track: tracks[playing] })
    };
    const titles = menu => /<b>(\w+)<\/b>/.exec(menu.message)[1];
    const log = [];
    let dismiss;
    const view = () => expect.fail('no second menu');
    view.open = menu => {
      log.push(`open ${titles(menu)}`);
      setTimeout(() => (playing < 2 ? (playing += 1) : dismiss(null)), 10);
      return {
        next: () => new Promise(resolve => (dismiss = resolve)),
        update: async next => {
          log.push(`update ${titles(next)}`);
          if (playing < 2) {
            setTimeout(() => (playing += 1), 10);
            return true;
          }
          return false;
        },
        close: async () => {}
      };
    };
    await menuWith({ players: [player], view, follow: 2 }).open();
    expect(log).to.deep.equal(['open First', 'update Second', 'update Third', 'open Third']);
  });

  it('should drop a song button picked while another song is being drawn, and keep the playback keys', async () => {
    const tracks = ['First', 'Second', 'Third'].map(title => ({ ...track, title, trackId: title }));
    let playing = 0;
    const toggled = [];
    const rated = [];
    const player = {
      ...fakePlayer('spotify', 'playing'),
      state: async () => ({ state: 'playing', volume: 50, track: tracks[playing] }),
      toggle: async () => toggled.push(tracks[playing].title)
    };
    let picked;
    let dropped = 0;
    // pressed as the new song is being drawn
    const pressed = { Second: { key: '5' }, Third: { key: controlKeys.toggle } };
    const view = () => expect.fail('no second menu');
    view.open = () => {
      setTimeout(() => (playing = 1), 10);
      return {
        next: () => new Promise(resolve => (picked = resolve)),
        drop: () => {
          dropped += 1;
        },
        update: async () => true,
        wait: async () => () => {},
        close: async () => {}
      };
    };
    const songActions = {
      song: async ({ track: { title } }) => {
        if (pressed[title]) {
          picked(pressed[title]);
          delete pressed[title];
          if (title === 'Second') {
            setTimeout(() => (playing = 2), 10);
          } else {
            setTimeout(() => picked(null), 30);
          }
        }
        return {};
      },
      entries: async ({ track: { title } }) => [
        { label: '5', key: '5', run: async () => rated.push(title) }
      ]
    };
    await menuWith({ players: [player], view, songActions, follow: 2 }).open();
    expect(rated).to.be.empty;
    expect(toggled).to.deep.equal(['Third']);
    expect(dropped).to.equal(2);
  });

  it('should format times as m:ss', () => {
    expect(clock(0)).to.equal('0:00');
    expect(clock(354.44)).to.equal('5:54');
  });
});
