# Developing OpenWOD

```sh
npm ci
npm run dev:full
```

Open http://127.0.0.1:5173.
`dev:full` runs the API on port 8787 against `.data/app.sqlite` beside the Vite dev server, which proxies `/api` to it.
`npm run dev` alone serves the web app without a server, and the app then works from its device cache and says the server is unreachable.
`npm run dev:static` serves the static shape instead: no API at all, and the library lives in the browser's IndexedDB.
Dependencies, a pinned Node 24 runtime, the npm cache and the test browsers all live inside the repository (`node_modules/`, `.cache/`).
Nothing is installed globally.

## Layout

| Path | Purpose |
| --- | --- |
| `apps/web/` | React app: library, overview, editor, player, logbook, settings (one file per section under `src/settings/`), the household data layer under `src/data/` (API client, IndexedDB, outbox, checkpoints, session lock, the hand-over between devices), theme, audio, wake lock. |
| `apps/server/` | Fastify: the household API over SQLite (`db.ts` migrations, `store.ts`, `routes.ts`), configuration, health, and the built app. |
| `packages/domain/` | TypeBox schema (the single source for types, validators and published JSON Schemas), YAML exchange, compiler, outline, difficulty, library summaries and filters, editor builder model, load formatting, the generated workout bundle. |
| `packages/engine/` | Pure session state machine with an injected clock, the session record with the one reading of a score (`records.ts`), and the bests computed from logged sessions (`bests.ts`). |
| `packages/household/` | The household's rules as `class Household` over the synchronous `HouseholdTables` port, implemented by the server's SQLite store and the browser's `local-backend.ts`, plus the `openwod.export` document with its validation for restore, the athletes with their operations (`athletes.ts`, `athlete-loads.ts`) and the logbook as CSV (`csv.ts`). |
| `workouts/` | The workout registry: one hand-written `.wod.yaml` per workout, in a folder per bundled collection (`collection.yaml` names it). `npm run workouts:bundle` regenerates `packages/domain/src/generated/bundled.ts`, and `npm run check` fails when it is stale, a file is invalid, or a movement name is not in the catalogue. See [workouts/README.md](../workouts/README.md). |
| `schemas/` | Generated JSON Schemas. `npm run schemas:generate` after editing the schema. |
| `tests/` | Unit tests (Vitest, including the server and store against an in-memory database), browser tests (Playwright: one spec per area sharing `e2e/helpers.ts` and the scope fixture in `e2e/fixtures.ts`, plus the screenshot pass) and the production smoke test. Configs live beside them. |
| `deploy/` | The source-build Compose file. The root `compose.yaml` and `Dockerfile` are the production route. |
| `docs/` | Architecture decisions, validation records, this guide, deployment and the file format. |
| `assets/brand/` | Logo sources. |

## Checks

```sh
npm run check          # TypeScript, schema and workout-bundle consistency, unit tests
npm run build          # production bundle plus the test-hook exclusion check
npm run browsers:install
npm run test:e2e       # the whole browser suite: both shapes in Chromium, Firefox and WebKit
npm run test:e2e:changed          # the browser tests the uncommitted changes reach, in WebKit
npm run test:e2e:area -- editor   # whole areas: player, editor, library, settings, household
npm run build:static   # the static site into dist/static, with the relative-path check
npm run preview:static # serves dist/static on http://127.0.0.1:4173
npm run test:e2e:static # the static projects alone
```

