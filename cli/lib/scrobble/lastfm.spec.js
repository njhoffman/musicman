const fs = require('fs');
const os = require('os');
const path = require('path');

const lastfm = require('./lastfm.js');

describe('Last.fm account', () => {
  const creds = { key: 'key', secret: 'secret', session: 'sk' };
  const answering = (...bodies) => {
    const fetchImpl = sinon.stub();
    bodies.forEach((body, i) =>
      fetchImpl
        .onCall(i)
        .resolves({ ok: !body.error, status: body.error ? 403 : 200, json: async () => body })
    );
    return fetchImpl;
  };

  it('should sign parameters by name', () => {
    // md5 of api_keykeymethodauth.getTokensecret
    expect(lastfm.signature({ method: 'auth.getToken', api_key: 'key' }, 'secret')).to.equal(
      require('crypto')
        .createHash('md5')
        .update('api_keykeymethodauth.getTokensecret')
        .digest('hex')
    );
  });

  it('should read the keys, and save a session next to them for the user alone', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lastfm-'));
    const env = { XDG_CONFIG_HOME: directory };
    expect(lastfm.credentials(env).key).to.equal(null);
    fs.mkdirSync(path.join(directory, 'musicman'));
    fs.writeFileSync(
      lastfm.envFile(env),
      'export LASTFM_API_KEY="abc"\nLASTFM_API_SECRET=def\nLASTFM_USER=old'
    );
    lastfm.saveSession({ session: 'sk', user: 'me' }, env);
    expect(lastfm.credentials(env)).to.deep.equal({
      key: 'abc',
      secret: 'def',
      session: 'sk',
      user: 'me'
    });
    expect(fs.statSync(lastfm.envFile(env)).mode & 0o777).to.equal(0o600);
    fs.rmSync(directory, { recursive: true });
  });

  it('should log in once the user approved it', async () => {
    const urls = [];
    const fetchImpl = answering(
      { token: 'tok' },
      { error: 14, message: 'not authorized' },
      { session: { key: 'sk', name: 'me' } }
    );
    const session = await lastfm.login(creds, {
      fetchImpl,
      onUrl: url => urls.push(url),
      sleep: async () => {}
    });
    expect(session).to.deep.equal({ session: 'sk', user: 'me' });
    expect(urls).to.deep.equal(['https://www.last.fm/api/auth/?api_key=key&token=tok']);
  });

  it('should submit plays signed, in the body', async () => {
    const fetchImpl = answering({ scrobbles: { '@attr': { accepted: 1, ignored: 1 } } });
    const plays = [
      { artist: 'A', title: 'B', album: null, duration: 200.4, startedAt: 5 },
      { artist: 'C', title: 'D', album: 'E', duration: 100, startedAt: 6 }
    ];
    expect(await lastfm.scrobble(plays, creds, { fetchImpl })).to.deep.equal({
      accepted: 1,
      ignored: 1
    });
    const [url, { method, body }] = fetchImpl.firstCall.args;
    expect(url).not.to.include('key');
    expect(method).to.equal('POST');
    const sent = Object.fromEntries(body);
    expect(sent).to.include({
      'track[0]': 'B',
      'timestamp[1]': '6',
      'album[1]': 'E',
      'duration[0]': '200',
      sk: 'sk'
    });
    expect(sent).not.to.have.property('album[0]');
    const { api_sig: sig, format, ...signed } = sent;
    expect(format).to.equal('json');
    expect(sig).to.equal(lastfm.signature(signed, 'secret'));
  });

  it('should tell errors that pass from others, without the key', async () => {
    const failed = fetchImpl => lastfm.nowPlaying({}, creds, { fetchImpl }).catch(err => err);
    expect((await failed(answering({ error: 11, message: 'offline' }))).passing).to.equal(true);
    expect((await failed(answering({ error: 9, message: 'bad session' }))).passing).to.equal(false);
    const err = await failed(sinon.stub().rejects(new Error('https://x?api_key=key')));
    expect(err.passing).to.equal(true);
    expect(err.message).not.to.include('key');
  });
});
