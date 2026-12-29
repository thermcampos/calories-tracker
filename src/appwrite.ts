import { Client, Account, Databases, Functions, Query, Models } from 'appwrite';
import { ExerciseEntry, FoodStorage, RegularItem, SharedDay, UserSettings } from './types';
import { getCachedUser, setCachedUser, clearCachedUser } from './userCache';


// Initialize Appwrite client
const client = new Client();

client
    .setEndpoint(import.meta.env.VITE_APPWRITE_ENDPOINT)
    .setProject(import.meta.env.VITE_APPWRITE_PROJECT_ID);

// Initialize services
export const account = new Account(client);
export const databases = new Databases(client);
export const functions = new Functions(client);

// Configuration constants
export const DATABASE_ID = import.meta.env.VITE_APPWRITE_DBID
export const FOOD_ENTRIES_COLLECTION_ID = import.meta.env.VITE_APPWRITE_FOODENTRIESID
export const USER_SETTINGS_COLLECTION_ID = import.meta.env.VITE_APPWRITE_USERSETTINGSID
export const SHARED_DAYS_COLLECTION_ID = import.meta.env.VITE_APPWRITE_SHAREDDAYSID
export const EXERCISE_ENTRIES_COLLECTION_ID = import.meta.env.VITE_APPWRITE_EXERCISEENTRIESID
export const REGULAR_ITEMS_COLLECTION_ID = import.meta.env.VITE_APPWRITE_REGULARITEMSID
export const NUTRITION_FUNCTION_ID = import.meta.env.VITE_APPWRITE_NUTRITIONFUNCTIONID
// Chosen when creating the function, so it is the same in every project
const SHARED_DAY_FUNCTION_ID = 'shared-day';
// Keep in step with TTL_MS in functions/shared-day
export const SHARE_TTL_DAYS = 30;

async function getCurrentAccountUser(): Promise<Models.User<Record<string, unknown>>> {
  const cached = await getCachedUser();
  if (cached) {
    return cached;
  }

  try {
    const user = await account.get();
    await setCachedUser(user);
    return user;
  } catch (error) {
    await clearCachedUser();
    throw error;
  }
}

// Asks the server whether the session is still valid, refreshing the cached user.
// Returns null when there is no session. Other failures (such as being offline) throw.
async function verifySession(): Promise<Models.User<Record<string, unknown>> | null> {
  try {
    const user = await account.get();
    await setCachedUser(user);
    return user;
  } catch (error) {
    if ((error as { code?: number }).code !== 401) throw error;
    await clearCachedUser();
    return null;
  }
}

// Auth helper functions
export class AppwriteAuth {
  // Register new user
  static async register(email: string, password: string, name: string) {
    try {
      const response = await account.create('unique()', email, password, name);
      console.debug('User registered:', response);
      return response;
    } catch (error) {
      console.error('Registration error:', error);
      throw error;
    }
  }

  // Login user
  static async login(email: string, password: string) {
    try {
      // Another account's cached user must not outlive its session
      await clearCachedUser();
      const session = await account.createEmailPasswordSession(email, password);
      console.debug('User logged in:', session);
      return session;
    } catch (error) {
      console.error('Login error:', error);
      throw error;
    }
  }

  // Logout user
  static async logout() {
    try {
      await account.deleteSession('current');
    } catch (error) {
      // 401: the session is already gone, which is what was asked for
      if ((error as { code?: number }).code !== 401) {
        console.error('Logout error:', error);
        throw error;
      }
    }
    await clearCachedUser();
  }

  // The logged-in user, checked with the server. Offline, the cached user is trusted.
  static async getCurrentUser() {
    try {
      return await verifySession();
    } catch (error) {
      console.error('Get user error:', error);
      return getCachedUser();
    }
  }

  // Whether the session the page was loaded with has ended or changed hands
  static async hasSessionChanged(userId: string) {
    try {
      return (await verifySession())?.$id !== userId;
    } catch {
      return false;
    }
  }
}

