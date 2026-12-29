#!/usr/bin/env node
// Removes an account and every row with its userId. The app erases a user's records and
// blocks the account, but only a server key can remove the account itself.
//
// Usage: node --env-file=delete.env scripts/delete-user.mjs                 lists blocked accounts
//        node --env-file=delete.env scripts/delete-user.mjs <email>         reports what would go
//        node --env-file=delete.env scripts/delete-user.mjs <email> --yes   deletes it
//
// delete.env holds APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_DB_ID and APPWRITE_API_KEY,
// a key with users.read, users.write, tables.read, rows.read and rows.write.
import { createClient } from './backup/appwrite.mjs';

async function main() {
  const [email, ...flags] = process.argv.slice(2);
  const client = createClient();

  if (!email) {
    const blocked = (await client.listAll('/users', 'users')).filter(user => !user.status);
    if (!blocked.length) console.log('No blocked accounts.');
    for (const user of blocked) console.log(`${user.email}  (changed ${user.$updatedAt})`);
    return;
  }

  const [user] = await client.listAll('/users', 'users', [
    { method: 'equal', attribute: 'email', values: [email.toLowerCase()] },
  ]);
  if (!user) throw new Error(`No account with the email ${email}`);
  console.log(`${user.email}: ${user.status ? 'active (not blocked)' : 'blocked'}`);

  const confirmed = flags.includes('--yes');
  // Read from the database, so that no table holding user rows is left out
  const tables = (await client.listAll(client.tables, 'tables'))
    .filter(table => table.columns.some(column => column.key === 'userId'));

  for (const table of tables) {
    const path = `${client.tables}/${table.$id}/rows`;
    const rows = await client.listAll(path, 'rows', [
      { method: 'equal', attribute: 'userId', values: [user.$id] },
    ]);
    console.log(`${table.name}: ${rows.length} rows`);
    if (confirmed) {
      for (const row of rows) await client.request('DELETE', `${path}/${row.$id}`);
    }
  }

  if (!confirmed) {
    console.log('Nothing was deleted. Add --yes to delete the account and these rows.');
    return;
  }
  // Last, so that a failure above can be retried by email
  await client.request('DELETE', `/users/${user.$id}`);
  console.log('Account deleted.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
