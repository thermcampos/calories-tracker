# AGENTS.md

## Project Overview

Food Tracker is a client-side PWA for tracking daily food intake, calories, and macronutrients. It is a single-page TypeScript application built with Vite, targeting Brazilian Portuguese users. All data is stored in Appwrite (BaaS). The app also uses Anthropic Claude AI, through an Appwrite Function, to fetch detailed nutrition info (vitamins, minerals, benefits) for selected foods, with responses cached in a shared Appwrite collection and in `localStorage`.

- **Stack**: TypeScript, Vite, vanilla HTML/CSS, no framework.
- **Backend**: Appwrite (auth + document DB).
- **AI**: Anthropic Claude SDK (`@anthropic-ai/sdk`), used only inside the `nutrition-info` Appwrite Function (`functions/nutrition-info`). The frontend never holds the API key.
- **Deployment**: Docker image (nginx serving `dist/`), pushed to GHCR and run by Dokploy on our own VPS. The app is served at `/`.
- **Live URL**: https://calories-tracker.lightroasted.vps-kinghost.net

---

## Essential Commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start Vite dev server (default port 5173). |
| `npm run build` | Production build into `dist/`. |
| `npm run preview` | Preview the production build locally. |
| `scripts/package-function.sh` | Package the Appwrite Functions into `dist-functions/` for manual deploy. |
| `node --env-file=delete.env scripts/delete-user.mjs` | List blocked accounts awaiting removal; pass an email to delete one (see `scripts/delete-user.mjs`). |
| `node --env-file=delete.env scripts/invite-user.mjs <email> <name>` | Create an account for an invited person Needs `APP_URL` (see `scripts/invite-user.md`). |
| `node --env-file=schema.env scripts/apply-schema.mjs` | Show, or with `--yes` apply, column limits and indexes (see `scripts/apply-schema.md`). |
| `node scripts/backup/backup.mjs` | Back up all tables and users (see `scripts/backup/README.md`). |

No test suite, no lint script, no formatter configured.

---

## Environment Variables

All required at build time (Vite prefixes with `VITE_`). Copy `src/.env.example` to `.env` and fill in:

```
VITE_APPWRITE_ENDPOINT=
VITE_APPWRITE_PROJECT_ID=
VITE_APPWRITE_DBID=
VITE_APPWRITE_FOODENTRIESID=
VITE_APPWRITE_USERSETTINGSID=
VITE_APPWRITE_SHAREDDAYSID=
VITE_APPWRITE_EXERCISEENTRIESID=
VITE_APPWRITE_REGULARITEMSID=
VITE_APPWRITE_NUTRITIONFUNCTIONID=
```

The build fails if the endpoint or project ID is missing. Production values are in the Doppler `prd` config; development and CI use `dev`, a separate Appwrite project.

---

## Project Structure

```
calories-tracker/
├── src/
│   ├── index.ts           # Main entry: auth init, event listeners, food logic, calendar, settings
│   ├── types.ts           # Shared TypeScript types
│   ├── appwrite.ts        # Appwrite client, auth class, DB class
│   ├── auth.ts            # Auth UI helpers (show/hide forms, toggle login/register)
│   ├── state.ts           # Global mutable appState object
│   ├── foodDatabase.ts    # Hardcoded local food array (per 100g, Brazilian names)
│   ├── claudeService.ts   # Calls the nutrition-info function + localStorage cache
│   ├── utils/             # dateUtils.ts (timezone-aware date via timeapi.io), domUtils.ts (typed DOM getters)
│   ├── Utils.ts           # UI helpers: loading, mobile menu, search nav, icons
│   └── vite-env.d.ts      # Vite client types
├── index.html             # Single-page markup (auth modal, landing, app content, settings)
├── style.css              # Main styles
├── auth.css               # Auth-related styles
├── settings.css           # Settings page styles
├── public/assets/         # PWA icons (many sizes)
├── legal.html             # Terms and Privacy Notice (second build entry)
├── vite.config.js         # Vite + PWA plugin config
├── package.json
├── tsconfig.json
├── Dockerfile             # Builds the app, serves dist/ with nginx on port 80
├── nginx.conf             # Cache and security headers, access log without query strings
├── .dockerignore          # Allowlist: a new top-level file the build needs must be added
└── .github/workflows/
    ├── ci.yml             # PR build check
    └── deploy.yml         # Image build, push to GHCR and Dokploy deploy on push to main
```

