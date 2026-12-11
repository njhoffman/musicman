const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase } = require('../db/database.js');
const { browseSmart, buildSmart } = require('./builder.js');
const { fzfUi } = require('./fzfUi.js');
const { readPresets } = require('./presets.js');
const { rofiUi } = require('./rofiUi.js');
const { smartService } = require('./service.js');

describe('Smart playlist builder', () => {
  const config = {
    mpd: { baseDirectory: '/music' },
    library: {
      tags: [
        { name: 'artist', id: 'TPE1' },
        { name: 'mood', id: 'TXXX.mood', multi: true }
      ]
    }
  };
  const songs = [
    ['/music/a.mp3', { artist: 'Low', title: 'A', rating: '4.5', sp_track_id: 'ta' }],
    ['/music/b.mp3', { artist: 'Low', title: 'B', rating: '5.0' }]
  ];
  let directory;
  let file;
  let db;
  let service;
  let played;
  let searched;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-builder-'));
    file = path.join(directory, 'smart.yml');
    db = openDatabase(':memory:');
    const song = db.prepare('INSERT INTO songs (path, mtime, size) VALUES (?, 1, 1)');
    const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
    ['a.mp3', 'b.mp3'].forEach((name, i) => {
      song.run(name);
      tag.run(i + 1, 'TPE1', 'Low');
      tag.run(i + 1, 'TXXX.mood', 'Calm');
    });
    tag.run(1, 'TXXX.mood', 'Sad');
    played = [];
    searched = [];
    service = smartService({
      config,
      file,
      find: async ({ terms }) => {
        searched.push(terms);
        return songs;
      },
      open: () => ({ prepare: sql => db.prepare(sql), close: () => {} }),
      play: async ({ preset, switches }) => played.push([preset.name, preset.terms, switches]),
      push: async ({ names }) => [{ action: 'update', trackIds: names }]
    });
  });
  afterEach(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // a ui that gives scripted answers: a label (or its start) to choose, labels to pick, or text
  const scripted = answers => {
    const asked = [];
    const told = [];
    const next = (kind, menu) => {
      asked.push([kind, menu.title, (menu.options || []).map(({ label }) => label)]);
      if (answers.length === 0) {
        throw new Error(`no answer for ${kind} ${menu.title}`);
      }
      return answers.shift();
    };
    const indexOf = (menu, label) => {
      const index = menu.options.findIndex(option => option.label.startsWith(label));
      if (index === -1) {
        throw new Error(`no '${label}' in ${menu.options.map(option => option.label).join('; ')}`);
      }
      return index;
    };
    return {
      asked,
      told,
      choose: async menu => {
        const answer = next('choose', menu);
        return answer === null ? null : indexOf(menu, answer);
      },
      pick: async menu => {
        const answer = next('pick', menu);
        return answer && answer.map(label => indexOf(menu, label));
      },
      ask: async menu => next('ask', menu),
      tell: async text => told.push(text)
    };
  };

  it('should build a playlist of several filters, an order and a limit', async () => {
    const ui = scripted([
      ...['+ add', 'rating', '4.5 and up'],
      ...['+ add', 'mood', ['Calm', 'Sad']],
      ...['mood is any of', 'match: any', null],
      ...['order', 'added'],
      ...['limit', '1'],
      ...['keep on Spotify'],
      ...['list the songs', null],
      'play',
      ...['save', 'best']
    ]);
    expect(await buildSmart({ ui, service })).to.equal('best');
    expect(readPresets(file)).to.deep.equal([
      {
        name: 'best',
        terms: ['rating:4.5', 'mood:Calm,Sad'],
        order: 'added',
        limit: 1,
        spotify: true
      }
    ]);
    expect(played).to.deep.equal([
      [
        'rating:4.5 mood:Calm,Sad, by added, first 1, kept on Spotify',
        ['rating:4.5', 'mood:Calm,Sad'],
        {}
      ]
    ]);
    const pick = ui.asked.find(([kind]) => kind === 'pick');
    expect(pick[2]).to.deep.equal(['Calm  (2)', 'Sad  (1)', '(nothing)']);
    expect(ui.told[0]).to.match(/^Saved best: rating:4.5 mood:Calm,Sad/);
    // searched again only when the draft changed
    expect(searched.length).to.be.below(9);
  });

  it('should go back to the draft when a change cannot be searched for', async () => {
    const preview = service.preview;
    service.preview = draft =>
      JSON.stringify(draft.rows).includes('re:stacks')
        ? Promise.reject(new Error("Unknown field 're'"))
        : preview(draft);
    const ui = scripted([
      ...['+ add', 'mood', ['Calm']],
      ...['+ add', 'words', 're:stacks'],
      ...['save', 'calm']
    ]);
    expect(await buildSmart({ ui, service })).to.equal('calm');
    expect(ui.told[0]).to.equal("Unknown field 're'");
    expect(readPresets(file)).to.deep.equal([{ name: 'calm', terms: ['mood:Calm'] }]);
  });

  it('should edit and take out filters, and say what is wrong without leaving', async () => {
    await service.save({ name: 'old', rows: [{ field: 'mood', match: 'any', values: ['Gone'] }] });
    const ui = scripted([
      ...['mood is Gone', 'values', ['Gone', 'Sad'], null],
      ...['+ add', 'words', 'low  sun'],
      ...['mood is any of', 'remove'],
      ...['limit', 'many'],
      ...['save', 'a name'],
      ...['save', 'newer']
    ]);
    expect(await buildSmart({ ui, service, name: 'old' })).to.equal('newer');
    expect(readPresets(file)).to.deep.equal([{ name: 'newer', terms: ['low', 'sun'] }]);
    expect(ui.told[0]).to.equal("'many' is not a count of songs");
    expect(ui.told[1]).to.match(/name is letters/);
  });

  it('should leave without saving only when asked to', async () => {
    const nothing = scripted([null]);
    expect(await buildSmart({ ui: nothing, service })).to.equal(null);
    const ui = scripted(['keep on Spotify', null, 'go on', 'save', null, 'leave']);
    expect(await buildSmart({ ui, service })).to.equal(null);
    expect(readPresets(file)).to.deep.equal([]);
  });

  it('should list the playlists to play, edit, remove, and update', async () => {
    const rows = [{ field: 'mood', match: 'any', values: ['Calm'] }];
    await service.save({ name: 'calm', rows, spotify: true });
    await service.save({ name: 'other', rows });
    const ui = scripted([
      ...['calm', 'update on Spotify'],
      ...['other', 'edit', 'save', 'mine'],
      ...['mine', 'remove', 'keep it'],
      ...['mine', 'remove', 'remove it'],
      ...['calm', 'play in random']
    ]);
    await browseSmart({ ui, service });
    expect(readPresets(file).map(({ name }) => name)).to.deep.equal(['calm']);
    expect(ui.told[0]).to.equal('calm is up to date on Spotify');
    expect(played).to.deep.equal([['calm', ['mood:Calm'], { shuffle: true }]]);
    await browseSmart({ ui: scripted([null]), service });
  });

  it('should refuse a name that is taken, and keep the playlist on Spotify of a renamed one', async () => {
    const url = 'https://open.spotify.com/playlist/SmartPlaylist000000000';
    fs.writeFileSync(file, `a:\n  filter: mood:Calm\n  spotify: ${url}\nb: mood:Sad\n`);
    const draft = service.get('a');
    expect(draft).to.deep.include({ spotify: true, order: null, limit: null });
    await service.save({ ...draft, name: 'b' }, 'a').then(
      () => expect.fail('should reject'),
      err => expect(err.message).to.match(/'b' already/)
    );
    await service.save({ ...draft, name: 'c' }, 'a');
    expect(readPresets(file)[0]).to.deep.include({ name: 'c', spotify: url });
    expect(service.values('artist')).to.deep.equal([{ value: 'Low', count: 2 }]);
    expect(await service.preview({ ...draft, limit: 1 })).to.deep.equal({
      text: 'mood:Calm, first 1, kept on Spotify',
      found: 2,
      count: 1,
      onSpotify: 1,
      songs: [{ artist: 'Low', title: 'A', rating: '4.5', file: 'a.mp3' }]
    });
  });

  describe('questions', () => {
    const options = [{ label: 'a', picked: true }, { label: 'b' }, { label: 'c' }];

    it('should be asked in rofi, values picked one press at a time', async () => {
      const menus = [];
      const picks = [1, 0, null, { key: 'q' }];
      const view = async menu => {
        menus.push(menu);
        return picks.shift();
      };
      view.prompt = async ({ value }) => `${value}!`;
      const ui = rofiUi({ view });
      expect(await ui.pick({ title: 't', options })).to.deep.equal([1]);
      expect(menus[1].entries.map(({ label }) => label)).to.deep.equal(['✓ a', '✓ b', '  c']);
      expect(menus[0]).to.include({ plain: true, columns: 1 });
      expect(await ui.choose({ title: 't', hint: 'a & b', options })).to.equal(null);
      expect(menus[3].message).to.equal('a &amp; b');
      expect(await ui.ask({ title: 't', value: 'x' })).to.equal('x!');
    });

    it('should be asked in fzf, the songs beside the list', async () => {
      const calls = [];
      let answer = ['1'];
      const ui = fzfUi({
        pickLines: (lines, given) => {
          const songsFile = /'(.*)'/.exec(given.preview || '');
          calls.push({
            lines,
            ...given,
            shown: songsFile ? fs.readFileSync(songsFile[1], 'utf8') : null
          });
          return answer;
        },
        line: async (title, value) => `${title} ${value}`
      });
      expect(await ui.choose({ title: 't', options, selected: 2, preview: 'Low - A' })).to.equal(1);
      expect(calls[0]).to.deep.include({
        lines: ['0\ta', '1\tb', '2\tc'],
        multi: false,
        binds: ['load:pos(3)'],
        shown: 'Low - A\n'
      });
      answer = ['0', '2'];
      expect(await ui.pick({ title: 't', options })).to.deep.equal([0, 2]);
      expect(calls[1].binds).to.deep.equal(['load:pos(1)+select+first']);
      answer = [];
      expect(await ui.pick({ title: 't', options })).to.equal(null);
      expect(await ui.choose({ title: 't', options })).to.equal(null);
      expect(await ui.ask({ title: 'name', value: 'x' })).to.equal('name x');
    });
  });
});
