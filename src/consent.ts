import { Models } from 'appwrite';
import { account } from './appwrite';
import { setCachedUser } from './userCache';

// The effective date in legal.html. Changing it asks everyone to accept again.
const TERMS_VERSION = '2026-12-29';

type User = Models.User<Record<string, unknown>>;

export function hasConsented(user: User): boolean {
  return (user.prefs?.consent as { version?: string } | undefined)?.version === TERMS_VERSION;
}

// Kept in the account preferences, which need no table of their own
export async function recordConsent(user: User): Promise<User> {
  const updated = await account.updatePrefs({
    prefs: {
      // updatePrefs replaces the whole object
      ...user.prefs,
      consent: { version: TERMS_VERSION, healthData: true, acceptedAt: new Date().toISOString() },
    },
  }) as User;
  await setCachedUser(updated);
  return updated;
}
