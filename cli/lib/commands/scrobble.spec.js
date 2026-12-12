const { run } = require('./scrobble.js');

describe('scrobble command', () => {
  let api;
  beforeEach(() => {
    api = {
      envFile: () => '/env',
      credentials: () => ({ key: 'k', secret: 's', session: 'sk', user: 'me' }),
      login: sinon.spy(async (creds, { onUrl }) => {
        onUrl('https://auth');
        return { session: 'new', user: 'me' };
      }),
      saveSession: sinon.spy(),
      recentPlays: sinon.stub().resolves([{ artist: 'A', title: 'B', at: null }])
    };
  });
  const call = (terms, deps = {}) =>
    run({
      options: { terms },
      config: {},
      api,
      queue: { read: () => [1, 2] },
      open: () => {},
      ...deps
    });

  it('should show the account and what waits', async () => {
    expect(await call([])).to.include({ user: 'me', waiting: 2 });
  });

  it('should print the status as JSON with --format json', async () => {
    const printed = [];
    await run({
      options: { terms: ['status'], switches: { format: 'json' } },
      config: {},
      api,
      queue: { read: () => [1] },
      out: { write: text => printed.push(JSON.parse(text)) }
    });
    expect(printed).to.deep.equal([
      {
        user: 'me',
        enabled: true,
        sources: ['MPD', printed[0].sources[1]],
        waiting: 1,
        plays: [{ artist: 'A', title: 'B', at: null }]
      }
    ]);
  });

  it('should fetch the plays into the library database', async () => {
    const { openDatabase } = require('../db/database.js');
    const db = openDatabase(':memory:');
    const close = db.close.bind(db);
    db.close = () => {};
    try {
      api.playsPage = sinon.stub().resolves({
        plays: [{ at: 5, artist: 'A', title: 'B', album: null, mbid: null }],
        page: 1,
        pages: 1
      });
      const fetched = await call(['fetch'], { openDb: () => db, sleep: async () => {} });
      expect(fetched).to.deep.equal({ added: 1, total: 1, complete: true });
      expect(db.prepare('SELECT artist, title FROM plays').get()).to.deep.include({
        artist: 'A',
        title: 'B'
      });
    } finally {
      close();
    }
  });

  it('should log in and save the session', async () => {
    const open = sinon.spy();
    await call(['login'], { open });
    expect(open.firstCall.args).to.deep.equal(['https://auth']);
    expect(api.saveSession.firstCall.args[0]).to.deep.equal({ session: 'new', user: 'me' });
  });

  it('should say what is missing', async () => {
    const failed = terms => call(terms).catch(err => err.message);
    expect(await failed(['what'])).to.include('login, status or fetch');
    api.credentials = () => ({ key: 'k', secret: 's' });
    expect(await failed([])).to.include('musicman scrobble login');
    api.credentials = () => ({ key: 'k' });
    expect(await failed(['login'])).to.include('LASTFM_API_SECRET missing in /env');
  });
});
