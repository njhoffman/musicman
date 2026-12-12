const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { expect } = require('chai');
const _ = require('lodash');

const commands = require('../commands/index.js');
const switchMap = require('../parser/options/switchMap.js');
const { formats } = require('../output/formats.js');
const { checkNames } = require('../check/index.js');
const { completionModel } = require('./model.js');
const { wordDescriptions } = require('../commands/describe.js');
const { renderZsh } = require('./zsh.js');
const { renderBash } = require('./bash.js');
const { completionCommand, completionOutput, shells } = require('./index.js');

const hasZsh = spawnSync('zsh', ['-fc', 'true']).status === 0;
const model = () => completionModel({ fields: ['artist', 'mood'], shells, completionCommand });

describe('Completion', () => {
  describe('completionModel', () => {
    it('should list every command with its switches and the global ones', () => {
      const { commands: modelCommands } = model();
      expect(_.map(modelCommands, 'name')).to.deep.equal([
        ..._.map(commands, 'name'),
        'completion'
      ]);
      commands.forEach(({ name, switches = [] }) =>
        expect(_.find(modelCommands, { name }).switches).to.have.members([
          ...switches,
          'help',
          'version'
        ])
      );
    });

    it("should describe a command's switches as the command does", () => {
      const script = renderZsh(model(), { version: '1.2.3' });
      const body = name => script.split(`_musicman_cmd_${name}() {`)[1].split('\n}')[0];
      expect(body('recommend'))
        .to.include('[How many songs, up to 100')
        .and.include(':preset:_musicman_smart');
      expect(body('discography'))
        .to.include('[Live albums too]')
        .and.include('_musicman_terms artists');
    });

    it('should give switch values their words, field lists split by commas', () => {
      const { switches } = model();
      expect(switches.format.value).to.deep.equal({ name: 'format', words: formats });
      expect(switches.include.value).to.deep.equal({
        name: 'fields',
        words: ['rating', 'artist', 'mood'],
        separator: ','
      });
      expect(switches.write.value).to.deep.equal({ name: 'name', words: [] });
      expect(switches.recursive).to.not.have.property('value');
      expect(switches.help).to.include({ alias: '-h' });
    });

    it('should take the arguments of view and edit without a command word', () => {
      const { default: noCommand } = model();
      expect(noCommand.switches).to.include.members(['recursive', 'include', 'format', 'files']);
      expect(noCommand.completes).to.deep.equal(['paths', 'filters', 'assignments']);
      expect(noCommand.first).to.deep.equal(['commands']);
    });

    it('should complete the shells after completion and rating once among the fields', () => {
      const { commands: modelCommands, fields } = completionModel({
        fields: ['rating', 'artist'],
        shells,
        completionCommand
      });
      expect(_.find(modelCommands, { name: 'completion' }).words).to.deep.equal(['zsh', 'bash']);
      expect(fields).to.deep.equal(['rating', 'artist']);
    });

    it('should know where values come from: frames of the tags, rating steps, and the runs directory', () => {
      const { fields, values } = completionModel({
        tags: [
          { name: 'rating', id: 'POPM' },
          { name: 'mood', id: 'TXXX.Mood' }
        ],
        db: '/music/musicman.sqlite',
        runsDirectory: '/state/logs',
        smartFile: '/config/musicman/smart.yml',
        ratingMax: 2,
        shells,
        completionCommand
      });
      expect(fields).to.deep.equal(['rating', 'mood']);
      expect(_.omit(values, 'countries')).to.deep.equal({
        db: '/music/musicman.sqlite',
        frames: { mood: 'TXXX.Mood' },
        ratings: ['0.5', '1', '1.5', '2'],
        runsDirectory: '/state/logs',
        backupDirectory: null,
        baseDirectory: null,
        smartFile: '/config/musicman/smart.yml',
        artistFolders: []
      });
      // the countries charts takes, with their names for zsh
      expect(values.countries[0]).to.deep.equal(['xw', 'The world']);
      expect(values.countries).to.deep.include(['gb', 'United Kingdom']);
    });

    it('should give spotify its setting pairs, shuffle its playlists, and undo and logs run ids', () => {
      const named = name => _.find(model().commands, { name });
      expect(named('spotify').pairs).to.deep.equal({
        shuffle: ['on', 'off', 'toggle'],
        repeat: ['off', 'playlist', 'track', 'next']
      });
      expect(named('shuffle').completes).to.deep.equal(['playlists', 'recommended', 'filters']);
      expect(named('shuffle').words).to.deep.equal(['liked', 'forgotten']);
      expect(named('undo').completes).to.deep.equal(['runs']);
      expect(named('logs').completes).to.deep.equal(['commands', 'runs']);
      expect(named('view')).to.not.have.property('pairs');
    });
  });

  describe('renderZsh', () => {
    const script = renderZsh(model(), { version: '1.2.3' });

    it('should be a #compdef script that registers itself when sourced', () => {
      expect(script.split('\n')[0]).to.equal('#compdef musicman -tilde-');
      expect(script).to.include('musicman 1.2.3').and.include('compdef _musicman musicman -tilde-');
    });

    it('should have a function per command offering its switches and aliases', () => {
      commands.forEach(({ name, switches = [] }) => {
        const body = script.split(`_musicman_cmd_${name}() {`)[1].split('\n}')[0];
        switches.forEach(switchName =>
          expect(body, `${name} --${switchName}`)
            .to.include(`--${switchName}`)
            .and.include(`)${switchMap[switchName].alias}[`)
        );
        expect(body).to.include('--help').and.include('-V[');
      });
      expect(script).to.include(`${_.map(commands, 'name').join('|')}|completion)`);
    });

    it('should complete only the formats a command prints, which its --format help names', () => {
      const body = name => script.split(`_musicman_cmd_${name}() {`)[1].split('\n}')[0];
      expect(body('smart')).to.match(
        /:format:\(\(default\\:"[^"]+" tsv\\:"[^"]+" json\\:"[^"]+"\)\)/
      );
      expect(body('back')).to.match(/:format:\(\(json\\:"[^"]+"\)\)/);
      expect(body('view')).to.include(':format:((default\\:');
      expect(
        body('view')
          .match(/:format:\(\(([^)]*)\)\)/)[1]
          .match(/[a-z]+(?=\\:)/g)
      ).to.deep.equal(formats);
      expect(_.find(model().commands, { name: 'check' }).switchHelp.only).to.include(
        `(${checkNames.join(', ')})`
      );
      _.filter(model().commands, ({ switches }) => switches.includes('format')).forEach(
        ({ name, formats: own = formats, switchHelp }) => {
          const listed = switchHelp.format.match(/\(([^;)]*)/)[1].split(', ');
          expect(listed, name).to.deep.equal(own);
        }
      );
    });

    it('should complete switch values after = and as the next word', () => {
      expect(script).to.include(`--format=[`).and.include(':format:((default\\:');
      // each value with its description
      expect(script).to.match(
        new RegExp(
          `:format:\\(\\(${formats.map(format => `${format}\\\\:"[^"]+"`).join(' ')}\\)\\)`
        )
      );
      expect(script).to.match(
        /:fields:_values -s , fields "rating\[[^\]]+\]" "artist\[[^\]]+\]" "mood\[[^\]]+\]"/
      );
      expect(script).to.include(
        "(--write -w)-w[Name or path of the playlist file to write]:name: '"
      );
    });

    it('should keep subcommands and switches in separate groups', () => {
      // switches only through _arguments (its options group); every word list, command list and
      // value list holds no switch
      const lists = script.match(/local -a (?:commands|words)=\([^)]*\)/g);
      expect(lists.length).to.be.above(5);
      // an entry is 'word:description'; none is a switch
      _.each(lists, list => expect(list, list).not.to.match(/(?:\(|\s)'-/));
      expect(script).to.include('_describe -t commands command commands');
      expect(script).not.to.match(/_describe -t (?:commands|words) [^\n]*options/);
    });

    it('should name each group of data values for its help topic, and describe each value', () => {
      const body = name => script.split(`${name}() {`)[1].split('\n}')[0];
      // fzf-tab previews a value with musicman help KIND:WORD, KIND from the group's name
      expect(body('_musicman_values')).to.include(
        '_wanted values expl $field _musicman_quoted values'
      );
      expect(body('_musicman_playlists')).to.include('_wanted playlists expl playlist');
      expect(body('_musicman_labels')).to.include('_wanted labels expl label');
      expect(body('_musicman_smart')).to.include("_wanted smart expl 'smart playlist'");
      expect(body('_musicman_genres')).to.include('_wanted sp_genres expl sp_genres');
      expect(body('_musicman_runs')).to.include("_wanted runs expl 'run id'");
      expect(body('_musicman_backups')).to.include('expl backup');
      expect(body('_musicman_artists')).to.include('_wanted artists expl artist');
      // each with its description: NAME_desc beside NAME, shown as name -- description
      _.each(
        ['_musicman_playlists', '_musicman_labels', '_musicman_genres', '_musicman_values'],
        name => expect(body(name), name).to.match(/char\(9\)/)
      );
      expect(body('_musicman_quoted')).to.include('${list}_desc').and.include('-i "$IPREFIX"');
    });

    it('should complete the kinds of terms each command takes', () => {
      const terms = name => script.split(`_musicman_cmd_${name}() {`)[1].split('\n}')[0];
      expect(terms('view')).to.include("'*: :_musicman_terms paths filters'");
      expect(terms('edit')).to.include("'*: :_musicman_terms paths filters assignments'");
      expect(terms('undo')).to.include("'*: :_musicman_terms runs words:undo'");
      expect(terms('logs')).to.include("'*: :_musicman_terms commands runs words:logs'");
      expect(terms('shuffle')).to.include(
        "'*: :_musicman_terms playlists recommended filters words:shuffle'"
      );
      // spotify's words come with its settings
      expect(terms('spotify')).to.include("'*: :_musicman_terms pairs:spotify'");
      // each word with its description, as --help gives it
      expect(script).to.include(
        "local -a words=('add:Treat the songs of a playlist as recommendations' 'rm:No longer"
      );
      expect(script).to.include("'toggle:Turn shuffle on when off, off when on'");
      expect(terms('sync')).to.not.include('_musicman_terms');
      expect(script).to.include("local -a fields=('rating' 'artist' 'mood')");
    });

    it('should describe every word and setting a command completes, in --help and the completion', () => {
      const described = _.map(commands, command => ({
        ...command,
        wordHelp: wordDescriptions(command)
      }));
      const undescribed = _.flatMap(described, ({ name, words = [], pairs = {}, wordHelp = {} }) =>
        _.map(
          _.reject(_.uniq([...words, ..._.keys(pairs), ..._.flatten(_.values(pairs))]), word =>
            _.has(wordHelp, word)
          ),
          word => `${name} ${word}`
        )
      );
      expect(undescribed).to.deep.equal([]);
      // and no description of a word the command does not complete
      const stray = _.flatMap(described, ({ name, words = [], pairs = {}, wordHelp = {} }) =>
        _.map(
          _.difference(_.keys(wordHelp), [
            ...words,
            ..._.keys(pairs),
            ..._.flatten(_.values(pairs))
          ]),
          word => `${name} ${word}`
        )
      );
      expect(stray).to.deep.equal([]);
    });

    it('should quote frame ids for SQL and zsh, and the database and runs paths', () => {
      const quirky = renderZsh(
        completionModel({
          tags: [{ name: 'type', id: "TXXX.it's Type" }],
          db: "/music/Nick's/musicman.sqlite",
          runsDirectory: '/state/logs',
          shells,
          completionCommand
        }),
        { version: '1.2.3' }
      );
      expect(quirky).to.include(`local -A frames=('type' 'TXXX.it'\\'''\\''s Type')`);
      expect(quirky).to.include(`local db='/music/Nick'\\''s/musicman.sqlite'`);
      expect(quirky).to.include(`local dir='/state/logs'`);
    });

    it('should quote descriptions with quotes and brackets', () => {
      const quirky = completionModel({ fields: ["it's"], shells, completionCommand });
      quirky.switches.fzf.description = "Pick [some] of it's lines";
      const quirkyScript = renderZsh(quirky, { version: '1.2.3' });
      expect(quirkyScript).to.include(`'(--fzf -z)--fzf[Pick \\[some\\] of it'\\''s lines]'`);
      expect(quirkyScript).to.include(`'rating' 'it'\\''s'`);
    });

    (hasZsh ? it : it.skip)('should be valid zsh that sources after compinit', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-completion-'));
      try {
        const file = path.join(dir, '_musicman');
        fs.writeFileSync(file, script);
        execFileSync('zsh', ['-n', file]);
        const registered = execFileSync(
          'zsh',
          [
            '-fc',
            `autoload -U compinit; compinit -u -d ${dir}/zcd; source ${file}; print -r -- $_comps[musicman]`
          ],
          { encoding: 'utf8' }
        );
        expect(registered.trim()).to.equal('_musicman');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('zsh completion at Tab time', () => {
    const hasSqlite = spawnSync('sqlite3', ['-version']).status === 0;
    const { openDatabase } = require('../db/database.js');

    (hasZsh && hasSqlite ? it : it.skip)(
      'should complete values, run ids, playlists, spotify settings, and unquoted ~field:',
      () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-completion-'));
        try {
          const dbPath = path.join(dir, 'musicman.sqlite');
          const db = openDatabase(dbPath);
          const song = db
            .prepare("INSERT INTO songs (path, mtime, size) VALUES ('a.mp3', 0, 0)")
            .run().lastInsertRowid;
          const tag = db.prepare(
            'INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)'
          );
          ['Dreamy', 'Driving', 'Calm', 'Night Drive'].forEach(value =>
            tag.run(song, 'TXXX.Mood', value)
          );
          tag.run(song, "TXXX.it's Type", 'Live');
          // an album artist with no Artists folder: the folders are what discography completes
          tag.run(song, 'TPE2', 'Unsorted Artist');
          const artistFolders = ['Rock/Artists', 'Rap/Artists'].map(folder =>
            path.join(dir, folder)
          );
          [
            'Rock/Artists/Beck',
            'Rock/Artists/A Perfect Circle',
            'Rap/Artists/Beck',
            'Rap/Artists/Nas'
          ].forEach(folder => fs.mkdirSync(path.join(dir, folder), { recursive: true }));
          fs.writeFileSync(path.join(dir, 'Rap/Artists/cover.jpg'), '');
          db.prepare(
            "INSERT INTO spotify_playlists (id, name) VALUES ('p1', '[Rock] Folk-Rock')"
          ).run();
          ['Chill songs for studying', 'Lift', 'Lift'].forEach(label =>
            db
              .prepare(
                "INSERT INTO recommend_sources (playlist_id, label, kind) VALUES ('recs', ?, 'terms')"
              )
              .run(label)
          );
          const change = db.prepare(
            "INSERT INTO changes (id, at, host, song_path, kind, field, value, previous) VALUES (?, '2026-12-01', 'h', ?, 'set', 'rating', '4', '3')"
          );
          change.run(41, 'Rock/a.mp3');
          change.run(42, 'Rap/b.mp3');
          db.close();
          const backups = path.join(dir, 'backups');
          fs.mkdirSync(backups);
          ['musicman-20261201-010101.sqlite', 'musicman-20261202-010101.sqlite'].forEach(name =>
            fs.writeFileSync(path.join(backups, name), '')
          );
          const runs = path.join(dir, 'runs');
          fs.mkdirSync(runs);
          ['20261101-010101-sync', '20261102-020202-db'].forEach(id =>
            fs.writeFileSync(path.join(runs, `${id}.json`), '{}')
          );
          const smartFile = path.join(dir, 'smart.yml');
          fs.writeFileSync(smartFile, 'study: context:Study\nnight-drive.2: rating:5\n');
          const functions = path.join(dir, 'functions');
          fs.mkdirSync(functions);
          fs.writeFileSync(
            path.join(functions, '_musicman'),
            renderZsh(
              completionModel({
                tags: [
                  { name: 'mood', id: 'TXXX.Mood' },
                  { name: 'type', id: "TXXX.it's Type" }
                ],
                db: dbPath,
                runsDirectory: runs,
                backupDirectory: backups,
                baseDirectory: dir,
                smartFile,
                artistFolders,
                shells,
                completionCommand
              }),
              { version: '1.2.3' }
            )
          );
          const lines = [
            'musicman mood:',
            'musicman view mood:Calm,Dr',
            'musicman edit mood=-C',
            'musicman type:',
            'musicman ~mo',
            'musicman ~mood:Dr',
            'musicman rating:4',
            'musicman undo ',
            'musicman shuffle ',
            'musicman spotify ',
            'musicman spotify repeat ',
            'musicman smart ',
            'musicman discography ',
            'musicman discography a',
            'musicman view mood:Ni',
            "musicman shuffle '[Ro",
            'musicman shuffle recommended:',
            'musicman recommend play C',
            'musicman recommend --label L',
            'musicman db --restore ',
            'musicman db ',
            'musicman charts x',
            'musicman history --put-back ',
            'musicman sync --pull --keep-local=Ro'
          ];
          const output = execFileSync(
            'zsh',
            [
              '-f',
              path.join(process.cwd(), 'test/data/completion-capture.zsh'),
              functions,
              ...lines
            ],
            { encoding: 'utf8', timeout: 30000 }
          );
          const hits = _.fromPairs(
            output
              .split('== ')
              .slice(1)
              .map(block => {
                const [line, ...groups] = block.trim().split('\n');
                return [line, groups.map(group => group.replace(/^HIT /, '').split('|'))];
              })
          );
          // names with spaces or brackets in single quotes, the rest bare
          expect(hits['musicman mood:']).to.deep.equal([
            ['Calm', 'Dreamy', 'Driving', "'Night Drive'"]
          ]);
          expect(hits['musicman view mood:Ni']).to.deep.equal([["'Night Drive'"]]);
          expect(hits['musicman view mood:Calm,Dr']).to.deep.equal([['Dreamy', 'Driving']]);
          expect(hits['musicman edit mood=-C']).to.deep.equal([['Calm']]);
          expect(hits['musicman type:']).to.deep.equal([['Live']]);
          expect(hits['musicman ~mo']).to.deep.equal([['mood']]);
          expect(hits['musicman ~mood:Dr']).to.deep.equal([['Dreamy', 'Driving']]);
          expect(hits['musicman rating:4']).to.deep.equal([['4', '4.5']]);
          expect(hits['musicman undo ']).to.deep.include([
            '20261101-010101-sync',
            '20261102-020202-db'
          ]);
          expect(hits['musicman shuffle ']).to.deep.include(['liked', 'forgotten']);
          expect(hits['musicman shuffle ']).to.deep.include(["'[Rock] Folk-Rock'"]);
          // after a quote typed, zsh quotes the name itself
          expect(hits["musicman shuffle '[Ro"]).to.deep.equal([['[Rock] Folk-Rock']]);
          // the labels of recommend, once each, after recommended: for shuffle
          expect(hits['musicman shuffle recommended:']).to.deep.equal([
            ["'Chill songs for studying'", 'Lift']
          ]);
          expect(hits['musicman recommend play C']).to.deep.include(["'Chill songs for studying'"]);
          expect(hits['musicman recommend --label L']).to.deep.equal([['Lift']]);
          expect(hits['musicman spotify ']).to.deep.equal([['shuffle', 'repeat', 'queue']]);
          expect(hits['musicman smart ']).to.deep.include([
            'list',
            'show',
            'save',
            'rm',
            'push',
            'unlink',
            'new',
            'edit',
            'browse'
          ]);
          expect(hits['musicman smart ']).to.deep.include(['study', 'night-drive.2']);
          // each artist once, sorted, files left out
          expect(hits['musicman discography ']).to.deep.equal([
            ["'A Perfect Circle'", 'Beck', 'Nas']
          ]);
          // a prefix typed matches regardless of case
          expect(hits['musicman discography a']).to.deep.equal([["'A Perfect Circle'"]]);
          expect(hits['musicman spotify repeat ']).to.deep.equal([
            ['off', 'playlist', 'track', 'next']
          ]);
          // backups after --restore only, newest first
          expect(hits['musicman db --restore ']).to.deep.include([
            'musicman-20261202-010101',
            'musicman-20261201-010101'
          ]);
          expect(_.flatten(hits['musicman db '])).not.to.include('musicman-20261202-010101');
          expect(hits['musicman charts x']).to.deep.equal([['xw']]);
          expect(hits['musicman history --put-back ']).to.deep.equal([['42', '41']]);
          expect(_.flatten(hits['musicman sync --pull --keep-local=Ro'])).to.include('Rock');
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }
    );
  });

  describe('bash completion at Tab time', () => {
    const hasBash = spawnSync('bash', ['--norc', '-c', 'true']).status === 0;
    const hasSqlite = spawnSync('sqlite3', ['-version']).status === 0;
    const { openDatabase } = require('../db/database.js');
    let dir;
    let script;

    // the words bash would offer for the line typed so far, as COMPREPLY holds them
    const complete = line =>
      spawnSync(
        'bash',
        [
          '--norc',
          '--noprofile',
          '-c',
          'source "$1"; COMP_LINE=$2; COMP_POINT=${#2}; _musicman; printf "%s\\n" "${COMPREPLY[@]}"',
          'bash',
          script,
          line
        ],
        { encoding: 'utf8', env: { ...process.env, HISTFILE: '' } }
      )
        .stdout.split('\n')
        .filter(Boolean);

    before(function setup() {
      if (!hasBash || !hasSqlite) {
        this.skip();
      }
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-bash-'));
      const dbPath = path.join(dir, 'musicman.sqlite');
      const db = openDatabase(dbPath);
      const song = db
        .prepare("INSERT INTO songs (path, mtime, size) VALUES ('a.mp3', 0, 0)")
        .run().lastInsertRowid;
      const tag = db.prepare('INSERT INTO song_tags (song_id, frame_id, value) VALUES (?, ?, ?)');
      ['Dreamy', 'Driving', 'Calm', 'Night Drive'].forEach(value =>
        tag.run(song, 'TXXX.Mood', value)
      );
      db.prepare(
        "INSERT INTO spotify_playlists (id, name) VALUES ('p1', '[Rock] Folk-Rock')"
      ).run();
      db.prepare(
        "INSERT INTO recommend_sources (playlist_id, label, kind) VALUES ('recs', 'Lift', 'terms')"
      ).run();
      db.prepare(
        "INSERT INTO changes (id, at, host, song_path, kind, field, value) VALUES (7, '2026-12-01', 'h', 'a.mp3', 'set', 'rating', '4')"
      ).run();
      db.close();
      fs.mkdirSync(path.join(dir, 'backups'));
      fs.writeFileSync(path.join(dir, 'backups/musicman-20261201-010101.sqlite'), '');
      const runs = path.join(dir, 'runs');
      fs.mkdirSync(runs);
      fs.writeFileSync(path.join(runs, '20261101-010101-sync.json'), '{}');
      ['Rock/Artists/Beck', 'Rap/Artists/Beck', 'Rap/Artists/Nas'].forEach(folder =>
        fs.mkdirSync(path.join(dir, folder), { recursive: true })
      );
      script = path.join(dir, 'musicman.bash');
      fs.writeFileSync(
        script,
        renderBash(
          completionModel({
            tags: [{ name: 'mood', id: 'TXXX.Mood' }],
            db: dbPath,
            runsDirectory: runs,
            backupDirectory: path.join(dir, 'backups'),
            baseDirectory: dir,
            artistFolders: ['Rock/Artists', 'Rap/Artists'].map(folder => path.join(dir, folder)),
            shells,
            completionCommand
          }),
          { version: '1.2.3' }
        )
      );
    });

    after(() => dir && fs.rmSync(dir, { recursive: true, force: true }));

    it('should be a script bash reads', () => {
      expect(spawnSync('bash', ['-n', script]).status).to.equal(0);
      expect(fs.readFileSync(script, 'utf8').split('\n')[0]).to.match(
        /generated by musicman completion bash/
      );
    });

    it('should complete commands, switches, their values and command words', () => {
      expect(complete('musicman shu')).to.include('shuffle');
      expect(complete('musicman shuffle --dr')).to.deep.equal(['--dry-run']);
      expect(complete('musicman view --format=j')).to.deep.equal(['json']);
      expect(complete('musicman view -o c')).to.deep.equal(['csv']);
      expect(complete('musicman smart list --format=')).to.deep.equal(['default', 'tsv', 'json']);
      expect(complete('musicman status -o ')).to.deep.equal(['default', 'json']);
      expect(complete('musicman shuffle --order=')).to.deep.equal(['arc']);
      expect(complete('musicman smart save x --order=a')).to.deep.equal([
        'added',
        'artist',
        'album',
        'arc'
      ]);
      expect(complete('musicman view -i rating,mo')).to.deep.equal(['rating,mood']);
      expect(complete('musicman spotify ')).to.have.members(['shuffle', 'repeat', 'queue']);
      expect(complete('musicman spotify repeat ')).to.deep.equal([
        'off',
        'playlist',
        'track',
        'next'
      ]);
      expect(complete('musicman completion ')).to.deep.equal(['zsh', 'bash']);
    });

    it('should complete field names and values after : and =, the part before them held by readline', () => {
      expect(complete('musicman mo')).to.deep.equal(['mood:', 'mood=']);
      expect(complete('musicman edit mo')).to.deep.equal(['mood:', 'mood=']);
      expect(complete('musicman mood:Dr')).to.deep.equal(['Dreamy', 'Driving']);
      expect(complete('musicman ~mood:C')).to.deep.equal(['Calm']);
      expect(complete('musicman view mood:Calm,Dr')).to.deep.equal(['Calm,Dreamy', 'Calm,Driving']);
      expect(complete('musicman edit mood=-C')).to.deep.equal(['-Calm']);
      expect(complete('musicman rating:4')).to.deep.equal(['4', '4.5']);
      expect(complete('musicman values m')).to.deep.equal(['mood']);
      expect(complete('musicman mood:Ni')).to.deep.equal(['Night\\ Drive']);
    });

    it('should complete runs, playlists, labels and artists once each', () => {
      expect(complete('musicman undo 2026')).to.deep.equal(['20261101-010101-sync']);
      expect(complete('musicman shuffle [R')).to.deep.equal(['\\[Rock\\]\\ Folk-Rock']);
      expect(complete("musicman shuffle '[R")).to.deep.equal(['[Rock] Folk-Rock']);
      expect(complete('musicman shuffle recommended:')).to.deep.equal(['Lift']);
      expect(complete('musicman recommend --label L')).to.deep.equal(['Lift']);
      expect(complete('musicman discography ')).to.have.members(['Beck', 'Nas']);
      expect(complete('musicman discography ')).to.have.length(2);
    });

    it('should complete backups after --restore, countries, change ids and library paths', () => {
      expect(complete('musicman db --restore musicman-')).to.deep.equal([
        'musicman-20261201-010101'
      ]);
      expect(complete('musicman db musicman-')).to.deep.equal([]);
      expect(complete('musicman charts x')).to.deep.equal(['xw']);
      expect(complete('musicman history --put-back ')).to.deep.equal(['7']);
      expect(complete('musicman sync --pull --keep-local Ro')).to.deep.equal(['Rock/']);
    });
  });

  describe('completionOutput', () => {
    it('should return null for other commands without reading the library', () => {
      const library = () => {
        throw new Error('read the library');
      };
      expect(completionOutput(['view', '-r'], { version: '1.2.3', library })).to.be.null;
      expect(completionOutput([], { version: '1.2.3', library })).to.be.null;
    });

    it('should render the script for a known shell', () => {
      const script = completionOutput(['completion', 'zsh'], {
        version: '1.2.3',
        library: () => ({ tags: [{ name: 'grouping', id: 'TIT1' }] })
      });
      expect(script).to.include('#compdef musicman').and.include("'grouping'");
    });

    it('should throw for a missing or unknown shell', () => {
      const options = { version: '1.2.3', library: () => ({}) };
      expect(() => completionOutput(['completion'], options)).to.throw(
        'musicman completion takes a shell: zsh, bash'
      );
      expect(() => completionOutput(['completion', 'fish'], options)).to.throw('takes a shell');
    });

    it('should print the script from the cli with the config fields and without creating a config', () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-completion-'));
      try {
        const run = args =>
          spawnSync(process.execPath, [path.join(__dirname, '..', 'cli.js'), ...args], {
            env: { ...process.env, HOME: home, NODE_ENV: 'test' },
            encoding: 'utf8'
          });
        const { stdout, status } = run(['completion', 'zsh']);
        expect(status).to.equal(0);
        expect(stdout).to.include('#compdef musicman').and.include("'album_artist'");
        expect(stdout).to.include("'sp_track_id'");
        expect(fs.existsSync(path.join(home, '.musicmanrc.yml'))).to.be.false;
        const unknown = run(['completion', 'tcsh']);
        expect(unknown.status).to.equal(1);
        expect(unknown.stdout).to.equal('');
        expect(run(['completion', '--help']).stdout).to.include(
          '  musicman completion zsh | bash\n'
        );
        expect(run(['completion', 'bash']).stdout).to.include('complete -F _musicman musicman');
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    });
  });
});
