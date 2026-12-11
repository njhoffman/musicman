const os = require('os');
const path = require('path');
const { expect } = require('chai');
const {
  filterProblems,
  filterTerms,
  validateConfig,
  validateLibrary
} = require('musicman-common/config/validator');

describe('validateConfig', () => {
  it('should accept views.table.separators', () => {
    const { errors, warnings } = validateConfig({
      views: { table: { separators: { vertical: true, horizontal: false } } }
    });
    expect(errors).to.deep.equal([]);
    expect(warnings).to.deep.equal([]);
  });

  it('should reject the misspelled views.table.seperators and name its new key', () => {
    const { errors } = validateConfig({
      views: { table: { seperators: { vertical: true } } }
    });
    expect(errors).to.deep.equal([
      'views.table.seperators is no longer supported (renamed to views.table.separators)'
    ]);
  });

  it('should require a name and a filter for each stats.filters entry', () => {
    const { errors } = validateConfig({
      stats: {
        filters: [{ name: 'Rated 4.0+', filter: 'rating:4.0' }, { name: 'No filter' }, 'rating:5']
      }
    });
    expect(errors).to.deep.equal([
      'stats.filters[1] must have a name and a filter',
      'stats.filters[2] must have a name and a filter'
    ]);
  });

  it('should still report options moved into views', () => {
    const { errors } = validateConfig({ output: { table: {} } });
    expect(errors).to.deep.equal(['output.table is no longer supported (moved to views.table)']);
  });
});

describe('configured filters', () => {
  const library = {
    tags: [
      { name: 'context', id: 'TXXX.Context' },
      { name: 'grouping', id: 'TIT1' }
    ]
  };

  it('should split a filter before each field and find unknown fields and stray words', () => {
    expect(filterTerms('grouping:Rock Singles ~context:Study')).to.deep.equal([
      'grouping:Rock Singles',
      '~context:Study'
    ]);
    const names = new Set(['context', 'grouping']);
    expect(
      filterProblems(['rating:4.0-4.0', '4.5', 'context:Study', '~grouping:'], names)
    ).to.deep.equal([]);
    expect(filterProblems(['contxt:Study', 'Study'], names)).to.deep.equal([
      "unknown field 'contxt' in 'contxt:Study'",
      "'Study' is not field:value"
    ]);
  });

  it('should reject unknown fields in stats.filters, sync.playlists and menu.buttons', () => {
    const errors = validateLibrary({
      library,
      stats: { filters: [{ name: 'Rated', filter: 'rating:4.0 grouping:Rock' }] },
      sync: {
        playlists: [
          { filter: 'context:Study', playlist: 'p1' },
          { filter: 'contxt:Study', playlist: 'p2' }
        ]
      },
      menu: { buttons: [{ label: 'Hot', filter: 'picks:Hot' }] }
    });
    expect(errors).to.deep.equal([
      "sync.playlists[1].filter: unknown field 'contxt' in 'contxt:Study'",
      "menu.buttons[0].filter: unknown field 'picks' in 'picks:Hot'"
    ]);
  });

  it('should reject a menu button key rofi binds with Alt, and one used twice', () => {
    const buttons = ['a', 'b', 'f', 1, 'a', undefined, undefined].map(key => ({
      label: 'x',
      filter: 'context:Study',
      key
    }));
    expect(validateLibrary({ library, menu: { buttons } })).to.deep.equal([
      'menu.buttons[1].key: rofi or the menu already uses Alt+b',
      'menu.buttons[2].key: rofi or the menu already uses Alt+f',
      'menu.buttons[3].key: rofi or the menu already uses Alt+1',
      "menu.buttons[4].key: 'a' is another button's key"
    ]);
  });

  it('should take the player.search settings', () => {
    const { loadConfig } = require('musicman-common/config');
    expect(loadConfig({ userConfig: {} }).player.search).to.deep.equal({
      order: 'straight',
      repeat: 'off',
      backWhenDone: true
    });
    const errorsOf = search => validateConfig({ player: { search } }).errors;
    expect(errorsOf({ order: 'shuffle', repeat: 'track', backWhenDone: false })).to.deep.equal([]);
    expect(errorsOf({ order: 'sideways' })).to.have.length(1);
  });
});

