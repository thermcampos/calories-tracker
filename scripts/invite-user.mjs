#!/usr/bin/env node
// Creates an account for an invited person. Public signup is closed by the project's users
// limit, which a server key is not subject to. The account has no password: the person sets
// one with "Forgot password?", which also verifies their email.
//
// Usage: node --env-file=delete.env scripts/invite-user.mjs <email> <name>
//
// delete.env is the one used by delete-user.mjs, see scripts/invite-user.md.
// APP_URL, in delete.env or the environment, is the public address of the app, sent to the person.
import { createClient } from './backup/appwrite.mjs';

const APP_URL = process.env.APP_URL;

async function main() {
  const [email, ...words] = process.argv.slice(2);
  const name = words.join(' ').trim();
  if (!email || !name) throw new Error('Usage: invite-user.mjs <email> <name>');
  // Checked before the account is created: a failure later would leave it without an invitation
  if (!APP_URL) throw new Error('Missing environment variable: APP_URL');
  const client = createClient();

  try {
    await client.request('POST', '/users', { userId: 'unique()', email, name });
  } catch (error) {
    if (error.status !== 409) throw error;
    throw new Error(`There is already an account for ${email}`);
  }

  console.log(`Account created in project ${client.projectId}. Send this to ${name}:

You are invited to Food Tracker: ${APP_URL}
Choose Login, then "Forgot password?", and enter ${email}.
We will email you a link to set your password.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