Browser tests drive the player through an injected clock (`window.__openwodTest`) that exists only in test builds, so a 20-minute workout runs in seconds.
A test build holds the drifting background (UI-39) at rest: a click waits for the page's frames, and a runner that draws without a graphics card would draw the lights in every one of them. What that would cost was not measured.
A test that is about the drift sets `window.__openwodDrift` before the page loads (`tests/e2e/library.spec.ts`), and from there on the page does what a production build does.
The Playwright configuration starts the API with `DATABASE_PATH=:memory:` and test scopes enabled, and every test sends its own `X-OpenWOD-Scope` header, so parallel workers never share data and a reload within a test keeps its own.
The `api` fixture talks to the same scope for seeding and assertions.
A spec that needs the login says `test.use({ login: true })`: its scope is then named `login-…`, which the test server starts with the login on and one admin (`ADMIN` in `tests/e2e/fixtures.ts`), beside the scopes without a login that every other spec uses.
The `api` fixture signs in as that admin before its first call, and `api.as(username, password)` is the same household as somebody else.
Every `page.goto` of a test waits until the app has drawn the screen of the address it went to (`waitsForItsScreen` in `tests/e2e/fixtures.ts`, against a mark the test build writes): a change of the address alone is finished for the browser before the screen has changed, and an assertion right after it could be answered by the screen that is leaving. A page a test opens in a context of its own is wrapped with the same function.
Do not edit a source file while a browser run is under way: the development server reloads the pages of the tests in it.
The static projects (`static-chromium`, `static-firefox`, `static-webkit`) run against a `static-test` dev server on port 5175 with no API behind it.
They rerun the player, editor, settings, tabs, library, recovery, quick-timer and athletes specs, without the tests tagged `@layout` (pure geometry, which the server shape measures in three engines and `static/session-layout.spec.ts` in the static one), and add `tests/e2e/static/` (library, cards, packs, history, backup, migration, strings, settings, session layout, time fields), and `serverOnly()` from `e2e/fixtures.ts` skips a test that needs the API.
`tests/unit/local-backend.test.ts` runs the shared household suite against IndexedDB through `fake-indexeddb`.
The production smoke takes `OPENWOD_PRODUCTION_MODE=static` for the static site, for example `OPENWOD_PRODUCTION_URL=http://127.0.0.1:4173/ OPENWOD_PRODUCTION_MODE=static npm run test:production` against `preview:static`.
WebKit stands in for Safari's engine. A test has 30 seconds in Chromium and Firefox and 90 in WebKit, which on Linux takes a few hundred milliseconds to draw a changed screen, so a long test runs two to three times as long there (`WEBKIT` in `tests/playwright.config.ts`). `SCREENS=1 npx playwright test --project=webkit tests/e2e/screens.spec.ts` captures a screenshot set of every screen in both themes for visual review; without `SCREENS=1` that spec is no part of a run or of its listing.

### Running what a change reaches

The suite is 175 tests in the server shape and 122 in the static one, per engine, and few changes can break all of them.
`scripts/e2e-areas.ts` sorts the specs into five areas (player, editor, library, settings, household) and `select` turns a list of changed files into the specs to run:

- Documentation, release notes, the version number alone, unit tests, the production smoke, packaging files and the other workflows: nothing.
- A spec: itself.
- `apps/server/**`: the household area, in the server shape only.
- A source file: the areas whose screens import it, read from esbuild's import graph (`scripts/e2e-graph.ts`), so no list of files is kept by hand. A file of the device's data layer brings the household area along.
- A file every screen imports, the app shell, a test helper, the Playwright configuration, a dependency, the Check workflow, and any file the graph does not know: everything.

Doubt runs everything, and so does anything that goes wrong while choosing.
`npm run test:e2e:changed` applies this to the uncommitted and untracked files (`--since=origin/main` for everything not pushed), prints one line per file with its reason, and runs WebKit in both shapes; `--engines=all` adds Firefox, and further arguments go to Playwright (`--list` shows the tests without running them).
`tests/unit/e2e-areas.test.ts` holds the rules against the real graph and fails when a spec on disk belongs to no area.

The **Check** workflow uses the same selection (`scripts/e2e.ts plan`).
Its `check` job runs the type check, the unit tests and both builds; beside it, `plan` chooses the browser tests and one `browser` job per project runs them, the three engines in the server shape and Chromium in the static one, side by side.
A push or a pull request is compared with the last green Check of its branch, so what a failed run left untested stays in the next one's list, and a commit that changes nothing a browser loads starts no browser job.
A push or a pull request that changes nothing but words (Markdown anywhere, anything under `docs/`) starts neither Check nor CodeQL (`paths-ignore` in both workflows). The workout example of `README.md` and `docs/formats.md`, which `tests/unit/examples.test.ts` imports, is then tested by the next push that is more than words, every Monday, and inside every release.
A newer push to a branch ends the Check and the CodeQL run of the push before it (`concurrency` in both workflows). What the ended Check left untested is in the next one's list, since the comparison is with the last green one. The Monday runs, a run started by hand and a release's own Check are groups of their own and are never ended by a push.
The whole suite runs every Monday and when the workflow is started by hand. A release runs what its tagged commit changes since the last green Check of `main` (see Cutting a release).
What this gives up: a change that breaks a spec of an area its files do not reach shows on Monday, not at the push and, since 1.9.1, not at the tag either.

