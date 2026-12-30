# Inviting a user

Signup is closed. Only the maintainer creates accounts.

## Set up, once per project

1. In the Appwrite console, under Auth, Security, set the users limit to `1`. This rejects
   every signup from a browser. Keep it there: inviting does not need it raised.
2. Create `delete.env` as described in [delete-user.md](delete-user.md). Inviting needs the
   `users.write` scope, which that key already has.
3. Add the public address of that project's app to `delete.env`:

   ```bash
   APP_URL=https://calories-tracker.lightroasted.vps-kinghost.net
   ```

## Invite

```bash
node --env-file=delete.env scripts/invite-user.mjs <email> <name>
```

The values in `delete.env` decide which project is affected, dev or production. The script
prints a message to send to the person, with the address in `APP_URL`, and stops before creating
the account if that is missing. It sends no email
itself: the person asks for the password link from the app, so nothing expires while the
invitation waits.
