# Plan: household login with members (release 1.10.0)

The design of the household login (NFR-09, API-04, DEP-20, UI-35, DAT-15), as planned on 21 December 2026 and built that day.
Where the build chose otherwise than the plan, the text below says what was built, and "As built" at the end lists those points.
The requirements are in AGENT.md, and this file keeps the reasons.

## Context

The household server has no login: anyone on the network can read, change or delete the library and the logbook (NFR-09 deferred, issue #21, SECURITY.md "Known limits", CodeQL alert #9 dismissed until the login lands).
The owner wants a proper login for a household of real people (spouse, children), one of them the admin, before building per-person features (bests #5, one-rep maxes #7, load levels #8, CSV #12, cycles #16).
Issue #21 sketched one shared account and left several accounts out of scope. This plan widens it.

Decisions by the owner (21 December 2026):

- The admin comes from two stack variables, `ADMIN_USERNAME` and `ADMIN_PASSWORD`, like `HTTPS_KEY` and `HTTPS_CERT`. Changing them and redeploying is the password reset. No first-visitor sign-up.
- The admin creates members, each a real person with a username and password of their own.
- Per member the admin switches four permissions: **Edit the library**, **Fix the logbook**, **Household settings**, **Download backups**. A new member starts with all four on.
- Admin only: restoring a backup, moving a device's data to the server, managing members. Every member may train, log sessions, use the remote and read everything.

Not in this release (next plan, sketched at the end): athletes picked as lane A and B at Start, sessions attributed to them, and the per-athlete features.
Login identity and athlete profile stay separate, as AGENT.md §6.2 already requires, because a shared garage tablet signs in once and two people train on it.

## Behaviour

### Server switch

- `ADMIN_USERNAME` and `ADMIN_PASSWORD` set: login is on. Unset or empty (compose passes empty defaults): the server runs open as today and logs one warning at start. An upgrade never locks anyone out.
- Both or neither, a password of at least 8 characters, a username of 1 to 64 characters from `a–z 0–9 . _ @ -` (stored in lower case after NFKC). A violation stops the container with one line naming the variable (DEP-07).
- At start the server finds the bootstrap admin by its flag, creates it or follows a renamed `ADMIN_USERNAME`, and checks `ADMIN_PASSWORD` against the stored hash. Only a changed password is rehashed, and it signs out the admin's devices, so a plain restart signs out nobody. A username a member already has stops the start with one line naming `ADMIN_USERNAME`.
- The bootstrap admin cannot be removed, demoted or given another password in the app. Its display name can change.
- Behind a reverse proxy, `TRUST_PROXY` should list the proxy's addresses rather than `true`, so the sign-in limit counts the real client.

### Members (Settings → Members, `#/settings/members`)

- Shown to admins when login is on, in the server shape only.
- A row per member: name, username, Admin or the permissions switched on, devices signed in, last use. The bootstrap admin is marked "set by the stack variables".
- New member (FormDialog): name, username, password, Admin, the four switches, all on. An admin has every permission, so the switches hide for an admin.
- Edit name, username, Admin and switches. Set password, which signs that member out everywhere. Sign out everywhere. Remove (ConfirmDialog), not for yourself or the bootstrap admin.

### Signing in

- The sign-in screen shows when the server requires a sign-in and this device has none. It has username and password fields (`autocomplete="username"` and `"current-password"`, no autocapitalise, autocorrect or spellcheck).
- A wrong username and a wrong password get the same message. Too many attempts say when to try again.
- A device stays signed in for 400 days, renewed on use.
- The Home Screen app on iPhone and iPad keeps its own cookies and asks once more. The same goes for a phone that scans the remote's QR code.
- Settings → General, server card: "Signed in as Anna", Sign out, Sign out other devices, Change password (not for the bootstrap admin).
- Sign out forgets the account and the household's cached library on this device. Queued uploads and an interrupted session stay and go up after the next sign-in. A pending upload is named in the confirmation.
- The static site has no server and no login, and every action stays available there.

### Never in the way of training

- A running session never waits for a sign-in. The clock, the voice, Done and the checkpoints stay local. The play and timer routes never show the sign-in screen, so it waits until the session ends.
- A 401 holds what is waiting to go up (outbox, settings change, live checkpoint, remote answers) instead of dropping it. It goes up after the next sign-in.
- The app renders at once from its cache, as today. It shows the sign-in screen only on a definite "sign-in required" from the server, never on a network error, a 5xx or an answer that is not JSON (a captive portal). An offline start and a recovery still work (DAT-02, NFR-05).
- While signed out, the 15 s outbox timer, the 10 s live-session poll and the event streams pause, and a sign-in resumes them.
- **Upgrade trap**: a page loaded before 1.10.0 rejects a 401 for good, a player kept open by NFR-13 included. The server's 401 carries a fixed message, and at start the new client puts rejected outbox items with that message back to pending. Outbox items store the status and code from now on.

### Permissions

- **Edit the library**: New workout, Create with AI, Import, Drafts, Edit, Duplicate, Remove (bundled ones included), Restore a removed workout, the conflict copy, adding a movement from the editor, and editing movements, equipment names, authors and collections.
  The editor routes (`#/new`, `#/draft/…`, `#/wod/…/edit`, `#/wod/…/copy`) open the workout's page or the library instead.
  Exporting needs no permission. Without it the first export gives the workout no sharing id, because that id is a write (SHR-05 amended).
- **Fix the logbook**: Correct score and Delete in the logbook.
- **Household settings**: without it a member's changes stay on their own device, over the household's settings. This covers the settings pages, the training view's view switch, Only my equipment and "I have it". Nothing is sent, and the settings header says so. The device takes the household's settings again when another account signs in on it. An empty server is seeded only by an account that has the permission.
- **Download backups**: the backup and export links. A member's copy of the SQLite backup carries no password hashes. An admin's copy keeps them, so a restored stack keeps its members.
- **Admins only**: Restore, Move device data to the server, Members.
- Controls a member may not use are hidden. The server enforces every rule itself (403 `FORBIDDEN`).
- On a shared device every queued write carries the account that made it. A 403 for another account's write keeps it pending for its author instead of dropping it.

## Server design

- **Migration 5** in `apps/server/src/db.ts` (schema 4 → 5, pre-migration backup as usual):
  - `accounts (id, username UNIQUE, name, password_hash, admin, bootstrap, permissions JSON, created_at, updated_at)`
  - `sign_ins (token_hash PRIMARY KEY, account_id → accounts ON DELETE CASCADE, device_label, created_at, renewed_at, last_used_at)`
- **`apps/server/src/auth.ts`** (new, no new dependency):
  - Async `crypto.scrypt` (never `scryptSync`, which would stall the event streams), a random salt, the parameters stored in the hash string, `timingSafeEqual`. An unknown username runs scrypt against a dummy hash.
  - The token is 32 random bytes in base64url, and SQLite keeps only its SHA-256.
  - Cookie `openwod_sid`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1`, `Max-Age` 400 days. It is `Secure` when `request.protocol` is https, directly or through `TRUST_PROXY`.
  - The cookie is renewed in `onSend` at most once a day. `last_used_at` is written at most once a minute, since the uplink writes every 3 s.
  - The limiter lives with each store, like the remote hub, so parallel test scopes stay apart. Wrong credentials are limited to 5 per address and username per 15 minutes, and 20 per address. Beyond that comes 429 `TOO_MANY_ATTEMPTS` with `Retry-After`. Backup, export and restore allow 6 per minute per address, then 429 `TOO_MANY_REQUESTS`.
- **Access hooks** in `apps/server/src/app.ts`, registered after the test-scope hook and reading accounts through `storeOf(request)`. Without a store the route answers 503 as today.
  - Every `/api/v1` route declares `config.access`: `public`, `member`, `library`, `logbook`, `settings`, `backup` or `admin`. The hook reads `request.routeOptions.config`, never the URL. The remote routes gain the option too.
  - With login on, no valid sign-in → 401 `UNAUTHENTICATED` with its fixed message, before an event stream hijacks the reply. A missing permission → 403 `FORBIDDEN` with `{ permission }`.
  - Wrong credentials at POST `login` or PUT `login/password` → 401 `INVALID_CREDENTIALS`, which the app never takes for a lost sign-in.
  - Cross-site writes: POST, PUT, PATCH and DELETE (sign-in included) are refused with 403 `CROSS_ORIGIN` when `Sec-Fetch-Site` is `cross-site` or `same-site`. Without that header, an `Origin` whose host and port differ from `request.host`, or `Origin: null`, is refused. Requests without either header (curl) pass.
  - Revoking sign-ins (sign out, sign out others, a new password, a removed member) also closes their open event streams. Each sink carries its sign-in.
- **Route map** (`apps/server/src/routes.ts`, `remote.ts`):
  - `public`: health/live, health/ready, GET and POST `login`, POST `logout`.
  - `member`: every other GET except backup and export, PUT `sessions/:id`, live sessions (PUT, claim, DELETE), the remote (both streams, view, commands), POST `logout/others`, PUT `login/password`.
  - `library`: PUT and DELETE `workouts/:id`, PUT `master-data`, POST `import/pack`.
  - `logbook`: DELETE `sessions/:id`, PATCH `sessions/:id/results`.
  - `settings`: PUT `settings`.
  - `backup`: GET `backup`, GET `export`.
  - `admin`: POST `import/restore`, POST `import/device`, GET and POST `accounts`, PATCH and DELETE `accounts/:id`, POST `accounts/:id/sign-out`.
- **Wire types** and `PERMISSIONS` live in `packages/household/src/types.ts`, shared with the app.
- **Store** (`apps/server/src/store.ts`): accounts and sign-ins as plain SQL beside settings and live sessions, outside the household core, since the static shape has none. `ensureAdmin` runs in `apps/server/src/index.ts` after `Store.open`, next to the open-server warning.
- **Backup copy**: in the temporary copy, `DELETE FROM sign_ins`, for a member's copy also `UPDATE accounts SET password_hash = ''`, then `VACUUM`. Tables are never dropped, so the copy matches its schema version.
- **JSON export and restore** never contain or touch accounts (DAT-06, SHR-03), so a restore never locks anyone out.
- **Test builds**: with `OPENWOD_TEST_SCOPES=1`, a scope named `login-…` gets login on, with a fixed test admin created right after its `Store.open`.

## App design

- **`apps/web/src/data/auth.ts`** (new) holds:
  - the login and members calls
  - a small store with `status` (`unknown`, `open`, `signed-in`, `signed-out`), the account and `can(permission)`
  - the account remembered in `localStorage` (`openwod.account.v1`)
  - a sign-in event that the data hooks listen to
  In the static shape `can` is always true.
- **`apps/web/src/data/client.ts`**: a 401 `UNAUTHENTICATED` throws `AuthError` and tells the store. Downloads get `?scope=` in test builds, as `streamUrl` does.
- **401 and 403 per caller**:
  - `data/outbox.ts`:
    - A 401 is a new `held` failure. It does not grow the backoff, and it stops the pass.
    - A 403 for the same account is rejected with the permission named. A 403 for another account's item stays pending.
    - Items carry `accountId`, `status` and `code`, and rejected items from the upgrade trap are re-queued.
  - `data/shared-preferences.ts`: a 401 keeps the change marked. Without `settings` nothing is pushed or seeded, and the changed fields are kept as this device's own over every pull.
  - `data/live-sessions.ts` uplink and `data/remote-control.ts` host pump: a 401 retries like a network failure. `sendRemoteCommand` gains a `signed-out` outcome.
  - `data/stream.ts`: connects only while signed in, and asks GET `login` after two failed opens instead of retrying every few seconds.
  - `data/use-library-data.ts`:
    - A 401 sets `Connection` to `signed-out`, keeps the cache and pauses the timers.
    - `saveWorkout`, `archiveWorkout`, `updateMasterData` and `deleteSession` queue on a 401 exactly as they do offline (`isAway`), so the outbox holds the write and the draft that led to it is not lost.
    - On a 403 they put back what they had changed on screen at once, and say why.
    - The messages of `correctSession`, `loadMoreSessions`, `fetchSession`, `migrateDevice`, `ImportPreview.tsx`, `RestoreDialog.tsx` and `use-live-sessions.ts` name a sign-in or permission. The live list stays on a 401.
  - `signed-out` is handled where `Connection` is read: the header pill in `App.tsx`, the banners in `Library.tsx`, and `GeneralSettings.tsx`.
- **Sign-in screen** `apps/web/src/SignIn.tsx` (new): a branch in `App.tsx`'s `<main>` chain, shown when the auth store says `signed-out` and the route is not `play`, `historyPlay` or `timer`. Plain inputs that never fight typing, in the accent colours. After a sign-in: refresh, flush, settings pull, and the uplink and streams resume.
- **Members** `apps/web/src/settings/MemberSettings.tsx` (new): `members` in `SETTINGS_SECTIONS` (`router.ts`), its label and branch in `Settings.tsx`.
- **`settings/GeneralSettings.tsx`**: the signed-in line with its three actions, the links behind `backup`, Restore and Move device data behind admin, and the line that says a member's changes stay on this device.
- **Gated controls**:
  - `Library.tsx`: New, Create with AI, Import, Drafts, the conflict copy, Only my equipment.
  - `Overview.tsx`: Edit, Duplicate, Remove.
  - `App.tsx`: the editor routes, bundled Remove, and `ensureSharing` skipped without `library`.
  - `Editor.tsx`: adding a movement.
  - `History.tsx`: Correct, Delete.
  - `settings/*`: `EquipmentSettings` (merge and rename under `library`, "I have it" under `settings`), `MovementSettings`, `AuthorSettings`, `CollectionSettings` (restore hidden workouts).
  - The quick timer only writes `localStorage` and needs no gate.

## Requirements and docs

- **AGENT.md** 1.29 → 1.30:
  - NFR-09 from deferred to required.
  - New requirements:
    - DEP-20: the admin variables and the `TRUST_PROXY` advice.
    - API-04: sign-in, members, permissions, 401 and 403, limits, cross-site writes, the route map.
    - UI-35: the sign-in screen, Members, the signed-in card, the gated controls.
    - DAT-15: accounts outside the JSON export, the backup copy, 401 holding uploads, the account on queued writes, device-own settings without the permission.
    - AT-45 to AT-47.
  - Amended: §2.2 and the §2.3 Access row, the DEP-07 table, API-01 (new routes), DAT-06 (the SQLite backup and its hashes), DAT-12 (seeding and device-own settings), DAT-13 and UI-22 (actions follow permissions), SHR-05 (no sharing id without the permission), ENG-16 (the remote phone signs in).
  - §15: "New in 1.10.0", the scenario count, the line "except login", the standing decision "Login stays deferred", and the next free IDs.
- **This plan** copied to `docs/plans/household-login.md`, as the generator's plan was.
- **docs/deploy.md**:
  - both variables in the table, and `TRUST_PROXY` with a proxy list
  - "Trusted network only" rewritten
  - the backup `curl` with a cookie jar
  - Upgrade and Rollback: schema 5 is refused by 1.9.x, so going back needs the pre-migration backup
- **README.md**: lines 5, 66, 70 and 114.
- **SECURITY.md**: Known limits.
- **compose.yaml** and **.env.example**: `ADMIN_USERNAME: ${ADMIN_USERNAME:-}`, `ADMIN_PASSWORD: ${ADMIN_PASSWORD:-}`.
- **docs/architecture.md**: a Security section covering the cookie, the hooks, the route map, the limiter and the backup copy.
- **docs/development.md**: the `login-` test scope.
- **`.github/workflows/release.yml`**: the smoke also starts the candidate with login on, over HTTP and HTTPS. It checks that `/api/v1/workouts` answers 401, that POST `login` sets the cookie (`Secure` over HTTPS), and that health stays 200.
- **`scripts/rehearse-restore.sh`**: rehearses with login on. Accounts survive the restore and sign-ins do not.
- **docs/validation.md** round and **docs/releases/v1.10.0.md**, succinct. Upgrading: set both variables and redeploy. Every device asks once. Going back needs the pre-migration backup.
- **Issue #21**: body rewritten to match this plan. **CodeQL alert #9**: dismissal note updated to name the limiter.

## As built

- POST `logout` is open to all and idempotent, so a device whose sign-in is gone already still drops its cookie.
- A write that meets a 401 is queued like one made offline, instead of failing: the outbox holds it and nothing is lost, the draft included.
- Sign out starts the page over, so nothing of the household stays in its memory either.
- The device remembers the whole sign-in state (`open`, `signed-in`, `signed-out`), not only the account, so a start shows the right screen at once: the library on a server without a login, the sign-in screen on a device that was signed out.
- The limit on backups, exports and restores applies with or without a login.
- The cross-site check applies with the login on only, so an upgrade changes nothing for a server that runs open behind an unusual proxy.
- An admin's own admin role cannot be taken by themselves, and nobody removes their own account.
- The CodeQL alert on the backup route is closed by the limiter in `access.ts`. CodeQL knows the common rate-limit packages only, so the alert may need its dismissal renewed with that reason.

## Verification

Recorded in `docs/validation.md` under the round of 21 December 2026.

## Next: athletes (its own plan, release 1.11.0)

- Athlete profiles (name, units) in household data in both shapes, in the export and the backup. Each account links to one athlete. An athlete needs no account (a guest, a small child).
- At Start, lane A defaults to the signed-in person and lane B to the last partner. Either can change on the player's ready screen, whose tap also unlocks the sound. The settings' A and B names give way to it.
- `SessionRecord` gains its lanes' athletes. Past sessions can be assigned in bulk in the logbook.
- Then bests and history per athlete (#5), CSV with an athlete column (#12), one-rep maxes (#7), load levels (#8), and later cycles (#16).
