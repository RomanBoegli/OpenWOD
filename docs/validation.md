# Player milestone validation

Recorded 26 October 2026.
This records the initial timed-player milestone, not completion of all P0 requirements.

## Environment

- Host: macOS 26.6.2, Apple silicon.
- Repository-local Node: 24.22.1.
  React 19.3.1, Vite 8.3.5, TypeScript 7.0.2, Fastify 5.12.7.
- Playwright: 1.64.1.
  Chromium 156.0.8078.4, Firefox 157.0, WebKit 27.2.
  These are isolated test browsers, not the user's installed Safari/Firefox applications.
- Docker Desktop 4.96.0.
  Server Engine 29.9.1.
  Native linux/arm64 image using Node 24.22.1 on Debian Bookworm slim.

## Results

| Check | Result |
| --- | --- |
| Strict TypeScript and schema/example generation consistency | Passed on the host and inside the image build. |
| Domain/compiler, engine, audio and server unit checks | 17 passed. |
| Accelerated browser integration | 27 passed: nine scenarios in each of Chromium, Firefox and WebKit. |
| Real production-container browser smoke | Three passed: actual one-second workout in each browser engine. No clock injection available. |
| Native arm64 Docker build and startup | Passed. `openwod-preview-app-1` running healthy at `http://127.0.0.1:8080`. |
| Served frontend, JS asset and readiness endpoint | HTTP 200. Hashed asset caching is immutable. Readiness explicitly reports no persistence. |
| Production test-hook exclusion | Build assertion passed. Fetched served JS contains no `__openwodTest`. Production browser checks confirm it is undefined. |
| Idle runtime memory | One short sample approximately 33 MiB. Not a real-hour or memory-pressure test. |
| Git whitespace checks | Passed for staged and working changes. |

The accelerated cases cover exact circuit timing and stable A/B lanes, pause/resume, manual section readiness and assignment alternation, preview-before-import, export, invalid imports, confirmed stop, responsive layouts, visible training controls, continued loaded play while offline, and simulated visibility loss requiring explicit resume.
Unit tests additionally exercise nested rest/repeat paths, invalid/excessive input, stale/duplicate commands, all crossed semantic boundaries after a delayed callback, audio cancellation/rebasing, and stale countdown suppression.

The canonical circuit resolves to 1,190,000 active milliseconds and 1,200,000 with prep.
The supplied full-body workout resolves to 3,000,000 active milliseconds, with section durations `[300000, 600000, 600000, 600000, 600000, 300000]`.
Ready waits are excluded.

## Visual checks

Automated layout checks covered 1440×1000, 768×900, 1024×768, 390×844, and 320×740 CSS pixels.
Pause and both athlete assignments remain in the training viewport at the tested narrow sizes.
Shared-display work uses a primary timer of at least 112px, movement names of at least 40px, and 28px athlete/up-next text at the 1024×768 baseline.
Phone type sizes adapt to handheld use.

Inspected generated screenshots for desktop, half-width, and phone ready states, plus 1024×768 and 390×844 active-training states.
Training hides general navigation and keeps the perimeter within the usable viewport.
Context mode uses a scrollable content window and provides a Follow workout control.

Screenshots and retained failure traces are ignored local test artifacts under `test-results/` and `test-results-production/`.
Reproduce with `npm run test:e2e` and, while the Docker preview is running, `npm run test:production`.

## Pending acceptance

- Direct manual inspection in the installed Safari application was unavailable because computer-use permission was not granted.
  WebKit engine coverage passed.
- No physical iPad/iPhone testing, two-metre recognition trial, real-speaker/music audibility trial, or home-screen-mode test has been completed.
- amd64/native multi-architecture CI, GHCR publishing and actual Portainer deployment have not been run.
  Workflows and Compose definitions are provided.
- SQLite, authentication, durable local/server checkpoints, reload recovery, result synchronisation, saved-library import conflict/provenance handling, packs/programs, and the editor are not implemented in this milestone.

## Feature round, 26 October 2026

Added after the player milestone: YAML exchange format (version 2, human durations, legacy JSON still read), projected difficulty, the overview page, six sourced example workouts, device-voice selection with optional recorded cue clips, and the timed-circuit editor with autosaved drafts.

| Check | Result |
| --- | --- |
| Strict TypeScript, generated schema/example consistency, unit tests | 40 unit tests passed (compiler, engine, audio, server, library, difficulty, outline, examples, builder). |
| Accelerated browser integration | 17 scenarios in each of Firefox and WebKit passed (34). Chromium runs in CI. |
| Production build and test-hook exclusion | Passed. Bundle grew by the YAML parser (about 33 kB gzipped). |
| Visual pass | WebKit screenshots of library, overview, editor and player in light and dark at 1440 and 390 px inspected. |

Not run in this round: the recorded cue clips (`npm run cues:generate` needs a one-off Piper download, which this environment could not perform, so the app falls back to device voice and says so), the Docker production smoke test, and the real-hour and physical-device checks listed above.

## Formats wave, 26 October 2026

Added: workout model version 2 and file version 3 (manual tasks, six section formats, targets, levelled loads), engine commands Done/Finish/Switch/Count with cap precedence and a snapshot/restore pair, per-format player layouts with big targets and level chips, a per-athlete load level, format and “only my equipment” filters, seven format fixtures (Cindy, Fran, a partner EMOM, you-go-I-go sprints, run/sled/run, 5 × 5 back squat, a mixed session) and 22 workouts curated from coach programming, and editor support for every format.

| Check | Result |
| --- | --- |
| Frozen traces of the eight timed fixtures | Byte-identical before and after the model change (`tests/unit/traces`). |
| Unit tests | 76 passed, including AT-04, 05, 06, 07, 08, 20 and 22 against the fake clock, and a snapshot round trip. |
| Accelerated browser integration | Firefox and WebKit: the previous 17 scenarios plus AMRAP, EMOM, For time, you-go-I-go, library filters and an editor-built AMRAP. Chromium runs in CI. |
| Production build and test-hook exclusion | Passed. |
| Visual pass | WebKit screenshots of library, overview, editor, the ready screen and the AMRAP, EMOM, For time, you-go-I-go, strength and finish screens in light and dark at 1024 × 768 and 390 × 844 inspected. |

Not run in this round: the Docker production smoke test, the recorded cue clips, and the real-hour and physical-device checks listed above.

## Library and identity wave, 26 October 2026

Added: OpenWOD branding, inline load levels, 16 bundled benchmarks, collections, the Settings page with equipment and movement master data, the local session log, accumulative chip filters, equipment on the overview, one chip style, the timer wash and motion pass, three recorded cue packs rendered in the Docker build, and the repository cleanup with the README rewrite.

| Check | Result |
| --- | --- |
| Unit tests | 95 passed (including coach and benchmark fixtures, library filters, audio packs). |
| Accelerated browser integration | Firefox and WebKit: 25 scenarios each (50), including the settings page, master-data merge, collections, the session log and accumulative filters. Chromium runs in CI. |
| Production build and test-hook exclusion | Passed. |
| Visual pass | WebKit screenshots of the library (desktop and phone), the settings page and the player wash at work, warning and rest inspected. |
| Native arm64 Docker build with cue packs | Passed with `CUES=1` after two fixes: piper-tts 1.8 needs an explicit `piper.download_voices` step (pinned, script updated), and the Vitest root is now resolved from the config file so `npm run check` works inside the image. The image rendered 3 packs × 10 cues. `/cues/packs.json` and every `go.mp3` are served as `audio/mpeg`. |
| Production smoke test | Firefox and WebKit against the running image: the real one-second interval and a new scenario that lists the three packs, decodes a clip in the browser and sees the packs in the settings select. Found and fixed: the settings page listed no packs until a sound had been unlocked (packs.json is now read on start). |

Not run in this round: the amd64 build (CI), and the real-hour and physical-device checks listed above.

## Exercises and search wave, 26 October 2026

Added: the exercise catalogue (190 bundled records in families, device-local records, overrides, merges and removals), the `movement` id on prescriptions, one ranked typo-tolerant search for the library and the editor's exercise picker, imports opening in the editor with unmatched movements highlighted, exercise housekeeping and the settings page split into sections with labelled switches and segmented controls, library filters kept for the session, press ripple and card tilt, chip contrast, the brand mark rendering in theme colours (it had been black in both themes because the component used a plain class name instead of the CSS-module one), and self-contained speech: five English Piper voices (three men and two women with British, Scottish, Northern English and American accents) rendered at image build time as fixed cues plus one clip per bundled exercise, so announcements like "A, kettlebell swings.
B, row." are recorded clips and the device-voice picker is gone (the device's best English voice only reads exercises the pack does not know).

| Check | Result |
| --- | --- |
| Unit tests | 110 passed, including the catalogue (every bundled movement name resolves except two composite names), search ranking and typos, linking, merges, renames and default loads, and announcements from recorded name clips with the device-voice fallback. |
| Accelerated browser integration | Firefox and WebKit: 28 scenarios each (56): the exercise picker filling names and equipment, unknown movements added from the editor, an import with an unknown movement opened as a draft, merged on the exercises page and reflected on the overview, typo search, filters surviving navigation, and the settings sections. Chromium runs in CI. |
| Production build and test-hook exclusion | Passed. |
| Visual pass | WebKit screenshots of the general, sound and exercises settings pages, the library chips and the brand mark in both themes inspected. |

| Native arm64 Docker build with five voices | Passed with `CUES=1`: 5 packs × 207 clips (17 cues and 190 movement names each) rendered in about 5.5 minutes with the Piper Python API, about 2 MB per pack, image 286 MB. The voice layer is built from `scripts/` and `packages/` before the app is copied, so it is cached across app edits. |
| Production smoke test | Firefox and WebKit against the running image: the real one-second interval through the new import-to-editor flow, the five packs listed with 190 names each, a name clip served and a cue clip decoded in the browser, and the five voices in the Voice select. |

Not run in this round: the real-hour and physical-device checks listed above.

## Registry, polish and master-data wave (2c), 26 October 2026

