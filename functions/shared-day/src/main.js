import { Client, Query, TablesDB } from 'node-appwrite';

// Keep in step with SHARE_TTL_DAYS in src/appwrite.ts
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Links made before the random tokens are shorter, hence the range
const TOKEN_PATTERN = /^[A-Za-z0-9-]{10,36}$/;

function readBody(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  try {
    return JSON.parse(req.bodyText || req.body || '{}');
  } catch {
    return {};
  }
}

// Guests may run this function. It is the only way for them to reach the sharedDays
// table, so it returns one day per token and never the owner's user ID.
export default async ({ req, res, error }) => {
  const { token } = readBody(req);
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return res.json({ ok: false, message: 'Invalid link' }, 400);
  }

  const missing = ['APPWRITE_DB_ID', 'APPWRITE_SHARED_DAYS_ID'].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    error(`Missing function variables: ${missing.join(', ')}`);
    return res.json({ ok: false, message: 'Function is not configured' }, 500);
  }

  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(req.headers['x-appwrite-key'] || process.env.APPWRITE_API_KEY);

  let row;
  try {
    const result = await new TablesDB(client).listRows({
      databaseId: process.env.APPWRITE_DB_ID,
      tableId: process.env.APPWRITE_SHARED_DAYS_ID,
      queries: [Query.equal('shareId', token), Query.limit(1)],
    });
    row = result.rows[0];
  } catch (err) {
    error(`Shared day lookup failed: ${err.message}`);
    return res.json({ ok: false, message: 'Failed to load the shared day' }, 502);
  }

  // Age is measured from the server's timestamp, and an expired link looks like a missing one
  if (!row || !(Date.now() - Date.parse(row.$createdAt) < TTL_MS)) {
    return res.json({ ok: false, message: 'This link does not exist or has expired' }, 404);
  }

  const { userName, date, foodEntries } = row;
  return res.json({ ok: true, data: { userName, date, foodEntries } });
};