---

## Architecture & Control Flow

### Entry Point (`src/index.ts`)

1. Registers the PWA service worker via `virtual:pwa-register`.
2. On `DOMContentLoaded`, calls `initializeAuth()`.
3. `initializeAuth()` checks for `?share=<id>` in the URL. If present, loads a shared read-only view (no login required).
4. Otherwise, checks Appwrite session. If logged in → `showMainApp()` → `initTimezone()` → `selectDate(selectedDate)`. If not → show auth forms.

### Auth (`src/appwrite.ts`, `src/auth.ts`)

- `AppwriteAuth` class wraps Appwrite `Account` methods (login, logout, getCurrentUser, isLoggedIn).
- `AppwriteDB` class wraps Appwrite `Databases` for all collections.
- The session is checked with the server at startup and when the tab becomes visible; the cached user is trusted only when offline. Logout reloads the page so no user data survives it.
- Signup is invite-only: the app has no register form, the Appwrite users limit rejects browser signups, and `scripts/invite-user.mjs` creates accounts.
- `auth.ts` only handles DOM class toggling for the login form and the auth modal.

### State (`src/state.ts`)

A single mutable object `appState` holds:
- `currentHighlightIndex` (keyboard search nav)
- `searchTimeout`, `searchResults`
- `calendarDailyCalories` (per-day totals for the displayed month)
- `isSharedView`, `sharedData`
- `userTimezone`, `todayDateString`

This is the only global state; everything else is local variables in `index.ts`.

### Food Data (`src/foodDatabase.ts`)

Hardcoded array of ~140 Brazilian foods with per-100g macros. Each item has:
- `name` (Portuguese), `nameEn` (English)
- `info`: `calories`, `protein`, `fat`, `carbs`, `fiber`, `category`, `alkaline`, `bestFor`
- Categories: `fats`, `proteins`, `carbs`, `leaves`, `fruits`, `low carb`, `dairy`

Portions are calculated by multiplying per-100g values by `grams / 100`.

### Search & Selection

- Real-time search on `foodSearchInput` with a 300ms debounce (`QUICK_DELAY`).
- Searches both Portuguese and English names, with accent-insensitive matching via `getCleanName()` (strips `áãâêéóúç`).
- Keyboard navigation (up/down arrows) updates `appState.currentHighlightIndex`.
- Selecting a food shows a preview card with calculated macros for the entered gram amount.

### Meal Periods

Food entries are grouped into `MealPeriod`s:
`pre-workout`, `breakfast`, `second-breakfast`, `lunch`, `snacks`, `dinner`, `night-snacks`.

Each entry is stored in Appwrite with `time` (HH:MM) and `date` (YYYY-MM-DD). The UI groups entries by period based on the `time` field.

### Macro filter

The Protein, Fat and Carbs cards filter the food log to foods whose main macro (most grams, `src/macros.ts`) matches. It only hides cards: the day's calories and alkaline share are read back from the DOM, so filtered cards must stay in it.

### Calendar

- A custom-built calendar renders days for the current month.
- Days with food entries show a dot and total calories.
- Clicking a day calls `selectDate()` to load that day's entries.
- Daily totals are computed from the `foodEntries` of the displayed month; no totals are stored.

### Settings / Goals

