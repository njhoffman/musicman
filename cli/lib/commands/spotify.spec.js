const { expect } = require('chai');

const { parseSettings, run } = require('./spotify.js');
const { settledState } = require('../player/players.js');

describe('Spotify command', () => {
  const output = () => {
    const written = [];
    return { written, out: { write: text => written.push(text) } };
  };
  const client = () => ({
    get: async () => ({
      currently_playing: { type: 'track', id: 'a', name: 'Now', artists: [{ name: 'A' }] },
      queue: [{ type: 'track', id: 'b', name: 'Next', artists: [{ name: 'B' }] }]
    })
  });

  it('should print the queue as JSON with queue --format json, asking no player', async () => {
    const { written, out } = output();
    const player = {
      state: async () => {
        throw new Error('not asked');
      }
    };
    const queue = await run({
      options: { terms: ['queue'], switches: { format: 'json' } },
      player,
      client,
      out
    });
    expect(queue.queue.map(track => track.id)).to.deep.equal(['b']);
    expect(JSON.parse(written.join(''))).to.deep.equal(queue);
  });

  it('should refuse other formats and more words after queue', async () => {
    const { out } = output();
    const fails = async options => {
      try {
        await run({ options, client, out });
      } catch (err) {
        return err.message;
      }
      return null;
    };
    expect(await fails({ terms: ['queue'], switches: { format: 'csv' } })).to.match(/not csv/);
    expect(await fails({ terms: ['queue', 'now'] })).to.match(/takes no more words/);
  });

  // the app shows a change through MPRIS some moments after it: shuffle on printed after shuffle off
  describe('the state after a change', () => {
    const lagging = (states, calls = []) => ({
      calls,
      state: async () => {
        calls.push('state');
        return states.length > 1 ? states.shift() : states[0];
      },
      shuffle: async mode => calls.push(`shuffle ${mode}`),
      repeat: async mode => calls.push(`repeat ${mode}`)
    });
    const playing = (shuffle, repeat = 'off') => ({ state: 'playing', shuffle, repeat });
    const noWait = async () => {};

    it('should read the state again until the change shows', async () => {
      const player = lagging([playing(true), playing(true), playing(true), playing(false)]);
      const result = await run({
        options: { terms: ['shuffle', 'off'] },
        player,
        settle: { wait: noWait }
      });
      expect(result).to.deep.equal({ shuffle: false, repeat: 'off' });
      expect(player.calls.filter(c => c === 'state')).to.have.length(4);
    });

    it('should print the settings asked for when the app never shows them', async () => {
      const player = lagging([playing(true)]);
      const state = await settledState(player, { shuffle: false }, { tries: 3, wait: noWait });
      expect(state.shuffle).to.equal(false);
      expect(player.calls).to.have.length(3);
    });

    it('should expect toggle and repeat next from the state before', async () => {
      const player = lagging([playing(false, 'off'), playing(true, 'playlist')]);
      const result = await run({
        options: { terms: ['shuffle', 'toggle', 'repeat', 'next'] },
        player,
        settle: { wait: noWait }
      });
      expect(result).to.deep.equal({ shuffle: true, repeat: 'playlist' });
      expect(player.calls).to.include('shuffle toggle').and.include('repeat playlist');
    });
  });

  it('should still parse shuffle and repeat settings', () => {
    expect(parseSettings(['shuffle', 'on'])).to.deep.equal([{ setting: 'shuffle', mode: 'on' }]);
    expect(() => parseSettings(['queue'])).to.throw(/Unknown setting/);
  });
});
