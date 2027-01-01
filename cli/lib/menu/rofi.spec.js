const _ = require('lodash');
const { EventEmitter } = require('events');
const { expect } = require('chai');

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const {
  askRofi,
  buttonMarkup,
  buttonText,
  choiceMarkup,
  keyLabel,
  panelView,
  rasiMarkup,
  readRofiFork,
  rofiFork,
  runRofi,
  sendCommands,
  waitFrames
} = require('./rofi.js');

describe('Menu rofi', () => {
  // a spawn that records rofi's arguments and input, then exits with code and output
  const fakeSpawn = (code, output = '') => {
    const calls = [];
    const spawnProcess = (bin, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdin = {
        end: input => {
          calls.push({ bin, args, input });
          setImmediate(() => {
            if (output) {
              child.stdout.emit('data', output);
            }
            child.emit('close', code);
          });
        }
      };
      return child;
    };
    return { calls, spawnProcess };
  };

  // a rofi that stays open until killed, then closes like a process ended by a signal
  const openRofi = () => {
    const killed = [];
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdin = { end: () => {} };
      child.kill = () => {
        killed.push(true);
        setImmediate(() => child.emit('close', null));
      };
      return child;
    };
    return { killed, spawnProcess };
  };

  describe('runRofi', () => {
    it('should close rofi and resolve to redraw when the signal aborts', async () => {
      const rofi = openRofi();
      const controller = new AbortController();
      const shown = runRofi([], 'a', {
        spawnProcess: rofi.spawnProcess,
        signal: controller.signal
      });
      controller.abort();
      expect(await shown).to.deep.equal({ redraw: true });
      expect(rofi.killed).to.deep.equal([true]);

      const late = openRofi();
      const aborted = new AbortController();
      aborted.abort();
      expect(
        await runRofi([], 'a', { spawnProcess: late.spawnProcess, signal: aborted.signal })
      ).to.deep.equal({ redraw: true });
    });

    it('should resolve to the picked index, a bound key, or null when dismissed', async () => {
      expect(await runRofi([], 'a', { spawnProcess: fakeSpawn(0, '2\n').spawnProcess })).to.equal(
        2
      );
      expect(await runRofi([], 'a', { spawnProcess: fakeSpawn(1).spawnProcess })).to.equal(null);
      const keys = ['p', 'Tab'];
      expect(
        await runRofi([], 'a', { spawnProcess: fakeSpawn(11).spawnProcess, keys })
      ).to.deep.equal({
        key: 'Tab'
      });
      // with the row under the highlight, which rofi prints
      expect(
        await runRofi([], 'a', { spawnProcess: fakeSpawn(10, '3\n').spawnProcess, keys })
      ).to.deep.equal({ key: 'p', index: 3 });
    });

    it('should ask for a line of text', async () => {
      const ask = (code, output) => askRofi([], 'old', fakeSpawn(code, output));
      expect(await ask(0, 'new value\n')).to.equal('new value');
      expect(await ask(0, '\n')).to.equal('');
      expect(await ask(1)).to.equal(null);
      await ask(2).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('rofi exited with code 2')
      );
      const fake = fakeSpawn(0, 'x\n');
      const view = panelView({ spawnProcess: fake.spawnProcess, fork: 56, socketPath: null });
      await view.prompt({ title: 'Edit artist', message: 'm', value: 'Björk' });
      const [{ args }] = fake.calls;
      expect(args.slice(0, 3)).to.deep.equal(['-dmenu', '-format', 'f']);
      expect(args.slice(-2)).to.deep.equal(['-filter', 'Björk']);
      // letters type
      expect(args).to.not.include('-keys-when-empty');
      expect(args).to.not.include('-kb-row-down');
    });

    it('should move with h j k l, in a menu with a filter only where rofi tells keys from typing', async () => {
      const argsOf = async (fork, menu) => {
        const fake = fakeSpawn(1);
        await panelView({ spawnProcess: fake.spawnProcess, fork, socketPath: null })({
          title: 't',
          entries: [{ label: 'a', key: 'a' }],
          keys: ['e'],
          ...menu
        });
        return fake.calls[0].args;
      };
      const main = await argsOf(0, {});
      expect(main[main.indexOf('-kb-row-left') + 1]).to.match(/^h,/);
      expect(main).to.not.include('-keys-when-empty');
      expect(main).to.include('-kb-custom-2');
      const old = await argsOf(55, { plain: true });
      expect(old).to.not.include('-kb-row-left');
      expect(old).to.not.include('-kb-custom-1');
      const plain = await argsOf(56, { plain: true });
      expect(plain).to.include('-keys-when-empty').and.to.include('-kb-row-left');
      expect(plain).to.include('-kb-custom-2');
    });

    it('should leave out the keys an older rofi has no room for', async () => {
      const fake = fakeSpawn(1);
      const entries = [...'abcdefghijklmnopqrst'].map(key => ({ label: key, key }));
      await panelView({ spawnProcess: fake.spawnProcess, fork: 55, socketPath: null })({
        title: 't',
        entries
      });
      expect(fake.calls[0].args).to.include('-kb-custom-19').and.to.not.include('-kb-custom-20');
    });

    it('should bind keys to custom keybindings and unbind Tab from moving between entries', async () => {
      const fake = fakeSpawn(1);
      await runRofi(['-p', 'x'], 'a', { spawnProcess: fake.spawnProcess, keys: ['p', 'Tab'] });
      expect(fake.calls[0].args).to.deep.equal([
        '-dmenu',
        '-i',
        '-no-custom',
        '-format',
        'i',
        '-kb-element-next',
        '',
        '-kb-custom-1',
        'p',
        '-kb-custom-2',
        'Tab',
        '-p',
        'x'
      ]);
    });

    it('should reject other exit codes', async () => {
      await runRofi([], 'a', { spawnProcess: fakeSpawn(2).spawnProcess }).then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('rofi exited with code 2')
      );
    });
  });

  describe('the fork', () => {
    it('should read its build number, 0 for upstream rofi or none', async () => {
      expect(rofiFork('Version: v2.1.2-dev+nh.53\n')).to.equal(53);
      expect(rofiFork('Version: 1.7.5')).to.equal(0);
      const answers = (err, out) => ({ exec: (bin, args, options, done) => done(err, out) });
      expect(await readRofiFork(answers(null, 'Version: 2.1+nh.9'))).to.equal(9);
      expect(await readRofiFork(answers(new Error('none')))).to.equal(0);
    });

    it('should be used from the builds that have what a feature needs', () => {
      const has = fork => {
        const view = panelView({ fork, socketPath: '/s' });
        return Boolean(view.open);
      };
      expect([0, 42, 43, 53].map(has)).to.deep.equal([false, false, true, true]);
      // no runtime directory to put the socket in
      expect(panelView({ fork: 53, socketPath: null }).open).to.equal(undefined);
    });

    // an open rofi -persist: its input and the events it writes
    const persistRofi = () => {
      const child = new EventEmitter();
      const rofi = { child, killed: 0 };
      child.stdout = new EventEmitter();
      child.stdin = { end: input => (rofi.input = input) };
      child.kill = () => {
        rofi.killed += 1;
        setImmediate(() => child.emit('close', 143));
      };
      rofi.spawnProcess = (bin, args) => {
        rofi.args = args;
        return child;
      };
      return rofi;
    };
    const song = {
      title: 'Spotify',
      message: 'one\ntwo \\n',
      accent: '#111111',
      status: ['playing'],
      cover: '/c.jpg',
      entries: [
        { icon: 'A', label: 'like', key: 'y', active: true },
        { icon: 'B', label: 'next' }
      ],
      keys: ['q']
    };

    it('should keep a menu open, handing out its picks in order', async () => {
      const rofi = persistRofi();
      const session = panelView({
        fork: 53,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess
      }).open(song);
      expect(rofi.args).to.include.members(['-persist', '-control-socket', '/s']);
      expect(rofi.args).to.not.include('-a');
      const rows = rofi.input.split('|');
      expect(rows[0].split('\0')[0]).to.include('&#10;');
      expect(rows[0].split('\0')[1]).to.equal('info\x1fy\x1factive\x1ftrue');
      rofi.child.stdout.emit('data', 'acce');
      rofi.child.stdout.emit('data', 'pt\t1\nkb-custom-2\t0\n');
      expect(await session.next()).to.equal(1);
      expect(await session.next()).to.deep.equal({ key: 'q', index: 0 });
      const last = session.next();
      rofi.child.emit('close', 1);
      expect(await last).to.equal(null);
    });

    it('should show marked choices apart from the ones that are on', async () => {
      const on = { label: 'Study', active: true };
      const off = { label: 'R&B' };
      expect(choiceMarkup(on)).to.equal('✓\nStudy');
      expect(choiceMarkup(off)).to.equal('R&amp;B');
      // boxes only while marking
      expect(choiceMarkup(on, { marking: true })).to.equal('\uf096 ✓\nStudy');
      expect(choiceMarkup(off, { marking: true })).to.equal('\uf096\nR&amp;B');
      expect(choiceMarkup({ ...off, disabled: true }, { marking: true })).to.equal('R&amp;B');
      const marked = entry => choiceMarkup({ ...entry, marked: true }, { marking: true });
      expect(marked(on)).to.match(/#e06c75.*\uf14a ✓\n− <s>Study<\/s>/);
      expect(marked(off)).to.match(/#98c379.*\uf14a\n\+ R&amp;B/);
    });

    it('should keep a plain menu open, Shift+Enter reported with the row under it', async () => {
      const rofi = persistRofi();
      const session = panelView({
        fork: 53,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess
      }).open({
        title: 't',
        plain: true,
        keys: ['Shift+Return'],
        entries: [
          { id: 'context=Study', label: 'Study', active: true },
          { id: 'mood=Off', label: 'Off', disabled: true }
        ]
      });
      expect(rofi.args).to.include('-markup-rows');
      expect(rofi.args).to.not.include('-u');
      expect(rofi.args[rofi.args.indexOf('-kb-accept-alt') + 1]).to.equal('');
      expect(rofi.input.split('|')).to.deep.equal([
        '✓&#10;Study\0info\x1fcontext=Study\x1factive\x1ftrue\x1fdetails\x1f ',
        'Off\0info\x1fmood=Off\x1furgent\x1ftrue\x1fdetails\x1f '
      ]);
      rofi.child.stdout.emit('data', 'kb-custom-1\t1\n');
      expect(await session.next()).to.deep.equal({ key: 'Shift+Return', index: 1 });
    });

    it('should keep one row per button, whatever a hint, id or icon holds', async () => {
      const sent = [];
      const rofi = persistRofi();
      const menu = {
        ...song,
        entries: [
          { icon: 'A', label: 'shuffle', hint: 'from Chill | Vibes' },
          { icon: 'B|', label: 'a|b', id: 'mood=a|b' }
        ]
      };
      const session = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess,
        send: async (socketPath, text) => sent.push(text)
      }).open(menu);
      const rows = rofi.input.split('|');
      expect(rows).to.have.length(2);
      expect(rows[0]).to.include('details\x1ffrom Chill ¦ Vibes');
      expect(rows[1]).to.include('info\x1fmood=a¦b');
      // drawn again, they are the same rows
      await session.update(menu);
      expect(sent[0].split('\n').slice(-3, -1)).to.deep.equal(rows);
    });

    it('should fail when rofi does, and end when closed', async () => {
      const failing = persistRofi();
      const view = rofi =>
        panelView({ fork: 53, socketPath: '/s', spawnProcess: rofi.spawnProcess });
      const failed = view(failing).open(song).next();
      failing.child.emit('close', 65);
      await failed.then(
        () => expect.fail('should reject'),
        err => expect(err.message).to.equal('rofi exited with code 65')
      );
      const closing = persistRofi();
      const session = view(closing).open(song);
      const next = session.next();
      await session.close();
      expect(await next).to.equal(null);
      await session.close();
      expect(closing.killed).to.equal(1);
    });

    it('should draw another song over the socket, but not another player', async () => {
      const sent = [];
      const rofi = persistRofi();
      let reachable = true;
      const session = panelView({
        fork: 53,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess,
        send: async (socketPath, text) => {
          if (!reachable) {
            throw new Error('gone');
          }
          sent.push(text);
        }
      }).open(song);
      expect(await session.update(song)).to.equal(true);
      const lines = sent[0].split('\n');
      expect(lines.slice(0, 4)).to.deep.equal([
        'prompt Spotify',
        'message one\\ntwo &#92;n',
        'layout textbox-status { content: "playing"; } icon-cover { filename: "/c.jpg"; }',
        'rows 2'
      ]);
      // rows are one line each
      expect(lines).to.have.length(7);
      expect(await session.update({ ...song, accent: '#222222' })).to.equal(false);
      reachable = false;
      expect(await session.update(song)).to.equal(false);
    });

    it('should draw another player over the socket of a rofi that can change the accent', async () => {
      const sent = [];
      const open = fork =>
        panelView({
          fork,
          socketPath: '/s',
          spawnProcess: persistRofi().spawnProcess,
          send: async (socketPath, text) => sent.push(text.split('\n')[2])
        }).open(song);
      const mpd = { ...song, title: 'MPD', accent: '#222222' };
      expect(await open(58).update(mpd)).to.equal(false);
      expect(sent).to.deep.equal([]);
      const session = open(59);
      expect(await session.update(mpd)).to.equal(true);
      expect(sent[0]).to.match(/^layout \* { accent: #222222; } textbox-status/);
      // only when it changes, and back again
      expect(await session.update(mpd)).to.equal(true);
      expect(sent[1]).to.match(/^layout textbox-status/);
      expect(await session.update(song)).to.equal(true);
      expect(sent[2]).to.match(/^layout \* { accent: #111111; } textbox-status/);
      // other keys still need a new rofi
      expect(await session.update({ ...mpd, keys: ['z'] })).to.equal(false);
      expect(await session.update({ ...song, accent: undefined })).to.equal(false);
    });

    it('should show other buttons in the open menu, as long as they take as many rows', async () => {
      const entries = count =>
        _.range(count).map(index => ({ label: `b${index}`, key: `${index}` }));
      const menu = count => ({ ...song, columns: 4, entries: entries(count), bound: ['1', 'u'] });
      const rofi = persistRofi();
      const session = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess,
        send: async () => {}
      }).open(menu(8));
      expect(await session.update(menu(6))).to.equal(true);
      expect(await session.update(menu(4))).to.equal(false);
      expect(await session.update(menu(9))).to.equal(false);
    });

    it('should say more of a highlighted button, and of one whose caption is cut short', async () => {
      const sent = [];
      const session = panelView({
        fork: 56,
        socketPath: '/s',
        spawnProcess: persistRofi().spawnProcess,
        send: async (socketPath, text) => sent.push(text)
      }).open({ ...song, entries: [...song.entries, { icon: 'C', label: 'next', id: 'n' }] });
      await session.update({
        ...song,
        entries: [
          { icon: 'A', label: 'shuffle', key: 'y', hint: 'shuffle <on>\nH/L' },
          { icon: 'B', label: 'reshuffle', caption: 'reshuffle Daily Mix' },
          { icon: 'C', label: 'next' }
        ]
      });
      const rows = sent[0].split('\n').slice(4, 7);
      expect(rows[0].split('\x1fdetails\x1f')[1]).to.equal('shuffle &lt;on&gt; H/L');
      expect(rows[1].split('\x1fdetails\x1f')[1]).to.equal('reshuffle Daily Mix');
      expect(rows[2]).to.not.include('details');
    });

    it('should mark a choice the library does not have yet', () => {
      const fresh = choiceMarkup({ icon: 'I', label: 'Epic', fresh: true });
      expect(fresh).to.equal('<span foreground="#f5c542"><i>I ✦\nEpic</i></span>');
      expect(buttonText({ icon: 'I', label: 'Epic', fresh: true })).to.equal('I ✦\nEpic');
    });

    it('should animate a button that waits, and drop its picks meanwhile', async () => {
      const sent = [];
      const rofi = persistRofi();
      const menu = icon => ({
        title: 't',
        keys: ['q', 'H', 'L'],
        entries: [
          { icon: 'I', label: 'one', key: '1' },
          { icon, label: 'two', key: '2' }
        ]
      });
      const session = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess,
        send: async (socketPath, text) => sent.push(text)
      }).open(menu('J'));
      const done = await session.wait([1]);
      const rows = sent[0].split('\n');
      expect(rows[0]).to.equal('rows 2');
      expect(rows[1]).to.include('>I<');
      expect(rows[2]).to.include(`>${waitFrames[0]}<`).and.include('two').and.not.include('J');
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(sent[1]).to.include(`>${waitFrames[1]}<`);
      rofi.child.stdout.emit('data', 'accept\t1\nkb-custom-2\t0\nkb-custom-5\t1\naccept\t0\n');
      expect(await session.update(menu('K'))).to.equal(true);
      done();
      // Enter, its key and L on it are gone, the other button's pick is not
      expect(await session.next()).to.equal(0);
      const count = sent.length;
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(sent).to.have.length(count);
    });

    it('should not be opened again when it was dismissed while it waited', async () => {
      const closing = persistRofi();
      const gone = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess: closing.spawnProcess,
        send: async () => {
          throw new Error('gone');
        }
      }).open(song);
      await gone.wait([0]);
      closing.child.emit('close', 1);
      expect(await gone.update(song)).to.equal(true);
      expect(await gone.next()).to.equal(null);
    });

    it('should show a choice that waits', () => {
      expect(choiceMarkup({ icon: 'I', label: 'R&B', active: true, waiting: 'W' })).to.equal(
        '<span font_size="large"><b>W</b></span>\n<span alpha="45%">R&amp;B</span>'
      );
    });

    it('should fade a choice that waits, and not show it on', async () => {
      const tags = {
        ...song,
        plain: true,
        entries: [
          { label: 'A', active: true },
          { label: 'B', active: true }
        ]
      };
      const rofi = persistRofi();
      const sent = [];
      const session = panelView({
        fork: 59,
        socketPath: '/s',
        spawnProcess: rofi.spawnProcess,
        send: async (socketPath, text) => sent.push(text)
      }).open(tags);
      await session.wait([1]);
      const [, a, b] = sent[0].split('\n');
      expect(a).to.include('active\x1ftrue').and.not.include('urgent');
      expect(b).to.include('urgent\x1ftrue').and.include('alpha="45%"').and.not.include('active');
      await session.update(tags);
    });

    it('should flash the button a key picked', async () => {
      const opened = fork => {
        const rofi = persistRofi();
        rofi.sent = [];
        rofi.session = panelView({
          fork,
          socketPath: '/s',
          spawnProcess: rofi.spawnProcess,
          send: async (socketPath, text) => {
            rofi.sent.push(text);
            throw new Error('gone');
          }
        }).open({ ...song, keys: ['q', 'Shift+Return'] });
        return rofi;
      };
      const pick = async (rofi, line) => {
        rofi.child.stdout.emit('data', `${line}\n`);
        await rofi.session.next();
        return rofi.sent.splice(0);
      };
      const rofi = opened(54);
      // its own key, whatever row is highlighted
      expect(await pick(rofi, 'kb-custom-1\t1')).to.deep.equal(['flash 0\n']);
      // a marked row
      expect(await pick(rofi, 'kb-custom-3\t1')).to.deep.equal(['flash 1\n']);
      // rofi flashes an accepted row itself, and q belongs to no button
      expect(await pick(rofi, 'accept\t1')).to.deep.equal([]);
      expect(await pick(rofi, 'kb-custom-2\t1')).to.deep.equal([]);
      const last = rofi.session.next();
      rofi.child.emit('close', 1);
      expect(await last).to.equal(null);
      // the buttons as last drawn
      const redrawn = opened(54);
      await redrawn.session.update({
        ...song,
        keys: ['q', 'Shift+Return'],
        entries: [...song.entries].reverse()
      });
      redrawn.sent.length = 0;
      expect(await pick(redrawn, 'kb-custom-1\t0')).to.deep.equal(['flash 1\n']);
      expect(await pick(opened(53), 'kb-custom-1\t1')).to.deep.equal([]);
    });

    it('should wait for the socket of a rofi that just started', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-rofi-'));
      const socketPath = path.join(dir, 's');
      const received = new Promise(resolve => {
        const server = net.createServer(socket => {
          let text = '';
          socket.on('data', chunk => (text += chunk));
          socket.on('end', () => server.close(() => resolve(text)));
        });
        setTimeout(() => server.listen(socketPath), 30);
      });
      await sendCommands(socketPath, 'prompt x\n', { pause: 10 });
      expect(await received).to.equal('prompt x\n');
      const gone = await sendCommands(socketPath, 'x', { tries: 2, pause: 1 }).catch(err => err);
      expect(gone.code).to.equal('ENOENT');
      fs.rmSync(dir, { recursive: true });
    });
  });

  it('should refuse more keys than rofi can bind', async () => {
    const keys = [...'abcdefghijklmnopqrstuvwxyzABCDE'];
    const { calls, spawnProcess } = fakeSpawn(1);
    await runRofi([], 'a', { spawnProcess, keys: keys.slice(1) });
    expect(calls).to.have.length(1);
    await runRofi([], 'a', { spawnProcess, keys }).then(
      () => expect.fail('should reject'),
      err => expect(err.message).to.equal('The menu binds 31 keys, rofi has room for 30')
    );
    expect(calls).to.have.length(1);
  });

  describe('panelView', () => {
    it('should draw buttons separated by |, with the cover, accent, status and active entries', async () => {
      const fake = fakeSpawn(0, '0');
      const view = panelView({ theme: '/t.rasi', spawnProcess: fake.spawnProcess });
      await view({
        title: 'Spotify · Song',
        message: 'details',
        status: ['<b>Spotify</b>', 'playing'],
        cover: '/c/cover.jpg',
        accent: '#1db954',
        columns: 2,
        entries: [
          { icon: 'A', label: 'one', key: 'a' },
          { icon: 'B', label: 'two', key: 'b', active: true },
          { icon: 'C', label: 'three' }
        ],
        keys: ['q']
      });
      const { args, input } = fake.calls[0];
      expect(input.split('|')).to.have.length(3);
      expect(args).to.include.members([
        '-theme',
        '/t.rasi',
        '-p',
        'Spotify · Song',
        '-mesg',
        'details'
      ]);
      expect(args).to.include('listview { columns: 2; lines: 2; scrollbar: false; }');
      expect(args).to.include('-markup-rows');
      expect(args).to.not.include('-selected-row');
      expect(args).to.include('* { accent: #1db954; }');
      expect(args).to.include('icon-cover { filename: "/c/cover.jpg"; }');
      expect(args).to.include('textbox-status { content: "<b>Spotify</b>\\nplaying"; }');
      expect(args.slice(args.indexOf('-a'), args.indexOf('-a') + 2)).to.deep.equal(['-a', '1']);
      expect(args).to.include.members([
        '-kb-custom-1',
        'a',
        '-kb-custom-2',
        'b',
        '-kb-custom-3',
        'q'
      ]);
    });

    it('should draw a plain menu as text with a filter box, faded entries urgent, rows capped', async () => {
      const fake = fakeSpawn(0, '0');
      const view = panelView({ theme: '/t.rasi', spawnProcess: fake.spawnProcess });
      const entries = Array.from({ length: 10 }, (_, i) => ({
        icon: 'I',
        label: `tag${i}`,
        active: i === 1,
        disabled: i === 2
      }));
      await view({
        title: 't',
        entries,
        keys: [],
        plain: true,
        columns: 2,
        maxLines: 3,
        align: 'left'
      });
      const { args, input } = fake.calls[0];
      expect(args).to.not.include('-markup-rows');
      expect(args).to.include('listview { columns: 2; lines: 3; scrollbar: true; }');
      expect(args).to.include('inputbar { children: [ "prompt", "textbox-sep", "entry" ]; }');
      expect(args).to.include('element-text { horizontal-align: 0; }');
      expect(args.slice(args.indexOf('-u'), args.indexOf('-u') + 2)).to.deep.equal(['-u', '2']);
      expect(args.slice(args.indexOf('-eh'), args.indexOf('-eh') + 2)).to.deep.equal(['-eh', '2']);
      expect(input.split('|').slice(0, 2)).to.deep.equal(['I\ntag0', 'I ✓\ntag1']);
    });

    it('should select the given entry when the menu opens', async () => {
      const fake = fakeSpawn(0, '0');
      await panelView({ spawnProcess: fake.spawnProcess })({
        title: 't',
        entries: [{ label: 'a' }, { label: 'b' }, { label: 'c' }],
        selected: 2
      });
      const { args } = fake.calls[0];
      expect(
        args.slice(args.indexOf('-selected-row'), args.indexOf('-selected-row') + 2)
      ).to.deep.equal(['-selected-row', '2']);
    });
  });

  it('should show Alt keys as M-, color icons by tone, and put plain keys after the caption', () => {
    expect(keyLabel('Alt+a')).to.equal('M-a');
    expect(keyLabel('Alt+minus')).to.equal('M--');
    expect(buttonMarkup({ icon: 'V', label: 'next', tone: '#123456' })).to.include(
      '<span font_size="x-large" foreground="#123456">V</span>'
    );
    expect(buttonMarkup({ icon: 'V', label: 'x', tone: '#123456', disabled: true })).to.not.include(
      'foreground'
    );
    // an iconTone shows on a disabled button too, apart from its fade
    expect(
      buttonMarkup({ icon: 'V', label: 'x', tone: '#123456', iconTone: '#654321', disabled: true })
    ).to.include('<span font_size="x-large" foreground="#654321" alpha="100%">V</span>');
    expect(buttonText({ icon: 'I', label: 'Study', key: 'Alt+a', active: true })).to.equal(
      'I ✓\nStudy   M-a'
    );
    expect(buttonText({ label: 'path  /a|b' })).to.equal('path  /a¦b');
  });

  it('should show keysym names as the character they type, and fade disabled buttons', () => {
    expect(buttonMarkup({ icon: 'V', label: 'vol -', key: 'minus' })).to.include('>-</span>');
    expect(buttonMarkup({ icon: 'V', label: 'a|b', disabled: true })).to.match(
      /^<span alpha="35%">.*a¦b/s
    );
    expect(buttonMarkup({ icon: 'V', label: 'on', active: true })).to.include('<b>on</b>');
  });

  it('should write markup as a rasi string without quotes or line breaks', () => {
    expect(rasiMarkup('a "b"\nc\'s')).to.equal('"a &quot;b&quot;\\nc&apos;s"');
  });
});
