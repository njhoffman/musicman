const { expect } = require('chai');

const { run, seekToStart, startOf } = require('./triage.js');
const { triageMode } = require('./menu.js');
const { openDatabase, setMeta } = require('../db/database.js');
const { backKey } = require('../player/back.js');

describe('Triage', () => {
  // an MPD player at a place of a queue, its songs 200 s long
  const fakeMpd = (position, length) => {
    const calls = [];
    const queue = { position, length };
    return {
      calls,
      queue,
      state: async () => ({ queue: { ...queue }, track: { duration: 200 } }),
      next: async () => {
        calls.push('next');
        queue.position += 1;
      },
      seekTo: async seconds => calls.push(`seek ${seconds}`)
    };
  };

  it('should start a song 30% in, once it has a length', async () => {
    expect(startOf({ duration: 200 })).to.equal(60);
    expect(startOf({ duration: 0 })).to.be.null;
    let looks = 0;
    const player = {
      state: async () => ({ track: (looks += 1) > 2 ? { duration: 100 } : null }),
      seekTo: async seconds => {
        player.at = seconds;
      }
    };
    expect(await seekToStart(player, { wait: async () => {} })).to.equal(30);
    expect(player.at).to.equal(30);
  });

  it('should play the unrated songs and the filters in random order as a side trip, then open the menu', async () => {
    const steps = [];
    const mpd = fakeMpd(1, 5);
    await run({
      options: { terms: ['artist:Radiohead'], switches: {} },
      config: {},
      play: async args => steps.push(['play', args.options]),
      menu: async () => steps.push(['menu']),
      mpd,
      wait: async () => {}
    });
    expect(steps).to.deep.equal([
      [
        'play',
        {
          terms: ['mpd', 'play', 'rating:', 'artist:Radiohead'],
          switches: { shuffle: true, return: true },
          label: 'triage'
        }
      ],
      ['menu']
    ]);
    expect(mpd.calls).to.deep.equal(['seek 60']);
  });

  it('should only count the songs with --dry-run', async () => {
    let played = false;
    const result = await run({
      options: { terms: [], switches: { dryRun: true } },
      config: {},
      find: async ({ terms }) => (terms[0] === 'rating:' ? [['a'], ['b']] : []),
      play: async () => {
        played = true;
      }
    });
    expect(result).to.deep.equal({ songs: 2 });
    expect(played).to.be.false;
  });

  describe('in the menu', () => {
    let db;
    beforeEach(() => {
      db = openDatabase(':memory:');
    });
    afterEach(() => db.close());
    const onTrip = label =>
      setMeta(db, backKey, { source: 'mpd', side: { source: 'mpd', ids: [], label } });

    it('should count the songs left and move on while the triage side trip plays in MPD', async () => {
      const mpd = fakeMpd(3, 5);
      const triage = triageMode({ readDb: () => db, mpd, wait: async () => {} });
      const active = { player: { source: 'mpd' }, status: { queue: { position: 3, length: 5 } } };
      expect(await triage.status(active)).to.be.null;
      onTrip('triage');
      expect(await triage.status(active)).to.deep.equal({ left: 3 });
      expect(await triage.status({ ...active, player: { source: 'spotify' } })).to.be.null;
      expect(await triage.moveOn()).to.deep.equal({});
      expect(mpd.calls).to.deep.equal(['next', 'seek 60']);
    });

    it('should not move on in another side trip, nor past the last song', async () => {
      const mpd = fakeMpd(5, 5);
      const triage = triageMode({ readDb: () => db, mpd, wait: async () => {} });
      onTrip('study');
      expect(await triage.moveOn()).to.deep.equal({});
      onTrip('triage');
      expect(await triage.moveOn()).to.deep.equal({
        notice: 'Triage done: every song of it is rated'
      });
      expect(mpd.calls).to.be.empty;
    });
  });
});
