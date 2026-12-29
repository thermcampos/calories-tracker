import { Query } from 'appwrite';
import {
  account,
  databases,
  functions,
  DATABASE_ID,
  EXERCISE_ENTRIES_COLLECTION_ID,
  FOOD_ENTRIES_COLLECTION_ID,
  REGULAR_ITEMS_COLLECTION_ID,
  SHARED_DAYS_COLLECTION_ID,
  USER_SETTINGS_COLLECTION_ID,
} from './appwrite';
import { clearNutritionCache } from './claudeService';
import { clearCachedUser } from './userCache';

// Chosen when creating the function, so it is the same in every project
const DELETE_ACCOUNT_FUNCTION_ID = 'delete-account';
const PAGE_SIZE = 500;
// Each call deletes for about 10s, so this is far more than any account needs
const MAX_DELETE_CALLS = 60;

// Keep in step with TABLE_VARIABLES in functions/delete-account
const EXPORTED_TABLES = {
  foodEntries: FOOD_ENTRIES_COLLECTION_ID,
  exerciseEntries: EXERCISE_ENTRIES_COLLECTION_ID,
  regularItems: REGULAR_ITEMS_COLLECTION_ID,
  settingsAndGoals: USER_SETTINGS_COLLECTION_ID,
  sharedDays: SHARED_DAYS_COLLECTION_ID,
};

async function listOwnRows(collectionId: string, userId: string) {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  do {
    const response = await databases.listDocuments(DATABASE_ID, collectionId, [
      Query.equal('userId', userId),
      Query.limit(PAGE_SIZE),
      ...(cursor ? [Query.cursorAfter(cursor)] : []),
    ]);
    for (const document of response.documents) {
      // Appwrite's internal IDs and permissions are not the user's data
      const { $permissions: _p, $databaseId: _d, $collectionId: _c, $sequence: _s, ...row } =
        document as unknown as Record<string, unknown>;
      rows.push(row);
    }
    cursor = response.documents.length === PAGE_SIZE ? response.documents[PAGE_SIZE - 1].$id : undefined;
  } while (cursor);
  return rows;
}

// Everything stored about the logged-in user
export async function collectAccountData() {
  const user = await account.get();
  const data: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.$id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerification,
      createdAt: user.$createdAt,
    },
  };
  for (const [key, collectionId] of Object.entries(EXPORTED_TABLES)) {
    data[key] = await listOwnRows(collectionId, user.$id);
  }
  return data;
}

// Deletes the data and the account on the server, then what this browser kept
export async function deleteAccount() {
  let done = false;
  for (let call = 0; !done && call < MAX_DELETE_CALLS; call++) {
    const execution = await functions.createExecution({
      functionId: DELETE_ACCOUNT_FUNCTION_ID,
      body: JSON.stringify({ confirm: true }),
      async: false,
    });
    const payload = JSON.parse(execution.responseBody || '{}') as
      { ok?: boolean; done?: boolean; message?: string };
    if (!payload.ok) throw new Error(payload.message || 'Failed to delete the account');
    done = payload.done === true;
  }
  if (!done) throw new Error('Deletion is taking too long. Please try again.');

  clearNutritionCache();
  // Where the Appwrite SDK keeps the session when cookies are blocked
  localStorage.removeItem('cookieFallback');
  await clearCachedUser();
}
