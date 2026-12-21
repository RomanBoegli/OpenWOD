# Architecture decisions

## Runtime and dependencies

Use a pinned Node 24 runtime, React/TypeScript/Vite, CSS Modules, Fastify, TypeBox/Ajv, Vitest, and Playwright. npm dependencies and the development Node runtime are repository-local.
Package-lock.json pins resolution. npm and test-browser caches are also local.
Production uses the same Node line in a multi-stage image, serves compiled assets and the same-origin API in one process, and runs as the existing Node image's non-root user.
Preserve the repository's GPLv3 licence.

## Schema and compilation

TypeBox is the source for inferred TypeScript types, runtime schema validation, and generated JSON Schemas.
Semantic validation additionally enforces global node IDs, athlete counts, two nested repeat levels, occurrence expansion and duration limits.
Bound object depth/count before recursive validation.
Compiling clones authoring input to isolate the session.

The compiler handles timed work and rest, manual tasks, sequences, repeats, explicit trailing transitions, and an authored alternate-assignment policy.
It emits cumulative offsets, stable content anchors, repeat paths, and distinct generated-rest identities.
A/B names are presentation settings.
Swaps change assignments, not athlete identity.
Preview and engine use the same compiler.
Known unsupported capabilities are rejected rather than approximated.

The 20-minute partner circuit is the first exact trace.
The supplied full-body workout is the second: each block is two rounds of 3:40 with 20 seconds between them and two minutes of rest after it.
With warm-up and cool-down it has 48:40 of active time.
Manual section readiness waits are excluded from active time.
Every trailing rest is authored explicitly.

## Formats and manual work

Model version 2 adds a manual `task` node (a prescription with targets but no execution duration, plus a pair completion rule) and a section `format`: timed circuit, AMRAP, EMOM, for time, you-go-I-go and strength.
The schema keeps the format settings optional on one flat section object because Ajv cannot hold the recursive node schema inside several union members.
The compiler enforces what each format needs (a cap for AMRAP, interval length and count for EMOM, a cap or team rounds for you-go-I-go) and which bodies they accept (flat task lists for AMRAP, EMOM and you-go-I-go, anything for the rest).
Version 1 documents migrate by changing the version literal only.

The compiler marks every occurrence with `timing`: `timed` (fixed duration), `interval` (an EMOM window: fixed duration, Done only reports) or `manual` (zero duration, ended by Done, Finish, Switch or the section cap).
AMRAP and you-go-I-go compile to one block occurrence carrying the whole task list.
The engine never advances it.
Offsets (`startMs`) exist only until the first manual occurrence, so nothing is ever guessed.
A section's `durationMs` is known timed content plus its cap, and `durationKind` says whether that is exact, an upper bound or open.
Difficulty uses nominal times for manual work (the cap, or 60 s per task and 30 s per set) and says so in its header.
Those numbers never reach the player.

The engine gained no statuses: waiting for Done, waiting for a partner and acknowledged rest are projections of `running`.
Its next deadline is the earliest of cap, slot and turn, processed in that precedence so a Finish timestamped at the cap is stale and the result is Capped.
Acknowledgements are scoped to athlete and occurrence.
A you-go-I-go handoff is part of the occurrence identity, so a rapid second Switch carries the previous turn's id and is rejected by the ordinary stale-command check.
The projection lists the controls the engine would accept right now, and the player renders only those. `toJSON`/`fromSnapshot` serialise the whole state without the clock anchor.
A moving snapshot restores as paused with reason `recovered`, which the checkpoint milestone builds on.

Loads are workout data: a single value or light, medium and heavy levels, in kg, lb or percent of 1RM, each with an optional women's amount (`packages/domain/src/prescription.ts` formats them).
Every level is shown as written.
Solo workouts show the women's amount in brackets and a pair lane shows its athlete's amount according to a device preference, and kg/lb display conversion is a device preference too.
Movement records carry no loads, so there is never a second number competing with the workout's.

## Clock and events

WorkoutEngine accepts a monotonic clock function.
Each running segment stores an anchor and accumulated offsets.
Callback counts never determine elapsed time.
The host uses animation frames for display and one next-deadline timeout for progression.
Pausing freezes offsets.
Late observations cross every due semantic boundary once at its scheduled timestamp, suppressing obsolete audio through the separate audio adapter.
No late observation crosses a manual readiness gate.

