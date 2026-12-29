#!/usr/bin/env node
// Writes a backup file into a project whose tables already exist. Existing rows and users are left as they are.
// Usage: node --env-file=restore.env restore.mjs <backup.json.gz> [--yes] [--allow-same-project]
// Without --yes it only reports what it would do.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createClient } from './appwrite.mjs';

// Returns false when the item is already there
const create = async (action) => {
  try {
    await action();
    return true;
  } catch (error) {
    if (error.status === 409) return false;
    throw error;
  }
};

async function restoreUser(client, user) {
  const { $id: userId, email, name, password, hash } = user;
  if (password && hash !== 'argon2') {
    console.warn(`User ${userId}: password hash "${hash}" not supported, restored without a password`);
  }
  const created = await create(() => password && hash === 'argon2'
    ? client.request('POST', '/users/argon2', { userId, email, password, name })
    : client.request('POST', '/users', { userId, email, name }));
  if (!created) return false;

  if (user.emailVerification) await client.request('PATCH', `/users/${userId}/verification`, { emailVerification: true });
  if (user.labels?.length) await client.request('PUT', `/users/${userId}/labels`, { labels: user.labels });
  if (Object.keys(user.prefs ?? {}).length) await client.request('PATCH', `/users/${userId}/prefs`, { prefs: user.prefs });
  return true;
}

async function restoreDocument(client, collectionId, document) {
  const { $id, $permissions, $createdAt, $updatedAt } = document;
  // The other $ keys are assigned by the server
  const fields = Object.fromEntries(Object.entries(document).filter(([key]) => !key.startsWith('$')));
  return create(() => client.request('POST', `${client.collections}/${collectionId}/documents`, {
    documentId: $id,
    // A server key may set the timestamps, which the app reads
    data: { ...fields, $createdAt, $updatedAt },
    permissions: $permissions,
  }));
}

async function main() {
  const [file, ...flags] = process.argv.slice(2);
  if (!file) throw new Error('Usage: restore.mjs <backup.json.gz> [--yes] [--allow-same-project]');

  const backup = JSON.parse(gunzipSync(await readFile(file)));
  const client = createClient();
  if (client.projectId === backup.projectId && !flags.includes('--allow-same-project')) {
    throw new Error('The target is the project this backup came from. Pass --allow-same-project if that is intended.');
  }

  const existing = new Set((await client.listAll(client.collections, 'collections')).map(c => c.$id));
  const absent = backup.collections.filter(c => !existing.has(c.$id));
  if (absent.length) throw new Error(`Create these tables first: ${absent.map(c => c.name).join(', ')}`);

  console.log(`Backup of ${backup.createdAt} -> project ${client.projectId} at ${client.endpoint}`);
  console.log(`  users: ${backup.users.length}`);
  for (const c of backup.collections) console.log(`  ${c.name}: ${c.documents.length}`);
  if (!flags.includes('--yes')) {
    console.log('Dry run, nothing written. Pass --yes to restore.');
    return;
  }

  let users = 0;
  for (const user of backup.users) if (await restoreUser(client, user)) users++;
  console.log(`users: ${users} created, ${backup.users.length - users} already there`);

  for (const collection of backup.collections) {
    let count = 0;
    for (const document of collection.documents) {
      if (await restoreDocument(client, collection.$id, document)) count++;
    }
    console.log(`${collection.name}: ${count} created, ${collection.documents.length - count} already there`);
  }
}

main().catch(error => {
  console.error(`RESTORE FAILED: ${error.message}`);
  process.exitCode = 1;
});
