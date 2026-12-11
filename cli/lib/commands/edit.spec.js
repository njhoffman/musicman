const sinon = require('sinon');
const { expect } = require('chai');
const proxyquire = require('proxyquire');

describe('Edit Command', () => {
  let getFilteredFilesStub;
  let saveMetadataStub;
  let checkExistsStub;
  let confirmStub;
  let outputStub;
  let errorStub;
  let editCommand;

  beforeEach(() => {
    getFilteredFilesStub = sinon.stub();
    saveMetadataStub = sinon.stub().returns([]);
    checkExistsStub = sinon.stub();
    confirmStub = sinon.stub();
    outputStub = sinon.stub();
    errorStub = sinon.stub();

    // Default edit command for most tests (with isTest = true)
    editCommand = proxyquire('./edit.js', {
      './common.js': {
        getFilteredFiles: getFilteredFilesStub,
        saveMetadata: saveMetadataStub
      },
      '../utils/files.js': {
        checkExists: checkExistsStub
      },
      '../output/index.js': {
        outputDifferences: outputStub
      },
      '../utils/confirm.js': { confirm: confirmStub },
      // the command's progress lines go to a stub, not stdout, which mocha's reporter writes to
      '../utils/logger.js': { info: sinon.stub(), error: errorStub }
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  describe('editCommand', () => {
    const mockConfig = { library: { tags: [] } };
    const mockOptions = { assignments: { artist: 'New Artist' } };

    it('should throw error when target does not exist', async () => {
      checkExistsStub.returns(false);

      try {
        await editCommand.func({
          target: '/nonexistent',
          options: mockOptions,
          config: mockConfig
        });
        expect.fail('Should have thrown error');
      } catch (err) {
        expect(err.message).to.include('Target does not exist');
      }
    });

    it('should process single file without confirmation', async () => {
      checkExistsStub.returns(true);
      const mockFiles = [['file1.mp3', { artist: 'Old Artist' }]];
      getFilteredFilesStub.resolves(mockFiles);
      saveMetadataStub.returns([]);

      const result = await editCommand.func({
        target: '/path/file.mp3',
        options: mockOptions,
        config: mockConfig
      });

      expect(result.oldFiles).to.deep.equal(mockFiles);
      expect(saveMetadataStub.calledOnce).to.be.true;
      expect(confirmStub.called).to.be.false;
    });

    it('should request confirmation for multiple files', async () => {
      // Create a fresh instance with non-test environment
      delete require.cache[require.resolve('./edit.js')];
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';

      const editCommandNonTest = proxyquire('./edit.js', {
        './common.js': {
          getFilteredFiles: getFilteredFilesStub,
          saveMetadata: saveMetadataStub
        },
        '../utils/files.js': {
          checkExists: checkExistsStub
        },
        '../output/index.js': {
          outputDifferences: outputStub
        },
        '../utils/confirm.js': { confirm: confirmStub }
      });

      checkExistsStub.returns(true);
      const mockFiles = [
        ['file1.mp3', { artist: 'Old Artist 1' }],
        ['file2.mp3', { artist: 'Old Artist 2' }]
      ];
      getFilteredFilesStub.resolves(mockFiles);
      confirmStub.resolves(true);
      saveMetadataStub.returns([]);

      const result = await editCommandNonTest.func({
        target: '/path/dir',
        options: mockOptions,
        config: mockConfig
      });

      expect(confirmStub.calledOnce).to.be.true;
      expect(result.oldFiles).to.deep.equal(mockFiles);

      // Restore NODE_ENV and clear cache
      process.env.NODE_ENV = originalEnv;
      delete require.cache[require.resolve('./edit.js')];
    });

    it('should abort when user declines confirmation', async () => {
      // Create a fresh instance with non-test environment
      delete require.cache[require.resolve('./edit.js')];
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';

      const editCommandNonTest = proxyquire('./edit.js', {
        './common.js': {
          getFilteredFiles: getFilteredFilesStub,
          saveMetadata: saveMetadataStub
        },
        '../utils/files.js': {
          checkExists: checkExistsStub
        },
        '../output/index.js': {
          outputDifferences: outputStub
        },
        '../utils/confirm.js': { confirm: confirmStub }
      });

      checkExistsStub.returns(true);
      const mockFiles = [
        ['file1.mp3', { artist: 'Old Artist 1' }],
        ['file2.mp3', { artist: 'Old Artist 2' }]
      ];
      getFilteredFilesStub.resolves(mockFiles);
      confirmStub.resolves(false);

      const result = await editCommandNonTest.func({
        target: '/path/dir',
        options: mockOptions,
        config: mockConfig
      });

      expect(result).to.be.false;
      expect(saveMetadataStub.called).to.be.false;

      // Restore NODE_ENV and clear cache
      process.env.NODE_ENV = originalEnv;
      delete require.cache[require.resolve('./edit.js')];
    });

    it('should return false when no files match filter', async () => {
      checkExistsStub.returns(true);
      getFilteredFilesStub.resolves([]);

      const result = await editCommand.func({
        target: '/path/dir',
        options: mockOptions,
        config: mockConfig
      });

      expect(result).to.be.false;
      expect(saveMetadataStub.called).to.be.false;
    });

    it('should not ask for confirmation when no files match', async () => {
      delete require.cache[require.resolve('./edit.js')];
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      const editCommandNonTest = proxyquire('./edit.js', {
        './common.js': { getFilteredFiles: getFilteredFilesStub, saveMetadata: saveMetadataStub },
        '../utils/files.js': { checkExists: checkExistsStub },
        '../output/index.js': { outputDifferences: outputStub },
        '../utils/confirm.js': { confirm: confirmStub }
      });
      checkExistsStub.returns(true);
      getFilteredFilesStub.resolves([]);

      try {
        const result = await editCommandNonTest.func({
          target: '/path/dir',
          options: mockOptions,
          config: mockConfig
        });
        expect(result).to.be.false;
        expect(confirmStub.called).to.be.false;
      } finally {
        process.env.NODE_ENV = originalEnv;
        delete require.cache[require.resolve('./edit.js')];
      }
    });

    it('should display differences after successful edit', async () => {
      checkExistsStub.returns(true);
      const mockFiles = [['file1.mp3', { artist: 'Old Artist' }]];
      const savedFiles = [['file1.mp3', { artist: 'New Artist' }]];

      getFilteredFilesStub.onFirstCall().resolves(mockFiles);
      getFilteredFilesStub.onSecondCall().resolves(savedFiles);
      saveMetadataStub.returns([]);

      await editCommand.func({
        target: '/path/file.mp3',
        options: mockOptions,
        config: mockConfig
      });

      expect(outputStub.calledOnce).to.be.true;
    });

    it('should write only the fields assigned, and fail when a file cannot be written', async () => {
      checkExistsStub.returns(true);
      const mockFiles = [['file1.mp3', { artist: 'Old', mood: 'Calm', rating: '4.0' }]];
      getFilteredFilesStub.resolves(mockFiles);
      saveMetadataStub.returns([{ file: 'file1.mp3', error: new Error('read-only') }]);
      const exitCode = process.exitCode;
      const result = await editCommand.func({
        target: '/path/file1.mp3',
        options: { assignments: { mood: ['+Hot'] } },
        config: mockConfig
      });
      expect(saveMetadataStub.firstCall.args[0]).to.deep.equal([
        ['file1.mp3', { mood: ['Hot', 'Calm'] }]
      ]);
      expect(process.exitCode).to.equal(1);
      process.exitCode = exitCode;
      expect(errorStub.firstCall.args[0]).to.equal('Could not write file1.mp3: read-only');
      expect(result.failed).to.deep.equal(['file1.mp3']);
    });

    it('should only show the differences in a dry run, without asking', async () => {
      checkExistsStub.returns(true);
      getFilteredFilesStub.resolves([
        ['file1.mp3', { artist: 'Old', mood: 'Calm' }],
        ['file2.mp3', { artist: 'Old' }]
      ]);
      const result = await editCommand.func({
        target: '/path',
        options: { assignments: { artist: 'New', mood: ['+Hot'] }, switches: { dryRun: true } },
        config: mockConfig
      });
      expect(result.dryRun).to.equal(true);
      expect(saveMetadataStub.called).to.be.false;
      expect(confirmStub.called).to.be.false;
      expect(getFilteredFilesStub.calledOnce).to.be.true;
      expect(outputStub.firstCall.args[1]).to.deep.equal([
        { artist: 'New', mood: 'Hot,Calm' },
        { artist: 'New', mood: 'Hot' }
      ]);
      expect(editCommand.archive({ dryRun: true })).to.equal(false);
      expect(editCommand.archive({})).to.equal(true);
    });
  });
});