The projection changes at commands/transitions.
Clock labels and the SVG perimeter read a separate clock projection without rerendering the full component tree per frame.
The DOM is written only when a displayed value changes.
One engine exists per session.
Train again creates a new session rather than cloning the workout.
Previous at a section's first occurrence restarts it.
In the rest after a for time or strength section that its last Done ended, Previous goes back to that last task with the section clock where the score left it; after a cap, a Finish or an AMRAP or you-go-I-go block it restarts the rest and the score stays.
Previous section from such a rest drops the scores of both sections it goes back over.
The host drops a Done or Finish that comes within 0.4 s of a new step (a double tap's second tap), measured on the session's clock, and crosses any boundary already due before it pauses on its own (hidden page, leaving, hand-over), so that pause is never refused as stale.
Previous/Next reset the selected slot while retaining section/active elapsed time and mark the session modified.
Commands carry IDs and target the current occurrence.
Navigation creates a new visit identity.
The UI additionally suppresses rapid repeated navigation taps.

## Audio and platform behaviour

Speech is self-contained: five English [Piper](https://github.com/OHF-Voice/piper1-gpl) voices are rendered at image build time (`scripts/generate-cues.ts`, `scripts/render-cues.py`) as fixed cues plus one clip per bundled movement and one per alias, and the player decodes the clips a workout needs before Play.
An announcement ("A, kettlebell swings. B, row.") is a sequence of clips when the pack has every name, otherwise the device's best English voice reads the names after the recorded lead cue.
The device voice is the fallback for a name the pack lacks, and "Device voice only" is one of the voices in the settings.
Start on a card begins the session with one tap, so the tapped link first waits until the sound output has resumed and those clips and a recorded beep tone have loaded, for two seconds at most, and shows a turning circle meanwhile.
Locally generated beeps use the AudioContext clock.
Only future countdown/deadline cues are scheduled.
Pause/navigation cancels pending sources and speech.
Each resumed segment obtains a fresh clock mapping.
Fixed cues (countdown numbers, Go/Rest at a boundary, Get ready, Paused, Resume, Complete) prefer pre-rendered MP3 clips under `apps/web/public/cues/`, decoded once before Play and scheduled at the same instants as the beeps.
A boundary before a manual Ready gate or at the very end plays no Go/Rest.
Athlete assignments are spoken from the name clips where the pack has them (AUD-10), and otherwise by device speech, with the best installed voice chosen by `pickDefaultVoice`.
`nameKey` in `apps/web/src/audio.ts` picks the clip in four steps: the record's own clip when the written name is what it says, the clip of whichever bundled record has that name, the record's clip for an abbreviation ("DB RDLs", `isAbbreviated`), and otherwise a clip of the written text under `names/text/<slug>.mp3`.
The packs carry such a text clip for every alias that is no abbreviation (`aliasPhrases` in `packages/domain/src/catalogue.ts`).
Missing clips fall back to beeps plus device speech without any error.
Speech is optional, device-provided, best-effort, and never controls progression.
Semantic and audio identities include the session and occurrence.
Browser visibility loss auto-pauses without automatic resume.
Wake lock is acquired while running/preparing where supported.
Failures are visible.

## Sharing and persistence

The app imports and exports complete `.wod.yaml` files (file version 3: human-readable durations under `duration`/`prep`/`*Rest`/`cap`/`interval`/`turn`/`time` keys, parsed by one YAML 1.2 parser that also reads JSON) and `.wods.yaml` packs (`openwod.workoutPack` version 1) that carry several workouts and the collections grouping them.
The file JSON Schemas are derived from the model schema by renaming duration properties, so TypeBox stays the single source.
Only the current versions are read.
Anchors, aliases and duplicate keys are rejected.
The model is always integer milliseconds.
A workout may carry a sharing identity (`sharing`: a stable id, the author's revision at export, and for a derivative the identity it came from).
The identity is assigned the first time a saved workout is exported, bundled workouts carry a deterministic one, and the local id and revision stay separate from it (SHR-05).
An import previews every workout with its attribution and a state read from the provenance: known, newer than the known copy, or new.
Known copies are skipped by default, a newer revision may replace the local workout at its expected revision, and ids that are taken are remapped on the server in one transaction.
Files exclude household names, audio settings and all session data.
An edit of an imported workout gives it a new sharing identity that records its source.

The household server (`apps/server`) is the authoritative store (DAT-01): SQLite through `node:sqlite` at `DATABASE_PATH`, with revisioned JSON documents for workouts and one master-data document, immutable session records with the workout as played and the engine's event log, and a correction table for scores.
Migrations are versioned and run in transactions, a newer schema refuses to start, and an existing file is backed up with the SQLite backup API before any migration.
Writes require the expected revision (`If-Match`) and answer a conflict with the current document.
Session uploads are idempotent by id.
A deleted session leaves a tombstone of its id in `deleted_sessions` (migration 3), so a later upload of it is acknowledged and not stored, and `DELETE /api/v1/sessions/:id` is idempotent (DAT-14).
Validation reuses the domain parser and compiler, so invalid content never reaches the database.
The rules themselves (revisions, archive, idempotent sessions, corrections, device and pack imports, export and restore) live once in `packages/household` as `class Household` over a small synchronous port, `HouseholdTables`.
The server implements the port with prepared SQLite statements inside one transaction per call, and a shared conformance suite (`tests/unit/helpers/household-suite.ts`) runs against both implementations.
The JSON export (`openwod.export`, format version 1) restores through `POST /api/v1/import/restore`: the document is validated whole, the server writes `pre-restore-<timestamp>.sqlite` under `/data/backups/`, and then everything is replaced in one transaction.
In test builds a header selects a per-test in-memory database, which lets the browser suite run in parallel against one server process.

On the device (`apps/web/src/data/`), IndexedDB holds five stores in the server shape: checkpoints and progress records of running sessions, the outbox of writes that have not reached the server, a cache of the household data for an instant and offline start, and metadata.
`useLibraryData` owns the household state for the app: cache first, then the server, with writes going to the server directly and into the outbox on a network failure.
The outbox flushes single-flight with backoff on reconnect, when the tab becomes visible and on a timer, and a master-data conflict is resolved by merging ours over the server's.
A second queued edit of a workout keeps the first one's expected revision, a workout conflict that holds exactly the queued revision counts as uploaded (an answer that was lost), and a server error on one item leaves the others to go ahead.
A connection the browser closed underneath (WebKit after a sleep) is opened anew, once, by the next transaction.
Everything not yet uploaded is labelled in the header, on the card, in the logbook and in settings (DAT-09).
The settings are the household's too (DAT-12): `useSharedPreferences` keeps a copy in the browser for an instant start and follows one settings document on the server, read with `GET /api/v1/settings` on start, focus and reconnect and replaced with `PUT` after a change.
The last change wins field by field: a push reads the server's copy and sends it with only the fields this device changed since it last agreed with it, so an offline change never undoes another device's, and fields of a newer build are kept. A change made offline is marked and sent on the next chance, and each device validates the server's copy field by field with `normalisePreferences`.
An empty server takes the first device's settings unless they are the defaults, and the static shape keeps its settings in the browser.
A pre-1.0 device library is offered for a one-time move to the server, in one transaction that renames colliding ids and remaps sessions and collections.

Recovery (ENG-11/12) writes a full checkpoint (`engine.toJSON()` plus the workout as played) after every accepted command and transition, and a small progress record about once a second that names the checkpoint revision it extends.
Both are written through a queue that keeps only the latest value, off the timing path.
On the play route the app reads the device's checkpoints before mounting the player, restores the engine paused with reason `recovered`, pulls offsets that overran a boundary back to that boundary, and asks for Resume or End.
A session ended from that prompt is recorded as aborted and interrupted.
When checkpoint writes fail, the player says so and never claims a recovery (AT-16).
One tab controls a session (ENG-14): a Web Lock named by the session id, a BroadcastChannel for the takeover, and a ping that distinguishes a live holder from a document on its way out.

Hand-over between devices (ENG-15) exists in the server shape only and follows the settings: direct calls gated by the build's shape, outside the `Backend` interface and the `Household` core.
The checkpoint on the device stays the source of truth for the running player, and the server gets a copy that another device can pick up.
The device running a session sends every checkpoint and, in between, a progress record to `PUT /api/v1/live-sessions/:id` through an uplink (`apps/web/src/data/live-sessions.ts`) that the clock never waits for.
The uplink sends the whole checkpoint only when its revision is new to the server and the progress record alone otherwise.
A last send when the page is hidden is marked keepalive when its body fits the browsers' 64 KB limit, and takes the ordinary way when it does not.
The server keeps one row per running session in `live_sessions` (migration 4): the last checkpoint, the progress record that extends it, and the controlling device with a generation that counts the hand-overs.
Only the controlling device may write.
Any other device is answered `409 SESSION_TAKEN_OVER` with the controller's name, which the uplink reports once before it stops, and a session already uploaded or deleted is answered `409 SESSION_FINISHED`.
A checkpoint replaces the stored one when it carries a higher revision, or the same revision saved no earlier: the engine's revision only grows within a session, while requests can arrive out of order and two devices' clocks can differ.
A progress record is kept only while it names the stored checkpoint revision.
`POST /api/v1/live-sessions/:id/claim` makes the caller the controller and returns both records.
`adoptSession` writes them into the device's IndexedDB in one transaction, and from there the ordinary recovery restores the session paused (ENG-12).
`useLiveSessions` lists the sessions that other devices control, read at start, on focus, on reconnect and every ten seconds while the page is visible.
Uploading the finished session removes the live row, and a session that ends without a record removes its own row with a delete that names its device.
An aborted final record from a device that no longer controls the row is acknowledged and not stored, so one session leaves one logbook entry.
A completed or capped one is kept, because that workout was finished, typically offline before another device took a stale copy over.
The device that was taken over steps aside at its next save or list read: it pauses, writes nothing more and drops its checkpoint.
Leaving the player mid-session pauses it and saves, and the play route decides once, on entry, whether it restores a session.
A live row is forgotten 12 hours after its device last wrote to it, a restore clears the table, and the export never carries it.

The remote (ENG-16) builds on the hand-over and, like it, exists in the server shape only: a second device sends a few commands to the session another device runs, and that device stays the only one with an engine.
The server relays and stores nothing (`apps/server/src/remote.ts`): a hub per datastore holds the open connections, the last view of each running device and the commands that wait for an answer, all in memory.
A restart loses the connections only, and they come back by themselves.
The running device holds `GET /api/v1/live-sessions/:id/remote/host` open as an event stream (`hostLink` in `apps/web/src/data/remote-control.ts`) from the moment its session is under way.
It hears two events on it: `remotes`, how many remote pages are open, and `command`, one tap of a remote.
A command goes through the player's own `send`, so the double-tap guards apply, and the engine refuses one whose `occurrenceId` is not the current step or whose id it has seen.
The device answers with `PUT /api/v1/live-sessions/:id/remote/view`, which carries what it did with each command and its view: the labels, stations, buttons and clock of its own screen, written by the player (`RemoteViewDraft` in `Player.tsx`) so the two screens never disagree about a word.
The clock's reading is taken when the report is sent, after the checkpoint of that step has reached the server, and a view is sent only while it belongs to the engine's current revision and only while a remote is open.
A remote holds `GET /api/v1/remote/stream`: every `state` event carries all live sessions, whether each one's device is listening, and that device's last view with its age, and replaces what came before.
A tap is `POST /api/v1/live-sessions/:id/remote/commands`, whose answer waits for the running device: `{ accepted }`, `409 CONTROLLER_AWAY` when that device holds no stream, `504 CONTROLLER_SILENT` after three seconds without an answer.
The routes take only the commands a remote has, so ending a session or moving about in it cannot be asked for from there.
Both streams go through `openStream` (`apps/web/src/data/stream.ts`): the browser's EventSource, a server ping every ten seconds, a new connection after 25 seconds of silence, after the browser gave up, and when the page comes back into view.
A test build names its household in the stream's query, because an EventSource sends no header.
The remote page (`Remote.tsx`, `#/remote`) holds no engine and no plan; it counts the view's clock on from the moment it was read.
It is drawn like the training view: its frame composes the same `.wash` and the same ring (`PerimeterRing.tsx`), and `remoteWash` in `remote-control.ts` works out the depth of the pulse, the turn to the mark colours and the ring from `clock.span`, the stretch of time the running device read with its clock, using the engine's own `washDrain`, `washMorph` and `warningLevel`.
The values are written to the frame's custom properties per frame, as in the player (UI-15), and the settings give the pulse's strength, the marks and their colours and the ring's width.
The QR code of the remote's address is drawn by `uqr`, the one dependency this adds, bundled into the page (`remote-qr.ts`).

## Login and members

The household server asks for a sign-in when `ADMIN_USERNAME` and `ADMIN_PASSWORD` are set (NFR-09, DEP-20), and for nothing without them.
`Store.ensureAdmin` creates the admin they name at every start, or renames it and hashes its password again when the variables changed, and from then on `store.loginRequired` is true.
Accounts and sign-ins are two tables of the server's database (migration 5) and plain SQL in `apps/server/src/store.ts`, like the settings and the live sessions: no part of the `Household` core, of the JSON export or of its restore, and unknown to the static shape.
An account may link to one athlete (`accounts.athlete_id`, migration 6), which is the only thing a restore changes about an account: a link to an athlete the backup does not hold is cleared.

`apps/server/src/auth.ts` holds what needs no route: scrypt hashes from `node:crypto` with their cost stored beside them and computed off the event loop, a random token of 32 bytes whose SHA-256 is all the database keeps, the cookie (`openwod_sid`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1`, 400 days, `Secure` over HTTPS), and a sliding-window limiter in memory.
The login adds no dependency.

`apps/server/src/access.ts` holds the rule and the routes.
Every route of the API declares `config.access`: `public`, `member`, one of the four permissions (`library`, `logbook`, `settings`, `backup`) or `admin`, and an `onRoute` hook refuses to start a route under `/api/v1` that declares none.
One `onRequest` hook, registered after the test-scope hook so it reads the request's own datastore, turns the cookie into `request.account`, answers 401 `UNAUTHENTICATED` or 403 `FORBIDDEN`, and refuses a write a browser sends from another site (`Sec-Fetch-Site`, else `Origin` against the request's host).
It runs before any handler, so an event stream is refused before its reply is hijacked.
A stream is kept with the sign-in it was opened under (`holdStream`), and ending that sign-in closes it.
The limiters and the held streams are kept per datastore, so the scopes of the test server count for themselves.
`Store.downloadCopy` writes the backup for download: the SQLite backup API, then the sign-ins deleted from the copy, the password hashes too unless an admin asked, and a `VACUUM`.

On the device, `apps/web/src/data/auth.ts` keeps who is signed in: in memory for the page and in `localStorage` (`openwod.account.v1`) for the next start, so a start without a connection knows who it was.
`request()` in `client.ts` tells it of every 401 `UNAUTHENTICATED`, and nothing else signs a device out.
`App.tsx` shows `SignIn.tsx` in place of every page but the training views, and `can(permission)` decides which controls a page offers.
A server that asks for a sign-in refuses nothing for good (DAT-15): the outbox holds its items without counting an attempt (`classifyFailure` answers `held`), the settings keep their mark, the live uplink and the remote's answers retry, and `isAway` treats a sign-out like a server that cannot be reached wherever a write is queued.
While signed out the outbox, the live-session poll and the event streams rest, and the `signin` event of `authEvents` starts them again.
Each outbox item carries the account that queued it, so a 403 under another account's sign-in leaves it queued for its author.
`useSharedPreferences` keeps the fields a member without the settings permission changed for that device alone (`openwod.preferences.own`) and lays them over the household's settings at every pull.

### A newer release

`apps/server/src/release.ts` asks GitHub for the latest release at the start and once a day (DEP-21), keeps the answer in memory and compares it with the server's own version by its three numbers.
The readiness answer, which every device reads at each refresh anyway, carries `release` while the server is behind (API-06), so no device calls out and there is no further route.
The link is built from the version and never taken from the answer, and the app reads it again with `releaseOf` before it becomes a link.
`App.tsx` decides when the dialog opens (UI-40): on the library or in the settings, signed in, an admin where there is a login, no field with the focus and no other dialog open. It asks when one of the two pages is come to and when the server first names the release, so a release found while somebody types waits for the next visit.
The answers live in `localStorage` under `openwod.release.v1` (`release-notice.ts`): a dismissed version, or a version with the time from which it is told again.
The test server never asks; a browser test completes the readiness answer on its way to the page (`serverFinds` in `tests/e2e/helpers.ts`).

## Athletes

The athletes of a household (LIB-10, LIB-11) are an entity of the household core, in both shapes: `packages/household/src/athletes.ts` holds the record, its schema and its operations.
An athlete is never written as a whole record.
Every change is one small operation (create, rename, set loads, archive and restore, set and clear a level, add and remove a max), and `applyAthleteOp` applies it the same way on the server, in the browser's own library and on screen, returning the same object when nothing changed.
Each operation can be repeated without harm, so two devices never conflict and a retry never doubles anything.
They are not master data, for four reasons: a master-data write needs the library permission, a tab from before the upgrade would drop a field it does not know, a removal does not survive `mergeMasterData`, and levels and maxes need writes per key.

Storage follows the shape.
On the server migration 6 adds the table `athletes`, and in the browser the athletes are one more row of the existing `master` store.
IndexedDB stays at version 3 on purpose: a new version would close the database under a page that was loaded before the upgrade, which then could not store the session it is running (NFR-13).
For the same reason one athlete's sessions are found by walking the session list with a filter and not through a new index, and operations that wait for the server are kept in the `meta` store under a key of their own (`apps/web/src/data/use-athletes.ts`) and not in the outbox, where a page from before the upgrade deletes a kind it does not know as uploaded.

A session says who trained (ENG-17): `SessionRecord.athletes` names lane A and lane B by id and by the name each had at the start.
`use-workout.ts` fixes it exactly as it fixes `startedAt`: taken from the device's lineup at the first save, kept in the checkpoint, restored from it, and reset by Train again.
A session restored without it stays unassigned.
The checkpoint type, the `LiveCheckpoint` wire type and the server's strict checkpoint schema gained the field together, since that schema refuses what it does not know and a field left out would have broken every hand-over.
`Household.putSession` copies fields by name, so it copies the athletes too, tidied and never refused (`sanitiseSessionAthletes`), because a refused upload is lost.
SQLite keeps the lanes as JSON and as two plain columns to filter by.
Assigning athletes to a logged session (`assignSessions`) writes those columns and nothing else: no revision, no correction.

Who trains on a device is that device's own (`apps/web/src/lineup.ts`): two athlete ids in `localStorage`, tagged with the account that stored them, so a tablet several people sign in on starts each of them on lane A.
`LineupControl.tsx` is the control beside Start.
The lanes are labelled through `laneLook`: before Start by the device's lineup, afterwards by the session's own, and by the names of the settings where nobody is picked.

Loads are drawn for the athlete on the lane.
`packages/domain/src/prescription.ts` has `roundLoad`, taken out of `convertLoad`, and `resolveLoad`, which picks the chosen level or the nearest one a load has and turns a percentage into a weight when a one-rep max is known (`percentOfMax`, to the nearest 2.5 kg or 5 lb).
`packages/household/src/athlete-loads.ts` finds an athlete's level and max for a movement through the catalogue as it is now, so a merged or renamed movement needs no rewrite.
One closure, `loadOf(role, prescription)` from `apps/web/src/load-view.ts`, answers how a load reads, and every place that draws one asks it: the stations and block lists through `StageLook`, the game plan, the remote's view and the workout's page.
The level picker is the load itself (`LevelChip.tsx`).

Bests (UI-38) are computed, never stored.
`packages/engine/src/bests.ts` takes the sessions of one workout and one athlete and answers per scored block the best, the last results and the trend.
A result is compared only with results of the same work, told by a signature (`packages/domain/src/signature.ts`): a short hash of what the block compiles to, without names, notes, ids and what follows the block.
It reads the compiled plan and not the tree, because the editor saves the same work in another layout, and a save would otherwise reset a best.
The household signs every session's scored blocks when it stores it, migration 6 signs the sessions already stored inside its own transaction, and the browser signs a session without signatures when it lists it.
`sectionScore` in `packages/engine/src/records.ts` is the one reading of a result, for the logbook, the finish screen, the bests and the CSV.
`Sparkline.tsx` draws the trend and the history of a max in the theme's own tokens.

The CSV (DAT-17) is `packages/household/src/csv.ts`, pure text: every cell quoted, and a cell that starts like a formula written as text.
It is fed by paging through `backend.listSessions`, so one path serves both shapes.

## Two deployment shapes

The same sources build two shapes, chosen by the Vite mode at build time.
The server shape (`vite build`, base `/`, `dist/web`) talks to the household API over HTTP.
The static shape (`vite build --mode static`, base `./`, `dist/static`, `__OPENWOD_STATIC__` set) has no server and keeps the library in the browser.
`apps/web/src/data/backend.ts` declares one `Backend` interface and picks its implementation once at module load: `remote.ts` for the server, `local-backend.ts` for the browser.
The local backend runs the same `Household` core over IndexedDB version 3: version 2 added the stores `workouts`, `master` and `sessions` (indexed by finish time and by workout) beside the five above, and version 3 adds `deletedSessions`, the tombstones of deleted sessions (DAT-14).
Each call is one IndexedDB transaction that loads what the core needs, runs the core synchronously and writes the result, so an import or a restore is all-or-nothing.
It throws the client's own `ApiError`, never a network error, so the outbox and `useLibraryData` work unchanged: a conflict is a conflict, a rejected write is rejected, everything else succeeds at once.
The static shape keeps the newest 2000 sessions and prunes older ones on every write and on restore.
A pre-1.0 device library migrates into the browser's library on the first start with one notice, where the server shape offers it for upload.
The interface says "this browser" where the server shape says "the server", has no connection pill, and labels the library under Settings → General → This browser with the storage used, whether the browser keeps it, the counts, the JSON backup and its restore.
Relative URLs and hash routes let one build run at `https://romanboegli.ch/OpenWOD/`, from a zip in any web root and under `vite preview`: cue clips and the LICENSE link go through `import.meta.env.BASE_URL`, the manifest and icons are relative.

## Screens, routes and theme

The app's screens sit behind hash routes: the library at `#/`, a workout's page at `#/wod/<id>` with the player at `/play` and the editor at `/edit` and `/copy`, a new workout at `#/new`, an imported draft at `#/draft/<id>`, the settings at `#/settings/<section>`, and a logged session's own copy of its workout at `#/history/<id>/play`.
Hash routes need no server rewrites and keep reloads and the back button working.
The quick timer has its page at `#/timer` and its player at `#/timer/play`.
It is a solo workout that `packages/domain/src/quick-timer.ts` builds from the numbers stored under `openwod.quick-timer.v1`, with the reserved id `quick-timer` and one placeholder movement, so the player, the checkpoints and the Logbook take it as any session.
`workoutHref` and `playHref` lead that id to the timer's routes, the household core refuses to store a workout under it, and the player shows such a session as the clock alone and names no movement in its cues.
The library filters pure summaries from `packages/domain/src/library.ts`, computed once per entry.
Colours are CSS custom properties on `:root`. `data-theme` on the root element selects the dark or light set.
Auto follows `prefers-color-scheme` and reacts to live changes.
An inline script in `index.html` applies the stored or system theme before first paint.
The player keeps its dark-first contrast targets in both sets.

## Workout registry

The bundled workouts are hand-written YAML files under `workouts/<collection>/`, one per workout.
A folder with a `collection.yaml` is a bundled collection, so every bundled workout sits in at most one collection.
A workout belongs to one collection at a time, and the card shows it as a chip among its chips.
The user's edits to a bundled collection are stored as a delta (title, description, added and removed ids) so a workout added to that folder in a later release still appears.
A full copy saved by an earlier build is converted on load. `scripts/bundle-workouts.ts` parses every file with the same importer the app uses, checks that ids match file names and are unique and that every movement name resolves in the catalogue, and writes `packages/domain/src/generated/bundled.ts`, which the app, the tests and the server import. `npm run check` fails when the bundle is stale.
The files are the source of truth, so a workout is changed by editing its file, never a TypeScript fixture, and the frozen timing traces under `tests/unit/traces/` keep the eight original timed sessions honest.

## Movements, search and master data

Movements are first-class records (`packages/domain/src/catalogue.ts`): id, display, short and spoken names, aliases, equipment, category, notes, and one optional `family` link to a parent record.
Every variant is its own record (Hang power cleans, Kipping pull-ups).
There is no modifier algebra and no generated naming, because coaches already think in named variants and a flat record can be named, spoken, loaded and merged without rules.
The bundled catalogue (`movements.ts`, about 600 records with about 1000 aliases) seeds the device.
A record added from 1.8.0 on has the slug of its name as its id, the id the app gives a household's own record of that name, so such a record becomes an override of the bundled one instead of standing beside it.
The user's own records, overrides of bundled ones, removals and merge aliases live in master data on the device (`apps/web/src/master-data.ts`) and compose into one `Catalogue` per render.
Names resolve loosely (`movementKey`: case, accents, punctuation and a plural s per word are ignored, and when that finds nothing, the plural of a short word and -ies as well: "Push-Up", "Overhead Carry") and a prescription may carry a `movement` id, which the editor saves.
A merge hides the merged record, bundled or yours, and points its spellings at the record kept; undoing the merge of its name brings it back with those spellings. The movement form edits a record as stored, never with the spellings merged into it.
The id wins when it resolves, the name otherwise, so files stay portable (SHR-02) and editing a record never rewrites a workout (LIB-02).
Summaries take equipment from the records of recognised movements and fall back to keyword inference for the rest.

One ranked search (`packages/domain/src/search.ts`) serves the library and the movement picker: every query token must match some weighted field exactly, as a prefix, inside a word or with a small typo (optimal-string-alignment distance, one edit from four letters, two from eight, and hyphenated words are also indexed joined).
The library ranks by relevance when a query is present and lets the chosen sort break ties.
The editor's picker fills the names and links the record, and highlights names no record knows with an inline Add.
A name typed without picking is matched whatever its case, plural or punctuation, and takes the catalogue's spelling when the field is left (`Catalogue.spelling`), never while it is typed.
The editor has no equipment field: a workout's equipment is derived from the records of its movements (keyword inference for names no record knows) and shown on the live summary, and whatever an opened workout declared beyond that (a wall, a running route, a squat rack) is carried along.
Equipment names are shown in Title Case wherever they appear (`equipmentName` in `packages/domain/src/library.ts`): the summary, the catalogue records, the merges and the ticked equipment settle the case as they are read, so a stored workout keeps its text and nothing is migrated.
An imported workout file can open as an unsaved draft (`#/draft/<id>`) with its movements linked where names match, so unknown ones are fixed before anything is saved.
A pack of several workouts imports from the preview dialog.
Housekeeping (merge, rename, remove, restore the bundled set) is on the settings page, which is split into sections behind `#/settings/<section>`: General, Training View, Equipment, Movements, Authors, Collections and Logbook.
General holds appearance, athletes, and the difficulty calibration: the full-effort and long marks, the three weights and the three thresholds of `rateDifficulty`, with reference workouts re-rated live, stored as a device preference that is passed into every summary.
Training View holds the load unit, sound and voices, and a Look & feel tile with the default view, the parts of the overall progress as four checkboxes, timer ring width, pulse intensity, the two milestone markers and a grid of the phase colours per theme, around a live miniature of the player that can run a preview.
Every colour is chosen with the same compact well (`settings/ColorField.tsx`), which carries the platform's own picker.
The miniature is painted by the player's own wash overlay (the shared `.wash` rules in `App.module.css`, fed the same custom properties), so the pulse looks the same in both, and the milestone and paused colours of the theme in effect override the player's amber, red and paused tokens as inline custom properties, on the player and the miniature only.
In the player's focus view the clock is sized from the room the workout leaves: unseen copies of every distinct station of the plan are measured at the frame's width, their tallest reserves the stations' room, and the clock block takes the rest (UI-27).
The four master-data pages (equipment, movements, authors, collections) share one flow (`apps/web/src/settings/`): a searchable dense list with a New button, Create and Edit in the same modal form, Remove behind a confirmation that names the consequence, and multi-select with a merge bar.
A merge stays listed with Undo until it is committed.
Fields that draw on a repertoire (equipment, today) use `TagPicker`: ranked suggestions while typing, Enter or a comma takes one, and an unknown name is offered as "Add …" so new entries are created in place, with a nudge when the new name is within a typo of a known one.
The suggestion list is fixed to the viewport so it never scrolls the dialog it sits in.

Press feedback is delegated from the document (`apps/web/src/feel.ts`): a ripple of the element's own colour from the pointer position on buttons, links and cards, and a light tilt on library cards and on the block cards of a workout's page for fine pointers.
Both stop under reduced motion.
The background drifts (UI-39): `App.tsx` renders one element behind every page but the player and the remote, a frame fixed to the screen that cuts off its two lights (`.backdrop` in `App.module.css`).
A light is a round gradient in `--accent-soft` that goes round a point of its own by a `rotate` about an origin beside it, so it is moved by a transform alone, which a browser animates without painting or laying out again.
It is painted at half its size and shown at twice that, which keeps its layer small.
The page's still glow is switched off where the lights are (`data-drift`), and the two keep at least as far apart as the wider one reaches, so text on the page is never tinted more than by the middle of one light.
The global rule for reduced motion stops them, and a test build holds them at rest unless the test set `window.__openwodDrift` before the page loaded.
Cards and buttons use a drop shadow on hover rather than a lift.

## Editor

The editor works on a builder model (`packages/domain/src/builder.ts`): sections with a format, whose slots are timed intervals (timed circuit), manual movements with targets and levelled loads (for time, strength), items of a block (AMRAP, you-go-I-go) or an interval's work (EMOM).
Explicit between-slot, between-round and after-section rests, with a trailing rest of an older workout folded into those when it opens.
Optional rounds with the alternate assignment policy.
Tabata-style per-slot repeats.
And a ready gate or automatic continuation.
A section's list holds items, not only movements: in timed circuit, for time and strength it also holds rests of their own length and groups, each with its own rounds, rests and A/B swap and its own list, and a for time or strength movement can be timed.
Movements carry no `kind`, so a stored draft of only movements is still a valid draft.
With these, `workoutToBuilder` opens every workout the compiler accepts (BLD-15), and the plain form stays what a workout of one list with uniform rests opens in.
It returns null only for a document the compiler would reject, which the UI reports rather than approximating.
`builderToWorkout` emits deterministic position-based IDs so the same draft always yields the same tree: `s2-slot-3` is the third item of the second section, and its children inside a group are `s2-slot-3-1` onwards.
The unit tests reopen every bundled workout and 300 generated trees and compare what they do, work by work.
The live summary compiles the draft with the same compiler as the player. `validateDraft` adds author-level messages before structural checks.
Drafts autosave to browser storage (`openwod.drafts.v2`, debounced, read once from `openwod.drafts.v1`), one draft per workout plus one for a new workout, and are removed when saved or discarded.
Saving replaces a saved workout at the revision the edit started from, kept with its draft, so a newer revision saved elsewhere meanwhile is a conflict and never overwritten; or it creates a new saved workout with a free slugged ID that avoids every bundled id and moves on when the server answers that an id is taken (an archived workout).
A bundled workout is edited in place as a saved workout under the same id (DAT-13), or duplicated.

## Deployment and tests

The production root Compose names the stack `openwod`, uses an image reference and a named `/data` volume, and passes `DATABASE_PATH`, `LOG_LEVEL`, `TRUST_PROXY` and, for HTTPS served by the container, `HTTPS_KEY` and `HTTPS_CERT`.
Source-build Compose is a separate local route named `openwod-preview`.
Health reports persistence and the schema version once the database is open.
Images run the unit and schema checks during their build.
Release CI runs browser tests, then tests amd64 and arm64 images on native runners before publishing the combined release manifest.
The same run builds the static site with the voices rendered on the runner, tests it against `vite preview` in three engines, and on a tag publishes it to GitHub Pages and attaches the zip to the GitHub Release.
The static build must stay relative: `scripts/check-production.mjs dist/static` fails on any `href="/` or `src="/` in `index.html`, and the production smoke uses relative URLs alone, so the same spec checks the container, the preview and the live Pages URL (`OPENWOD_PRODUCTION_MODE` selects the shape).
`scripts/rehearse-restore.sh` rehearses backup, volume loss and restore against a throwaway stack.

Browser clock and audio injection exist only in test builds.
The Playwright configuration starts the API with an in-memory database and Vite with a proxy, and a fixture gives every test its own scope.
A third web server runs the `static-test` build on port 5175 for the `static-chromium`, `static-firefox` and `static-webkit` projects, which rerun the player, editor, settings, screens, tabs, library and recovery specs without an API and add the static specs under `tests/e2e/static/`.
Accelerated tests establish semantics, including reload recovery, takeover between tabs, offline finish and upload, and the device migration.
A real-hour reliability and accuracy run and the physical device checks (`docs/device-checklist.md`) remain release work done by hand.
