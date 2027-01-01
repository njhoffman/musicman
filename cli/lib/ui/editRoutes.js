const { readBody } = require('./http.js');
const { maxPictureBytes } = require('./artistPictures.js');

// the ids of the most songs an edit takes, or a picture as base64
const maxEditBody = 64 * 1024;
const maxPictureBody = Math.ceil((maxPictureBytes * 4) / 3) + 1024;

/** The routes of the library pages that change something, and those edits need: see docs/17-web-interface.md. */
const editRoutes = ({ library, edits, artistPictures }) => [
  ['GET', /^\/api\/library\/fields$/, async () => edits.fields()],
  [
    'POST',
    /^\/api\/library\/preview$/,
    async req => edits.preview(await readBody(req, maxEditBody))
  ],
  ['POST', /^\/api\/library\/edit$/, async req => edits.edit(await readBody(req, maxEditBody))],
  [
    'GET',
    /^\/api\/library\/songs\/(\d{1,15})\/history$/,
    async (req, res, [id]) => edits.songHistory(Number(id))
  ],
  [
    'POST',
    /^\/api\/library\/songs\/(\d{1,15})\/history\/(\d{1,15})\/put-back$/,
    async (req, res, [id, change]) => edits.putBack(Number(id), Number(change))
  ],
  ['GET', /^\/api\/library\/runs$/, async () => edits.runs()],
  ['GET', /^\/api\/library\/runs\/([\w-]+)$/, async (req, res, [id]) => edits.run(id)],
  [
    'POST',
    /^\/api\/pictures\/(\d{1,15})\/(ban|unban)$/,
    async (req, res, [id, action]) => artistPictures.ban(Number(id), action === 'ban')
  ],
  [
    'POST',
    /^\/api\/library\/artists\/([0-9a-f]{16})\/look-up$/,
    async (req, res, [key]) => artistPictures.lookUp(library.artistIds(key))
  ],
  [
    'POST',
    /^\/api\/library\/artists\/([0-9a-f]{16})\/pictures$/,
    async (req, res, [key]) =>
      artistPictures.add(library.artistIds(key), await readBody(req, maxPictureBody))
  ]
];

module.exports = { editRoutes };