describe('loadConfig', () => {
  const { loadConfig } = require('musicman-common/config');

  it('should take an empty section for absent, and expand ~ in folders', () => {
    const config = loadConfig({
      userConfig: { logger: null, menu: { theme: null }, mpd: { baseDirectory: '~/Music' } }
    });
    expect(config.logger.colors).to.be.an('object');
    expect(config.mpd.baseDirectory).to.equal(path.join(os.homedir(), 'Music'));
    expect(config.db.path).to.equal(path.join(os.homedir(), 'Music/musicman.sqlite'));
  });
});

describe('analysis styles', () => {
  const { checkConfig, loadConfig } = require('musicman-common/config');

  it('should register es_styles and es_moodthemes as multi value fields and their scores beside them', () => {
    const config = loadConfig({ userConfig: {} });
    const byName = name => config.tags.find(tag => tag.name === name);
    expect(byName('es_styles')).to.deep.equal({
      id: 'TXXX.es_styles',
      name: 'es_styles',
      multi: true
    });
    expect(byName('es_style_scores')).to.deep.equal({
      id: 'TXXX.es_style_scores',
      name: 'es_style_scores'
    });
    expect(byName('es_moodthemes')).to.deep.equal({
      id: 'TXXX.es_moodthemes',
      name: 'es_moodthemes',
      multi: true
    });
    expect(byName('es_moodtheme_scores')).to.deep.equal({
      id: 'TXXX.es_moodtheme_scores',
      name: 'es_moodtheme_scores'
    });
    expect(config.library.tags.map(tag => tag.name)).to.include.members([
      'es_styles',
      'es_style_scores'
    ]);
    expect(config.analyze.styles).to.deep.equal({
      min: 0.12,
      relative: 0.5,
      max: 3,
      ignore: ['Horrorcore', 'Britcore', 'Grime', 'Speedcore']
    });
    // a user list replaces the default one
    expect(
      loadConfig({ userConfig: { analyze: { styles: { ignore: ['Gangsta'] } } } }).analyze.styles
        .ignore
    ).to.deep.equal(['Gangsta']);
    // without styles in analyze.fields neither is registered
    const moods = loadConfig({ userConfig: { analyze: { fields: ['mood_happy'] } } });
    expect(moods.tags.map(tag => tag.name)).to.not.include('es_styles');
  });

  it('should accept styles in analyze.fields and check analyze.styles', () => {
    expect(checkConfig({ userConfig: { analyze: { fields: ['styles'] } } }).errors).to.be.empty;
    const { errors } = checkConfig({
      userConfig: { analyze: { styles: { min: 1.5, relative: -1, max: 0 } } }
    });
    expect(errors).to.have.length(3);
    expect(errors.join('\n')).to.include('analyze.styles.min').and.include('analyze.styles.max');
    expect(loadConfig({}).check.coverMinSize).to.equal(500);
    // with mood fields analysed, the mood suggestions are a multi value library tag
    const withMoods = loadConfig({ userConfig: { analyze: { fields: ['mood_happy'] } } });
    expect(withMoods.tags).to.deep.include({
      id: 'TXXX.es_mood_suggested',
      name: 'es_mood_suggested',
      multi: true
    });
    expect(
      loadConfig({ userConfig: { analyze: { fields: ['tempo'] } } }).tags.map(tag => tag.name)
    ).to.not.include('es_mood_suggested');
    expect(
      checkConfig({ userConfig: { analyze: { moods: { minVotes: 2 } } } }).errors.join('\n')
    ).to.include('analyze.moods.minVotes');
    expect(
      checkConfig({ userConfig: { check: { coverMinSize: 0 } } }).errors.join('\n')
    ).to.include('check.coverMinSize');
    const ignore = checkConfig({ userConfig: { analyze: { styles: { ignore: 'Grime' } } } });
    expect(ignore.errors.join('\n')).to.include('analyze.styles.ignore');
  });
});
