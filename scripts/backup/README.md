# Database backup

The free Appwrite plan has no backups. `backup.mjs` exports every table and user account to
one gzipped JSON file per run. It needs Node 20.6 or later and no packages.

**The files hold personal data and password hashes.** They are created readable by their owner
only. Keep them that way, and encrypt any copy you move elsewhere.

## Set up (on the backup machine)

1. In the Appwrite console, create an API key with **read** scopes only: `databases.read`,
   `tables.read`, `rows.read` and `users.read`.
2. Copy `appwrite.mjs` and `backup.mjs` to `~/calories-backup/`.
3. Create `~/calories-backup/backup.env`, then `chmod 600` it:

   ```bash
   APPWRITE_ENDPOINT=https://fra.cloud.appwrite.io/v1
   APPWRITE_PROJECT_ID=
   APPWRITE_DB_ID=
   APPWRITE_API_KEY=
   # BACKUP_DIR=/home/you/calories-backups
   # BACKUP_KEEP=30
   # HEALTHCHECK_URL=    (ping URL from healthchecks.io)
   # BACKUP_REMOTE=      (rclone destination for a second copy, e.g. r2crypt:)
   ```

4. Run it once: `node --env-file="$HOME/calories-backup/backup.env" ~/calories-backup/backup.mjs`
5. Schedule it with `crontab -e` (use the path from `command -v node`):

   ```cron
   15 3 * * * /usr/bin/node --env-file=$HOME/calories-backup/backup.env $HOME/calories-backup/backup.mjs >> $HOME/calories-backup/backup.log 2>&1
   ```

A failed export writes `BACKUP FAILED` to the log, saves nothing and deletes nothing. If only the
upload fails, the local file is kept. Cron does not tell you about either, so set up monitoring.

## Monitoring (healthchecks.io)

Create a check with a period of 1 day and a grace time of 2 hours, and put its ping URL in
`HEALTHCHECK_URL`. The script pings it after a complete run, and `<url>/fail` when a run fails.

## Second copy (Cloudflare R2, encrypted)

1. Create a private R2 bucket, `calories-backups`, and an API token with **Object Read & Write**
   on that bucket only.
2. On the backup machine: `sudo apt install rclone`
3. Put this in `~/.config/rclone/rclone.conf`, then `chmod 600` it:

   ```ini
   [r2]
   type = s3
   provider = Cloudflare
   access_key_id =
   secret_access_key =
   endpoint = https://<account-id>.r2.cloudflarestorage.com
   no_check_bucket = true
   ```

4. Run `rclone config` and add a remote named `r2crypt`, of type `crypt`, pointing at
   `r2:calories-backups`, with a password and a salt. **Save both in your password manager:**
   without them the copies cannot be read, and the machine holding them may be what you lost.
5. Set `BACKUP_REMOTE=r2crypt:` in `backup.env`.
6. In the bucket settings, add a lifecycle rule that deletes objects after 90 days. The script
   only removes local files.

To fetch a copy, on any machine with the same rclone configuration:

```bash
rclone ls r2crypt:
rclone copy r2crypt:backup-….json.gz .
```

## Restore

1. Create the tables in the target project (`appwrite push tables`).
2. Create an API key there with `tables.read`, `rows.read`, `rows.write`,
   `users.read` and `users.write`. Delete the key afterwards.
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
