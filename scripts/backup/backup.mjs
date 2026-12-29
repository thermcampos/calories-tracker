#!/usr/bin/env node
// Exports every collection of the database, plus the user accounts, to one gzipped JSON file.
// Usage: node --env-file=backup.env backup.mjs
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createClient } from './appwrite.mjs';

const FILE_PATTERN = /^backup-[\dTZ-]+\.json\.gz$/;

async function main() {
  const client = createClient();
  const directory = process.env.BACKUP_DIR || join(homedir(), 'calories-backups');
  const keep = Number(process.env.BACKUP_KEEP || 30);
  if (!Number.isInteger(keep) || keep < 1) throw new Error('BACKUP_KEEP must be a positive integer');

  const collections = await client.listAll(client.collections, 'collections');
  for (const collection of collections) {
    collection.documents = await client.listAll(`${client.collections}/${collection.$id}/documents`, 'documents');
  }
  const users = await client.listAll('/users', 'users');

  // An empty export means something is wrong: fail, so that good backups are not rotated away
  const total = collections.reduce((sum, c) => sum + c.documents.length, 0);
  if (!total || !users.length) throw new Error(`Refusing to save an empty backup (${total} documents, ${users.length} users)`);

  const createdAt = new Date().toISOString();
  const backup = { createdAt, projectId: client.projectId, databaseId: client.databaseId, collections, users };

  // Contains personal data and password hashes: readable by the owner only
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `backup-${createdAt.replace(/:/g, '-').replace(/\.\d+Z$/, 'Z')}.json.gz`);
  await writeFile(`${file}.tmp`, gzipSync(JSON.stringify(backup)), { mode: 0o600 });
  await rename(`${file}.tmp`, file);

  const old = (await readdir(directory)).filter(name => FILE_PATTERN.test(name)).sort().slice(0, -keep);
  for (const name of old) await rm(join(directory, name));

  const summary = collections.map(c => `${c.name}: ${c.documents.length}`).join(', ');
  console.log(`${createdAt} saved ${file} (users: ${users.length}, ${summary})`);

  // Optional monitoring: a service that warns when this ping stops arriving
  if (process.env.HEALTHCHECK_URL) {
    await fetch(process.env.HEALTHCHECK_URL, { signal: AbortSignal.timeout(10_000) })
      .catch(error => console.warn(`Healthcheck ping failed: ${error.message}`));
  }
}

main().catch(error => {
  console.error(`${new Date().toISOString()} BACKUP FAILED: ${error.message}`);
  process.exitCode = 1;
});