// Database helper functions
export class AppwriteDB {
  // Save food entry
  static async saveFoodEntry(entryData: FoodStorage) {
    try {
      const response = await databases.createDocument(
          DATABASE_ID,
          FOOD_ENTRIES_COLLECTION_ID,
          'unique()',
          {
              ...entryData,
              userId: (await getCurrentAccountUser()).$id,
          }
      );
      console.debug('Food entry saved:', response);
      return response;
    } catch (error) {
      console.error('Save food entry error:', error);
      throw error;
    }
  }

  // Upadte food entry
  static async updateFoodEntry(documentId: string, entryData: Partial<FoodStorage>) {
    try {
      const response = await databases.updateDocument(
          DATABASE_ID,
          FOOD_ENTRIES_COLLECTION_ID,
          documentId,
          {
              ...entryData,
              userId: (await getCurrentAccountUser()).$id,
          }
      );
      console.debug('Food entry updated:', response);
      return response;
    } catch (error) {
      console.error('Update food entry error:', error);
      throw error;
    }
  }

  // Save food entry
  static async saveUserSettings(userSettings: UserSettings) {
    try {
      const response = await databases.createDocument(
          DATABASE_ID,
          USER_SETTINGS_COLLECTION_ID,
          'unique()',
          {
              ...userSettings,
              userId: (await getCurrentAccountUser()).$id,
          }
      );
      console.debug('User settings saved:', response);
      return response;
    } catch (error) {
      console.error('Save user settings error:', error);
      throw error;
    }
  }

  // Get user's food entries for a date range (last N days)
  static async getFoodEntriesForDateRange(startDate: Date, endDate: Date) {
    try {
      const user = await getCurrentAccountUser();
      const startLocal = new Date(startDate.getTime() - (startDate.getTimezoneOffset() * 60000)).toISOString();
      const endLocal = new Date(endDate.getTime() - (endDate.getTimezoneOffset() * 60000)).toISOString();

      // Page through the whole range: a single request is capped
      const pageSize = 500;
      const documents: any[] = [];
      let cursor: string | undefined;
      do {
        const response = await databases.listDocuments(
          DATABASE_ID,
          FOOD_ENTRIES_COLLECTION_ID,
          [
            Query.equal('userId', user.$id),
            Query.greaterThanEqual('date', startLocal.split('T')[0]),
            Query.lessThanEqual('date', endLocal.split('T')[0]),
            Query.limit(pageSize),
            ...(cursor ? [Query.cursorAfter(cursor)] : []),
          ]
        );
        documents.push(...response.documents);
        cursor = response.documents.length === pageSize ? response.documents[pageSize - 1].$id : undefined;
      } while (cursor);
      console.debug('Food entries retrieved for range:', documents.length);
      return documents;
    } catch (error) {
      console.error('Get food entries for range error:', error);
      throw error;
    }
  }

  // Get user's food entries for a specific date
  static async getFoodEntries(date: Date) {
    try {
      const user = await getCurrentAccountUser();
      const localDateTime = new Date(date.getTime() - (date.getTimezoneOffset() * 60000)).toISOString();

      const response = await databases.listDocuments(
        DATABASE_ID,
        FOOD_ENTRIES_COLLECTION_ID,
        [
          Query.equal('userId', user.$id),
          Query.equal('date', localDateTime.split('T')[0]),
          Query.limit(50)
        ]
      );
      console.debug('Food entries retrieved:', response);
      return response.documents;
    } catch (error) {
      console.error('Get food entries error:', error);
      throw error;
    }
  }

  // Total calories per day (keyed by YYYY-MM-DD), derived from the food entries
  static async getDailyCalories(startDate: Date, endDate: Date): Promise<Record<string, number>> {
    const entries = await AppwriteDB.getFoodEntriesForDateRange(startDate, endDate);
    const totals: Record<string, number> = {};
    for (const entry of entries) {
      const day = entry.date.substring(0, 10);
      totals[day] = (totals[day] ?? 0) + Number(entry.calories);
    }
    for (const day in totals) {
      totals[day] = Math.round(totals[day]);
    }
    return totals;
  }

  // get user's settings
  static async getUserSettings() {
    try {
      const user = await getCurrentAccountUser();

      const response = await databases.listDocuments(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        [
          Query.equal('userId', user.$id),
        ]
      );
      console.debug('User settings retrieved:', response);
      return response.documents;
    } catch (error) {
      console.error('Get user settings error:', error);
      throw error;
    }
  }

