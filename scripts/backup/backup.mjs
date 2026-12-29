#!/usr/bin/env node
// Exports every table of the database, plus the user accounts, to one gzipped JSON file.
// With BACKUP_REMOTE set, also copies the file there with rclone.
// Usage: node --env-file=backup.env backup.mjs
import { execFile } from 'node:child_process';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { createClient } from './appwrite.mjs';

const FILE_PATTERN = /^backup-[\dTZ-]+\.json\.gz$/;

// Optional monitoring (healthchecks.io style): it warns on /fail, or when the success ping stops arriving
async function ping(suffix = '') {
  if (!process.env.HEALTHCHECK_URL) return;
  await fetch(process.env.HEALTHCHECK_URL + suffix, { signal: AbortSignal.timeout(10_000) })
    .catch(error => console.warn(`Healthcheck ping failed: ${error.message}`));
}

async function main() {
  const client = createClient();
  const directory = process.env.BACKUP_DIR || join(homedir(), 'calories-backups');
  const keep = Number(process.env.BACKUP_KEEP || 30);
  if (!Number.isInteger(keep) || keep < 1) throw new Error('BACKUP_KEEP must be a positive integer');

  const tables = await client.listAll(client.tables, 'tables');
  for (const table of tables) {
    table.rows = await client.listAll(`${client.tables}/${table.$id}/rows`, 'rows');
  }
  const users = await client.listAll('/users', 'users');

  // An empty export means something is wrong: fail, so that good backups are not rotated away
  const total = tables.reduce((sum, t) => sum + t.rows.length, 0);
  if (!total || !users.length) throw new Error(`Refusing to save an empty backup (${total} rows, ${users.length} users)`);

  const createdAt = new Date().toISOString();
  const backup = { createdAt, projectId: client.projectId, databaseId: client.databaseId, tables, users };

  // Contains personal data and password hashes: readable by the owner only
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `backup-${createdAt.replace(/:/g, '-').replace(/\.\d+Z$/, 'Z')}.json.gz`);
  await writeFile(`${file}.tmp`, gzipSync(JSON.stringify(backup)), { mode: 0o600 });
  await rename(`${file}.tmp`, file);

  const old = (await readdir(directory)).filter(name => FILE_PATTERN.test(name)).sort().slice(0, -keep);
  for (const name of old) await rm(join(directory, name));

  const summary = tables.map(t => `${t.name}: ${t.rows.length}`).join(', ');
  console.log(`${createdAt} saved ${file} (users: ${users.length}, ${summary})`);

  // The local copy is already saved: a failed upload still fails the run
  const remote = process.env.BACKUP_REMOTE;
  if (remote) {
    await promisify(execFile)('rclone', ['copyto', file, `${remote}${/[:/]$/.test(remote) ? '' : '/'}${basename(file)}`], { timeout: 600_000 });
    console.log(`${new Date().toISOString()} copied to ${remote}`);
  }

  await ping();
}

main().catch(async error => {
  console.error(`${new Date().toISOString()} BACKUP FAILED: ${error.message}`);
  process.exitCode = 1;
  await ping('/fail');
});
