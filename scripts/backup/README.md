# Database backup

The free Appwrite plan has no backups. `backup.mjs` exports every table and user account to
one gzipped JSON file per run. It needs Node 20.6 or later and no packages.

**The files hold personal data and password hashes.** They are created readable by their owner
only. Keep them that way, and encrypt any copy you move elsewhere.

## Set up (on the backup machine)

1. In the Appwrite console, create an API key with **read** scopes only: databases,
   collections/tables, documents/rows and users.
2. Copy `appwrite.mjs` and `backup.mjs` to `~/calories-backup/`.
3. Create `~/calories-backup/backup.env`, then `chmod 600` it:

   ```bash
   APPWRITE_ENDPOINT=https://fra.cloud.appwrite.io/v1
   APPWRITE_PROJECT_ID=
   APPWRITE_DB_ID=
   APPWRITE_API_KEY=
   # BACKUP_DIR=/home/you/calories-backups
   # BACKUP_KEEP=30
   # HEALTHCHECK_URL=    (pinged after each successful backup)
   ```

4. Run it once: `node --env-file="$HOME/calories-backup/backup.env" ~/calories-backup/backup.mjs`
5. Schedule it with `crontab -e` (use the path from `command -v node`):

   ```cron
   15 3 * * * /usr/bin/node --env-file=$HOME/calories-backup/backup.env $HOME/calories-backup/backup.mjs >> $HOME/calories-backup/backup.log 2>&1
   ```

A failed run writes `BACKUP FAILED` to the log, saves nothing and deletes nothing. Cron does not
tell you about it, so set `HEALTHCHECK_URL` or look at the log now and then.

## Restore

1. Create the tables in the target project (`appwrite push tables`).
2. Create an API key there with read scopes for collections/tables, and **write** scopes for
   documents/rows and users. Delete the key afterwards.
3. Put the target's values in `restore.env`, with the same four variables as above.
4. Check first, then write:

   ```bash
   node --env-file=restore.env restore.mjs backup-….json.gz        # dry run
   node --env-file=restore.env restore.mjs backup-….json.gz --yes
   ```

Rows and users that already exist are skipped, never overwritten. So a damaged row has to be
deleted before it can be restored. Restoring into the source project also needs
`--allow-same-project`. Sessions are not backed up: users log in again.

Test a restore into the dev project from time to time.
