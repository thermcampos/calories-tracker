import { Client, Query, TablesDB, Users } from 'node-appwrite';

// Every table holding rows with a userId. Shared days go first so links stop working at once.
const TABLE_VARIABLES = [
  'APPWRITE_SHARED_DAYS_ID',
  'APPWRITE_FOOD_ENTRIES_ID',
  'APPWRITE_EXERCISE_ENTRIES_ID',
  'APPWRITE_REGULAR_ITEMS_ID',
  'APPWRITE_USER_SETTINGS_ID',
];
// Only projects that still have the legacy table set this one
const OPTIONAL_TABLE_VARIABLES = ['APPWRITE_MONTHLY_CALORIES_ID'];

const PAGE_SIZE = 100;
const PARALLEL_DELETES = 10;
// A synchronous execution is cut off at 30s, so stop early and let the app call again
const TIME_BUDGET_MS = 10_000;

function readBody(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  try {
    return JSON.parse(req.bodyText || req.body || '{}');
  } catch {
    return {};
  }
}

// The user ID comes only from Appwrite's header, never from the request body,
// so callers can delete no account but their own.
export default async ({ req, res, log, error }) => {
  const userId = req.headers['x-appwrite-user-id'];
  if (!userId) {
    return res.json({ ok: false, message: 'Log in to delete your account' }, 401);
  }
  if (readBody(req).confirm !== true) {
    return res.json({ ok: false, message: 'Deletion was not confirmed' }, 400);
  }

  const missing = ['APPWRITE_DB_ID', ...TABLE_VARIABLES].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    error(`Missing function variables: ${missing.join(', ')}`);
    return res.json({ ok: false, message: 'Function is not configured' }, 500);
  }

  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(req.headers['x-appwrite-key'] || process.env.APPWRITE_API_KEY);
  const tables = new TablesDB(client);
  const databaseId = process.env.APPWRITE_DB_ID;
  const deadline = Date.now() + TIME_BUDGET_MS;

  const deleteRow = async (tableId, rowId) => {
    try {
      await tables.deleteRow({ databaseId, tableId, rowId });
    } catch (err) {
      // Already gone, for example through a second request
      if (err.code !== 404) throw err;
    }
  };

  try {
    for (const variable of [...TABLE_VARIABLES, ...OPTIONAL_TABLE_VARIABLES]) {
      const tableId = process.env[variable];
      if (!tableId) continue;

      let rows;
      do {
        if (Date.now() > deadline) return res.json({ ok: true, done: false });
        ({ rows } = await tables.listRows({
          databaseId,
          tableId,
          queries: [Query.equal('userId', userId), Query.limit(PAGE_SIZE)],
        }));
        for (let i = 0; i < rows.length; i += PARALLEL_DELETES) {
          if (Date.now() > deadline) return res.json({ ok: true, done: false });
          await Promise.all(rows.slice(i, i + PARALLEL_DELETES).map((row) => deleteRow(tableId, row.$id)));
        }
      } while (rows.length > 0);
    }

    // Last, so that a failure above leaves an account that can try again
    await new Users(client).delete({ userId });
  } catch (err) {
    error(`Account deletion failed: ${err.message}`);
    return res.json({ ok: false, message: 'Failed to delete the account. Please try again.' }, 502);
  }

  log('Account deleted');
  return res.json({ ok: true, done: true });
};
