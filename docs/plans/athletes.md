# Plan: athletes, with bests, loads and CSV (release 1.10.0)

Planned on 21 December 2026 and built that day, in nine commits on `main` that each leave the app working.
The requirements are in AGENT.md (LIB-10, LIB-11, ENG-17, DAT-16, DAT-17, API-05, UI-36 to UI-38, AT-48 to AT-52), and this file keeps the reasons.
Where the build chose otherwise than the plan, "As built" at the end says so.
The plan was checked against the code by a second reading before it was written, and the points it found are folded in: the bests rule for an AMRAP, the block signature, `roundLoad`, no IndexedDB version bump, no new outbox kind, no revision bump on assigning, the lineup fixed at the first save.

Still open before the 1.10.0 tag: `scripts/rehearse-restore.sh` has to pass once in its Docker stack (its steps passed by hand against the server from source, with an athlete and a linked member), the version bump, and the device checklist.
Issues #5, #7, #8 and #12 are closed with a comment once the work is pushed.

## Context

The login of 1.10.0 says who is signed in, but nothing says who trained: a logged session names only its device.
The owner wants athletes as real people of the household and, in the same release, everything that hangs on them: bests and history (#5), a remembered load level (#8), one-rep maxes (#7), the logbook as CSV (#12) and a chart, with "all athlete-specific stuff in one place".

Decisions by the owner (21 December 2026):

- Scope: athletes, #5, #7, #8, #12, and a chart.
- An athlete needs no login (a guest, a small child). The static site has no login at all. On the server each account links to one athlete.
- Who trains is remembered per device and shown beside Start. Start stays one tap.
- An Athletes icon in the header opens the list, and each athlete has a page of their own.
- Old sessions stay unassigned. The logbook lets the owner assign them, one or many.

A session's result is the team's (the engine records no per-athlete score), so a pair's result counts for both athletes.

## Behaviour

### Athletes

- An athlete has a name, whose loads are shown (men's or women's amounts), load levels and one-rep maxes.
- With no athlete at all the app behaves exactly as today: lanes read "Athlete A" and "Athlete B" from the settings, and sessions name nobody. The A and B names in the settings stay as the label of a lane nobody is picked for, and their card in Settings → General hides once an athlete exists.
- Removing an athlete archives them: gone from every picker, kept on their sessions, and restorable.
- With the login on:
  - Every member reads athletes and sets anyone's loads, levels and maxes, because one signed-in tablet trains two people.
  - Adding, renaming and archiving is an admin's. An account may also rename its own athlete.
  - The Members form gains "Trains as": a new athlete of that name (the default), an existing one, or nobody.
- Without a login and on the static site everybody may do all of it.

### Who trains (the lineup)

- Each device remembers lane A and lane B. Lane A starts as the signed-in account's athlete when the lineup is unset or was stored under another account.
- The lineup shows beside Start in the library, on a workout's page and on the player's ready screen, and one tap changes it. Picking lane A's athlete for lane B swaps the two.
- A tapped Start still begins the session at once (UI-25).
- The lineup is fixed for a session when it starts and travels with it through a reload, a recovery and a hand-over. A solo workout records lane A only.
- A session taken over without a lineup (from a page loaded before the upgrade) stays unassigned. It is never filled from the device that adopts it.
- The quick timer has no lineup and names nobody. It can be assigned afterwards like any session.

### Logbook

- A row names its athletes. A filter shows one athlete's sessions or the unassigned ones.
- Assign athletes: on one row, or for every unassigned session listed, with the "Fix the logbook" permission. It does not mark a session Corrected.
- CSV: every session as date, workout, athlete A, athlete B, outcome, active time and score. Beside the backup in Settings → General, and per athlete on their page. Both shapes.

### Bests and history (#5)

- A workout's page shows, for each athlete of the device's lineup, per scored block: the best result with its date, the last results, and a small trend line.
- What counts as a best:
  - For Time: the lowest time of a block that was completed.
  - AMRAP: the most rounds, then reps, of a block that ran to its cap.
  - You go, I go: the most team rounds.
  - Timed circuits, EMOM and strength have no score: only how often and when.
  - Never a block that was ended early or skipped, a modified session, or a quick timer.
- A result compares only with results of the same work: the scored block as it is written now. Editing that block starts its bests anew, and earlier results stay in the history.
- Plain numbers, no badges and no streaks.

### Load level (#8) and one-rep maxes (#7)

- A levelled load shows the level the lane's athlete chose for that movement as one weight. A tap on it shows the other levels, and choosing one remembers it. Without a choice all levels show as today.
- A solo workout shows lane A's athlete's amount instead of "men (women)".
- A percent load shows as a weight when the athlete has a max for that movement, rounded to plates, with the percentage beside it. Without a max the percentage shows as today.
- A max belongs to its own movement: "Hang Power Clean 70 %" reads the Hang Power Clean max, not the Clean's.
- Each max is dated, and earlier ones are kept.

### The athlete's page (`#/athletes/<id>`, list at `#/athletes`)

- Profile: name, loads shown for, and on a server the linked account.
- Totals: sessions, active time, last trained.
- Bests: every workout done, with its best, its trend and how often.
- One-rep maxes: per movement the current max and its date, the history as a small line, add and remove. Movements whose percent loads in the library have no max yet are listed to add.
- Load levels: per movement, change or clear.
- Recent sessions, with CSV.

### Not in this release

- A sessions-per-week chart, estimating a max from logged sets (no load is logged), and bests on the finish screen.

## Design

### Data

- **Athlete** (new entity of the household core, both shapes): `{ id, name, loads, levels, maxes, archivedAt?, createdAt, updatedAt }`.
  - A level and a max each carry `{ movement?: id, name }`, resolved through the catalogue at read time, so a merge or a new record of a movement needs no rewrite.
  - A max entry has an id of its own, a weight in kg and a date.
- Why its own entity and not master data: a master-data write needs the library permission, an older tab would drop the field, a removal does not survive `mergeMasterData`, and levels and maxes need per-key writes.
- **Operations instead of whole-record writes**, each idempotent, so two devices never conflict: create, rename, set loads, archive and restore, set and clear a level, add and remove a max.
- **SQLite migration 6** (`apps/server/src/db.ts`):
  - table `athletes`
  - `sessions.athletes` (JSON `{ A?: {id, name}, B?: {id, name} }`), with plain columns `athlete_a` and `athlete_b` to filter by
  - `sessions.signatures` (JSON, per scored block)
  - `accounts.athlete_id`
- **IndexedDB stays at version 3.** A bump would close the database under a page loaded before the upgrade, which then could not store its finished session (NFR-13).
  - Static shape: the athletes are one more row of the existing `master` store.
  - Sessions are filtered by athlete while walking, with no new index.
- **Session record** (`packages/engine/src/records.ts`): optional `athletes`. The server-managed `signatures` joins the list item.
  - `Household.putSession` (`packages/household/src/core.ts`) copies fields by name, so it must copy `athletes`.
  - It sanitises instead of refusing, since a refused upload is lost: B is dropped when it equals A or the workout is solo, names are clipped, unknown ids are kept.
  - It computes the signatures from the snapshot it has at hand.
- **Signature**: a hash of the scored section with ids, titles, descriptions and notes stripped, as `normaliseForComparison` (`packages/domain/src/pack.ts`) does. Existing sessions are backfilled once, after migration 6 and at the first static start.
- **Export format version 2** (`packages/household/src/export.ts`): carries the athletes and the sessions' athletes. Version 1 still restores. `parseExportDocument`, `summariseExport` and the restore dialog's counts learn the athletes.
- **Restore**: athletes are household data and are replaced. Account links that then point at nothing are cleared in the same transaction.
- **Checkpoint** (`apps/web/src/data/checkpoints.ts`), `LiveCheckpoint` (`packages/household/src/types.ts`) and the strict `LiveCheckpointSchema` (`apps/server/src/routes.ts`) gain the optional lineup in one commit. An unknown field would otherwise be refused and silently break hand-over.

### Server (`apps/server/src/routes.ts`, `access.ts`, `store.ts`)

- `member`: GET `athletes`. PUT `athletes/:id/loads`. PUT and DELETE `athletes/:id/levels/:key`. POST and DELETE `athletes/:id/maxes`. GET `sessions` with `athleteId` (an id, or `none`).
- `member`, checked in the handler as admin or the linked account, as `access.ts` already does for the bootstrap admin: PUT `athletes/:id` (name).
- `admin`: POST `athletes`, DELETE `athletes/:id` (archive), POST `athletes/:id/restore`. The members routes take `athleteId`, also for the bootstrap admin.
- `logbook`: PUT `sessions/:id/athletes`, and POST `sessions/athletes` for up to 200 named ids. Last write wins, no revision, no history.
- `Account` gains `athleteId`. It is copied by name in `visible()` (`access.ts`) and in `remembered()` (`apps/web/src/data/auth.ts`), and both must carry it, or an offline start has no default lane A.
- Every new route joins the route map test.

### App

- **`Backend`** (`apps/web/src/data/backend.ts`, `remote.ts`, `local-backend.ts`): the athlete operations and the session filter, for both shapes.
- **`apps/web/src/data/use-athletes.ts`** (new):
  - the list, cached with the household (`Cache` in `use-library-data.ts`, with a default for an old cache)
  - the operations, applied at once on screen
  - a queue of operations that could not go up, kept in the `meta` store under a key of its own
  - The outbox gets no new kind: a page loaded before the upgrade deletes kinds it does not know as uploaded. `upload()` in `outbox.ts` gets a `default: throw` for the future.
- **`apps/web/src/lineup.ts`** (new): the device's lineup in `localStorage`, tagged with the account that stored it (the pattern of `OwnState` in `shared-preferences.ts`). An archived athlete drops out once the list is known.
- **`apps/web/src/use-workout.ts`**: the session's lineup is fixed exactly as `startedAt` is. It starts from the recovered checkpoint, is set once at the first `save()`, is reset by `restart()` (Train again), and is returned for the record built in `Player.tsx`.
- **Labels**: while the player is ready, from the device's lineup. Afterwards, from the session's own. A lane without an athlete falls back to `preferences.names`.
  - Readers: `Player.tsx` (stations, Done buttons, Switch, the game plan, the recovery prompt, the remote's view), `Overview.tsx`.
  - The checkpoint's `{id, name}` is enough to label a lane after a sign-out cleared the cache.
- **Loads** (`packages/domain/src/prescription.ts`):
  - `roundLoad(amount, unit)`, taken out of `convertLoad`, which does not round when the units already match.
  - `resolveLoad(load, { unit, sex, level, maxKg })`, with the nearest level as fallback. Its doc comment is still in the file, orphaned.
  - One `loadOf(role, prescription)` closure reaches every place a load is drawn, through `StageLook` in `Player.tsx` and as a prop of `Overview.tsx`.
  - The level picker opens from the load in `LevelChip.tsx`.
- **Scores**: one typed `sectionScore(result)` in `packages/engine/src/records.ts` replaces the two copies in `session-log.ts` (`sessionScore`) and `Player.tsx` (`resultText`), and serves the bests and the CSV.
- **Bests**: `packages/engine/src/bests.ts` (new, pure): sessions of one workout and one athlete in, per scored block the best, the last results and the trend out.
  - Fed by `backend.listSessions({ workoutId, athleteId })`. The filter by workout exists in both backends and is unused today.
  - Sessions still waiting in the outbox are laid over it, and the cached page serves when offline.
- **CSV**: `packages/household/src/csv.ts` (new, pure). Fields are quoted, and a cell that starts with `=`, `+`, `-` or `@` is neutralised. Fed by paging through `backend.listSessions`, so one path serves both shapes.
- **Screens**:
  - `Athletes.tsx` (list and lineup) and `AthletePage.tsx`, new, with routes in `router.ts`.
  - `Sparkline.tsx`, new: inline SVG in the accent tokens, one component for the trend and the max history.
  - `Lineup.tsx`, new: the control beside Start.
  - Changed: `History.tsx` (athletes on a row, filter, assign), `Overview.tsx` (bests), `settings/MemberSettings.tsx` (Trains as), `settings/GeneralSettings.tsx` (CSV, the A and B card hidden once athletes exist), and `App.tsx` (the header icon, checked at 320 and 390 px, where the header is already tight).

## Requirements and docs

- **AGENT.md** 1.30 → 1.31.
  - New: LIB-10 (athletes), LIB-11 (levels and maxes), ENG-17 (a session keeps its lineup), DAT-16 (storage, attribution, export version 2, assigning), DAT-17 (CSV), API-05 (routes and who may call them), UI-36 (the lineup and labels), UI-37 (the athlete pages), UI-38 (bests on a workout's page), AT-48 to AT-52.
  - Amended: line 38 and the §2.3 "Athlete identities" row, the §6.2 entity table, LIB-05, DAT-04, DAT-05 (charts and bests are no longer P1), DAT-06, DAT-10 (bests reach back as far as the 2000 sessions the static shape keeps), DAT-11, API-01, ENG-15, UI-29 and AT-36 (a solo load), SHR-03, §15.
- `docs/plans/athletes.md` (this plan), `docs/architecture.md`, `docs/deploy.md` (schema 6, export version 2), README (features and a short "Athletes" how-to), `docs/device-checklist.md`, `docs/releases/v1.10.0.md`, `docs/validation.md`.
- Issues #5, #7, #8 and #12 are closed with a comment once pushed.

## Order of work (each step a commit that leaves the app working)

1. The athlete entity, its operations, export version 2, the routes, both backends. No screen yet.
2. The session's athletes: record, checkpoint, live schema, the list filter, the signatures with their backfill, assigning.
3. `use-athletes`, the Athletes list, Members "Trains as".
4. The lineup, fixed at the first save, the labels with their fallback, and the logbook's athletes, filter and assign.
5. CSV.
6. `roundLoad` and `resolveLoad`, the load level, the one-rep maxes.
7. Bests on the workout's page, with the trend.
8. The athlete's page.
9. Requirements, docs, release notes, validation record.

The release can be cut after any step from 5 on.

## Verification

- Unit tests, then `npm run check`:
  - `tests/unit/helpers/household-suite.ts`, run against SQLite and IndexedDB: idempotent athlete operations, archive and restore, the session filter by athlete and `none`, a version-1 export restoring, a restore replacing athletes.
  - `store.test.ts`: migration 6 with its backup and the signature backfill. The pins of schema 5 move to 6. The tests that call format version 2 "newer" move to `EXPORT_VERSION + 1`.
  - `login.test.ts`: the new routes in the route map, a member setting a level and a max, a member refused a rename of somebody else's athlete, assigning refused without the logbook permission, restore clearing dangling links.
  - New `bests.test.ts`: an AMRAP that ran to its cap counts, an ended one does not, an edited block starts anew, a pair counts for both athletes.
  - New `csv.test.ts`: quoting, and a title that starts with `=`.
  - `prescription.test.ts`: `roundLoad` with matching units, `resolveLoad` over levels, percentages and mixed units.
  - `live-uplink.test.ts` and `server.test.ts`: a checkpoint with a lineup is taken, and one from an old page without it too.
- Browser tests in `tests/e2e/athletes.spec.ts`, registered in `scripts/e2e-areas.ts`, in Firefox and WebKit, repeated and under load:
  - AT-48: add two athletes, set the lineup, start from a card with one tap. The lanes carry the names, the logbook row names both, and a reload mid-session keeps them.
  - AT-49: a session handed to another device keeps its lineup, and the adopting device's own lineup is untouched.
  - AT-50: assign athletes to one old session and to all unassigned ones. No row reads Corrected. The filter by athlete shows them.
  - AT-51: Fran three times with different times. The page shows the best, the last results and a trend. An ended run does not count. After an edit of the block the best starts anew.
  - AT-52: pick Heavy for a movement and the next session shows that one weight. Add a max and a percent load shows the weight. The CSV holds a row per session with both athletes.
- Every existing spec stays green unchanged, since with no athlete the app behaves as today. The affected areas run locally, the whole suite on GitHub.
- Looked at by screenshot: the header with its fourth icon at 320 and 390 px, the lineup control, the athlete's page on a phone and a tablet, the level picker inside the training view.
- By hand on the owner's iPhone and iPad: changing the lineup and a level with wet hands and at arm's length.

## As built

- **File names.** The control beside Start is `LineupControl.tsx`, not `Lineup.tsx`: beside `lineup.ts` the two differ by case alone, which the Mac's file system cannot tell apart.
- **The signature reads the compiled plan, not the tree.** The editor saves the same work in another layout (a single task becomes a list of one), so a signature of the tree changed for five bundled workouts on a save that changed nothing, and would have reset their bests. A block is signed by what it compiles to: format, cap, rounds and turns, and every step with its timing, movements, targets and loads. Left out besides names, notes and ids: the rest after the block, the wait for Ready, and whether an AMRAP counts reps. A unit test holds every bundled workout to it through an editor round trip.
- **An edited block's earlier results** are found by the block's id or, since the editor gives a saved block a new id, by its place among the scored blocks. They are listed as "earlier version" and never count.
- **No backfill at the first static start.** A session without signatures is signed when it is first listed, from the snapshot it carries, and is written back signed. That also covers a session a page from before the upgrade stores after the upgrade, which a backfill at the first start would have missed. On the server the backfill runs inside migration 6 (a `then` step of the migration, in its transaction), so it is all there or not at all.
- **A percentage of a max** rounds to the nearest 2.5 kg or 5 lb (`percentOfMax`), which is what plates make. `roundLoad` rounds a kilogram value to whole kilograms, which suits a converted Rx weight and not a bar. Under 20 kg it is `roundLoad`.
- **Routes.** A max is removed at `DELETE athletes/:id/maxes/:maxId`. An assignment names athletes by id (`{ A, B }`, null for nobody) and the household writes their names, so a device cannot write a name of its own. Linking answers `UNKNOWN_ATHLETE` or `ATHLETE_LINKED`: an athlete is one account's at most.
- **One call for every operation.** `Backend.athleteOp(operation)` takes the operation, and `remote.ts` maps it to its route. The household checks it (`parseAthleteOp`), so both shapes refuse the same things.
- **The level picker** also answers the first choice: while nothing is chosen every level shows as written, and a tap on one chooses it.
- **The lineup** also shows on the athletes' page, and on the finish screen beside Train again, which starts a new session with it.
- **The logbook's assign dialog** shows lane B only where a session may be a pair's: the list does not say how many trained, so it goes by the workout in the library and by who is assigned already.
- **CSV.** The active time is written as `0:12:34`, which a spreadsheet reads as a duration where `12:34` would be a time of day. The date is the device's local time. The file starts with a byte-order mark, so a spreadsheet reads it as UTF-8.
- **The header on a phone.** Four actions did not fit beside the wordmark at 320 and 390 px. The wordmark and its mark are a size smaller under 620 px, the buttons narrower, and a test measures the room that is left.
- **The movement picker** (`MovementPicker.tsx`) takes no "add to the catalogue" in the max form: a max keeps the name it was given.
- **Stored signal for tests.** The app's root carries `data-athlete-changes`, the number of changes to athletes not yet stored. A browser test waits for zero before it reloads.
- **Tests.** The load tests are in `tests/unit/loads.test.ts`, where the earlier ones are. AT-52 carries the CSV, and a further browser test walks an athlete's page.
- **Asked for meanwhile by the owner:** the line under the title of the settings page is one line in every section (a commit of its own).

## Verification as run

Recorded in `docs/validation.md` under "Athletes, 21 December 2026".