  static async deleteUserSettings(documentId: string) {
    try {
      await databases.deleteDocument(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        documentId
      );
      console.debug('User settings deleted:', documentId);
    } catch (error) {
      console.error('Delete user settings error:', error);
      throw error;
    }
  }

  static async updateUserSettings(documentId: string, settings: Partial<UserSettings>) {
    try {
      const response = await databases.updateDocument(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        documentId,
        {
          ...settings,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('User settings updated:', response);
      return response;
    } catch (error) {
      console.error('Update user settings error:', error);
      throw error;
    }
  }

  static async saveUserGoal(goal: UserSettings) {
    try {
      const response = await databases.createDocument(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        'unique()',
        {
          ...goal,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('User goal saved:', response);
      return response;
    } catch (error) {
      console.error('Save user goal error:', error);
      throw error;
    }
  }

  static async updateUserGoal(documentId: string, goal: UserSettings) {
    try {
      const response = await databases.updateDocument(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        documentId,
        {
          ...goal,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('User goal updated:', response);
      return response;
    } catch (error) {
      console.error('Update user goal error:', error);
      throw error;
    }
  }

  static async deleteUserGoal(documentId: string) {
    try {
      await databases.deleteDocument(
        DATABASE_ID,
        USER_SETTINGS_COLLECTION_ID,
        documentId
      );
      console.debug('User goal deleted:', documentId);
    } catch (error) {
      console.error('Delete user goal error:', error);
      throw error;
    }
  }

  static async setActiveGoal(goalId: string, allGoals: UserSettings[]) {
    try {
      const updates = allGoals
        .filter(goal => goal.id)
        .map(goal =>
          databases.updateDocument(
            DATABASE_ID,
            USER_SETTINGS_COLLECTION_ID,
            goal.id!,
            { isActive: goal.id === goalId }
          )
        );
      await Promise.all(updates);
      console.debug('Active goal set:', goalId);
    } catch (error) {
      console.error('Set active goal error:', error);
      throw error;
    }
  }

  // Delete food entry
  static async deleteFoodEntry(documentId: string) {
    try {
      await databases.deleteDocument(
        DATABASE_ID,
        FOOD_ENTRIES_COLLECTION_ID,
        documentId
      );
      console.debug('Food entry deleted:', documentId);
    } catch (error) {
      console.error('Delete food entry error:', error);
      throw error;
    }
  }

  // Create shared day snapshot
  static async createSharedDay(date: Date, foodEntries: FoodStorage[]) {
    try {
      const user = await getCurrentAccountUser();
      // The link is the only secret protecting the day, so it must be unguessable
      const shareId = crypto.randomUUID();
      const localDateTime = new Date(date.getTime() - (date.getTimezoneOffset() * 60000)).toISOString();

      const response = await databases.createDocument(
        DATABASE_ID,
        SHARED_DAYS_COLLECTION_ID,
        'unique()',
        {
          shareId: shareId,
          userId: user.$id,
          userName: user.name,
          date: localDateTime.split('T')[0],
          foodEntries: JSON.stringify(foodEntries),
          createdAt: new Date().toISOString()
        }
      );
      console.debug('Shared day created:', response);
      return response;
    } catch (error) {
      console.error('Create shared day error:', error);
      throw error;
    }
  }

  // Read a shared day through its function: guests have no access to the table
  static async getSharedDay(token: string): Promise<SharedDay> {
    const execution = await functions.createExecution({
      functionId: SHARED_DAY_FUNCTION_ID,
      body: JSON.stringify({ token }),
      async: false,
    });
    const payload = JSON.parse(execution.responseBody || '{}') as
      { ok: true; data: SharedDay } | { ok: false; message: string };
    if (!payload.ok) throw new Error(payload.message);
    return payload.data;
  }

  // The user's own share links, newest first
  static async getSharedDays() {
    const user = await getCurrentAccountUser();
    const response = await databases.listDocuments(
      DATABASE_ID,
      SHARED_DAYS_COLLECTION_ID,
      [
        Query.equal('userId', user.$id),
        Query.orderDesc('$createdAt'),
        Query.limit(100)
      ]
    );
    return response.documents;
  }

  // Revokes the link
  static async deleteSharedDay(id: string) {
    await databases.deleteDocument(DATABASE_ID, SHARED_DAYS_COLLECTION_ID, id);
  }

  // Save exercise entry
  static async saveExerciseEntry(entryData: ExerciseEntry) {
    try {
      const response = await databases.createDocument(
        DATABASE_ID,
        EXERCISE_ENTRIES_COLLECTION_ID,
        'unique()',
        {
          ...entryData,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('Exercise entry saved:', response);
      return response;
    } catch (error) {
      console.error('Save exercise entry error:', error);
      throw error;
    }
  }

  // Update exercise entry
  static async updateExerciseEntry(documentId: string, entryData: Partial<ExerciseEntry>) {
    try {
      const response = await databases.updateDocument(
        DATABASE_ID,
        EXERCISE_ENTRIES_COLLECTION_ID,
        documentId,
        {
          ...entryData,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('Exercise entry updated:', response);
      return response;
    } catch (error) {
      console.error('Update exercise entry error:', error);
      throw error;
    }
  }

  // Get user's exercise entries for a specific date
  static async getExerciseEntries(date: Date) {
    try {
      const user = await getCurrentAccountUser();
      const localDateTime = new Date(date.getTime() - (date.getTimezoneOffset() * 60000)).toISOString();

      const response = await databases.listDocuments(
        DATABASE_ID,
        EXERCISE_ENTRIES_COLLECTION_ID,
        [
          Query.equal('userId', user.$id),
          Query.equal('date', localDateTime.split('T')[0]),
          Query.limit(50)
        ]
      );
      console.debug('Exercise entries retrieved:', response);
      return response.documents;
    } catch (error) {
      console.error('Get exercise entries error:', error);
      throw error;
    }
  }

  // Delete exercise entry
  static async deleteExerciseEntry(documentId: string) {
    try {
      await databases.deleteDocument(
        DATABASE_ID,
        EXERCISE_ENTRIES_COLLECTION_ID,
        documentId
      );
      console.debug('Exercise entry deleted:', documentId);
    } catch (error) {
      console.error('Delete exercise entry error:', error);
      throw error;
    }
  }

  // Get user's regular items
  static async getRegularItems() {
    try {
      const user = await getCurrentAccountUser();

      const response = await databases.listDocuments(
        DATABASE_ID,
        REGULAR_ITEMS_COLLECTION_ID,
        [
          Query.equal('userId', user.$id),
          Query.limit(200)
        ]
      );
      console.debug('Regular items retrieved:', response);
      return response.documents;
    } catch (error) {
      console.error('Get regular items error:', error);
      throw error;
    }
  }

  // Save regular item
  static async saveRegularItem(item: RegularItem) {
    try {
      const response = await databases.createDocument(
        DATABASE_ID,
        REGULAR_ITEMS_COLLECTION_ID,
        'unique()',
        {
          name: item.name,
          grams: Math.round(item.grams),
          periodGroup: item.periodGroup,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('Regular item saved:', response);
      return response;
    } catch (error) {
      console.error('Save regular item error:', error);
      throw error;
    }
  }

  // Update regular item
  static async updateRegularItem(documentId: string, item: Partial<RegularItem>) {
    try {
      const payload: Record<string, unknown> = { ...item };
      if (typeof payload.grams === 'number') {
        payload.grams = Math.round(payload.grams);
      }
      const response = await databases.updateDocument(
        DATABASE_ID,
        REGULAR_ITEMS_COLLECTION_ID,
        documentId,
        {
          ...payload,
          userId: (await getCurrentAccountUser()).$id,
        }
      );
      console.debug('Regular item updated:', response);
      return response;
    } catch (error) {
      console.error('Update regular item error:', error);
      throw error;
    }
  }

  // Delete regular item
  static async deleteRegularItem(documentId: string) {
    try {
      await databases.deleteDocument(
        DATABASE_ID,
        REGULAR_ITEMS_COLLECTION_ID,
        documentId
      );
      console.debug('Regular item deleted:', documentId);
    } catch (error) {
      console.error('Delete regular item error:', error);
      throw error;
    }
  }
}
