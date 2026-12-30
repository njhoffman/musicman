const parser = require('./index.js');

describe('Options assignment', () => {
  const config = {
    mpd: { baseDirectory: 'testBaseDir' },
    library: {
      tags: [
        {
          name: 'artist',
          id: 'TPE1'
        },
        {
          name: 'title',
          id: 'TIT2'
        },
        {
          name: 'album',
          id: 'TALB'
        },
        {
          name: 'CustomField1',
          id: 'TXXX.Custom1',
          multi: true
        },
        {
          name: 'CustomField2',
          id: 'TXXX.Custom2',
          multi: true
        },
        {
          name: 'CustomField3',
          id: 'TXXX.Custom3'
        }
      ]
    }
  };

  describe('Switches', () => {
    it('Should parse recursive switches correctly', () => {
      const test1 = parser({ args: ['-r'], config });
      const test2 = parser({ args: ['-nr'], config });
      expect(test1.options.switches).to.include({ recursive: true });
      expect(test2.options.switches).to.include({ recursive: false });
    });

    it('Should parse inclusion output fields switch correctly', () => {
      const test1 = parser({ args: ['-i', 'artist'], config });
      const test2 = parser({ args: ['-i', 'artist,title'], config });
      expect(test1.options.switches).to.deep.include({ include: ['artist'] });
      expect(test2.options.switches).to.deep.include({ include: ['artist', 'title'] });
    });

    it('Should parse playlist write switch correctly', () => {
      const test1 = parser({ args: ['playlist', '-w', 'party'], config });
      expect(test1.options.switches).to.deep.equal({ write: 'party' });
    });

    it('Should parse long form switches by name', () => {
      const test1 = parser({ args: ['db', '--update'], config });
      const test2 = parser({ args: ['--recursive'], config });
      expect(test1.options.switches).to.include({ update: true });
      expect(test2.options.switches).to.include({ recursive: true });
    });

    it('Should parse files switch', () => {
      expect(parser({ args: ['--files'], config }).options.switches).to.include({ files: true });
      expect(parser({ args: ['-f'], config }).options.switches).to.include({ files: true });
    });

    it('Should not treat bare words named like switches as switches', () => {
      // they are refused as words view does not take, not taken as --files and --recursive
      expect(() => parser({ args: ['view', 'files', 'recursive'], config })).to.throw(
        "musicman view does not take 'files'"
      );
    });

    it('Should parse backup switch', () => {
      expect(parser({ args: ['db', '--backup'], config }).options.switches).to.include({
        backup: true
      });
      expect(parser({ args: ['sync', '-b'], config }).options.switches).to.include({
        backup: true
      });
    });

    it('Should parse update switch alias', () => {
      const test1 = parser({ args: ['db', '-u'], config });
      expect(test1.options.switches).to.include({ update: true });
    });

    it('Should refuse switches the command does not have, which it would ignore', () => {
      const refusal = (...args) => {
        try {
          parser({ args, config });
        } catch (err) {
          return err.message;
        }
        return null;
      };
      expect(refusal('stats', '--dry-run')).to.equal(
        "musicman stats does not take '--dry-run', its switches are --recursive --norecursive --files --format --fzf"
      );
      // the form typed, and the switch it is
      expect(refusal('stats', '-n')).to.match(/does not take '-n' \(--dry-run\), its switches/);
      // single dash words that are no short form: edit would have dropped them and written
      expect(refusal('edit', 'rating=5', '-dry-run')).to.equal(
        "musicman edit does not take '-dry-run', did you mean --dry-run?"
      );
      expect(refusal('edit', 'rating=5', '-nr')).to.equal(null);
      expect(refusal('edit', 'rating=5', '-rn')).to.equal(
        "musicman edit does not take '-rn', short switches go one by one: -r -n"
      );
      expect(refusal('edit', 'rating=5', '-yes')).to.match(
        /^musicman edit does not take '-yes', its switches are/
      );
      expect(refusal('ui', '--files')).to.equal(
        "musicman ui does not take '--files', it has no switches"
      );
      // mistyped, also where words are free text, and one given a value it does not take
      expect(refusal('check', '--fix', '--dryrun', '--yes')).to.match(/does not take '--dryrun'/);
      expect(refusal('search', '--shufle=1', 'Doors')).to.match(/does not take '--shufle'/);
      expect(refusal('check', '--dry-run=true')).to.equal(
        "musicman check does not take '--dry-run=', which takes no value"
      );
      expect(refusal('edit', 'artist=X', '--dry-run')).to.equal(null);
    });

    it('Should take everything after -- as words', () => {
      const { options } = parser({ args: ['search', '--files', '--', '--fzf', 'Doors'], config });
      expect(options.switches).to.deep.equal({ files: true });
      expect(options.terms).to.deep.equal(['--fzf', 'Doors']);
    });

    it('Should parse exclusion output fields switch correctly', () => {
      const test1 = parser({ args: ['-x', 'artist'], config });
      const test2 = parser({ args: ['-x', 'artist,title'], config });
      expect(test1.options.switches).to.deep.include({ exclude: ['artist'] });
      expect(test2.options.switches).to.deep.include({ exclude: ['artist', 'title'] });
    });
  });

  describe('Field filters', () => {
    it('Should parse field filters correctly', () => {
      const test1 = parser({ args: ['album:"Test Album"', 'artist:TestArtist'], config });
      const filters = { include: { album: 'Test Album', artist: 'TestArtist' } };
      expect(test1.options.filters).to.deep.include(filters);
    });

    it('Should refuse field filters for tags not in library.tags, which would match every song', () => {
      const tagsConfig = { ...config, tags: [{ name: 'genre', id: 'TCON' }] };
      expect(() =>
        parser({ args: ['genre:Rock', 'artist:TestArtist'], config: tagsConfig })
      ).to.throw(
        "Filter unknown field 'genre' in 'genre:Rock': fields are rating, CustomField1, CustomField2, CustomField3, album, artist, title"
      );
      expect(() => parser({ args: ['~contxt:Study'], config })).to.throw(/unknown field 'contxt'/);
    });

    it('Should leave URLs and Spotify URIs alone, and unknown fields to commands that read their own terms', () => {
      expect(() =>
        parser({ args: ['shuffle', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'], config })
      ).to.not.throw();
      expect(() =>
        parser({ args: ['shuffle', 'https://open.spotify.com/playlist/37i9dQZF1DX'], config })
      ).to.not.throw();
      expect(() => parser({ args: ['search', 'contxt:Study'], config })).to.not.throw();
      expect(() => parser({ args: ['player', 'play', 'a:b'], config })).to.not.throw();
      expect(parser({ args: ['rating:4.5', '4.5'], config }).options.filters.rating.min).to.equal(
        '4.5'
      );
    });

    it('Should parse field filters with empty values correctly', () => {
      const test1 = parser({ args: ['album:""', 'artist:'], config });
      const filters = { include: { album: '', artist: '' } };
      expect(test1.options.filters).to.deep.include(filters);
    });

    it('Should parse empty multi value field filters as empty', () => {
      const test1 = parser({ args: ['CustomField1:', '~CustomField2:'], config });
      expect(test1.options.filters.include).to.deep.equal({ CustomField1: '' });
      expect(test1.options.filters.exclude).to.deep.equal({ CustomField2: '' });
    });

    it('Should parse field negation filters correctly', () => {
      const test1 = parser({ args: ['~album:TestAlbum', '~artist:"Test Artist"'], config });
      const filters = { exclude: { album: 'TestAlbum', artist: 'Test Artist' } };
      expect(test1.options.filters).to.deep.include(filters);
    });

    it('Should parse field array filters correctly', () => {
      const args = ['CustomField1:Cf1,Cf2', 'CustomField2:"CF Value 1, CF Value 2"'];
      const test1 = parser({ args, config });
      const filters = {
        include: { CustomField1: ['Cf1', 'Cf2'], CustomField2: ['CF Value 1', 'CF Value 2'] }
      };
      expect(test1.options.filters).to.deep.include(filters);
    });

    it('Should parse field array negation filters correctly', () => {
      const args = ['~CustomField1:Cf1,Cf2', '~CustomField2:"CF Value 1, CF Value 2"'];
      const test1 = parser({ args, config });
      const filters = {
        exclude: { CustomField1: ['Cf1', 'Cf2'], CustomField2: ['CF Value 1', 'CF Value 2'] }
      };
      expect(test1.options.filters).to.deep.include(filters);
    });
  });

  describe('Field assignments', () => {
    it('Should parse field assignments correctly', () => {
      const test1 = parser({ args: ['album="Test Album"', 'artist=TestArtist'], config });
      const assignments = { album: 'Test Album', artist: 'TestArtist' };
      expect(test1.options.assignments).to.deep.include(assignments);
    });

    it('Should refuse field assignments for tags not in library.tags, which would write nothing', () => {
      expect(() => parser({ args: ['contxt=Study', 'artist=A'], config })).to.throw(
        "Assignment unknown field 'contxt' in 'contxt=Study': fields are rating, CustomField1, CustomField2, CustomField3, album, artist, title"
      );
      expect(() =>
        parser({
          args: ['shuffle', 'https://open.spotify.com/playlist/5MUDXMSHkjbA2CIYXjj1Vz?si=a1'],
          config
        })
      ).to.not.throw();
      expect(
        parser({ args: ['rating=4.5', 'artist=A'], config }).options.assignments
      ).to.deep.equal({
        rating: '4.5',
        artist: 'A'
      });
    });

    it('Should keep what follows a second =, and quotes that are no pair around the value', () => {
      const { assignments } = parser({
        args: ['title=12" Mix', 'album=a=b?v=c', 'CustomField1="A, B"'],
        config
      }).options;
      expect(assignments).to.deep.equal({
        title: '12" Mix',
        album: 'a=b?v=c',
        CustomField1: ['A', 'B']
      });
    });

    it('Should refuse a rating that is none, and take half steps or none at all', () => {
      const ratingOf = (...args) => parser({ args: ['edit', ...args], config }).options.assignments;
      ['45', '8', '5.5', '4.3', 'rating=abc', 'rating=-1', 'rating=4:5'].forEach(text =>
        expect(() => ratingOf(text)).to.throw(/^Not a rating: '.*', ratings go from 0 to 5 in half/)
      );
      expect(ratingOf('4.5')).to.deep.equal({ rating: '4.5' });
      expect(ratingOf('rating=')).to.deep.equal({ rating: '' });
    });

    it('Should parse field assignments with empty values correctly', () => {
      const test1 = parser({ args: ['album=""', 'artist='], config });
      const assignments = { album: '', artist: '' };
      expect(test1.options.assignments).to.deep.include(assignments);
    });

    it('Should parse TXXX field assignments correctly', () => {
      const test1 = parser({
        args: ['CustomField3="Test Custom Value"', 'artist=TestArtist'],
        config
      });
      const assignments = { CustomField3: 'Test Custom Value', artist: 'TestArtist' };
      expect(test1.options.assignments).to.deep.include(assignments);
    });

    it('Should parse TXXX field array assignments correctly', () => {
      const args = ['CustomField1=Cf1,Cf2', 'CustomField2="CF Value 1, CF Value 2"'];
      const test1 = parser({ args, config });
      const assignments = {
        CustomField1: ['Cf1', 'Cf2'],
        CustomField2: ['CF Value 1', 'CF Value 2']
      };
      expect(test1.options.assignments).to.deep.include(assignments);
    });
  });
});
