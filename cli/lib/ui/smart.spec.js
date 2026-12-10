/* global document */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { JSDOM } = require('jsdom');
const { expect } = require('chai');

const { createHandler, startServer } = require('./server.js');

const publicDirectory = path.join(__dirname, 'public');
const pageUrl = pathToFileURL(path.join(publicDirectory, 'smart.js')).href;

describe('Smart playlists page', () => {
  const calm = {
    name: 'calm',
    rows: [
      { field: 'rating', match: 'any', values: ['4.5'] },
      { field: 'mood', match: 'any', values: ['Calm'] }
    ],
    order: null,
    limit: null,
    spotify: false,
    text: 'rating:4.5 mood:Calm',
    url: null,
    songs: 2,
    songsOnSpotify: 1
  };

  describe('routes', () => {
    let server;
    let base;
    let calls;
    beforeEach(async () => {
      calls = [];
      const called =
        name =>
        (...args) => {
          calls.push([name, ...args]);
          return name === 'push' ? [{ action: 'update', trackIds: ['a', 'b'] }] : { name: 'calm' };
        };
      const smart = {
        orders: ['rating'],
        list: async () => [calm],
        fields: () => [{ name: 'rating', multi: false }],
        values: field => {
          if (field !== 'mood') {
            throw new Error(`'${field}' is not a library tag`);
          }
          return [{ value: 'Calm', count: 2 }];
        },
        preview: async draft => ({ text: JSON.stringify(draft.rows) }),
        save: called('save'),
        remove: called('remove'),
        play: called('play'),
        push: called('push')
      };
      const config = { mpd: { baseDirectory: '/music' } };
      server = await startServer(createHandler({ config, smart, running: () => [] }), { port: 0 });
      base = `http://127.0.0.1:${server.address().port}`;
    });
    afterEach(() => {
      server.closeAllConnections();
      server.close();
    });

    const post = async (url, body) => {
      const response = await fetch(`${base}/api/smart/${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return { status: response.status, body: await response.json() };
    };

    it('should serve the page, the playlists and the values of a field', async () => {
      expect((await fetch(`${base}/smart.html`)).status).to.equal(200);
      const listed = await (await fetch(`${base}/api/smart`)).json();
      expect(listed.playlists[0].name).to.equal('calm');
      const { values } = await (await fetch(`${base}/api/smart/values/mood`)).json();
      expect(values[0]).to.deep.equal({ value: 'Calm', count: 2 });
      expect((await fetch(`${base}/api/smart/values/nothing`)).status).to.equal(400);
    });

    it('should preview, save, play, push and remove', async () => {
      const draft = { name: ' calm ', rows: calm.rows, order: 'rating', extra: 1 };
      const given = { name: 'calm', rows: calm.rows, order: 'rating', limit: null, spotify: false };
      expect((await post('preview', { draft })).body.text).to.equal(JSON.stringify(calm.rows));
      await post('save', { draft, previous: 'old' });
      await post('play', { draft, shuffle: true });
      expect((await post('push', { name: 'calm' })).body).to.deep.equal({
        action: 'update',
        songs: 2
      });
      await post('remove', { name: 'calm' });
      expect(calls).to.deep.equal([
        ['save', given, 'old'],
        ['play', given, { shuffle: true }],
        ['push', 'calm'],
        ['remove', 'calm']
      ]);
    });

    it('should refuse what is no draft, and another page', async () => {
      expect((await post('save', { draft: { rows: [{ field: 'x' }] } })).status).to.equal(400);
      expect((await post('remove', {})).status).to.equal(400);
      const elsewhere = await fetch(`${base}/api/smart/remove`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ name: 'calm' })
      });
      expect(elsewhere.status).to.not.equal(200);
      expect(calls).to.deep.equal([]);
    });
  });

  describe('page', () => {
    const names = ['window', 'document', 'Node', 'fetch'];
    let before;
    let dom;
    let sent;
    let confirmed;
    let loaded = 0;
    const $ = id => document.getElementById(id);
    const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

    beforeEach(async () => {
      before = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
      dom = new JSDOM(fs.readFileSync(path.join(publicDirectory, 'smart.html'), 'utf8'), {
        url: 'http://127.0.0.1/smart.html'
      });
      sent = [];
      confirmed = [];
      let saved = [calm];
      dom.window.confirm = text => {
        confirmed.push(text);
        return confirmed.length > 1;
      };
      const answers = {
        '/api/smart': () => ({
          playlists: saved,
          fields: [
            { name: 'rating', multi: false },
            { name: 'mood', multi: true },
            { name: 'artist', multi: false },
            { name: 'text', multi: false }
          ],
          orders: ['rating', 'random']
        }),
        '/api/smart/values/mood': () => ({ values: [{ value: 'Calm', count: 2 }] }),
        '/api/smart/preview': ({ draft }) => ({
          found: 3,
          count: draft.limit || 3,
          onSpotify: 1,
          songs: [{ artist: 'Low', title: 'A', rating: '4.5', file: 'a.mp3' }]
        }),
        '/api/smart/save': ({ draft }) => {
          saved = [{ ...calm, ...draft }];
          return { name: draft.name };
        }
      };
      const globals = {
        window: dom.window,
        document: dom.window.document,
        Node: dom.window.Node,
        fetch: async (url, { body } = {}) => {
          const given = body ? JSON.parse(body) : null;
          if (given) {
            sent.push([url, given]);
          }
          const answer = answers[url];
          return {
            ok: Boolean(answer),
            status: answer ? 200 : 400,
            json: async () => (answer ? answer(given) : { error: `no ${url}` })
          };
        }
      };
      Object.entries(globals).forEach(([name, value]) =>
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
      );
      loaded += 1;
      const page = await import(`${pageUrl}?test=${loaded}`);
      await page.ready;
      await settle();
    });
    afterEach(() => {
      dom.window.close();
      before.forEach(([name, descriptor]) =>
        descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]
      );
    });

    const button = (within, text) =>
      [...$(within).querySelectorAll('button')].find(el => el.textContent.startsWith(text));
    const fire = (el, type) => el.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
    const choose = (el, value) => {
      el.value = value;
      fire(el, 'change');
    };
    const row = index => $('editor').querySelector(`[data-row="${index}"]`);

    it('should show the first playlist, its filters and songs', () => {
      expect($('playlists').textContent).to.include('calm 2').and.include('rating:4.5 mood:Calm');
      expect($('name').value).to.equal('calm');
      expect(row(0).textContent).to.include('4.5 and up');
      expect(row(1).querySelector('.chip').textContent).to.equal('Calm ×');
      expect($('songs').textContent).to.include('3 songs').and.include('Low');
      expect(button('editor', 'Save').disabled).to.equal(true);
    });

    it('should change filters and settings, previewing the songs, and save', async () => {
      button('editor', 'Add a filter').click();
      expect(row(2).querySelector('select').value).to.equal('artist');
      // a row without a value yet is not sent
      const input = row(2).querySelector('.value');
      input.value = 'Low';
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter' }));
      expect(document.activeElement).to.equal(row(2).querySelector('.value'));
      choose(row(1).querySelector('[aria-label=Match]'), 'none');
      choose(row(0).querySelector('[aria-label=Rating]'), '5-5');
      const limit = $('editor').querySelector('[type=number]');
      limit.value = '2';
      fire(limit, 'input');
      await settle(350);
      expect($('songs').textContent).to.include('2 songs of 3');
      const [url, { draft }] = sent[sent.length - 1];
      expect(url).to.equal('/api/smart/preview');
      expect(draft).to.deep.include({
        rows: [
          { field: 'rating', match: 'any', values: ['5-5'] },
          { field: 'mood', match: 'none', values: ['Calm'] },
          { field: 'artist', match: 'any', values: ['Low'] }
        ],
        limit: 2
      });
      button('editor', 'Save').click();
      await settle(20);
      const save = sent.find(([address]) => address === '/api/smart/save');
      expect(save[1]).to.include({ previous: 'calm' });
      expect($('message').textContent).to.equal('Saved calm');
      expect(button('editor', 'Save').disabled).to.equal(true);
    });

    it('should ask before leaving changes, and show an error', async () => {
      row(1).querySelector('.chip').click();
      button('playlists', 'New').click();
      expect($('name').value).to.equal('calm');
      button('playlists', 'New').click();
      expect(confirmed).to.deep.equal(Array(2).fill('Leave the changes unsaved?'));
      expect($('name').value).to.equal('');
      button('editor', 'Play').click();
      await settle(20);
      expect($('message').textContent).to.equal('no /api/smart/play');
    });
  });
});