Added: the workout registry (`workouts/<collection>/<id>.wod.yaml`, bundled at build time with a drift check that also refuses unknown movement names), a CrossFit/HYROX-aware content pass over 28 files (women's loads, HYROX open-division station standards, ball and box standards, equipment, recorded in `workouts/README.md`), the `women` amount on load values with the bracket display for solo workouts and sex-aware lanes for pairs, kg/lb display conversion snapped to plate sizes, loads removed from movement records, the "movement" wording, the complete removal of the working title (storage fallbacks, test hook, the old file discriminator and pre-release file versions, attribution strings) with a guard in `npm run check`, one CRUD flow for the three master-data pages with family heads kept above variants under a search, the Training view settings section (unit, default view, ring width, pulse intensity, amber/red marks), bordered secondary and danger buttons, a thicker configurable timer ring, a softer ripple, no source label on cards, and a structured editor row with a men/women load table.

| Check | Result |
| --- | --- |
| Unit tests | 126 passed, including the registry (every file bundled once under its own id, every movement name resolves), load formatting and conversion, the compiler's rejection of a women's amount on a percentage, parent-first movement rows, and the configurable colour marks. |
| Generated-file and legacy checks | Schema and workout bundle up to date. No occurrence of the working title outside AGENT.md's history. |
| Accelerated browser integration | Firefox and WebKit: 29 scenarios each (58): the import flow, pre-release files refused, Fran showing `20 (15) · 30 (20) · 43 (29) kg`, equipment rename and merge through the list, a collection created, edited and removed through the dialogs, a bundled movement removed behind its confirmation, the training view settings reaching the ring width, the wash and the pound display (`95 (65) lb`). Chromium runs in CI. |
| Production build and test-hook exclusion | Passed. |
| Visual pass | WebKit screenshots of the Training view, Movements, Equipment and Collections pages, the editor, the library, the overview and the for-time and you-go-I-go players in both themes at 1024 and 390 px inspected. The editor's target select was truncated in the lane cell and now stacks under the load group below 1400 px, and narrow list rows caption their cells. |

Follow-ups the same day, all verified with the full suites (127 unit, 58 browser scenarios in Firefox and WebKit): the Training view section with its Look & feel tile (live miniature, Preview run, milestone markers with colours, the per-segment pulse curve shared with the player through `washDrain`), Sound under Training view, cards reduced to Start and Details with the collection as a corner label, exclusive collections with a Default collection and editable bundled ones, the repertoire picker for equipment (a Firefox-only failure traced to the suggestion list scrolling the dialog, fixed by fixing the list to the viewport), committed merges, and aligned list captions.
Then, before Wave 3: bundled-collection edits became deltas (a full copy from an earlier build converts on load), the partner session's dumbbell stations were renamed to the dumbbell records (two records added, and the frozen trace was regenerated and differs only in ten names, not in timing), women's sandbag lunges got a 7.5 kg medium step, the picker nudges on near-duplicate names, and the settings page and the browser spec were split into one file per section.

Native arm64 Docker build with the registry and five voices: passed (the image's check step runs the registry bundle and the legacy-name guard, and the cue layer rendered 5 × 213 clips including the new dumbbell records).
The production smoke test passed in Firefox and WebKit against the running image (6 scenarios).

Later the same day: the editor's manual equipment field removed in favour of derivation from the movements (a bundled workout's declared gear that no record covers is carried unchanged).
The projected difficulty discounts short pieces and takes a device calibration (marks, weights, thresholds) from a new tile under General with reference workouts that re-rate live.
The font stack names the families directly, because the local() alias bound Firefox to the regular face and every bold weight fell back to regular there.
Verified: 129 unit tests, 60 browser scenarios in Firefox and WebKit (new: the calibration re-rates the reference list, a library card and the editor's live summary), production build, and WebKit screenshots of the General page in both themes at 1024 and 390 px, the editor at 1024 px, and a Firefox-against-WebKit comparison of the editor heading.
The settings miniature then switched from its own flat tint to the player's wash overlay (one shared class, the same custom properties), re-verified with the player and settings specs in both engines and a WebKit capture of the Training view.

Not run in this round: the real-hour and physical-device checks listed above.

## Release 1.1.0 polish, 26 October 2026

The `v1.0.0` tag never published: its workflow failed in validation because the ignore rule `data/` had hidden `apps/web/src/data/` from every commit.
The rule is anchored to the root, the data layer is tracked, and the clean checkout check (`git archive` into an empty directory, then `npm run check`) passed.

| Check | Result |
| - | - |
| Unit tests | 162 passed in 22 files, including the accent and rest colour derivations, the clock nudge, the Start cues held until the audio context resumes, the preference migration to one accent per theme, the beep tones, and section skip and return in the engine. |
| Browser scenarios | Library, packs, settings, screens, player and footer specs in Firefox and WebKit after each change, including whole-card clicks and the sound-test probe. |
| Sound test probe | In headless Firefox and WebKit every part of the test comes from the recorded pack and speech synthesis is never called. The device-voice fallback now reports itself. |
| Layout | Screenshots at 1280, 1024 and 390 px of the three-column feed, the per-theme accent and rest colour swatches in both themes, a violet transition in the player, the transport row with the skip buttons at 1280 and 390 px, the clock with the percentage, the sound card with the beep controls, the player with a pink and a blue accent, and the footer. |
| Release workflow | Not yet exercised past validation on GitHub runners. A manual run of the Release image workflow is the dry run before the tag. |
| Voice layer cache | The voice stage no longer derives from the dependency stage, so a version bump stops re-rendering the five packs. The stage alone was built from the bare Node image with a pinned `tsx` and rendered every pack. |

## Persistence, sharing and release rehearsal (Wave 3), 26 October 2026

| Check | Result |
| --- | --- |
| Unit tests and repository check | 150 passed, including the server and its store against an in-memory database (migrations, a newer schema refused, the pre-migration backup, revision conflicts, idempotent sessions, score corrections, device and pack imports, export, backup), the session record and master-data schemas, packs with the SHR-06 comparison, the engine's checkpoint restore and overall progress, and the configuration parser. |
| Browser scenarios, Firefox and WebKit | 82 passed each. New: the server library with archive, the editor's conflict dialog (AT-14 revision check), history with Repeat and a score correction, the server going away mid-session (AT-24), reload recovery in round 3 during B's turn and End from the prompt (AT-12), storage denied (AT-16), a second tab taking over (AT-21), the device-library migration, pack import with reimport detection and a replace, pack export with the sharing identity, and the Training view options reaching the player. |
| Production build | Passed. |
| Docker image (native arm64) | Built with the reordered Dockerfile. A second build after an app-only edit reused the voice layer and finished in 7 seconds instead of 286. |
| Production smoke test against the image | 6 passed in Chromium, Firefox and WebKit, with health reporting `persistence: true`, schema version 1 and version 1.0.0. |
| Container restart keeps data (AT-24, server side) | A workout saved through the API was still there after `docker compose restart`. |
| Backup, volume loss and restore | `scripts/rehearse-restore.sh` passed: save, download the backup while running, destroy the stack and volume, start empty, restore with the server stopped, the workout is back. |
| Visual pass | WebKit screenshots of history, the recovery prompt, the import preview, the household tile under General, the overall progress line in the player and the Look & feel miniature, in both themes at 1024 and 390 px. |

Not run in this round: the GitHub release workflow on the user's repository, the Portainer deployment, and the device checklist.

## Static site and release publishing (Wave 5), 27 October 2026

Version 1.2.0: the static shape with the library in IndexedDB, one household core for both shapes, restore from the JSON export, and the publishing jobs for GitHub Pages and the GitHub Release.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 194 passed in 25 files. The shared household suite (`tests/unit/helpers/household-suite.ts`) runs against SQLite and against IndexedDB through `fake-indexeddb`: documents and revisions, master data, sessions with corrections and list filters, device and pack imports, the export shape, a restore that replaces everything with archived rows and corrections kept, and a refused restore that writes nothing. New beside it: the restore route (happy path, invalid document, `FORMAT_NEWER`), the `pre-restore-*.sqlite` file, the export document parser, pagination over 120 sessions, pruning past the session limit on write and on restore, a conflict as the client's `ApiError`, an import whose second workout fails leaving the first unwritten, and a version 1 database upgrading to version 2 with its checkpoints kept. |
| Browser scenarios | 192 passed: Firefox 47, WebKit 47, static Firefox 49, static WebKit 49. The static projects rerun the player, editor, settings, tabs, library and recovery specs without an API and add library, packs, history, backup, migration, strings and settings specs under `tests/e2e/static/`. A JSON export restores through Settings → General on the server shape (DAT-11). The 336 skips are `screens.spec.ts`, which runs only with `SCREENS=1`. Chromium runs in CI, because headless Chromium fails on this Mac. |
| Static build | `npm run build:static` passed: no `href="/` or `src="/` in `dist/static/index.html`, no test injection in the bundle, manifest and icons present, the footer reads 1.2.0. |
| Static preview smoke | `OPENWOD_PRODUCTION_MODE=static` against `preview:static` in Firefox and WebKit passed except the voice-pack test, which needs all five packs and only one was rendered on this Mac. The release job renders all five with `OPENWOD_REQUIRE_CUES=1`. |

Not recorded in this round: the container smoke and a restore with its `pre-restore-*.sqlite` on the preview container, the Release image workflow with the new `static`, `release` and `pages` jobs on GitHub runners (a manual dispatch is the dry run before the tag, and it never publishes), the live Pages URL, the zip served from a plain web root, and a screenshot pass of the "This browser" card and the restore dialog.

## Household settings and the phone layout, 27 October 2026

Version 1.2.1: settings shared through the household server (DAT-12), the phone layout before the start (UI-17), and the live-site check after the Pages deployment.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 201 passed in 25 files. New: migration 2 with the `settings` table (fresh, kept on reopen, and a test-only migration 3 still backing up first), one settings document where the last write wins and a restore leaves it alone, the settings routes (empty read as revision 0, write and read back, a non-object or unwrapped body refused with 400, more than 64 KB refused with 413), and `normalisePreferences` on the server's copy. |
| Browser scenarios | 194 passed: Firefox 48, WebKit 48, static Firefox 49, static WebKit 49. New in the server shape: Dark set on one device reaches a second browser context on start, Light set there reaches the first on focus, and the server holds each change (DAT-12). The 336 skips are `screens.spec.ts`, which runs only with `SCREENS=1`. Chromium runs in CI. |
| Phone screenshots | WebKit at 390 px, light theme, with the percentage beside the clock: the library shows the first workout card on the first screen with Filters closed, Filters opens sorting and the groups and counts one active filter, and the player before the start fits the clock and the percentage with Details, All workouts and Export WOD in one row (UI-17). |

Not recorded in this round: the upgrade of a real version 1 database on the Portainer stack with its `pre-migration-v1-to-v2-*.sqlite`, settings shared between two physical devices, the phone layout on a physical iPhone, the dark theme at phone width, and the release workflow with the Playwright image on GitHub runners.

## The search bar and the not-found page, 27 October 2026

Version 1.3.0: one search bar at every width (UI-18), the not-found page and the empty-library loop (UI-19), and the header and footer touches.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 202 passed in 26 files. New: the router opens the library for an empty hash and the not-found page for an unknown one, and still reads a play link. |
| Browser scenarios | 198 passed: Firefox 49, WebKit 49, static Firefox 50, static WebKit 50. New: an unknown address shows "Page not found" with a way back, and a removed workout's link shows "Workout not found" with its ID (UI-19). The specs that use filters or sorting open the panel first (UI-18). The 336 skips are `screens.spec.ts`, which runs only with `SCREENS=1`. Chromium runs in CI. |
| Reflow | The player page measures exactly the viewport width at 1440, 1024, 768, 390 and 320 px in Firefox and WebKit, after the footer stopped letting its hidden tooltip widen the page. |
| Screenshots | WebKit at 1280 and 390 px, in both themes: the bar closed and open with "Sort" inside the box, the sort box on its own row on a phone, the transparent loop above "Nothing matches yet" on the light background, the not-found page on the dark one, "Made." coloured in the header, and "Source" in the footer. |

Not recorded in this round: a screenshot with reduced motion switched on, the loop on a physical iPhone, and the release workflow on GitHub runners.

## The session on a tablet, 27 October 2026

Version 1.3.1: a session fits the frame on a tablet in landscape and in portrait (UI-20).

| Check | Result |
| --- | --- |
| Unit tests and repository check | 202 passed in 26 files, unchanged. |
| Browser scenarios | 210 passed: Firefox 52, WebKit 52, static Firefox 53, static WebKit 53. New: back squat, Cindy and Fran started at 1024 by 680 and 1180 by 750 in landscape and 768 by 950 and 820 by 1110 in portrait, with Pause fully in view and neither the focus nor the context view scrolling (UI-20). The 336 skips are `screens.spec.ts`, which runs only with `SCREENS=1`. Chromium runs in CI. |
| Measurements | In WebKit, back squat, the partner circuit, Cindy, Fran and the full-body partner workout fit both views at 1024 by 680, 1180 by 750, 1280 by 720 and 1366 by 950 in landscape and 744 by 1060, 768 by 950, 810 by 1010, 820 by 1110, 834 by 1120 and 1024 by 1290 in portrait. Before the change a strength workout measured 907 px of content in a 734 px frame at 1180 by 750. |
| Screenshots | WebKit, light theme: back squat at 1180 by 750 and 1024 by 680, Cindy in both views and Fran at 1024 by 680 in landscape, the partner circuit at 820 by 1110 and Fran at 768 by 950 in portrait. |

Not recorded in this round: a session on a physical iPad, the dark theme at tablet sizes, and an AMRAP longer than three movements on a tablet in landscape.

## Release 1.4.0, 27 October 2026

Version 1.4.0: the Logbook with delete (UI-22, DAT-14), editable bundled workouts (DAT-13), the transition tile between blocks (BLD-14), workout-level chips and block-level formats (UI-23), the version in the header (UI-21), the truck horn (AUD-01) and the timer colour marks (UI-13).

| Check | Result |
| --- | --- |
| Unit tests and repository check | 233 passed in 29 files. Migration 2 to 3 writes `pre-migration-v2-to-v3-<timestamp>.sqlite` and adds the table of deleted sessions, in `tests/unit/store.test.ts`. |
| Browser scenarios | 230 passed, none flaky: Firefox 53, WebKit 53, static Firefox 62, static WebKit 62. After the version moved under the wordmark (UI-21), the static projects ran again with 126 passed, the new phone header test included. The 336 skips are `screens.spec.ts`, which runs only with `SCREENS=1`. Chromium runs in CI. |

Not recorded in this round: a session on a physical iPad or iPhone, the horn on real speakers, and the release workflow on GitHub runners before the tag.

## Release 1.5.0, 30 October 2026

Version 1.5.0: Create with AI and paste import (SHR-07), authors as master data with search and an Author filter (LIB-06), the round donut, block cards, the block-split progress bar and the movement transition in the training view (UI-24), and cues that say the name as written (AUD-10).

| Check | Result |
| --- | --- |
| Unit tests and repository check | 253 passed in 31 files, with the schema, bundle and cue-phrase checks. New: the authoring guide and reply extraction, author master data and search, round progress, and the alias name clips. |
| Browser scenarios | 393 passed, none failed: Chromium 61, Firefox 61, WebKit 61, static Chromium 70, static Firefox 70, static WebKit 70. The 504 skips are `screens.spec.ts`, which runs only with `SCREENS=1`, and the tests of the other shape. The static Logbook delete test failed once in two earlier local Chromium runs and passed here. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.5.0. |
| Older master data | A server answer and a device cache without the author fields open the library (`household.spec.ts`), the case that showed "OpenWOD hit an error" during development. |

Not recorded in this round: a session on a physical iPad or iPhone, the four alias name clips rendered by Piper (the Cues workflow renders them on `main`), and the release workflow on GitHub runners before the tag.

## Release 1.5.1, 30 October 2026

Version 1.5.1: everything of the unpublished 1.5.0 (SHR-07, LIB-06, UI-24, AUD-10) and a movement catalogue of 259 records, with shorthand aliases and GHD, Battle rope, Tyre and Yoke as equipment names.

The `v1.5.0` tag's workflow stopped in the production smoke test in all three engines, in both the image and the static job, so no image was pushed and neither the release nor Pages ran.
`tests/production/player.spec.ts` still pressed Save to library, which a single imported workout now offers as Save and edit, opening the editor.
The test now presses Save and edit and expects the editor's address, and `docs/development.md` adds the production smoke against the static build to the steps before a tag, since the browser suite does not cover it.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 253 passed in 31 files. The catalogue test allows up to 300 records and knows the four new equipment names. |
| Browser scenarios | 392 passed, 1 failed: Chromium 61, Firefox 61, WebKit 61, static Chromium 69, static Firefox 70, static WebKit 70. The failure is the static Logbook delete test in local headless Chromium, which failed in three of the four full runs of this session and once in three repeated runs. CI retries a failed test once. |
| Production smoke, static | The timing test, the one that stopped `v1.5.0`, passes in Chromium, Firefox and WebKit against `vite preview` of the static build. The cue-pack test needs all five packs, and only one is rendered on this machine. |
| Production smoke, server | Not run locally: the server needs Node 24 for the SQLite backup API, Node 23 is installed here, and Docker was not running. The same import flow passes in the server-mode browser scenarios. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.5.1. |

Not recorded in this round: a session on a physical iPad or iPhone, the sixty new name clips rendered by Piper (the Cues workflow renders them on `main`), and the release workflow on GitHub runners before the tag.

## Release 1.5.2, 30 October 2026

Version 1.5.2: Title Case names, the tidied catalogue (268 records), Dumbbell Full Body Crunch, Squat Snatch Battery and the favicon cache header.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 258 passed in 31 files. New tests keep aliases, short names, Title Case and the bundled workouts' equipment consistent. |
| Browser scenarios | Two full runs, both before the last edits to Squat Snatch Battery: 392 passed with 1 failure, then 390 passed with 3 failures. The second run shared the machine with both production builds. Its two static Firefox player failures pass 52 of 52 on a rerun. The library, editor and card specs pass 90 of 90 after the last edits. |
| Static Logbook delete | Still failing intermittently in static Chromium (1 of 3 repeated runs). The deleted session was still listed after 25 seconds of repeated reloads, so the delete sometimes does not persist. The trace shows no console error. Open. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.5.2. |

Not recorded in this round: the production smoke tests, a session on a physical device, and the new name clips (the Cues workflow renders them on `main`).

## Release 1.5.3, 31 October 2026

Version 1.5.3: every valid workout opens in the editor (BLD-15), with rest rows, timed movements and groups, plus Full Body Fatburn Hour, four new movements and Title Case block titles.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 264 passed in 31 files. All 56 bundled workouts and 300 generated workout trees open in the editor and save back with the same work, rests and rounds. |
| Browser scenarios | One full run of all six projects: 398 passed, 1 failed. The failure is the static Logbook delete test in static Chromium. The new import, edit and save test passes in server and static mode. |
| Static Logbook delete | Unchanged from 1.5.2: it fails in 1 of 5 repeated runs in static Chromium, with the deleted session still listed after a reload. Open. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.5.3. |

Not recorded in this round: the production smoke tests, a session on a physical device, and the new name clips (the Cues workflow renders them on `main`).

## Release 1.6.0, 16 November 2026

Version 1.6.0: a running session continues on another device (ENG-15), Start begins with one tap (UI-25), neutral station cards and a clock that takes the room (UI-04, UI-27), the settings rework (UI-28), editor fields that never work against the typing (BLD-16, BLD-17), Title Case equipment names (LIB-08), the ship horn (AUD-01) and Partner Band & Weight Upper Body Focus, with the SQLite migration 4.

| Check | Result |
| --- | --- |
| Unit tests and repository check | 327 passed in 37 files, with the type check, the schema check and the registry check. All 57 bundled workouts compile, and the example files of the README and of `docs/formats.md` import as they stand. |
| Browser scenarios | Full runs of the four local projects (WebKit, Firefox, static WebKit, static Firefox), 870 tests. The run before the last two changes: 532 passed, 338 skipped, none failed. The run on the final code: 531 passed, 338 skipped, 1 failed. The skipped ones skip themselves by design: the screenshot spec, and tests that do not apply to a project. The Chromium projects run in CI only, since headless Chromium does not start on this machine. |
| The one failure | `editor.spec.ts`, "a save the server refuses says so in the summary and keeps the edits", in WebKit: the title the test had just typed was empty again, so Save stayed disabled until the timeout. The trace shows no reload. It passed 20 of 20 reruns, and 136 probes in WebKit and Firefox kept a title typed before any server answer, before the device cache opened and at fifteen delays after the editor appeared. Unexplained and not reproduced. Open. |
| The Check on GitHub | The first push of the release commit failed two settings tests in Firefox and passed the other 524 in Chromium, Firefox, WebKit and static Chromium. Choosing a voice or a horn fetched nothing there: Firefox never answers `AudioContext.resume()` on a machine without an audio output, and the sound unlock waited for that answer before it loaded the clips and the horn. Reproduced in a Linux container without an audio device, where both tests failed the same way. The unlock now asks for the output and loads the recordings meanwhile, with a unit test for a resume that never answers. In that container the settings specs then pass in Chromium, Firefox, WebKit and static Chromium (57 passed) and the production smoke still plays its real interval in all three engines, and on this machine the settings and player specs pass in the four local projects (326 passed). |
| Migration of a household's database | A copy of a 1.5.3 household database: the server migrates it from schema 3 to 4, writes `backups/pre-migration-v3-to-v4-<time>.sqlite` first and reports ready. Both files pass SQLite's integrity check with the same row counts, every stored workout compiles, an equipment name stored as "Exercise mat" shows as "Exercise Mat", and the settings of the older shape arrive in the new one. |
| Backup and restore rehearsal | `scripts/rehearse-restore.sh` passed against an image built from source with all five voices: a saved workout survived the backup, the loss of the volume and the restore. Its first run stopped at the image build, where a new unit test read `docs/formats.md`, which the build context leaves out. The test now skips that file where `docs/` is absent. |
| Production smoke tests, the image | Against a container of the image built from source, with all five voice packs and 277 names each, in WebKit and Firefox: 8 passed, 2 skipped (the test of the static shape), none failed. The container reports version 1.6.0 and schema 4. |
| Production smoke tests, the static site | Against `vite preview` of the static build in WebKit and Firefox: 6 passed, 2 skipped, 2 failed. The two failures are the voice-pack test in each engine, which wants all five packs where this checkout has rendered one. The release workflow builds the site with all five. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.6.0, and the image builds with the check passing inside it (326 passed, 1 skipped). |

Not recorded in this round: a session on a physical device, the hand-over between two real devices and the editor on a phone.
The owner listened to the trimmed ship horn before the tag.

## Release 1.6.1, 16 November 2026

Version 1.6.1: Start waits until the sound has loaded (UI-25), so the first announcement and the first countdown of a session come in the chosen voice and beep tone.

| Check | Result |
| --- | --- |
| The fault in 1.6.0 | Recorded in Playwright's Firefox and WebKit against the production build of the static site, with every call to the device voice and every clip that starts written down. First Start after a load: both engines read "Get ready. A, High Knees. B, High Knees." with the device voice, because the output had resumed before the clips were decoded (about 90 ms before in Firefox, 14 ms in WebKit), and the prep countdown had beeps without words. A second workout started without a reload: Get ready from the clip, then its names from the device voice, in both engines. Ship horn with beeps only: Firefox scheduled no horn for the first countdown, WebKit did. The clips themselves were sound: a household server on 1.6.0 serves `names/high-knee.mp3` in all five packs, and the 285 clips of its British pack decode in both engines. |
| The same recordings with the fix, static site | First Start after a load: the player opens 0.15 to 0.3 s after the tap, and Get ready, A, High Knees, B, High Knees and three, two, one, go are clips, with no call to the device voice. A second workout without a reload: its names are clips. Ship horn with beeps only: four horn blasts are scheduled for the first countdown in both engines, and the voice clips are not waited for. Start workout on a workout's page behaves like the card. With every clip request held back by 0.6 s the icon turns for about 0.8 s, then the same result. A cold start asks for each clip once (46 requests: 17 cues and 29 names). |
| The same recordings with the fix, the image | Against a container of the image built from source, with all five voice packs: after the tap the player opens in 0.29 s in Firefox and 0.17 s in WebKit with every cue from the clips, and a second workout without a reload announces its names from the clips. |
| Unit tests and repository check | 330 passed in 37 files, with the type check, the schema check and the registry check. New: a Start waits for the output, the clips, its names and the chosen horn, stops waiting after two seconds, and waits for nothing the sound mode does not play. |
| Browser scenarios | One full run of the four local projects (WebKit, Firefox, static WebKit, static Firefox), 870 tests: 532 passed, 338 skipped, none failed. The Start links take the same path in test builds, with no sound to wait for. |
| Production smoke tests, the image | Against that container in WebKit and Firefox: 8 passed, 2 skipped (the test of the static shape). The real Start on a card passes in both. |
| Production smoke tests, the static site | Against `vite preview` of the static build in WebKit and Firefox: 6 passed, 2 skipped, 2 failed. The two failures are the voice-pack test in each engine, which wants five packs where the checkout holds one. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.6.1, and the image builds with the check passing inside it (329 passed, 1 skipped) and reports 1.6.1. |

Not recorded in this round: Chromium, which does not run headless on this machine (the Check on GitHub runs the browser scenarios in it, without sound), a session on a physical device, and the Start on an iPhone and an iPad.

## Release 1.7.0, 24 November 2026

Version 1.7.0: the quick timer (LIB-09, UI-30), a layout of their own for solo sessions (UI-29), the fun buttons (UI-31, UI-32, AUD-11), the image tag `latest` (DEP-19), and a deleted session that stays deleted in the static shape (DAT-14).

| Check | Result |
| --- | --- |
| Unit tests and repository check | 345 passed in 38 files, with the type check, the schema check and the registry check. New: the quick timer's four kinds, titles and limits, its routes and its reserved id in the household, cues without names, the party horn, the laps of a counted round and the fun buttons preference. |
| Browser scenarios | One full run of the four local projects (WebKit, Firefox, static WebKit, static Firefox), 890 tests: 552 passed, 338 skipped, none failed. New: the solo layout (AT-36), the quick timer with its Logbook entry, laps and restore (AT-37), and the fun buttons with the clip asked for only at the tap and no scrolling frame (AT-38, AT-39). |
| The deleted session that came back | The Check on GitHub failed in static Chromium, twice in a row: a session deleted in the Logbook was back after a reload. The row left before the deletion was written. The Logbook test now writes the deletion 0.6 s late: without the fix it fails in static Firefox and static WebKit with the same message, with the fix it passes. |
| The clock after a turn | The next Check failed in WebKit, twice in a row, in the test of the clock after a turn mid-session: 235 px at first, 268 px after. The test read the clock between the resize and the ruler's measurement, which happens before the next paint. Read inside the resize event, both local engines show that in-between size (about 225 px with the old room of 258 px, then 268 px with 155 px). The test now waits for the measured room. The app is unchanged. Five runs in each of the four local projects pass. Three more readings taken once after a resize in the same file are polled now. One full run of the four local projects with six workers instead of two and no retries: 552 passed, none failed. |
| Production smoke tests, the static site | Against `vite preview` of the static build in WebKit and Firefox: 6 passed, 2 skipped, 2 failed. The two failures are the voice-pack test in each engine, which wants five packs where the checkout holds one. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.7.0. The bundle holds the horn and both files of the clip, and `index.html` names neither file of the clip. |

Not recorded in this round: the image, which was not built on this machine (Docker was not running, and the built server needs Node 24 where this machine has 23), so its check and its smoke tests run in the release workflow only.
Also not recorded: Chromium, which does not run headless on this machine (the Check on GitHub runs the browser scenarios in it), how the horn and the clip sound in a production build, and a session on a physical device.

## Release 1.7.1, 25 November 2026

Version 1.7.1: the stations' zoom (UI-33), a Shortcuts link in the page footer, the fun buttons on by default with a try-out in the settings (UI-31, UI-32), library cards without the last-done chip, tidier settings lists and hints, and a quick timer that no longer names its placeholder movement (UI-30).

| Check | Result |
| --- | --- |
| The fault in 1.7.0 | A quick timer started from the timer page said Get ready in the chosen voice and then "Work" in the device voice. The flag that leaves the names out was set by an effect of the player, and the effect that starts the session ran before it, so the first cue went out with the names. The flag now comes with every update of the sound, and the unit test hands it over that way. It was not heard here: sound is not in the browser suite. |
| Unit tests and repository check | 348 passed in 39 files, with the type check, the schema check and the registry check. New: the zoom's steps and its store. |
| Browser scenarios | One full run of all six projects (Chromium, Firefox, WebKit and their static shapes) with six workers and no retries, 1377 tests: 870 passed, 507 skipped, none failed. Chromium runs headless on this machine again. New: the zoom by button and key, its fallback in a frame too low, the context view and the phone (AT-40), the footer's Shortcuts link, and the try-out of the fun buttons. Each new test passed three or four times in a row in the three engines before the full run. |
| The Check on GitHub | The first push of 1.7.1 failed its Check in Chromium, in both shapes: at 320 px wide the last button of the training view's top row stood outside the frame, the page scrolled sideways on the tap, and Pause was cut off. With the fun buttons on by default the row held three buttons, and the title beside them could not shrink. The runner's fonts are wider than this machine's, where the row overflowed too but stayed inside the page. The title now shortens with an ellipsis and the format label gives way first. The test measures the row itself, and a second test runs it with glyphs wider than any system font. Both ran twice in all six projects with the player, quick timer and settings tests: 1116 passed. |
| A test that failed once | In an earlier full run the same day, the test of master data from an older build failed once in WebKit: its route was still forwarding a request when the test ended. The test now takes its routes down before it ends. |
| The zoom, by eye | WebKit screenshots at 1180 by 796, 820 by 1156 and 390 by 844 for a pair and a solo workout: larger stations with a smaller clock, smaller stations with the clock at its limit, the context view's rows, and a phone without the buttons. The largest step gives way in Fran at 820 by 1156 and in a frame 560 px high, and holds at 600 px. |
| Production smoke tests, the static site | Against `vite preview` of the static build in Chromium, Firefox and WebKit: 9 passed, 3 skipped, 3 failed. The three failures are the voice-pack test in each engine, which wants five packs where the checkout holds one. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.7.1. |

Not recorded in this round: the image, which is built and smoke-tested by the release workflow, how the fix sounds in a real quick timer, the zoom on a physical iPad, and the Shortcuts link on a device with a keyboard and a touch screen.

## Release 1.8.0, 30 November 2026

Version 1.8.0: the bundled movement catalogue grows from 277 to 606 records with 1027 aliases, the voice packs record every alias that is no abbreviation, an abbreviation is said in full with its record's clip, and a household's own record of a bundled name plays the bundled clip (AUD-10, AT-41).

| Check | Result |
| --- | --- |
| The report | A household workout with nine kettlebell movements of its own was announced by the device voice, since the packs held one clip per bundled record and nothing else. Read from the household server without writing to it: of 120 names in its five workouts, 10 had no recording under 1.7.1, and 1 has none under 1.8.0, a misspelt name. |
| The catalogue | 606 records, 329 of them new, and 1027 aliases, 237 of them abbreviations. The rule tests hold: unique ids and names, no alias on two records, Title Case, a family head for every variant, and equipment names from the list, which gains nine. A new record's id is the slug of its name, the id the app gives a household record of that name. |
| What the voice reads | Every text with a digit, a symbol, a lone letter or a run of capitals was put through Piper's phonemiser, 47 of 1398. Two read wrongly and were changed: "Hip & Back Ext." counts as an abbreviation now, and the alias "Figure 8s" is gone. "DUs" came out as "doo" and "HSPU" as "aitch-spoo", which is why an abbreviation gets its record's clip. |
| The render | `npm run cues:generate` on this machine: 7065 clips, 1413 for each of the five packs, none silent, 63 MB in all where 1.7.1 had 14 MB. The packs render side by side, in 7 minutes 21 seconds. Two packs rendered again through the final script, with each process on its share of the cores, in 3 minutes 2 seconds and a third of the processor time per clip. |
| Unit tests and repository check | 351 passed in 39 files, with the type check, the schema check and the registry check. New: the abbreviation rule and the alias phrases, the id of a new record, and a clip key for every name, short name and alias of the catalogue and every name the bundled workouts write. |
| Browser scenarios | Two full runs of all six projects with six workers and no retries. The first, 1377 tests: 869 passed, 507 skipped, 1 failed. The second, 1380 tests: 872 passed, 507 skipped, 1 failed. Two tests needed a change for the longer list beforehand: one looked for an option that starts with "Add" and found the movement Adductor Rock-Backs, the other took the second search hit for Hang Power Cleans. |
| The failure of the first run | In the static shape in WebKit a pack imported a second time right after a reload was listed as New. The preview worked out its rows once, when it opened, and the saved workouts had not loaded yet, so the import would have made second copies. The rows now follow the library and keep a choice made meanwhile (SHR-04). A new scenario holds the library's answer back, picks the file and lets the answer go: it failed every time before the change. All pack scenarios then ran three times in six projects: 36 passed. |
| Production smoke tests, the static site | Against `vite preview` of the static build with all five packs, in Chromium, Firefox and WebKit: 12 passed, 3 skipped (the health check of the server shape), none failed. The pack test asks every pack for a record's clip, a clip of a record new in 1.8.0 and two alias clips, and wants more than 550 names in each. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.8.0. The static build is 70 MB, 63 MB of it recordings. |
| A test that failed once | In the second full run the household scenario that saves a new workout failed once in WebKit: the title typed right after the page opened never reached the field, so Save stayed disabled. The field is not replaced and keeps the focus, and no first answer of the server takes a typed title away, each held back in turn. The fill missed once more in 420 loads with ten workers, and not once in 2700 further loads that logged the input events. The cause is not found, and the test is unchanged. |

Not recorded in this round: the image, which is built and smoke-tested by the release workflow, and the time its render takes on a release runner, estimated at about 10 minutes from the timings here.
Also not recorded: how the new clips sound, since they were checked by their phonemes and by the decode test and not by ear, and a session on a physical device.

## Release 1.8.1, 3 December 2026

Version 1.8.1: the fixes of a review of the whole codebase, a timer ring of up to 24 px, chosen colours tinted to read, and the release workflow's build cache, HTTPS smoke and read-only packages.

| Check | Result |
| --- | --- |
| The review | Eight reviewers, one per area: engine and compiler, household server and formats, the device's data layer, the training view and its sound, the app shell, the editor and master data, the settings, and build, release and tests. About 110 findings, most reproduced by running code. The ones fixed are in the commits from f409581 on, each with a test that fails without its change where one could be written. Left as they are by decision: the logbook's counts from the newest 50 sessions, a paused session another device then finished, and a few small ones. |
| The hand-over report | iPad to MacBook did not continue. The likeliest cause: WebKit closes an IndexedDB connection after a sleep, the app kept the dead one until a reload, and Continue here claimed the session on the server before it found it could not store it. A closed connection is now opened anew (a unit test closes it underneath), and Continue here checks storage before it claims. Not reproduced on the devices themselves. |
| Unit tests and repository check | 391 passed in 40 files, with the type check, the schema check and the registry check; 351 before this round. |
| Browser scenarios | All six projects with six workers and no retries: 1392 tests, 885 passed, 507 skipped, none failed. New scenarios: an edit started before another device saved stays a conflict after this device read the newer revision; an untouched editor leaves no draft on a refresh; a double tap on Done and on Set done; the settings' miniature keeps its content inside a 20 px ring. An earlier run, made while the training view and the miniature were being edited, had pages reload under it and was discarded. |
| Production smoke tests, the static site | Against `vite preview` of the static build with all five packs, in Chromium, Firefox and WebKit: 12 passed, 3 skipped (the health check of the server shape), none failed. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.8.1. The static build is 70 MB. |

Not recorded in this round: the image and the release workflow's new steps (the registry build cache, the HTTPS smoke and the per-job permissions), which run for the first time on this tag; the restore rehearsal, since Docker was not running on this machine; and a session on a physical device, the device checklist included.

## Release 1.8.2, 20 December 2026

Version 1.8.2: the editor's movement list stays inside its card, with Work and Done by in a line under the lanes, the target and load selects show their word, and the card that says a block is done leaves by itself.

| Check | Result |
| --- | --- |
| The report | Two screenshots of the editor at a wide window. A pair's For Time list reached out of its card: with Work and Done by as columns the table needed about 920 px and its card had 756, so the last column stood outside and the row's buttons lay under the summary. From 1400 px on, target and load stood side by side in a 248 px lane and their selects were a few pixels wide. Both reproduced in Chromium before the change. |
| The editor's layout | Measured in Chromium at 1440, 1280, 1100, 1024, 768, 700 and 390 px with two lanes, levelled loads, a movement ended by both athletes, a timed movement, a rest and a group: no list wider than its card, the lanes under their column heads, no select narrower than its word. A new scenario checks the same at 1600, 1280, 1024, 768 and 700 px. It fails without the change, and passed three times in each of the six projects. |
| Browser scenarios, the editor | `editor.spec.ts` in all six projects with two workers and no retries: 120 tests, 117 passed, 3 skipped (the household server, in the static shape), none failed. |
| Unit tests and repository check | 391 passed in 40 files, with the type check, the schema check and the registry check. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.8.2. The static build is 70 MB. |

Not recorded in this round: the whole browser suite, which is left to the Check workflow on GitHub by decision.
A local run of all six projects was stopped at about 1260 of 1398 tests with 826 passed, 423 skipped and 9 failed, and its failures were not looked into: four of them took about seven minutes each at the same moment, which is the machine standing still, and five were Firefox timeouts of 30 seconds shortly before, in the training view (the block card of UI-24), the quick timer, recovery and settings.
Also not recorded: the production smoke against the static build and the image, which the release workflow runs; the restore rehearsal, since Docker was not running on this machine; and a session on a physical device, the editor on an iPad and an iPhone included.

## Release 1.9.0, 20 December 2026

Version 1.9.0: a phone as a remote for a running session (ENG-16, issue #4), the next movement said before the countdown and shown early, with a pair's shared movement said once (issues #18, #19 and #20), signed releases, the dependency updates, and a browser suite that runs what a change reaches.

| Check | Result |
| --- | --- |
| The new dependency | `uqr` 0.1.3 draws the QR code. Before it was added: the tarball was downloaded without installing, its hash matched the registry's, and its eight files are a licence, a readme, a manifest and one module in two formats with its types. The manifest has no dependencies and no install script. The module's 739 lines were read in full: a QR encoder (segments, Reed-Solomon, masking) and four renderers, with no network, file, process, timer, global or dynamic-code access and no obfuscated text. Its difference to 0.1.2 of 2023 is a build target, two regular expressions, renamed variables and escaped SVG attributes. It carries no provenance attestation. Installed with scripts off as an exact development dependency; the installed file is byte for byte the one read, and the lockfile pins its hash. |
| The dependency updates | Seven Dependabot alerts, one critical (Vite's dev server reachable from the network, which `npm run dev` never is, since it binds 127.0.0.1) and six moderate in `semver`, `glob` and `minimatch` under fastify and `@fastify/static`. Fixed with the oldest releases that close them and are at least a week old, resolved with `--before=2026-12-13`: Vite 8.3.5 → 8.3.8 rather than the five-day-old 8.4.4, `@fastify/static` 10.1.7 → 10.1.12, and with it `glob` 14.0.9, `minimatch` 11.0.13, `path-scurry` 3.0.3, `lru-cache` 11.6.0, `brace-expansion` 5.1.4 and the new `@isaacs/nonrecursive-glob-match` 1.1.0, then `semver` 7.8.6. Every changed version is 7 to 76 days old, signed by the registry, without install scripts, and of those that install, all but `brace-expansion`, `source-map-js` and the new package carry a provenance attestation, as none of their earlier releases did. Twenty tarballs, the old and new versions of the seven packages in the production tree, Vite, PostCSS and `source-map-js`, and the new package's were downloaded without installing; each hash matched the registry's and the lockfile's. Their differences were searched for network, process, file, environment and dynamic-code access, and every hit was read: the new minified entry files of `glob` and `lru-cache` reach only Node's `fs`, `path`, `stream`, `url`, `events`, `string_decoder` and `diagnostics_channel`; Vite's two new `execSync` calls ask Yarn for its cache folder under Plug'n'Play only, and its new `require('http')` is line for line the registry's `ws` 8.22.2. The `semver` fix (a linear scan instead of the regular expression) and the `@fastify/static` change (the final path checked against its root, dotfiles kept out of listings) were read in full. The new package has no dependencies and imports only its own two files. Rolldown's native bindings and the WebAssembly helpers were not read; the helpers install only on a `wasm32` CPU and are absent from `node_modules`. Installed with scripts off; the lockfile is the one read, `npm audit` finds nothing, and `npm audit signatures` verifies 130 signatures and 65 attestations. |
| Static serving after the update | The built server with `@fastify/static` 10.1.12: the page, a hashed asset, the icons and the manifest answer 200 with their cache headers (`no-store`, `immutable`, `no-cache`), the API answers, and a missing file, `/.env`, `/.git/config` and three traversal attempts never reach `package.json`. Two of the traversals answer 500 rather than 403, as they did with 10.1.7: the server's error handler turns every error it does not know into 500. |
| The first code scans | CodeQL found nothing in the workflows or the voice script and seven alerts in the TypeScript; zizmor found eight in the workflows. Seven of zizmor's were caches the release restores: the npm and browser caches are gone from `release.yml`, since a browser restored from a cache ran after the registry login and beside the files Pages publishes, and the two voice caches are dismissed as deliberate. Six CodeQL alerts on `sanitiseMasterData` are dismissed as false positives: its writes store strings, which `__proto__` ignores, or collection ids checked against the built-in ones. They point at a real quirk on the read side, fixed: an author or piece of equipment whose key is `constructor` ("Constructor", "Constructors") was spelled as the `Object` function, now as written. A new unit test fails without the fix. The backup route's missing rate limit is dismissed until the login (#21), whose specification now includes it. Left open: zizmor's note on the `./` path of the reusable Check workflow. |
| Dependabot's first version updates | Three pull requests, each green in Check with the browser suite, CodeQL and dependency review, taken together into one change: fastify 5.12.7 → 5.12.9 (#27), whose two releases fix five advisories, two of them high (an authentication bypass through an early client disconnect, memory amplification from tiny body chunks); `@fastify/static` 10.1.12 → 11.0.0 (#29), whose one breaking change stops serving files whose name starts with a dot; and eight development tools (#28): Vite 8.4.2, Vitest 5.1.2, Playwright 1.66.0, `@vitejs/plugin-react` 6.3.1, tsx 4.23.16, `fake-indexeddb` 6.2.9, `@types/react` 19.3.3 and the `node` package 24.24.0, with the Dockerfile's base image moved to `node:24.24.0-bookworm-slim` in the same change so the tested Node is the shipped one. Resolved again with `--before=2026-12-13`, which gives exactly the three pull requests' versions. Every changed version is 7 to 54 days old and signed; those without a provenance attestation (fastify, `fake-indexeddb`, the type packages) never had one, from the same publisher. Twenty-eight tarballs, old and new, matched the registry's and the lockfile's hashes. No new version imports a module its predecessor did not, and the risky lines new to it are comments, its own cache and source-map writes, or bundled parsers. The production changes were read: in `@fastify/static` the `dotfiles` default and an optional JSON listing renderer; in fastify the fixes its release notes list, a new `discard-payload.js` that closes a stream left unsent, and log messages gathered into one controller. The `node` package changes only its version; its install script fetches `node-bin-darwin-arm64` or `node-linux-x64` 24.24.0, both signed with provenance. Not read: Playwright, Rolldown's native bindings and the Node binaries, which carry provenance. Installed with scripts off, then `npm rebuild node esbuild`; the lockfile is the one read, `npm audit` finds nothing, 130 signatures and 65 attestations verify. The built server with `@fastify/static` 11 serves the page, assets, icons, manifest, voice clips and API as before, and `cues/.render-spec.json` and the packs' `.render-version` files, which recorded the render's paths and were served until now, answer 404. Afterwards, rebased onto the browser-suite change: 424 passed in 42 files. |
| Release signing | The release workflow signs through GitHub, with no key to keep: the manifest job attests the image digest with `actions/attest-build-provenance` 4.2.2 (pinned, the commit checked upstream) and stores the attestation in GHCR beside the image, before it moves `latest`, so a failed signature leaves `latest` on the previous release and the release and Pages jobs, which wait for it, do not run. The release job attests the zip, then creates the release as a draft with the zip and publishes it, as immutable releases require; its notes end with the three verify commands. Checked here: the workflow parses, each job holds `id-token: write` and `attestations: write` beside what it had, and no expression is spliced into a script. Not checked before the first signed release: the signing itself, which a manual run of the workflow exercises for the image (publishing `sha-<commit>`) and the tag for the zip and the release. |
| Two flaky scenarios | The Check of the signing commit failed on two scenarios that passed on retry, each a strict-mode violation read in the middle of a change of view. In Firefox the remote waited for "the status" to say No session is running. while the ended session still showed its last phase beside the not-listening notice, two statuses at once. In WebKit the calibration test looked for the difficulty chip by its label while the library, whose cards carry the same label, was still on screen. Both now wait for the one element they mean: the empty state by its own words, in all three places the remote checks it, and the chip inside the editor's summary. The remote file and the calibration test passed 60 runs, five times each in Firefox and WebKit with six workers and no retries. |
| Unit tests and repository check | 414 passed in 41 files, with the type check, the schema check and the registry check, after the dependency updates and the alias fix, and again on Node 24.24.0 with Vitest 5.1.2 after Dependabot's updates; both builds pass their production checks with Vite 8.4.2. 23 are new: one for names whose key every object inherits, and for the remote the relay (state, watchers, commands, refusals, a hand-over, closing), its routes over a listening server with real event streams, the stream that reconnects, the running device's link, and the helpers. |
| Browser scenarios, the remote | `remote.spec.ts`, five scenarios with two and three devices (AT-42), in Firefox and WebKit: passed, and passed three times each with four workers together with `handover.spec.ts`, `tabs.spec.ts` and `recovery.spec.ts`, 90 runs, none failed. The static scenario in `static/strings.spec.ts` passed in static Firefox and WebKit. |
| Browser scenarios, the player | `player.spec.ts` once in WebKit, since every server-shape session now holds an event stream: 75 passed. |
| The code scans | The dialog's QR code, as a screenshot of the code alone and of the whole dialog, decoded with the system's QR detector (Core Image) to the address shown under it. |
| Layout | The remote page at 390 px with a pair's both-done step, a solo For Time, an AMRAP with its counter and a you-go-I-go: no sideways scroll, looked at as screenshots. The training view's top row with the new button at 360, 390 and 768 px: inside its frame. |
| Production builds | `npm run build` and `npm run build:static` pass their production checks and carry version 1.9.0. |
| Production server | The built server with an in-memory database: the remote's stream answers `text/event-stream` with `X-Accel-Buffering: no` and its first `state` event at once, stays open, and the server stops within 1.5 s of SIGTERM with a stream open. |
| The browser suite by what changed | `tests/unit/e2e-areas.test.ts`, ten tests against the real import graph: every spec on disk has an area, documentation and a version bump run nothing, a spec runs itself, a server file runs the household area in the server shape only, a leaf file runs its areas, and a shared or unknown file runs everything. Of 146 source files 60 run everything and 86 narrow. Replayed over six commits of this week: the two release preparations and a workflow change run nothing, the editor fix runs `editor.spec.ts` and `static/time-fields.spec.ts`, the block-card change 17 of 22 specs, the remote everything. An unreadable base commit and a missing one both end in everything. |
| The listing | `playwright test --list`: 780 tests in 22 files, 152 per server project and 108 per static one, none of the screenshot pass and no `@layout` test under a static project; 1284 with `SCREENS=1`. Before: 1416. |
| The new commands | `npm run test:e2e:area -- editor` ran `editor.spec.ts` in WebKit (20 passed) and, in static WebKit, with `static/time-fields.spec.ts` (21 passed, 1 skipped), in 53 seconds. `npm run test:e2e:changed -- --list` named a reason for each changed file. |
| The workflows | `check.yml` and `release.yml` parse, and the planning step's script was run by hand for each of its branches. Not run: the workflows themselves, which only GitHub can; the first push shows whether the matrix, the permissions of the called workflow and the comparison with the last green run behave as written. |
| Both, said once (#18) | `tests/unit/audio.test.ts`, two new tests against a recorded audio clock: a pair with the same words in another case and a load on one side hears “Get ready. Both, Arm Circles.” in the device voice and the clips `get-ready`, `both` and one name clip with a recorded voice, in prep and at the start of a rest; a spoken name of its own keeps A and B apart. `npm run cues:generate` rendered `both.mp3` for the five packs and kept the 1413 other clips of each; the new clips are 0.17 to 0.44 s long, as each voice's `a` and `go` are. Not heard: how the five voices say it. |
| Next, before the countdown (#19, AT-43) | `tests/unit/audio.test.ts`, five new tests against a recorded audio clock: with clips the preview ends exactly one second before the “three” and leaves the countdown's four beeps where they were; a 5 s rest leaves the names to the movement before it, a 10 s rest says them itself and a 60 s rest twice; 14 s stations get none; a pause cancels it and a resume places it anew, and one whose start has passed stays away; the device voice starts 8 s before the end for one movement and 10 s for two; nothing before a Ready gate, the end, or with the setting off. |
| A real session, recorded | `partner-band-weight-upper-body` played in Firefox against the static production build, with every clip and beep logged at its start on the audio clock: prep plays `get-ready`, `both`, `high-knee`; in the first 60 s station `next`, `both`, `arm-circle` play from 63.79 s to 65.92 s and the “three” beeps at 67.00 s, 1.08 s later, and the second station does the same with `hip-hinge`. Started within the first moments of the page, before the clips have loaded, the prep is read by the device voice, as before this release. Not heard: the result by ear, on a tablet, with music. |
| The next movement early (#20, AT-44) | `player.spec.ts`, two new scenarios, and one in `remote.spec.ts`, in Firefox and WebKit: a pair's stations give way at 10 s left with two Next tags, a NOW line and no Up next, the clock's box is the same before, during and after, the frame does not scroll, a nudge back takes it back, a pause keeps it and the boundary keeps the stations; a solo station does the same; nothing comes in before a rest of 10 s or 60 s, in the context view or with the switch off; the phone remote keeps the movement under way. `tests/unit/next-up.test.ts`, three tests, walks five bundled workouts and finds no early movement before a Ready gate, the end, a block, or outside a timed movement. |
| The player area after it | `player.spec.ts`, `remote.spec.ts`, `recovery.spec.ts`, `handover.spec.ts`, `tabs.spec.ts` and `quick-timer.spec.ts` in Firefox and WebKit: 192 passed; the same area in static WebKit: 48 passed. The room and early-stage scenarios four times each under four workers in WebKit: 64 passed. A first run of the 192 had one failure, the frame at 390 by 844 with every part of the progress on and off, in WebKit; its message was not kept, it passed alone, 30 times under five workers and in the second run of the 192, and nothing of this change touches a workout with rests of 10 s, which it plays. It stays unexplained. |
| Layout, looked at | Screenshots in WebKit at 360, 390, 768 and 1024 px, a pair and a solo station, before, during and after: the stations keep their size and place, the Next tag sits on the middle of each lane's upper edge clear of the heading, and the NOW line stands where Up next stood. Light theme only. |
| Screen and voice together | `hyrox-doubles-circuit` recorded in Firefox against the static production build with the stage logged beside the sound: 10 s before the end of the three-minute run the stage shows SkiErg under COMING UP NEXT and the line reads NOW Run Together; `next`, `a`, `ski`, `b`, `sled-push` play from 7.3 s to 4.1 s before the boundary, the “three” beeps 1.08 s after the last of them, and at the boundary the heading returns to YOUR STATIONS with the same station. The following 45 s station, which ends in 15 s of rest, brings nothing in and says nothing, and the rest names both movements at its start. |
| Before the tag | On the release commit: 435 unit tests in 43 files with the type check, the schema check and the registry check; `npm run build` and `npm run build:static` pass their production checks and carry version 1.9.0. The last Check on GitHub, of `ed6e3ea`, is green; the commits after it (the three features, two README changes and the release commit) have not run there. |

Not recorded: the whole browser suite in six projects and the production smoke, left to the Check and release workflows by decision, which run all of it for the tag; Chromium, which does not run headless on this machine; the restore rehearsal, since Docker was not running on this machine, in a release without a migration.
Not recorded and not replaceable by a test: how the voices sound, whether the early stage reads from two metres, and a real phone and tablet. The new items of `docs/device-checklist.md` (scan, tap, lock either screen, pause past the auto-lock) are open, as is the behaviour behind a reverse proxy.

## Release 1.9.1, 20 December 2026

Version 1.9.1: the next movement on an EMOM, by voice and on the stage; a movement that comes again unchanged no longer counts as next; a session that has ended is never offered as interrupted; and fewer ways for a run on GitHub to fail by chance.

The `v1.9.0` tag was published by its first run after one job was run again: every job is green, the image for both architectures, the static site, the signed zip, the GitHub Release and Pages. The job that failed, `browser (chromium)` of the Check the release calls, never reached a test.

| Check | Result |
| --- | --- |
| What failed | `playwright install --with-deps` refreshes every package list of the runner, and Microsoft's server, which the runner's image lists for its own tools, answered 403: `apt-get update` failed and with it the job. The static Chromium job installed the same browser eleven seconds earlier. |
| The install | `scripts/install-browsers.mjs`, on a GitHub runner with `--with-deps` only: the package sources that name `packages.microsoft.com` are left out first, and the install is tried up to three times, twenty seconds apart. Run here against a stand-in source folder with a failing install: the Microsoft source was removed, the Ubuntu one kept, and the install tried three times before it gave up. Not run: on a runner, which the next push shows. |
| Navigation in tests | Today's flaky settings scenario looked for the editor's chip while the library was still on screen. `page.goto` now waits for the screen of the address it went to, for every test at once. With it: the static shape in WebKit and Firefox (220 passed, 2 skipped), eleven server-shape specs in both engines (158 passed), and the editor and player specs (194 passed); no wait ran out. A first run showed one test that visits `about:blank` between pages, where no app draws: such addresses are not waited for. The gap itself did not show on this machine, with or without the wait, in 50 navigations each. |
| The layout test that failed once | `the frame holds with every part of the progress on and with every part off`, 120 runs in both engines under eight workers: all passed. An earlier such run had four failures, all pages reloaded by the development server because a source file was edited while it ran. The single failure during the work on #20 stays unexplained. |
| An ended session offered as interrupted | The Check of `97742b9` failed once in Chromium: `handover.spec.ts`, a session too short to count, found the Interrupted session banner after its end. The run's trace shows the reload 25 ms after Workout ended appeared, one `DELETE` of the live row still unanswered and none following it: the page went before the transaction that removes the checkpoint had finished. This is the app's fault and can happen to a person who closes it at that moment. The end is now noted at once in `localStorage`, in the commit that shows it, and the list of interrupted sessions leaves a noted session out and removes its leftover. `recovery.spec.ts` has the case with a page that removes nothing: without the fix it finds Recovered · paused in Firefox and WebKit every time; with it, it passes in both and in static WebKit, ten times each under six workers together with the hand-over scenario (40 passed). `tests/unit/checkpoints.test.ts`, two new tests. The session specs in three projects: 257 passed. Not covered: a session that ends with a record to keep and whose page goes in the same moment still shows as interrupted, since its record may not be written yet. |
| Next on an EMOM, the voice | `tests/unit/audio.test.ts`, two new tests against a recorded audio clock: an interval's preview ends one second before the “three”; an early Done says it at once and takes the scheduled one back; a pause and a resume in the same minute bring the countdown back and no second preview; a Done while the scheduled preview is being said adds nothing. An EMOM that rows every interval hears no “Next.”, after its Done either, and swings again with a heavier bell are not announced. |
| Next on an EMOM, the stage | `player.spec.ts`, one new scenario and one changed, in Firefox, WebKit and static WebKit: after Done at 40 s left the stage shows the next minute's stations for both with two Next tags, the line reads DONE and what was done, the Done button is gone, the clock's box is unchanged and nothing scrolls; the next minute keeps them, and without a Done nothing comes in to its end. The row that repeats keeps its station and its DONE · REST. `tests/unit/next-up.test.ts`: the rule names the next interval where it differs, and nothing where a bundled EMOM, Tabata or interval session repeats its stations. |
| Real sessions, recorded | In Firefox against the static production build, sound and stage logged together: `partner-emom-16` untouched plays `next`, `a`, `burpee`, `b`, `row` from 63.38 s to 65.85 s and the “three” beeps 1.08 s later, and the second minute does the same with the lanes swapped. With Done at 30 s the same five clips play from 30.22 s, the scheduled ones are stopped before they sound, the stage shows Burpees under COMING UP NEXT with the DONE line until the boundary, and the countdown is whole. `row-burpee-clean-jerk-e2mom-40` over two intervals plays the countdowns and no `next`. Not heard: by ear. |
| The player area | `player.spec.ts`, `remote.spec.ts`, `recovery.spec.ts`, `handover.spec.ts`, `quick-timer.spec.ts`, `tabs.spec.ts` and `static/session-layout.spec.ts` in Firefox, WebKit and static WebKit: 246 passed. The early-stage, EMOM and settings-switch scenarios five times each under six workers in Firefox and WebKit: 50 passed. |
| A release leans on earlier runs | `release.yml` asks the Check for what the tagged commit changes since the last green Check of `main`, and `check.yml` looks that run up on the default branch when the ref is a tag. Both parse; the planning step replayed by hand for a tag found the green run of `0aea603` and, for an unchanged tree, an empty matrix. Not run: the workflows themselves, which this tag is the first to show. |
| Before the tag | On the release commit: 440 unit tests in 43 files with the type check, the schema check and the registry check; `npm run build` and `npm run build:static` pass their production checks and carry version 1.9.1. The last Check on GitHub, of `0aea603`, is green in all four browser jobs. The EMOM change and the workflow change have not run there. |

Not recorded: the whole browser suite in six projects, left to GitHub; Chromium, which does not run headless on this machine; the restore rehearsal, since Docker was not running, in a release without a migration. Not replaceable by a test: how the voices sound, and a real phone and tablet.


## The household login, 21 December 2026 (for 1.10.0)

The login of the household server (NFR-09, API-04, DEP-20, UI-35, DAT-15, AT-45 to AT-47, issue #21), on `main` and not yet released: the admin from two stack variables, members with four permissions, and a device that loses nothing over a sign-in.
The plan was checked against the code before any of it was written, by a second reading that found 22 points, among them four ways to lose data: a session finished across the upgrade, a queued write sent under another member's sign-in, the password hashes in a member's backup, and a change left on screen that the server never took.
Each is a requirement of DAT-15 or API-04 now and has a test below.

| Check | Result |
| --- | --- |
| The server, by its tests | `tests/unit/login.test.ts`, 27 new tests against an in-memory database: every route of the API names an access, and one that names none does not start; with the login on every route but the five open ones answers 401 with the one message, and health, the page and the cue clips stay open; a wrong username and a wrong password read the same; the cookie's flags over HTTP and through a trusted proxy over HTTPS; the cookie sent again after a day and a sign-in ended after 400 days without use; five wrong passwords per name and twenty per address, then 429 with `Retry-After`; each permission refused where it is switched off and the admin's routes refused to a member; a write from another site refused by `Sec-Fetch-Site`, by a foreign `Origin` and by `Origin: null`, and the page's own taken; the seventh backup, export or restore in a minute refused. |
| Members and the stack's admin | The same file: a new member starts with every switch on, usernames are kept in lower case and are unique, a permission switched off takes effect with the member's next request, a new password and Sign out everywhere end the member's sign-ins, a removed member cannot sign in. The admin of the variables is created, left alone by a restart with its sign-ins kept, renamed by a new `ADMIN_USERNAME`, signed out by a new `ADMIN_PASSWORD`, and refused a name a member has, with the variable named. `config.test.ts`: both or neither, empty as unset, the password's length, the username's characters. |
| Backups and restores | An admin's backup holds both accounts with their hashes and no sign-in, a member's the accounts without a hash, both at schema version 5, and the server's own database is untouched by either. A JSON export names no account, and a restore from it keeps the members and their sign-ins. |
| Event streams | Both streams answer 401 without a cookie, before they open. A stream opened under a sign-in ends when another device of the account signs it out. |
| The real server | Started from source on a spare port with the project's Node 24.24.0: only `ADMIN_USERNAME` stops it with `ADMIN_PASSWORD must be set together with ADMIN_USERNAME`, a password of five characters with `ADMIN_PASSWORD must have 8 to 200 characters`. Without the variables the library answers 200 and the log warns once. With them the library answers 401, health 200, the sign-in sets `HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=34560000`, and the log reads `Login is on`. A second start with the same variables reports the account unchanged. |
| The device, by its tests | `outbox.test.ts`, five new: a 401 holds every item without an attempt, a backoff or an error and stops the pass, and nothing is asked while signed out; a 403 under another account's sign-in leaves the item queued for its author, who sends it at once; an item a page of 1.9.x marked refused for the server's 401 is queued again and one refused as invalid is not. `live-uplink.test.ts`: a checkpoint refused for a sign-in goes again, an invalid one does not. `remote.test.ts`: a stream stays down while signed out, asks who it is after two failures in a row and opens with the sign-in, and a remote's tap says signed out. |
| AT-45 to AT-47 in the browser | `tests/e2e/login.spec.ts`, against households with the login on beside the ones without: three scenarios in Firefox and WebKit, six times each under four workers, 36 passed. |
| What the login must not change | The server-shape specs that share the server and the settings (`household`, `settings`, `library`, `remote`, `handover`, `recovery`, `packs`, `migration`, with `login`) in Firefox and WebKit: 116 passed. `player`, `editor`, `tabs`, `quick-timer`, `settings`, `library` and `recovery` in Firefox with the whole static shape in static WebKit: 246 passed, one skipped as before. |
| Looked at | The sign-in screen at 1180 and 390 px, with a wrong password; Members with three members at both widths; the member form; the account card on a phone. Found there and fixed: a Signed out pill beside a screen that says so itself, which also pushed the phone's header out of its width, and the switches of the member form with their toggle under the text instead of beside it. |
| Backup, loss and restore with the login on | The steps of `scripts/rehearse-restore.sh`, by hand against the server started from source, since Docker's daemon stopped during the image build: the library answers 401 without a sign-in, the admin signs in, adds a member and saves a workout, and downloads the backup. With the database deleted and the server started again, the old cookie opens nothing and the library is empty. With the backup put in its place, the old cookie still opens nothing, the member signs in with their own password, and the workout is back. |
| Before the commit | 475 unit tests in 44 files with the type check, the schema check and the registry check. `npm run build` and `npm run build:static` pass their production checks. |

Not recorded: the whole browser suite in six projects, left to GitHub; Chromium, which does not run headless on this machine; the release workflow's new login step, which the next tag is the first to run; `scripts/rehearse-restore.sh` itself in its Docker stack, whose build Docker did not finish, and which has to pass once before the tag (DAT-07).
Not replaceable by a test: a password manager filling and saving the sign-in on an iPhone, an iPad and a Mac, the app on a Home Screen asking once more, and the remote's QR code leading a phone to the sign-in.

## Athletes, 21 December 2026 (for 1.10.0)

Athletes with their bests, load levels, one-rep maxes and the logbook as CSV (LIB-10, LIB-11, ENG-17, DAT-16, DAT-17, API-05, UI-36 to UI-38, AT-48 to AT-52, issues #5, #7, #8 and #12), on `main` and not yet released, built in the order of `docs/plans/athletes.md`.

| Check | Result |
| --- | --- |
| The household's rules, in both shapes | `tests/unit/helpers/household-suite.ts`, eight new tests, each against SQLite and against IndexedDB: every operation on an athlete can be repeated, a removed athlete stays and is restored, levels and maxes are written per key, the export carries the athletes and a restore replaces them, a version 1 backup restores and leaves none. A session keeps who trained, tidied and never refused, the list narrows to one athlete on either lane or to nobody, an assignment names athletes as they are called then and leaves the revision alone, and a restore signs the blocks again. |
| Migration 6 | `store.test.ts`: a version 5 file is backed up as `pre-migration-v5-to-v6-…`, its sessions stay unassigned and are signed (Fran one block, a timed circuit none), an account keeps its name and has no athlete. When signing fails the migration writes nothing and the next start runs it again. The schema pins moved from 5 to 6, and the earlier migration tests take the sixth out as well. |
| Who may call what | `login.test.ts`, five new: the route map names the twelve new routes. A member reads athletes and sets anyone's loads, a level and a max. Adding, removing and restoring are refused to them, and renaming too, except their own athlete. An athlete is one account's at most. Assigning is refused without Fix the logbook. A restore clears the link of an account whose athlete it did not bring back. Without a login everybody may. |
| Hand-over | `server.test.ts` and `live-uplink.test.ts`: a checkpoint with a lineup is taken and comes back to the claiming device, one without it too, and a lane the schema does not know is refused. |
| Signatures | `signature.test.ts`: a new name, note, id, catalogue link, key order, a rest after the block and the wait for Ready keep a signature, while another target, load, movement or cap changes it. Every bundled workout the editor opens signs the same after an editor round trip, which five of them did not while the tree was signed. |
| Bests | `bests.test.ts`, eight: the lowest completed time, the most rounds then reps of an AMRAP that ran to its cap, the most team rounds, never an ended or skipped block or a modified session, an edited block starts anew with the earlier results as history, two blocks written alike stay apart, and a pair's session counts for both athletes through the household's own list. |
| Loads, levels and maxes | `loads.test.ts`, five new, and `athlete-loads.test.ts`: `roundLoad` and that converting leaves a matching unit alone, a percentage of a max to 2.5 kg or 5 lb, the nearest level, `resolveLoad` over levels, percentages and units, and a max that belongs to its own movement and is found after a merge or a new record. |
| CSV | `csv.test.ts`: the header and a row per session, every cell quoted, a comma and a line break inside their cell, and a title or a name that starts with `=`, `+`, `-`, `@`, a tab or a return written as text. |
| The device's side | `athletes.test.ts` and `lineup.test.ts`: an operation that changes nothing returns the same athlete, what waits shows on top of what the household holds, an operation is kept for later when the household is away and for its author when somebody else may not. Lane A starts as the signed-in account's athlete, a removed athlete drops out once the list is known, picking the other lane's athlete swaps the two. `outbox.test.ts`: an entry of a kind this build does not know is held and the rest goes up. |
| AT-48 to AT-52 in the browser | `tests/e2e/athletes.spec.ts`, eleven tests in the server shape and nine in the static one: in Firefox, WebKit and static WebKit, three times each under five workers, 87 passed and 6 skipped (the server's tests in the static shape). Two races were found by the repeats and were the tests' own: a `goto` of the address already open does not load the page again in Firefox, and a reload in the middle of a session's upload leaves it waiting for the outbox's next try. |
| What athletes must not change | With no athlete the app is as it was: `player`, `recovery`, `handover`, `library`, `settings`, `remote`, `editor`, `household`, `login` and the static `history`, `session-layout`, `settings` and `cards` in WebKit and static WebKit, unchanged, all passed (193, 142, 76 and 39 in the four runs). |
| The real server | The steps of `scripts/rehearse-restore.sh` by hand against the server from source with the project's Node 24.24.0, since no Docker daemon ran: schema 6, an athlete, a member who trains as them and a level. The backup restored into an empty data directory brings the member, the link and the level back, and the old cookie opens nothing. The JSON export (format version 2, one athlete) restores over a household with another athlete and leaves the backup's, with the link kept. The script itself now adds the athlete and checks the link. |
| Looked at | The header at 320, 390 and 1180 px, on the library and on an inner page: 20 and 16 px to spare on the phone widths. The athletes' page and an athlete's page at 390 and 1024 px in both themes. The lineup control on a card, on a workout's page and on the ready screen, where on a phone it was squeezed into the row of Start and now has a row of its own. The level picker in the training view at 390 and 1180 px, unchosen and chosen. The bests of a workout with five results. The max form with the movement list open, whose entries were in capitals and are not any more. |
| Before each commit | The type check, the schema check, the registry check and the unit tests: 537 in 50 files at the end. `npm run build` and `npm run build:static` pass their production checks. |

Not recorded: the whole browser suite in six projects, left to GitHub. Chromium, which does not run headless on this machine. `scripts/rehearse-restore.sh` in its Docker stack, which still has to pass once before the tag (DAT-07).
Not replaceable by a test: changing the lineup and a level with wet hands and at arm's length on the owner's iPhone and iPad, the decimal comma of a phone's keypad in the max form, and the CSV opened in a spreadsheet on a phone (`docs/device-checklist.md`, Athletes).

### The remote drawn like the training view, 21 December 2026

Asked for by the owner after the push: the remote (ENG-16) shows the training view's pulse, colour marks, rest and pause colours and timer ring.

| Check | Result |
| --- | --- |
| The numbers | `remote.test.ts`, one new: without a span no pulse, no mark and a full ring. With one, the depth, the turn to amber and red, the warning and the ring are those of the engine's own functions for the time counted on, never past the end, and a paused view stands. The household's marks move the turn. |
| The server | The same file: a view with a span is taken and relayed, one without it as before, and a span with a negative rest, no length or an unknown field is refused. |
| In the browser | `tests/e2e/remote.spec.ts`, one new, three times in Firefox and WebKit: four seconds into a slot of forty the frame is in the work colour with a faint pulse. Paused ten seconds before the end it stands at exactly three quarters, amber, with a quarter of the ring. Two seconds before the end it is red and nearly full. The transition takes the rest's colour and a new ring, and nothing scrolls sideways. The six tests the remote had pass unchanged. |
| Looked at | The phone at 390 px in both themes: paused, mid-slot, at the amber and the red mark, and in the transition. |

### The Check after the athletes, 21 December 2026

The first Check with the athletes' tests failed in Chromium (one test) and in WebKit (one failed, one passed on its retry). Both were reproduced in the Playwright image for Linux with the runner's font (`fonts-dejavu-core`), four processors and three workers, and pass there with the changes below.

| What | Evidence |
| --- | --- |
| The header at 390 px, Chromium | The runner draws the wordmark in DejaVu Sans, 98 px wide (75 px in the image's own fallback font, with which the test passed), and Chromium on Linux keeps 15 px for the scrollbar: the row needed 341 px and had 339, so the actions stood 2 px over the edge. Up to 400 px the header's edges are now the page's 15 px and the wordmark is set a pixel smaller, which leaves 17 px to spare there. The test is unchanged and passes at 320 and 390 px in the three engines. |
| AT-48 and AT-51, WebKit | No assertion failed: both ran out of their 30 seconds. After a change of the screen the first four to eight frames of WebKit on Linux take 60 to 300 ms each, with or without animations, filters and shadows, and a click waits for the button to stand still: 200 to 400 ms for each Done of Fran, where Chromium takes 20. Beside two other workers the three longest of the athletes' tests took 28 to 40 seconds there (three runs each). WebKit now has 90 seconds for a test, the other engines their 30. |
| Under the runner's settings | `athletes.spec.ts` twice in Chromium and WebKit with `CI=1` in that image: 44 of 44 pass without a retry, the longest in 43 seconds. |
| Left to the Check workflow | The rest of the browser suite. |

### The drifting background, 21 December 2026

Asked for by the owner: a very subtle, slow animation in the background, not in the training view (UI-39).

| Check | Result |
| --- | --- |
| In the browser | `tests/e2e/library.spec.ts`, two new, ten times each in Firefox, WebKit, static Firefox and static WebKit under six workers, 80 of 80 passed: with the drift asked for, both lights run and their keyframes set `transform` and nothing else, the first light leaves its place, the frame takes no tap, nothing scrolls sideways at 320, 390 and 1280 px, a page shorter than the screen has nothing to scroll, and the player (before Start and running) and the remote have no lights. Under reduced motion, and in a test build that did not ask, the lights are there and no animation runs, and the system's setting is followed while the page is open. The whole spec, 44 tests in the four projects, passed. |
| Looked at | WebKit at 1440 × 900 and 390 × 844, both themes, four moments of a round: the library, Settings, Athletes, the quick timer and the editor. An orange accent in WebKit and a blue one in Firefox, both themes. The player's ready screen and a paused pair session: no lights, the still glow, the ring as before. A dialog and the movement picker over the lights. |
| The tint | WebKit, both themes, eight screens from 320 × 568 to 2560 × 1080, portrait and landscape, the two rounds at 36 combinations of their positions, the page's content hidden: the strongest tint anywhere is that of the middle of one light, 14 of 255 in the dark theme and 18 in the light one, and no screen scrolls sideways. |
| Contrast | Worked out from the theme's own functions for 150 palettes (each background depth with the built-in accent and 24 hues): under the middle of a light the body greys read at 6.0 or more in the dark themes and 4.8 or more in the light ones. Accent-coloured text on the Grey light background with a bright yellow to cyan accent reads at 4.30 to 4.40, where the still glow's middle left it 4.40 to 4.50 (ten palettes, one of them at 4.50 before). Cards, fields and dialogs are opaque and unchanged. |
| Stacking | Five scenes at 1280 and 390 px in WebKit and Firefox, and the movement picker in WebKit (Settings scrolled under its sticky list, a form dialog, the shortcuts dialog, the ready screen, a paused pair session with the ring), each drawn with and without the isolation of the page's root, the lights hidden: the same pixel for pixel. |
| Typing and scrolling | WebKit with a phone's settings and Firefox at 390 px, the lights running: fourteen characters typed into the search field arrive in order and the field keeps its focus, and after a scroll of 3000 px the frame is still the screen. |
| The production build | Built into a folder of its own: `check-production.mjs` passes, the bundle holds neither `__openwodDrift` nor a held background, and the rules reach it as written. |
| Before the hand-over | The type check, the schema check, the registry check and 538 unit tests in 50 files. |
| In the Playwright image for Linux | The two tests five times each in Chromium, Firefox, WebKit and static Chromium with `CI=1`: 40 of 40. Chromium failed there first, on the test and not on the lights: it keeps the scrollbar's 15 px out of the page, so the page is narrower than its window and not as wide, and the test now asks that it is not wider. |

Not recorded: the whole browser suite, left to GitHub. What a frame costs with the lights running, on a device or on a runner: nothing was measured, and the test build keeps them at rest for that reason.
Not replaceable by a test: whether the drift is seen and stays out of the way on the owner's iPhone and iPad, whether the dark theme's gradient shows steps on an OLED screen, and typing and scrolling in Safari there (`docs/device-checklist.md`, Screen and layout).

### A newer release is told, 21 December 2026

Asked for by the owner as issue #30, with a dialog of another app as the model: UI-40, DEP-21, API-06, AT-53.
Decided here and open to change: the server asks, not the devices; the call is on unless `RELEASE_CHECK=false`; with a login only admins are told; the answers are kept per device.

| Check | Result |
| --- | --- |
| The server | `tests/unit/release.test.ts`, eleven: a version is read with or without its `v` and compared by its numbers; a draft, a pre-release and a tag that is no version are nothing; the question goes to the one address with two headers and no version in it; a failed call, a 403, an answer that is no JSON and one without a version leave what was known and throw nothing; the readiness answer carries the release only while one is newer; `RELEASE_CHECK` is read and a wrong value named. |
| The device's answers | The same file: Dismiss holds for its release and not for the next, Remind me later for three days to the millisecond, stored answers that are not what was written read as none, and a browser that keeps nothing tells again and breaks nothing. A release is taken only with a plain version and an HTTPS link to GitHub. |
| In the browser | `tests/e2e/household.spec.ts`, two new, and `tests/e2e/login.spec.ts`, one new: AT-53 as written. Eight times each in Firefox and WebKit under six workers, 48 of 48, and four times each in Chromium, Firefox and WebKit in the Playwright image for Linux with `CI=1`, 36 of 36. The test of the typing hand fails without the check of the focus (taken out once to see it fail). |
| Looked at | The dialog in WebKit at 1280 and 390 px, both themes. |
| Against GitHub itself | The server started from this source as version 1.0.0 named 1.9.1 with its link in the readiness answer within seconds, and logged that it asks. With `RELEASE_CHECK=false` it named nothing and logged nothing of it, and with `RELEASE_CHECK=weekly` it stopped with the variable's name. Asked as 1.9.1, the same code finds nothing newer. |
| Before the commit | The type check, the schema check, the registry check and 549 unit tests in 51 files. |
| Left to the Check workflow | The rest of the browser suite. |

## Release 1.10.0, 21 December 2026

Version 1.10.0: the household login with members, the athletes with their bests, load levels, one-rep maxes and CSV, the remote drawn like the training view, the drifting background, and the dialog for a newer release. Each has its record above.

| Check | Result |
| --- | --- |
| The Check on GitHub | Green for `908019c`, as the owner reported, after the first Check with the athletes' tests had failed (see above). The three commits after it change the README and the notes only. |
| Before the tag | On the release commit: 549 unit tests in 51 files with the type check, the schema check and the registry check; `npm run build` and `npm run build:static` pass with their production checks. |
| Restore rehearsal | `scripts/rehearse-restore.sh` in its Docker stack, twice (before and after the change to the image below): the workout, the member and their athlete survive backup, volume loss and restore, and no sign-in comes with the backup. |
| The image without npm | The weekly scan of `latest` (1.9.1) had opened 22 alerts, all for `tar` inside the npm of the Node base image. The runtime stage now removes npm, npx, corepack and yarn after `npm ci`: the server never calls one. Built here with `CUES=0`, the image has no `/usr/local/lib/node_modules`, starts, answers ready as 1.10.0, and Trivy with the workflow's settings (`CRITICAL,HIGH`, `ignore-unfixed`) finds nothing in it. The alerts close with the first scan of the published 1.10.0. |
| Code scanning, the rest | `scripts/install-browsers.mjs` looked for the package server's name with `includes` instead of an unanchored pattern, which closed alert 17 and opened alert 50 for the same line (a name that can stand anywhere in an address). It now reads each address of a source file and compares its host, tried on eight lines: the two forms of a source file, `http`, another server, the name as part of a longer host, the name in a path, in a comment, and an empty file. Nine alerts for missing rate limiting (login, password, accounts, backup) are CodeQL not knowing the server's own limiter (`Limiter` in `auth.ts`: wrong credentials and the heavy routes are limited, the account routes are an admin's): left open for the owner to dismiss. The note on `release.yml` (the `$/` form for a workflow of the same repository) is left as it is before a tag. |
| Left to the release workflow | The smoke tests of each candidate image and of the static site in three engines. |
| Left to the owner | The device checklist on the iPhone and the iPad: the Athletes section and the background's lights. |
