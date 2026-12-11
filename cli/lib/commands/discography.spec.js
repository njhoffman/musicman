const fs = require('fs');
const os = require('os');
const path = require('path');

const { run } = require('./discography.js');
const { openLibrary } = require('../db/index.js');

describe('discography command', () => {
  let directory;
  let config;
  let deps;
  const group = (id, title) => ({
    id,
    title,
    'first-release-date': '1997',
    'primary-type': 'Album',
    'secondary-types': []
  });
  const release = {
    id: 'r',
    media: [{ tracks: [{ id: 't', title: 'Airbag', length: 284000, position: 1 }] }]
  };
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discography-'));
    config = {
      db: { path: path.join(directory, 'db.sqlite') },
      mpd: { baseDirectory: directory },
      sync: { beetsConfig: 'none' }
    };
    const musicbrainz = {
      artist: async name => (name === 'nobody' ? null : { id: 'x', name }),
      groups: async () => [group('1', 'OK Computer'), group('2', 'Kid A')],
      releases: async () => [release]
    };
    deps = {
      config,
      open: () => openLibrary(config),
      createClient: () => musicbrainz,
      layouts: () => [],
      readBeets: () => ({ paths: { default: 'Unrated/$album/$title' } }),
      search: sinon
        .stub()
        .resolves([
          { title: 'OK Computer', tracks: [{ id: 'v', title: 'Airbag', duration: 284 }] }
        ]),
      importOne: sinon.stub().resolves(1),
      update: sinon.stub().resolves(),
      refreshMpd: sinon.stub().resolves(),
      pick: sinon.stub().returns(['1'])
    };
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    process.exitCode = 0;
  });
  const call = (terms, switches = {}) => run({ ...deps, options: { terms, switches } });

  it('should list what an artist released', async () => {
    const { missing } = await call(['Radio', 'head']);
    expect(missing.map(({ title, artist }) => [artist, title])).to.deep.equal([
      ['Radio head', 'OK Computer'],
      ['Radio head', 'Kid A']
    ]);
    expect(deps.pick.called).to.equal(false);
  });

  it('should refuse an artist MusicBrainz does not know', async () => {
    const err = await call(['nobody']).catch(e => e);
    expect(err.message).to.equal("MusicBrainz knows no artist 'nobody'");
  });

  it('should find nothing without an artist with albums', async () => {
    expect((await call([])).missing).to.deep.equal([]);
  });

  it('should import what is picked and update the library', async () => {
    const { results } = await call(['Radiohead'], { fzf: true });
    expect(results.map(({ id, status }) => [id, status])).to.deep.equal([['1', 'imported']]);
    expect(deps.importOne.firstCall.args[1].tracks[0].videoId).to.equal('v');
    expect(deps.update.firstCall.args[1].target).to.equal(path.join(directory, 'Unrated'));
    expect(deps.refreshMpd.firstCall.args[1]).to.equal('Unrated');
  });

  it('should only look up the picked ones with --dry-run', async () => {
    const { results } = await call(['Radiohead'], { fzf: true, dryRun: true });
    expect(results[0].status).to.equal('found');
    expect(deps.importOne.called).to.equal(false);
    expect(deps.update.called).to.equal(false);
  });

  it('should skip an album YouTube Music does not have, and go on after a failure', async () => {
    deps.pick.returns(['1', '2']);
    deps.search.onFirstCall().resolves([]);
    deps.importOne.rejects(new Error('no network'));
    const { results } = await call(['Radiohead'], { fzf: true });
    expect(results.map(({ status }) => status)).to.deep.equal(['none', 'failed']);
    expect(process.exitCode).to.equal(1);
  });
});
