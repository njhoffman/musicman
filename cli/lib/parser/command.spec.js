const parser = require('./index.js');

describe('Command assignment', () => {
  const config = {
    mpd: { baseDirectory: 'testBaseDir' },
    library: {
      tags: [
        { name: 'artist', id: 'TPE1' },
        { name: 'filter', id: 'TXXX.filter' },
        { name: 'field', id: 'TXXX.field' }
      ]
    }
  };
  const currentSong = { file: 'testDir/testSong.mp3' };

  it('should take the command word after switches and their values', () => {
    const { commandFirst } = require('./command.js');
    expect(commandFirst(['-o', 'json', 'sync'])).to.deep.equal(['sync', '-o', 'json']);
    expect(commandFirst(['--dry-run', 'sort', 'x.mp3'])).to.deep.equal([
      'sort',
      '--dry-run',
      'x.mp3'
    ]);
    // the same word as a switch's value is that value
    expect(commandFirst(['-w', 'sync', 'sync'])).to.deep.equal(['sync', '-w', 'sync']);
    // no command word: left as it is
    expect(commandFirst(['-n', 'artist:Doors'])).to.deep.equal(['-n', 'artist:Doors']);
    expect(commandFirst(['sync', '-n'])).to.deep.equal(['sync', '-n']);
    expect(parser({ args: ['-o', 'json', 'stats'], config }).command).to.include({ name: 'stats' });
  });

  it('Should default to view command if no arguments are provided', () => {
    expect(parser({ args: [], config }).command).to.include({ name: 'view' });
    expect(parser({ args: ['artist:Doors'], config }).command).to.include({ name: 'view' });
  });

  it('Should reject a first word that is not a command or a path, suggesting commands with that switch', () => {
    expect(() => parser({ args: ['push'], config })).to.throw(
      "Unknown command 'push', did you mean musicman sync --push? (musicman --help)"
    );
    expect(() => parser({ args: ['backup'], config })).to.throw(
      'did you mean musicman db --backup or musicman sync --backup?'
    );
    expect(() => parser({ args: ['no', 'matching', 'command'], config })).to.throw(
      "Unknown command 'no', commands are view, edit"
    );
  });

  it('Should reject words that commands taking only switches do not use', () => {
    expect(() => parser({ args: ['sync', 'push'], config })).to.throw(
      "musicman sync does not take 'push', did you mean --push?"
    );
    expect(() => parser({ args: ['sync', '-push'], config })).to.throw('did you mean --push?');
    expect(() => parser({ args: ['sort', 'now'], config })).to.throw(
      "musicman sort does not take 'now', it takes only switches: --dry-run"
    );
    expect(parser({ args: ['sync', '--push', '-n'], config }).options.switches).to.deep.equal({
      push: true,
      dryRun: true
    });
    // --reject takes the songs whose matches to reject, --review --reject none
    expect(parser({ args: ['sync', '--reject', 'rating:4'], config }).options.terms).to.deep.equal([
      'rating:4'
    ]);
    expect(() => parser({ args: ['sync', '--review', '--reject', 'x'], config })).to.throw(
      "musicman sync does not take 'x'"
    );
  });

  it('Should still take an existing path or an explicit view as the first argument', () => {
    expect(parser({ args: ['lib'], config }).command).to.include({ name: 'view' });
    expect(parser({ args: ['view', 'artist:Doors'], config }).command).to.include({ name: 'view' });
  });

  it('Should rate the song playing with a number alone, switches aside', () => {
    expect(parser({ args: ['4.5'], config, currentSong }).command).to.include({ name: 'edit' });
    const dry = parser({ args: ['4', '-n'], config, currentSong });
    expect(dry.command).to.include({ name: 'edit' });
    expect(dry.options.assignments).to.deep.equal({ rating: '4' });
  });

  it('Should take a number with other words as a rating filter, whether a song plays or not', () => {
    const playing = parser({ args: ['4', 'test/data/sandbox'], config, currentSong });
    expect(playing.command).to.include({ name: 'view' });
    expect(playing.options.filters.rating).to.include({ min: '4' });
    expect(parser({ args: ['4', 'artist:Doors'], config, currentSong }).command).to.include({
      name: 'view'
    });
    expect(parser({ args: ['4.5'], config }).command).to.include({ name: 'view' });
  });

  it('Should edit when a number comes with an assignment', () => {
    const test1 = parser({ args: ['4', 'field=value'], config, currentSong });
    expect(test1.command).to.include({ name: 'edit' });
    expect(test1.options.assignments).to.deep.equal({ rating: '4', field: 'value' });
  });

  it('Should return edit command if any args contain assignment (=) operator', () => {
    const test1 = parser({ args: ['field=value', 'filter:value'], config, currentSong });
    expect(test1.command).to.include({ name: 'edit' });
  });

  it('Should return view command if any args contain filter (:) and none with (=) operators', () => {
    const test1 = parser({ args: ['view', 'field:value'], config });
    expect(test1.command).to.include({ name: 'view' });
  });

  it('Should refuse a word view, edit or playlist would drop', () => {
    const refusal = (...args) => {
      try {
        parser({ args, config, currentSong });
      } catch (err) {
        return err.message;
      }
      return null;
    };
    // a mistyped path would have edited the song playing
    expect(refusal('edit', 'Rated/Jazz/typo.mp3', 'field=x')).to.equal(
      'No such file or folder: Rated/Jazz/typo.mp3'
    );
    expect(refusal('Rated/typo', 'field=x')).to.equal('No such file or folder: Rated/typo');
    expect(refusal('playlist', 'Rated/typo')).to.equal('No such file or folder: Rated/typo');
    // the rest of an unquoted value
    expect(refusal('view', 'artist:Daft', 'Punk')).to.equal(
      'musicman view does not take \'Punk\': it takes a path, field:value filters and a rating (quote a value with spaces: artist:"Daft Punk")'
    );
    expect(refusal('edit', 'field=a', 'b')).to.match(/field=value assignments and a rating/);
    expect(refusal('view', 'test/data/sandbox', 'test/data/source')).to.equal(
      "musicman view takes one path; 'test/data/source' is a second one"
    );
    // search reads its own words
    expect(refusal('search', 'daft', 'punk')).to.equal(null);
  });

  it('Should refuse an edit that assigns nothing, which would rewrite every file', () => {
    expect(() =>
      parser({ args: ['edit', 'test/data/sandbox', 'artist:Doors'], config, currentSong })
    ).to.throw('musicman edit needs field=value or a rating to write (field:value is a filter)');
  });
});
