const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { replaceFile } = require('./replace.js');
const { updateTags } = require('./write.js');

describe('replaceFile', () => {
  let directory;
  let file;
  const text = () => fs.readFileSync(file, 'utf8');
  const onlyTheFile = () => expect(fs.readdirSync(directory)).to.deep.equal(['song.mp3']);

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'musicman-replace-'));
    file = path.join(directory, 'song.mp3');
    fs.writeFileSync(file, 'old');
    // set apart from the write, whose mode the umask cuts
    fs.chmodSync(file, 0o640);
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should put the changed copy in the place of the file, with its mode', () => {
    const result = replaceFile(file, copy => {
      expect(path.dirname(copy)).to.equal(fs.realpathSync(directory));
      expect(copy).to.not.match(/\.mp3$/);
      fs.writeFileSync(copy, 'new');
      // until it is whole, the file is as it was
      expect(text()).to.equal('old');
      return true;
    });
    expect(result).to.equal(true);
    expect(text()).to.equal('new');
    expect(fs.statSync(file).mode & 0o777).to.equal(0o640);
    onlyTheFile();
  });

  it('should leave the file as it was when the change fails, throws, or fills the disk', () => {
    const half = (copy, fail) => {
      fs.writeFileSync(copy, 'ha');
      return fail();
    };
    const error = new Error('failed');
    expect(replaceFile(file, copy => half(copy, () => error))).to.equal(error);
    const thrown = err => () => {
      throw err;
    };
    const full = Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'write' });
    expect(replaceFile(file, copy => half(copy, thrown(full)))).to.equal(full);
    expect(() => replaceFile(file, copy => half(copy, thrown(error)))).to.throw('failed');
    expect(text()).to.equal('old');
    onlyTheFile();
  });

  it('should keep what another program wrote meanwhile', () => {
    const result = replaceFile(file, copy => {
      fs.writeFileSync(copy, 'new');
      fs.writeFileSync(file, 'theirs');
      return true;
    });
    expect(result).to.be.an('error');
    expect(result.message).to.match(/changed by another program/);
    expect(text()).to.equal('theirs');
    onlyTheFile();
  });

  it('should write through a symbolic link, and refuse a read-only file', () => {
    const link = path.join(directory, 'link.mp3');
    fs.symlinkSync('song.mp3', link);
    const write = copy => fs.writeFileSync(copy, 'new');
    replaceFile(link, write);
    expect(fs.lstatSync(link).isSymbolicLink()).to.equal(true);
    expect(text()).to.equal('new');
    fs.chmodSync(file, 0o440);
    expect(replaceFile(file, write)).to.have.property('code', 'EACCES');
  });

  it('should throw for a file that is not there', () => {
    expect(() => replaceFile(path.join(directory, 'gone.mp3'), () => true)).to.throw('ENOENT');
  });

  it('should be how tags are written: the song as a whole is another file after', () => {
    fs.copyFileSync(path.join(process.cwd(), 'test/data/source/dir1/testFile01.mp3'), file);
    const { ino } = fs.statSync(file);
    fs.linkSync(file, path.join(directory, 'linked.mp3'));
    expect(updateTags({ TIT2: 'New' }, file)).to.equal(true);
    expect(fs.statSync(file).ino).to.not.equal(ino);
    expect(fs.readdirSync(directory).sort()).to.deep.equal(['linked.mp3', 'song.mp3']);
  });
});
