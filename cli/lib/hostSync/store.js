const _ = require('lodash');

/**
 * The shared S3 bucket of host sync (docs/10-host-sync.md), as a store of text objects by key:
 * put(key, text), get(key) resolving to the text or null when there is none, and list(prefix) resolving to
 * the keys under prefix in key order. The client is made on first use from hostSync.profile (the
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
      try {
        const { Body } = await s3().send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key }));
        return await Body.transformToString();
      } catch (err) {
        if (err.name === 'NoSuchKey' || _.get(err, '$metadata.httpStatusCode') === 404) {
          return null;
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
  list: async prefix => _.sortBy(_.filter(_.keys(objects), key => key.startsWith(prefix)))
});

module.exports = { bucketStore, memoryStore };
