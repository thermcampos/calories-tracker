# Column limits and indexes

`apply-schema.mjs` sets the value ranges and indexes the app relies on. Run it on **dev** and
then on **production**, before deploying app code that depends on a change.

1. In the Appwrite console, create a temporary API key with `tables.read`, `tables.write`,
   `columns.write`, `indexes.write` and `rows.read`.
2. Create `schema.env` in the repository root, then `chmod 600 schema.env`, with
   `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DB_ID` and `APPWRITE_API_KEY`.
3. Check, then apply:

   ```bash
   node --env-file=schema.env scripts/apply-schema.mjs
   node --env-file=schema.env scripts/apply-schema.mjs --yes
   ```

4. Delete the key and `schema.env`.

A value already out of range is listed and nothing is applied: correct or delete that row in
the console first.
