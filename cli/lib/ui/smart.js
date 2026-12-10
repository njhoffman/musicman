const _ = require('lodash');

// the draft of a smart playlist a page sent (smart/service.js), checked for its shape only
const draftOf = (body, invalid) => {
  const draft = _.get(body, 'draft');
  const rows = _.get(draft, 'rows');
  const isRow = row =>
    _.isString(_.get(row, 'field')) &&
    ['any', 'all', 'none'].includes(row.match) &&
    _.isArray(row.values) &&
    _.every(row.values, _.isString);
  if (!_.isArray(rows) || !_.every(rows, isRow)) {
    throw invalid('A draft has rows of a field, a match and values');
  }
  return {
    name: _.isString(draft.name) ? draft.name.trim() : '',
    rows: _.map(rows, row => _.pick(row, ['field', 'match', 'values'])),
    order: draft.order || null,
    limit: draft.limit || null,
    spotify: Boolean(draft.spotify)
  };
};

const nameOf = (body, invalid) => {
  if (!_.isString(_.get(body, 'name'))) {
    throw invalid('No smart playlist named');
  }
  return body.name;
};

/**
 * The routes of the smart playlists page: the playlists, the fields and values to filter on, what a draft
 * finds, and saving, removing, playing, and pushing to Spotify. invalid(message) makes the error of a
 * request that cannot be taken, which the service's own errors (a wrong limit, a taken name) become.
 */
const smartRoutes = ({ service, readBody, invalid }) => {
  const checked = async action => {
    try {
      return await action();
    } catch (err) {
      throw err.status ? err : invalid(err.message);
    }
  };
  const post = (name, action) => [
    'POST',
    new RegExp(`^/api/smart/${name}$`),
    async req => {
      const body = await readBody(req);
      return checked(() => action(body));
    }
  ];
  return [
    [
      'GET',
      /^\/api\/smart$/,
      () =>
        checked(async () => ({
          playlists: await service.list(),
          fields: service.fields(),
          orders: service.orders
        }))
    ],
    [
      'GET',
      /^\/api\/smart\/values\/([\w-]+)$/,
      (req, res, [field]) => checked(() => ({ values: service.values(field) }))
    ],
    post('preview', body => service.preview(draftOf(body, invalid))),
    post('save', body => service.save(draftOf(body, invalid), body.previous || null)),
    post('remove', body => service.remove(nameOf(body, invalid))),
    post('play', async body => {
      await service.play(draftOf(body, invalid), { shuffle: Boolean(body.shuffle) });
      return { ok: true };
    }),
    post('push', async body => {
      const [result] = await service.push(nameOf(body, invalid));
      if (result.error) {
        throw invalid(result.error);
      }
      return { action: result.action, songs: result.trackIds.length };
    })
  ];
};

module.exports = { smartRoutes };
