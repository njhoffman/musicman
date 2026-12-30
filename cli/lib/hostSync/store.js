const _ = require('lodash');

/**
 * The shared S3 bucket of host sync (docs/10-host-sync.md), as a store of text objects by key:
 * put(key, text), get(key) resolving to the text or null when there is none, and list(prefix) resolving to
 * the keys under prefix in key order; putBytes(key, data) and getBytes(key) (a Buffer, or null) for a
 * song's audio, and has(key). The client is made on first use from hostSync.profile (the
 * credentials and region of that profile in ~/.aws, never credentials from the environment) and
 * hostSync.region when set; tests pass a
 * memoryStore instead.
 */
const bucketStore = ({ bucket, profile, region }) => {
  let sdk = null;
  let client = null;
  const s3 = () => {
    if (!client) {
      // required here: the SDK takes a while to load, and only host sync needs it
      sdk = require('@aws-sdk/client-s3');
      const { fromIni } = require('@aws-sdk/credential-providers');
      // the profile's credentials only: never keys of the environment (AWS_ACCESS_KEY_ID), which
      // can belong to an account owner rather than the bucket's own user
      client = new sdk.S3Client({
        ..._.omitBy({ profile, region }, _.isEmpty),
        credentials: fromIni({ profile })
      });
    }
    return client;
  };
  const missing = err =>
    ['NoSuchKey', 'NotFound'].includes(err.name) || _.get(err, '$metadata.httpStatusCode') === 404;
  // an object's body read by how (a string, bytes), or null when there is none
  const read = async (key, how) => {
    try {
      const { Body } = await s3().send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key }));
      return await how(Body);
    } catch (err) {
      if (missing(err)) {
        return null;
      }
      throw err;
    }
  };
  return {
    bucket,
    put: async (key, text) => {
      await s3().send(
        new sdk.PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: text,
          ContentType: key.endsWith('.json') ? 'application/json' : 'application/x-ndjson'
        })
      );
    },
    get: async key => {
      const text = await read(key, Body => Body.transformToString());
      return text;
    },
    putBytes: async (key, data) => {
      await s3().send(
        new sdk.PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: data,
          ContentType: 'audio/mpeg'
        })
      );
    },
    getBytes: async key => {
      const bytes = await read(key, Body => Body.transformToByteArray());
      return bytes ? Buffer.from(bytes) : null;
    },
    has: async key => {
      try {
        await s3().send(new sdk.HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (err) {
        if (missing(err)) {
          return false;
        }
        throw err;
      }
    },
    list: async prefix => {
      const pageClient = s3();
      const keys = [];
      const pages = sdk.paginateListObjectsV2(
        { client: pageClient },
        { Bucket: bucket, Prefix: prefix }
      );
      for await (const page of pages) {
        keys.push(..._.map(page.Contents || [], 'Key'));
      }
      return keys.sort();
    }
  };
};

// a store in memory, with the same calls: for tests and dry runs
const memoryStore = (objects = {}) => ({
  bucket: 'memory',
  objects,
  put: async (key, text) => {
    objects[key] = text;
  },
  get: async key => (_.has(objects, key) ? objects[key] : null),
  putBytes: async (key, data) => {
    objects[key] = Buffer.from(data);
  },
  getBytes: async key => (_.has(objects, key) ? Buffer.from(objects[key]) : null),
  has: async key => _.has(objects, key),
  list: async prefix => _.sortBy(_.filter(_.keys(objects), key => key.startsWith(prefix)))
});

module.exports = { bucketStore, memoryStore };