- `UserSettings` collection stores both global settings (body weight, height, BMI, timezone) and named nutrition goals.
- Global settings are identified by the absence of `goalName`.
- Goals have `goalName`, macro targets, and `isActive`. Only one goal can be active at a time.

### AI Nutrition (`src/claudeService.ts`)

- When the user enables the AI checkbox and selects a food, `getNutritionInfo(foodName)` is called.
- It executes the `nutrition-info` Appwrite Function (`functions/nutrition-info/src/main.js`) via `functions.createExecution`.
- The function only accepts logged-in users (`x-appwrite-user-id`) and food names from `foodDatabase.ts` (allowlist generated into `foodNames.json` by `scripts/package-function.sh`, so re-package after adding foods).
- It looks the food up in the shared `nutritionCache` collection (row ID = sha256 of the name); on a miss it calls `claude-haiku-5-5` with structured outputs (`output_config.format`) for pt-BR JSON and stores the result for every user.
- Function variables: `ANTHROPIC_API_KEY`, `APPWRITE_DB_ID`, `APPWRITE_NUTRITION_CACHE_ID` (and optionally `APPWRITE_API_KEY` if the dynamic key isn't used). Scopes: `rows.read`, `rows.write`.
- Results are also cached in `localStorage` with key prefix `nutrition_cache_<foodName>_<grams>`.
- The `localStorage` cache is cleared on account deletion, or when storage is full.

### Sharing

- Sharing a day creates a snapshot row in the `sharedDays` table with a random `shareId`. The link is `?share=<shareId>`.
- Guests have no access to the table. The `shared-day` Appwrite Function (`functions/shared-day`, execute access `any`) returns one day per token, without the owner's ID.
- Links expire 30 days after the row's `$createdAt` (`TTL_MS` in the function, `SHARE_TTL_DAYS` in `src/appwrite.ts`). Settings lists them and can revoke them.
- Function variables: `APPWRITE_DB_ID`, `APPWRITE_SHARED_DAYS_ID`. Scope: `rows.read`. Deploy by hand in both projects (`scripts/package-function.sh`).

### Your Data (`src/accountData.ts`)

- Settings offers a JSON download of the account and every row the user owns, and account deletion.
- Deletion runs in the browser (no function: the free plan has two, both taken). It deletes the user's rows in transactions of 100, then blocks the account with `account.updateStatus()`.
- A browser cannot remove the account. Run `scripts/delete-user.mjs` within 15 days (see `scripts/delete-user.md`).
- A new table with a `userId` column must be added to `USER_TABLES`.

### Terms, privacy and consent

- `legal.html` holds the Terms and the Privacy Notice, English first, then Brazilian Portuguese. Keep the two in step, and update it when data collection, providers or retention change.
- `showMainApp()` blocks until the account preferences hold consent for `TERMS_VERSION` (`src/consent.ts`). Bump it, with the effective date in `legal.html`, to ask everyone again.

### Password reset and email verification (`src/accountEmails.ts`)

- Appwrite emails a link back to the app with `?action=recover|verify&userId&secret`. The link points at the host the app is served from, which must be a web platform in that Appwrite project.
- Verification is asked for, not enforced: unverified users see a notice and can use the app.

### Timezone Handling (`src/utils/dateUtils.ts`)

- If the user sets a timezone in settings, `getCurrentDate()` fetches the current date from `timeapi.io` for that timezone.
- Falls back to browser local time if the API fails or no timezone is set.
- This ensures the "today" date is correct for users in different timezones.

---

## Build / Deploy

- **CI** (`.github/workflows/ci.yml`): On PRs to `main`, builds, type-checks, lints and runs `scripts/quality-gate.sh`, all against the Doppler `dev` config (secret `DOPPLER_SVC_TOKEN_DEV`).
- **Deploy** (`.github/workflows/deploy.yml`): On push to `main` or `workflow_dispatch`, builds the image with the Doppler `prd` config, pushes `ghcr.io/thermcampos/calories-tracker` (tags `latest` and the commit SHA) and calls Dokploy's `/api/application.deploy`. A successful run means Dokploy accepted the request, not that the new version is live.
- **Secrets**: `DOPPLER_SVC_TOKEN`, `DOKPLOY_URL`, `DOKPLOY_API_KEY`, `DOKPLOY_APPLICATION_ID`. One-time server setup is in `README.md`, under Deployment.
- **Image**: `VITE_*` values are build arguments, fixed at build time. nginx sends the cache headers and `frame-ancestors`; the rest of the CSP is the meta tag from `vite.config.js`.
- New `VITE_*` vars must be added to both Doppler configs, `Dockerfile` (`ARG`) and `deploy.yml` (`--build-arg`), not just `.env`.

---

## Code Conventions

- **Imports**: Mix of `.js` extensions (`./types.js`, `./appwrite.js`) and extensionless (`./DomUtils`, `./auth`). The Vite/TS config uses `"moduleResolution": "bundler"`, so both work. Follow existing pattern in each file.
- **DOM access**: Prefer typed helpers from `utils/domUtils.ts` (`getInputById`, `getDivById`, `getButtonById`). These throw if the element is missing, which is useful for catching typos but can crash if elements are conditionally rendered.
- **HTML strings**: wrap every stored or remote value in `escapeHtml()` before putting it into `innerHTML`. Parse shared days with `parseSharedEntries()`.
- **Lists and limits**: read lists with `listAllRows()` (a single request is capped). Send `null` to clear a stored field. A numeric limit lives in both `index.html` and `scripts/apply-schema.mjs`.
- **CSP**: `vite.config.js` adds a policy to builds only, so check new external resources or inline scripts with `npm run preview`. Inline event handlers are blocked.
- **Error handling**: Most async operations wrap errors in `try/catch`, show `swal` alert to user, and `console.error` details.
- **Logging**: Uses `console.debug` for successful operations and `console.error` for failures.
- **Styles**: Three separate CSS files (`style.css`, `auth.css`, `settings.css`) loaded in `index.html`. No CSS preprocessor.
- **No tests**: There is no test framework configured.

---

## Important Gotchas

1. **Two Appwrite projects**: schema and permission changes must be applied to both `dev` and production.
2. **PWA plugin disabled in dev**: `vite.config.js` has `devOptions: { enabled: false }`. Service worker and PWA features only work in preview/production builds. Do not expect PWA behavior during `npm run dev`.
3. **Date timezone offset logic**: Appwrite stores dates as `YYYY-MM-DD` strings derived from `new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()`. This converts local time to UTC midnight before extracting the date string. Be careful when modifying date handling.
4. **Shared view bypasses auth**: The `?share=` query param completely skips the auth flow. Any changes to auth initialization must preserve this behavior.
5. **Claude model is pinned**: `functions/nutrition-info/src/main.js` uses `claude-haiku-5-5`. Changing it means re-deploying the function; cached rows record the model that produced them.
6. **Food database is static**: All food data is in a single hardcoded array. Adding new foods requires editing `foodDatabase.ts` directly.
7. **No routing library**: All "views" (landing, auth modal, app content, settings, shared view) are sections in `index.html` shown/hidden via CSS `hidden` class. State is managed by DOM visibility, not a router.
8. **Bulk delete uses `deleteUserSettings`**: In `index.ts`, `handleBulkDelete` calls `fetchUserSettings`, which internally calls `AppwriteDB.deleteUserSettings`. This naming is confusing but intentional for that specific flow.
9. **Legacy `monthlyCalories` collection**: no longer read or written; it can be deleted in Appwrite.
10. **Vite config `include` field**: `vite.config.js` has `include: ['src', 'vite-end.d.ts']` at the top level of the config object. This is non-standard Vite config but appears to work with the current setup.

---

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on this repo (`thermcampos/calories-tracker`), via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