The frozen traces under `tests/unit/traces/` pin the compiled timing of the eight original timed sessions in `workouts/`.
A change there is a change in behaviour and must be deliberate.

## Recorded voices

`npm run cues:generate` renders five English voice packs with [Piper](https://github.com/OHF-Voice/piper1-gpl) into `apps/web/public/cues/<pack>/` (needs `uv` and `ffmpeg`. `CUE_PACKS=british` renders one): the fixed cues (Go, Rest, countdown, A, B, Both, Next, Last interval, …) as `<cue>.mp3`, every bundled movement's spoken name under `names/<movement-id>.mp3`, and every alias under `names/text/<slug>.mp3`, about 1400 clips and 13 MB per pack.
An alias of other words ("Plank rows" for Renegade rows) is recorded as written under `names/text/<slug>.mp3`, and so is a name a bundled workout writes differently from its record.
`npm run workouts:bundle` lists them in `packages/domain/src/generated/cue-phrases.json`, and the app plays a record's clip only for the record's own name (AUD-10).
An abbreviation ("DB RDLs", "C2B", "Row (cal)") gets no clip of its own: the app says it in full, with its record's clip.
The list of packs and cue texts lives in `scripts/generate-cues.ts`. `scripts/render-cues.py` does the synthesis with the Piper Python API so a voice model loads once per pack, and renders all packs side by side, one process each with its share of the cores.
Every clip is trimmed and brought to the same level (-18 dBFS RMS, peaks under -1 dBFS) in two ffmpeg passes, because single-pass loudness normalisation cannot measure clips this short.
Piper samples noise on every synthesis, so a clip can once in a while come out silent and is then synthesised again, up to three times, before the render fails naming that clip.
A pack rendered by an older version of the scripts is rendered again, not resumed.
The Docker build renders the same set (`CUES=1`, the default) in a stage that starts from the bare Node image with only the two cue scripts, the movement catalogue, the phrase list and a pinned `tsx`, so the layer stays cached across app edits, version bumps and dependency updates.
A cached rebuild shows `CACHED` beside the render step.
The release workflow keeps that build cache in the registry, as `buildcache-amd64` and `buildcache-arm64` beside the image, because the Actions cache is scoped to the ref and a tag never saw the previous tag's layers.
The rendered files are not committed.
Without them the app uses beeps and the device's best English voice.
For the static site CI renders the same packs with the same two scripts on the runner (`PIPER_PYTHON=python3`, Piper from pip) and caches them under a key built from the two cue scripts, `packages/domain/src/movements.ts` and the phrase list.
A cache saved by a tag is not visible to the next tag, so the **Cues** workflow (`.github/workflows/cues.yml`) renders and saves them on `main` whenever one of those four files changes, or when it is dispatched by hand.
`OPENWOD_REQUIRE_CUES=1 npm run build:static` fails unless all five packs are in the build.

## Security scanning

The **CodeQL** workflow (`.github/workflows/codeql.yml`) analyses JavaScript and TypeScript, the workflows and the voice script on every push to `main` and every pull request that changes more than words (see below), and every Monday, with the `security-extended` queries and without `tests/` and the generated files (`.github/codeql/codeql-config.yml`).
The **Security** workflow (`.github/workflows/security.yml`) runs zizmor over `.github/` when it changes, on pull requests and weekly; reviews the dependencies a pull request adds, failing it on a high or critical advisory; and scans the published `latest` image with Trivy every Monday or when dispatched.
Every finding lands under Security → Code scanning, where it is fixed or dismissed with a reason; none of these scans fails a push to `main`.
Dependabot (`.github/dependabot.yml`) proposes npm and Actions updates every Monday, minor and patch releases grouped into one pull request per kind, and only once a release is a week old. Security updates open at once.
Its branches run the Check workflow through their pull request alone.
The Dockerfile's base image is not in Dependabot's reach, because its `FROM` lines read `NODE_IMAGE`: it moves by hand with `.nvmrc` and the `node` package, and the image scan reports when it should.
Every action is pinned to a full commit with its version in a comment, so a moved tag cannot change what a workflow runs. Dependabot updates both together.
A checkout keeps no token on disk (`persist-credentials: false`), so a dependency's install script cannot read one.
The release workflow restores no npm or browser cache, since what another run left there would execute beside the registry login or the files Pages publishes; only the two voice caches stay, and their cache-poisoning findings are dismissed with that reason.
A new dependency is read before it is added, since no scan sees what a fresh release hides.
Download its tarball without installing it (`curl` the `dist.tarball` of `npm view`), compare its hash with the registry's, and read the manifest for dependencies and install scripts and the shipped code for network, file, process and dynamic-code access; compare it with the previous version when the release is recent or follows a long silence.
Then install it exact with `--ignore-scripts`, check that the lockfile's hash is the one read, and write what was looked at into `docs/validation.md`.
`uqr` (the QR code of the remote) went in this way in 1.9.0.
An update that closes an advisory takes the oldest release that fixes it and is a week old, resolved with `npm install --before=<a week ago>`, so the cooldown Dependabot keeps holds for updates made by hand as well; every version that changes in the lockfile is checked the same way.

## Conventions

Formats stay a bounded set of shared behaviours (timed, interval, manual, cap) rather than one implementation per workout type.
The engine never guesses: manual work has no deadline, and nothing is inferred from elapsed wall time.
In the server shape browser storage is a cache, in the static shape it is the library, and every read is validated.

## Cutting a release

The **Release image** workflow (`.github/workflows/release.yml`) publishes everything when a `v*` tag is pushed: the image, the static site on GitHub Pages and the GitHub Release.
The workflow refuses a tag whose version is not the one in `package.json`, and a tag without release notes.
It runs the **Check** workflow itself: the type check, the unit tests and both builds always, and of the browser suite what the tagged commit changes since the last green Check of `main`.
A release commit that only sets the version and writes the notes changes nothing a browser loads, so no browser job starts and the release leans on the runs before it, each of which tested what its own push changed; a release commit that carries code runs what that code reaches.
So push the work first, wait for its Check to be green, and tag the release commit on top: a tag pushed together with untested code runs those tests inside the release, where a failure costs a release run.
The smoke tests of the image and of the static site follow in any case, and the whole suite runs every Monday.
The browser suite can be paused with the `BROWSER_SUITE` switch at the top of the Check workflow, which keeps lint, typecheck, unit tests and both builds running.
Tags do not trigger the Check workflow on their own.

The jobs run in this order:

| Job | What it does |
| --- | --- |
| `validate` | Checks the tag against `package.json` and the release notes, builds the static shape once. |
| `check` | The whole Check workflow: type check, unit tests, both builds, and every browser project side by side. |
| `image` | Builds amd64 and arm64 natively, smoke-tests each candidate container in three engines, pushes the candidates. |
| `manifest` | Publishes the multi-architecture manifest under the version tag, refuses an existing tag, signs the digest (a build provenance attestation stored beside the image), then moves `latest`, and hands the digest to the release job. |
| `static` | Renders the voices (or restores them from the cache), builds with `OPENWOD_REQUIRE_CUES=1`, smoke-tests `vite preview` in three engines, zips `openwod-static-<tag>.zip` and uploads the Pages artifact. |
| `release` | Tags only: signs the zip, creates the GitHub Release as a draft with `docs/releases/<tag>.md` as the body plus an image digest line and the verify commands, attaches the zip, then publishes it; refuses an existing release. |
| `pages` | Tags only: deploys to GitHub Pages, waits until the live site serves the new entry script, and checks that the script carries the tag's version. |

`manifest` waits for the static site as well as both images, and `release` and `pages` wait for `manifest`, so nothing is published, `latest` included, unless the image and the static site passed.
A manual run (`workflow_dispatch`) publishes the image as `sha-<commit>` and builds and smokes the static site, but never creates a release or deploys Pages.

Once per repository, before the first tag that publishes the static site:

- Settings → Pages → Build and deployment → Source: **GitHub Actions**.
- Settings → Environments → `github-pages`: allow deployments from tags matching `v*` (by default only the default branch may deploy).
- Settings → Actions → General → Workflow permissions can stay at **Read repository contents and packages permissions**: every job that writes (packages, the GitHub Release, Pages) asks for that permission in its own `permissions` block.
- Settings → General → Releases → **Enable release immutability**, so a published release keeps its tag and assets and GitHub attests it. The release job attaches the zip to a draft before publishing for that reason.
- Optionally dispatch the **Cues** workflow once, so the first tag finds the voices in the cache instead of rendering them inside the release.

1. Pick the version, `vX.Y.Z`, and put `X.Y.Z` in `package.json`, `package-lock.json` (both `version` fields), `CITATION.cff` (with the release date), the image tag of `.env.example`, and the `ARG VERSION` default of the `Dockerfile`. The README's Docker example names `latest` and needs no change.
2. Write `docs/releases/vX.Y.Z.md` from the previous one: where to get it, then `## New Features` and `## Bugfixes` with one line per change, then `## Upgrading` with the schema version and what going back needs.
   It becomes the body of the GitHub Release as it is, so leave the digest as a placeholder: the release job appends the image digest line by itself.
3. Run `npm run check`, `npm run build`, `npm run build:static`, the browser suite in Firefox and WebKit for both shapes, `scripts/rehearse-restore.sh`, and go through `docs/device-checklist.md` on a real device.
   Also run the production smoke against the static build, the one test the release runs that the browser suite does not: `npm run preview:static` in one terminal, then `OPENWOD_PRODUCTION_URL=http://127.0.0.1:4173 OPENWOD_PRODUCTION_MODE=static npm run test:production`.
   It drives the real import, so a change to the import preview's buttons breaks it (the `v1.5.0` tag stopped there).
   Locally the cue-pack test passes only when all five packs are rendered.
4. Commit everything as `Release vX.Y.Z`, tag it annotated, and push both:

   ```sh
   git tag -a vX.Y.Z -m "OpenWOD X.Y.Z"
   git push origin main --tags
   ```

5. Watch the workflow.
   It validates, builds the image natively for amd64 and arm64 (the voice layer comes from the build cache unless a cue script or the catalogue changed), smoke-tests each architecture against a running container, and publishes the manifest `ghcr.io/<owner>/<repository>:vX.Y.Z`.
   Beside it the static job builds and smokes the site, and once both are green the release and pages jobs publish.
   The browser suite does not gate the release, but the smoke tests do: every candidate image and the static site are tested in Chromium, Firefox and WebKit before anything is published.
   When one architecture's job fails or times out, re-run the failed jobs of that run: the other architecture's candidate is already pushed, and the manifest job runs once both image jobs have passed.
   The browser install of the image and static jobs is bounded to ten minutes because the apt mirror of a runner can stall.
   On a runner `npm run browsers:install -- --with-deps` first leaves out the package sources the runner's image lists for Microsoft's tools, which no browser needs, and tries the install up to three times: the `v1.9.0` tag stopped in the Check on a 403 from that server.
   When it hits the bound, re-run the failed jobs and the job lands on another runner. Re-running all jobs would build the images again for nothing, and once a manifest is published it refuses to publish the same tag twice.
   When both candidates are already pushed and only the manifest is missing, it can be published from any machine logged into GHCR with a token that may write packages, with the same `docker buildx imagetools create` command the manifest job runs.
   The job summary of the manifest step prints the digest, and the pages job's summary names the live URL.
6. The first time: open the package on GitHub (Packages → the repository's image) and set its visibility, or add registry credentials to the Portainer stack.
   A fresh package is private.
7. Put the digest into the Portainer stack's `APP_IMAGE`, redeploy, and check `/api/v1/health/ready` reports the new version.
   Open `https://romanboegli.ch/OpenWOD/` and check the version under the wordmark and the five voices under Settings → Training View.
8. The GitHub Release is already there, created by the workflow, with the notes, the digest line and the zip.
   Releases up to 1.1.2 were created by hand, and a release that exists already makes the job stop rather than overwrite it.

Existing tags and releases are never overwritten.

The workflow is the only publishing route.
As an emergency exit the same multi-architecture image can be built and pushed from a machine logged into GHCR with `docker buildx build --platform linux/amd64,linux/arm64 --push`, with the `VERSION`, `REVISION` and `SOURCE_URL` build arguments the workflow passes, and the tag's later workflow run then stops at the manifest it refuses to overwrite.
A mistake after the push means a new patch version, not a moved tag.
