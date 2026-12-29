import { Query } from 'appwrite';
import {
  account,
  databases,
  DATABASE_ID,
  EXERCISE_ENTRIES_COLLECTION_ID,
  FOOD_ENTRIES_COLLECTION_ID,
  REGULAR_ITEMS_COLLECTION_ID,
  SHARED_DAYS_COLLECTION_ID,
  USER_SETTINGS_COLLECTION_ID,
} from './appwrite';
import { clearNutritionCache } from './claudeService';
import { clearCachedUser } from './userCache';

const PAGE_SIZE = 500;
// The most operations a transaction takes on the free plan
const DELETE_BATCH_SIZE = 100;

// Every table the app writes user rows to. Export and deletion both walk it.
// Shared days come first so that deletion stops the links working at once.
const USER_TABLES = {
  sharedDays: SHARED_DAYS_COLLECTION_ID,
  foodEntries: FOOD_ENTRIES_COLLECTION_ID,
  exerciseEntries: EXERCISE_ENTRIES_COLLECTION_ID,
  regularItems: REGULAR_ITEMS_COLLECTION_ID,
  settingsAndGoals: USER_SETTINGS_COLLECTION_ID,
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
      preferences: user.prefs,
    },
  };
  for (const [key, collectionId] of Object.entries(USER_TABLES)) {
    data[key] = await listOwnRows(collectionId, user.$id);
  }
  return data;
}

// Deleting row by row would hit the browser rate limit of 60 a minute, so each
// batch goes in one transaction
async function deleteOwnRows(collectionId: string, userId: string) {
  let previousFirst: string | undefined;
  for (;;) {
    const { documents } = await databases.listDocuments(DATABASE_ID, collectionId, [
      Query.equal('userId', userId),
      Query.limit(DELETE_BATCH_SIZE),
    ]);
    if (documents.length === 0) return;
    // Guards against looping forever on rows that survive their deletion
    if (documents[0].$id === previousFirst) throw new Error('Some records could not be deleted');
    previousFirst = documents[0].$id;

    const transaction = await databases.createTransaction();
    await databases.createOperations({
      transactionId: transaction.$id,
      operations: documents.map(document => ({
        action: 'delete',
        databaseId: DATABASE_ID,
        collectionId,
        documentId: document.$id,
      })),
    });
    await databases.updateTransaction({ transactionId: transaction.$id, commit: true });
  }
}

// Erases the user's records and blocks the login. A browser cannot remove the
// account itself: the maintainer does that with scripts/delete-user.mjs.
export async function deleteAccount() {
  const user = await account.get();
  for (const collectionId of Object.values(USER_TABLES)) {
    await deleteOwnRows(collectionId, user.$id);
  }
  // Last, because a blocked account can no longer delete anything
  await account.updateStatus();

  clearNutritionCache();
  // Where the Appwrite SDK keeps the session when cookies are blocked
  localStorage.removeItem('cookieFallback');
  await clearCachedUser();
}
