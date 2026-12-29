# Deleting an account

The app erases a user's records and blocks the login. Removing the account itself (name and
email) takes a server key, and is due within 15 days. Nothing notifies you, so list the blocked
accounts regularly.

## Set up

1. In the Appwrite console, create an API key with `users.read`, `users.write`, `tables.read`,
   `rows.read` and `rows.write`.
2. Create `delete.env` in the repository root, then `chmod 600 delete.env`:

   ```bash
   APPWRITE_ENDPOINT=https://fra.cloud.appwrite.io/v1
   APPWRITE_PROJECT_ID=
   APPWRITE_DB_ID=
   APPWRITE_API_KEY=
   ```

The values decide which project is affected, dev or production. The key can delete any user,
so keep it private; git ignores the file.

## Run

```bash
node --env-file=delete.env scripts/delete-user.mjs                  # list blocked accounts
node --env-file=delete.env scripts/delete-user.mjs <email>          # dry run
node --env-file=delete.env scripts/delete-user.mjs <email> --yes    # delete
```

A blocked account may also be one you blocked yourself, so confirm it asked to be deleted.
