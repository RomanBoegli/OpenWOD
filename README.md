# **OpenWOD**

OpenWOD is a self-hosted virtual training coach for home workouts, solo or in pairs.
It executes structured sessions in six formats (timed circuits, AMRAP, EMOM, for time, you-go-I-go and strength sets) on a deterministic clock, announces every transition by voice, and maintains an extensible workout library.
It runs as a static site straight from GitHub Pages, or as a single container on your own hardware, and requires no cloud service, third-party account or telemetry.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/openwod-logo-dark.svg">
    <img src="assets/brand/openwod-logo-light.svg" alt="OpenWOD" width="320">
  </picture>
  </br></br>
  <img src="docs/images/hero.png" alt="The library with its filters and cards, and the player running a partner circuit in the dark theme" width="960">
  </br></br>

**[👋 Introduction](#-introduction)** | **[🚀 Setup](#-setup)** | **[🔧 Developer notes](#-developer-notes)** | **[🙏 Acknowledgements](#-acknowledgements)**

  </br>

[![Check](https://github.com/RomanBoegli/OpenWOD/actions/workflows/check.yml/badge.svg)](https://github.com/RomanBoegli/OpenWOD/actions/workflows/check.yml)
[![Latest release](https://img.shields.io/github/v/release/RomanBoegli/OpenWOD?label=release&color=2f7a0f)](https://github.com/RomanBoegli/OpenWOD/releases/latest)
[![Licence: GPL v3](https://img.shields.io/badge/licence-GPLv3-2f7a0f.svg)](LICENSE)

![TypeScript](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/dev/typescript?label=TypeScript&logo=typescript&logoColor=white&labelColor=3178C6&color=555)
![React](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/react?label=React&logo=react&logoColor=61DAFB&labelColor=20232A&color=555)
![Vite](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/dev/vite?label=Vite&logo=vite&logoColor=white&labelColor=646CFF&color=555)
![Fastify](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/fastify?label=Fastify&logo=fastify&logoColor=white&labelColor=000000&color=555)
![Node.js](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/dev/node?label=Node.js&logo=nodedotjs&logoColor=white&labelColor=5FA04E&color=555)
![Playwright](https://img.shields.io/github/package-json/dependency-version/RomanBoegli/OpenWOD/dev/@playwright/test?label=Playwright&logo=playwright&logoColor=white&labelColor=2EAD33&color=555)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

</div>

## 👋 Introduction

OpenWOD plays a workout the way a coach would run it: it tells you what is next, counts you in, calls the boundaries, and otherwise stays out of the way.
Pick a session from the library, press Start, and put the phone down.

| Format | What the clock does |
| --- | --- |
| **Timed circuit** | Work and rest slots on the clock, rounds and blocks with their own rests, A and B lanes that can alternate. |
| **AMRAP** | The whole block stays on screen with a round and rep counter. The timer never tells you what to do next, you do. |
| **EMOM** | Work starts on every boundary and never waits. An early Done shows the rest you earned. |
| **For time** | Counts up, ends on Done, with an optional cap. |
| **You go, I go** | Hands over on Switch and counts team rounds. |
| **Strength** | Rest on a timer between Done taps, set by set. |

### Features

- [x] **All yours**: open it and train. No sign-up, no subscription, no ads, and what you build and log stays with you
- [x] **Proper CrossFit and HYROX timers** with a voice and beeps that count you in and call work, rest and every switch
- [x] **Put the phone down**: the voice names the next movement before it starts, and the screen reads from across the room
- [x] **Alone or with a partner**: each of you has a side of the screen, and the timer says who is up
- [x] **More than 50 ready-made workouts**, from Fran and Murph to HYROX sessions and partner circuits, each with a difficulty rating
- [x] **Find one that fits** the time you have, the gear you own and how hard you want to go
- [x] **Weights at your level**: light, medium and heavy for every loaded movement, for women and men, in kg or lb
- [x] **Write your own** from more than 600 movements, or let ChatGPT, Claude or another AI assistant write one for you
- [x] **Share a workout** with friends as a single file
- [x] **A logbook for each of you**: what you trained and when, your best times with a trend, your one-rep maxes, and any session again with one tap
- [x] **Make it yours**: five voices, light or dark, your own colours, and a difficulty scale tuned to your fitness
- [x] **On your phone's home screen** like an app, with nothing to install
- [x] **No cloud, no third-party account, no tracking**

With your own server at home, which is optional:

- [x] **One library for the whole household**: every device shares the same workouts, logbook and settings
- [x] **Carry on on another device**: a session started on the tablet continues on the laptop with one tap
- [x] **Your phone as a remote**: scan a code and tap Done, Switch or Pause from the floor while the session stays on the tablet
- [x] **A login for the family**, if you want one: everybody signs in with their own name, and you decide who may change what
- [x] **Know when there is something new**: the app says when a newer version is out and shows what changed

> [!NOTE]
> On the static site everything you build, import or log stays in that browser.
> The household server asks for a sign-in once you set its two admin variables. Without them it runs open, so keep it on your own network.

## 🚀 Setup

OpenWOD runs in one of two shapes built from the same code.
The static site needs nothing but a browser and keeps the library in that browser.
The container adds a household server, so every device in the home shares one library and one session log, and a running session can move from one device to another.

### Static site

The current release is published at **[romanboegli.ch/OpenWOD](https://romanboegli.ch/OpenWOD/)**.
Open it, pick a workout and press Start.
On a phone or tablet it installs as an app, see [On a phone or tablet](#on-a-phone-or-tablet).

Everything you build, import or log is stored in that browser's storage, separately for each browser and browser profile.
Download a backup now and then under Settings → General → This browser, and use Keep data on this device on the same card so the browser does not clear the library when space runs low.
A backup restores into any OpenWOD, static or server.

To host the site yourself, download `openwod-static-vX.Y.Z.zip` from the [latest release](https://github.com/RomanBoegli/OpenWOD/releases/latest) and unpack it into any web root.
Serve it over HTTPS (or `localhost`), because the screen wake lock and persistent storage require a secure context.
No rewrites or server configuration are needed.

> [!TIP]
> Press **Test sound** once after opening the app, to hear that the device is not muted.
> Browsers only play audio after a tap. Start is such a tap, so a session started from a card or a workout's page has its beeps and voices.

### Self-hosting with Docker

The container serves the app and the household API on one port and stores its data in a SQLite database in the `/data` volume.
It needs Docker on any `amd64` or `arm64` host, for example a NAS.
Images are published to `ghcr.io/romanboegli/openwod` for every release.

```sh
curl -O https://raw.githubusercontent.com/RomanBoegli/OpenWOD/main/compose.yaml
APP_IMAGE=ghcr.io/romanboegli/openwod:latest HTTP_PORT=8080 docker compose up -d
```

Open `http://<host>:8080`.
In Portainer, create a stack from this repository with the Compose path `compose.yaml` and set `APP_IMAGE` as a stack variable.
The tag `latest` follows the newest release, so a re-pull upgrades the stack. To stay on one release until you decide otherwise, set its tag instead, as listed under [Releases](https://github.com/RomanBoegli/OpenWOD/releases).
Every release is signed by the workflow that built it, and one `gh` command checks an image before you pull it, see [Verify a release](docs/deploy.md#verify-a-release).
Once a day the server asks GitHub whether a newer release is out and sends nothing about your household; `RELEASE_CHECK=false` switches that off, see [A newer release](docs/deploy.md#a-newer-release).
The settings, HTTPS with your own certificate, backup and restore, upgrades and rollback are described in [docs/deploy.md](docs/deploy.md).

> [!IMPORTANT]
> Without the login below, anyone who can reach the server can read and change everything, so run such a server on your own network only.

### Login and members

The household server asks every device to sign in once you give it an admin.

1. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` (at least 8 characters) as stack variables in Portainer, or in a `.env` file beside `compose.yaml`, and redeploy.
2. Open the app and sign in with those two. A device stays signed in.
3. Under Settings → Members, add everyone who trains with you, each with a username and password of their own.
4. Per member, switch what they may do besides training: Edit the library, Fix the logbook, Household settings and Download backups. All four are on for a new member.

Every member trains, logs sessions, uses the phone as a remote and reads everything.
Restoring a backup and managing members stay with admins, and an admin may make another member an admin.
Settings → General shows who is signed in on a device, with Sign out, Sign out other devices and Change password.
A workout under way never waits for a sign-in.

Forgot the admin's password? Change `ADMIN_PASSWORD` and redeploy.
A member's password is set anew by an admin under Settings → Members.
The details, a reverse proxy and what a backup holds are in [Login](docs/deploy.md#login).

### Athletes

Add the people who train under the Athletes icon in the header. An athlete needs no login, so a guest or a child trains too.

1. Open Athletes and add each person, with whose loads they are shown: the men's or the women's.
2. Beside any Start, tap the names to say who is on lane A and lane B. The device remembers it, and Start stays one tap.
3. Train. The stations carry your names, and the logbook says who trained.

From then on a workout's page shows each athlete's best, last results and a trend for every scored block.
Tap a load that has levels to pick yours, and it shows alone from then on.
On your own page, add a one-rep max and every percentage of it shows as a weight.
Your page also has your totals, your recent sessions and your logbook as a CSV file. The whole household's is under Settings → General.
Sessions from before can be assigned in the logbook, one by one or all the unassigned at once.
With the login on, Settings → Members links a member to the athlete they train as.

### On a phone or tablet

OpenWOD is a [progressive web app](https://en.wikipedia.org/wiki/Progressive_web_app) (PWA), so either shape can be installed on a phone's or tablet's home screen.
It then opens full screen under its own icon, without the browser bars, and the training view is laid out to fit the screen.

| Device | How to install |
| --- | --- |
| iPhone and iPad | Open the app in Safari, tap Share, then Add to Home Screen. |
| Android | Open the app in Chrome, open the menu, then Install app or Add to Home screen. |

Install it from an HTTPS address, so the screen stays awake during a workout.
The installed app still loads from its address on every start, so it needs a connection to Pages or to your server and is not an offline copy.
On iOS the installed app keeps its own storage, separate from Safari's, so a static-site library built in Safari does not appear in the installed app.
For the same reason it asks for the sign-in of a household server once more, even when Safari is signed in.
Move it with Download backup in Safari and Restore from backup in the installed app.

### Cleanup

Download a backup first if you want to keep the library, since every step below deletes it.

| Setup | Remove the app | Remove its data |
| --- | --- | --- |
| Static site | Delete the home-screen icon, or the unpacked files on your web server. | Clear the site's data in the browser settings for `romanboegli.ch` or your own address. |
| Docker Compose | `docker compose down` in the folder holding `compose.yaml`, then `docker image rm ghcr.io/romanboegli/openwod:<tag>`. | `docker compose down -v`, which also deletes the `openwod_openwod-data` volume. |
| Portainer | Remove the `openwod` stack. | Delete the volume `openwod_openwod-data` under Volumes. |

### Workouts

A workout is a single YAML file with the suffix `.wod.yaml`.
The file is self-contained: prescriptions, targets, loads, repeats, rests and section rules all travel with it, and it never refers to another library.
The same file is used for the bundled workouts, for workouts built in the editor, and for workouts exchanged between installations.

A workout has one or more sections.
Each section has a format, which defines how the clock behaves, and a body of nodes.

| Node | Purpose |
| --- | --- |
| `timed` | Work for a fixed duration, used in timed circuits. |
| `task` | Work that ends when the athletes tap Done, with targets such as reps, calories, distance or time. |
| `rest` | A timed rest. |
| `sequence` | Child nodes in order, with optional rests between them. |
| `repeat` | A body repeated a number of times, optionally swapping the A and B assignments every round. |

Each piece of work assigns a prescription to lane A, and in pair workouts to lane B.
A prescription names the movement and carries its target: reps, calories, a distance or a time.
A weighted movement carries its load, as one value or as light, medium and heavy levels, each with a women's amount, in `kg` or `lb` (the app converts between them on display).
A note is optional and a few words at most, such as a scaling, and is never executed.
Titles, movement names and equipment names are written in Title Case, and durations as `40s`, `1m30s` or `10m`.

A complete file, as the importer takes it:

```yaml
format: openwod.workout
formatVersion: 3
workout:
  schemaVersion: 2
  id: jackie
  revision: 1
  title: Jackie
  description: A thousand metres on the rower, fifty thrusters with an empty bar, thirty pull-ups.
  equipment: [Rowing Machine, Barbell, Pull-Up Bar]
  participants: 1
  prep: 10s
  sections:
    - id: jackie-for-time
      title: Row, Thrusters, Pull-Ups
      format: forTime
      transitionAfter: manualReady
      cap: 15m
      body:
        id: jackie-chipper
        type: sequence
        children:
          - id: row
            type: task
            assignments:
              A: { name: Row, distance: { value: 1000, unit: m } }
          - id: thrusters
            type: task
            assignments:
              A:
                name: Thrusters
                reps: 50
                load:
                  light: { value: 10, women: 8, unit: kg }
                  medium: { value: 15, women: 12, unit: kg }
                  heavy: { value: 20, women: 16, unit: kg }
          - id: pull-ups
            type: task
            assignments:
              A: { name: Pull-Ups, reps: 30 }
```

Workouts are imported and exported in the library, one file at a time or as a `.wods.yaml` pack with collections.
Create with AI in the library hands you a guide to this format for any AI assistant, and takes the assistant's answer back into the import preview.
A sharing identity in each file lets an installation recognise a reimport and offer a newer revision as a replacement.
The complete format is specified in [docs/formats.md](docs/formats.md) and published as JSON Schemas under [schemas/](schemas/).
The bundled workouts, their sources and the load convention are documented in [workouts/README.md](workouts/README.md).

## 🔧 Developer notes

### Requirements

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | `24` (pinned in `.nvmrc`), with `npm` | Everything. The server uses the built-in `node:sqlite` module. |
| Playwright browsers | as installed by `npm run browsers:install` | Browser tests. |
| Docker | with `docker compose` (Compose v2) | Building and running the image. |
| `uv`, or `python3` with `piper-tts==1.8.0`, and `ffmpeg` | | Rendering the recorded voices locally. The Docker build and the release workflow render them on their own. |

### Getting started

```sh
git clone https://github.com/RomanBoegli/OpenWOD.git
cd OpenWOD
npm ci
npm run dev:full      # app on http://127.0.0.1:5173, household API on port 8787
npm run dev:static    # the static shape: no API, the library in IndexedDB
```

`dev:full` keeps its data in `.data/app.sqlite`.
It runs without a login.
Start it as `ADMIN_USERNAME=me ADMIN_PASSWORD=a-password npm run dev:full` to work on the signed-in app.
Run `npm run cues:generate` once to render the five voices into `apps/web/public/cues`, otherwise the app falls back to the device voice.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run check` | Typecheck, schema and workout bundle drift checks, unit tests. |
| `npm run browsers:install` | Installs the Playwright browsers into `.cache/ms-playwright`, where the tests look for them. |
| `npm run test:e2e` | Browser tests in both shapes. Select engines with `--project=firefox --project=webkit`, or the static shape with `--project=static-webkit`. |
| `npm run test:e2e:changed` | Only the browser tests that the uncommitted changes reach, in WebKit and both shapes; `--engines=all` adds Firefox. |
| `npm run test:e2e:area -- <area>` | Whole areas of the suite: `player`, `editor`, `library`, `settings` or `household`. |
| `npm run build` | Production build of the web app and the server. |
| `npm run build:static` | The static site into `dist/static`, with relative paths. |
| `npm run preview:static` | Serves `dist/static` on port `4173`. |
| `npm run test:production` | Smoke test against a running container or static preview, set by `OPENWOD_PRODUCTION_URL` and `OPENWOD_PRODUCTION_MODE`. |
| `npm run workouts:bundle` | Rebuilds the bundled workouts from `workouts/`. |
| `npm run schemas:generate` | Regenerates the published JSON Schemas from the TypeBox source. |

To build and run the container from source, use `docker compose -f deploy/compose.dev.yaml up --build -d`.
It binds to `127.0.0.1:8080` and keeps its own volume.

### Project structure

```
apps/
  server/        Fastify: the household API over SQLite, the login, migrations, health, the built app
  web/           React 19 + Vite: library, editor, player, logbook, settings, the data layer under src/data/
packages/
  domain/        Schema (TypeBox), compiler, difficulty, loads, movement catalogue, YAML exchange
  engine/        Deterministic session engine
  household/     Library rules (revisions, imports, sessions, export and restore) over SQLite or IndexedDB
deploy/          Compose file for building from source
docs/            Architecture, deployment, development, formats, validation, release notes
schemas/         Published JSON Schemas (generated)
scripts/         Bundling, schema generation, voice rendering, checks
tests/           Unit (Vitest), browser (Playwright) and production smoke tests
workouts/        The bundled workouts, one folder per collection
```

### Releasing

A pushed `v*` tag runs the Release image workflow.
It runs the whole Check, browser suite included, builds and smoke-tests the `amd64` and `arm64` images, and publishes and signs the multi-architecture image.
It also builds and smoke-tests the static site, creates the GitHub Release from `docs/releases/<tag>.md` with the signed static zip attached, and deploys the site to GitHub Pages.
A published release is immutable: its tag and zip cannot be changed afterwards.
The version bump, the one-time repository settings and the complete procedure are in [docs/development.md](docs/development.md#cutting-a-release).

### Further reading

- [docs/architecture.md](docs/architecture.md): design decisions behind the engine, the formats, the catalogue and the two deployment shapes.
- [docs/development.md](docs/development.md): repository layout, test strategy and the voice pipeline.
- [docs/validation.md](docs/validation.md): what has been verified for each release.
- [SECURITY.md](SECURITY.md): reporting a vulnerability, verifying a release, and the scans that run on every change.
- [docs/plans/](docs/plans/): designs of planned features.

To reset a working copy, run `rm -rf node_modules .cache .data dist test-results` and `docker compose -f deploy/compose.dev.yaml down -v`.

## 🙏 Acknowledgements

The code is licensed under the [GNU GPL version 3](LICENSE).
The bundled workout files are data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), each citing its source (see [workouts/README.md](workouts/README.md)).
The benchmark workouts and station standards are those published by CrossFit and HYROX.
CrossFit® is a registered trademark of CrossFit, LLC, and HYROX® of Upsolut Sports AG.
OpenWOD is an independent project with no affiliation to or endorsement by either.
The cue voices are rendered with [Piper](https://github.com/OHF-Voice/piper1-gpl).
The ["Just do it"](https://www.youtube.com/watch?v=ZXsQAXx_ao0) clip is a cut from *#INTRODUCTIONS* (2015) by LaBeouf, Rönkkö & Turner, under CC BY-NC-SA (see [the media credits](apps/web/src/assets/CREDITS.md)).

If OpenWOD is useful in your work, cite it via the **Cite this repository** button on GitHub (it reads [CITATION.cff](CITATION.cff)) or with:

```bibtex
@software{boegli_openwod_2026,
  author  = {B{\"o}gli, Roman},
  title   = {{OpenWOD}},
  year    = {2026},
  url     = {https://github.com/RomanBoegli/OpenWOD},
  license = {GPL-3.0}
}
```
