# Deploying OpenWOD

OpenWOD comes in two shapes built from the same sources.
The static site runs in the browser alone and keeps the library in that browser.
The container serves the app and the household API, and the household's data lives in a SQLite database inside a named volume mounted at `/data`.
The stack is called `openwod` and so is its single container.

## Static site (GitHub Pages or any web server)

The static site is the same app without a server.
Every release is published at [https://romanboegli.ch/OpenWOD/](https://romanboegli.ch/OpenWOD/), with the five recorded voices.
Open it and play: there is nothing to install and no account.

The library lives in the browser's own storage (IndexedDB), so it is per browser and per browser profile.
Two devices, or Safari and Firefox on one computer, each keep a library of their own, and nothing is shared across the household.
The backup is a file you keep yourself: Settings → General → This browser → Download backup saves `openwod-backup-YYYY-MM-DD.json`.
The same card shows the storage used and the counts, and Restore from backup reads such a file back after a confirmation that shows its counts and date.
A restore replaces the browser's whole library.
The browser keeps the newest 2000 sessions and drops older ones, and a restore says how many did not fit.

A browser may clear a site's storage when the device runs low on space.
Keep data on this device on the same card asks the browser to keep the library (`navigator.storage.persist()`), and "Kept on this device" then says Yes.
Browsers usually agree for an installed app or a site used often, so download a backup now and then until they do.
A private window forgets everything when it closes.

To host it yourself, take `openwod-static-vX.Y.Z.zip` from the [GitHub Release](https://github.com/RomanBoegli/OpenWOD/releases) and unpack it into any web root.
The site uses relative paths and hash routes, so it works in a subfolder and needs no rewrite rules.
Serve it over HTTPS: the screen wake lock, the single-tab lock and persistent storage are offered in a secure context alone.
`npm run build:static` builds the same site into `dist/static` from source, without the voices unless `npm run cues:generate` ran first.

A household that wants one library for every device uses the container below.
A backup from the static site restores into the container and the other way round.

## Portainer from Git (the standard route)

The root [compose.yaml](../compose.yaml) uses a **prebuilt image**.
Nothing is built on the server.
Without Portainer, the same file runs with plain Docker Compose, and any LLM assistant can guide you through it.

1. Push the repository to GitHub and run the release workflow (a `v*` tag publishes that tag, a manual run publishes `sha-<commit>`).
   It validates, runs the whole Check workflow, and builds native amd64 and arm64 images with the recorded cue voices.
   On each native runner it starts the candidate container, waits for readiness, and runs `npm run test:production` against that container in Chromium, Firefox and WebKit.
   A real workout, all five voice packs, name clips and browser audio decoding must pass before the candidate image is pushed.
   The combined GHCR manifest is published only when both architectures pass.
   Failures retain browser traces for seven days and print the container logs.
   Existing tags are never overwritten.
   A tag run also builds the static site, tests it in the same three engines, publishes it to GitHub Pages and creates the GitHub Release with the zip.
   The image name is the lower-cased GitHub repository under `ghcr.io`, and a freshly published package is private until its visibility is changed or the stack gets registry credentials.
2. In Portainer Community Edition on Docker Standalone, create a stack from **Repository**: the Git URL and reference, Compose path `compose.yaml`.
   Name the stack `openwod` so it matches the `name` in the file and the volume is `openwod_openwod-data`.
3. Set `APP_IMAGE` to the published reference (a digest is best) and optionally `HTTP_PORT` (default `8080`), `DATABASE_PATH`, `LOG_LEVEL` and `TRUST_PROXY`.
   Every variable in the table below that Compose passes has its default in the file, so only `APP_IMAGE` is required.
   The placeholders in [.env.example](../.env.example) must be replaced in the stack variables.
   No `.env` file is needed on the server.
   Private repositories need Git credentials.
   Private packages need registry credentials.
4. Deploy, confirm the container is healthy, and open the app.
   Plain HTTP on the home network plays workouts, but the screen wake lock needs HTTPS: either a trusted reverse proxy in front (for example `https://openwod.example.org` to `http://docker-host:8080`) or the container's own certificate, see [HTTPS](#https).

| Setting | Meaning |
| --- | --- |
| `APP_IMAGE` | Required prebuilt image reference for production Compose. |
| `HTTP_PORT` | Host port, default `8080`. |
| `PORT` | Server port inside the container, fixed to `8080` by Compose. |
| `HOST` | Server bind address. Defaults to `0.0.0.0`. |
| `DATABASE_PATH` | The SQLite file. Defaults to `/data/app.sqlite`, inside the persistent volume. Keep it under `/data`. |
| `LOG_LEVEL` | `fatal`, `error`, `warn`, `info` (default), `debug`, `trace` or `silent`. Logs never contain workout content. |
| `TRUST_PROXY` | `false` (default), `true`, or a comma-separated list of proxy addresses whose forwarded headers are trusted. With the login on, list the proxy's addresses, see [Login](#login). |
| `HTTPS_KEY` | The TLS private key, as a file path inside the container or as the PEM text with newlines written as `\n`. Empty by default. |
| `HTTPS_CERT` | The TLS certificate, the same way. Set both or neither. With both the container serves HTTPS on its port. |
| `ADMIN_USERNAME` | The admin's username: 1 to 64 characters from a–z, 0–9, dot, underscore, @ and hyphen. Empty by default. |
| `ADMIN_PASSWORD` | The admin's password, 8 to 200 characters. Set both or neither. With both every device signs in, see [Login](#login). |
| `RELEASE_CHECK` | `true` (default) or `false`. With `true` the server asks GitHub once a day for OpenWOD's latest release and the app says when a newer one is out, see [A newer release](#a-newer-release). |
| `WEB_ROOT` | Optional absolute path to built frontend assets. Default `dist/web`. |

Health endpoints: `/api/v1/health/live` (process responsive, with the version) and `/api/v1/health/ready` (database open and migrated, with `persistence: true` and the schema version).
Both stay open with the login on.
The container's health check uses the ready endpoint, so a database that cannot be opened makes the container unhealthy instead of serving without data.

## Login

Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` as stack variables and redeploy.
From then on every device signs in once, and the two variables name the admin of the household.
The log says `Login is on: every device signs in.`
Without the two variables the server runs as it did before it had a login, and warns about it in its log at every start.

The admin adds the other members under Settings → Members, each with a username and password of their own.
Every member trains, logs sessions, uses the remote and reads everything.
Four switches per member decide the rest, and a new member starts with all four on:

| Switch | Lets a member |
| --- | --- |
| Edit the library | Create, edit, duplicate, remove and import workouts, and change collections, movements, equipment names and authors. |
| Fix the logbook | Correct a score and delete a session. |
| Household settings | Change the settings every device shares. Without it, what a member changes stays on their own device. |
| Download backups | Download the backup and the export of all data. |

Restoring a backup, moving a device's old data to the server and managing the members are for admins only.
An admin may make another member an admin.

- The admin of the stack variables changes its username and password there, not in the app.
  Changing `ADMIN_PASSWORD` and redeploying is the password reset, and signs that admin's devices out.
  A plain restart signs nobody out.
- Only one of the two variables, a password shorter than 8 characters, or a username a member already has stops the container with one line that names the variable.
- A device stays signed in for 400 days after its last use.
  Settings → General shows who is signed in, with Sign out, Sign out other devices and Change password.
- An app on an iPhone's or iPad's Home Screen keeps its own sign-in, apart from Safari's, and asks once more.
  So does a phone that opens the remote from its QR code.
- A session under way never waits for a sign-in.
  If its sign-in ends in the middle, the workout plays on, its result waits on the device, and it uploads after the next sign-in.
- Signing in over plain HTTP works, and anyone on the same network could then read the password in transit.
  Use [HTTPS](#https) wherever the server is reached over a network you do not trust.
- Behind a reverse proxy, set `TRUST_PROXY` to the proxy's address rather than `true`.
  The server allows five wrong passwords per address and username in 15 minutes, and counts the address the proxy reports only when it trusts that proxy.
- The static site has no server and no login.
- Athletes are the people who train, and an athlete needs no login: a guest or a child trains without one.
  Under Settings → Members, Trains as links a member to an athlete, so a device they sign in on starts with them on lane A.
  Every member reads the athletes and sets anyone's loads, load levels and one-rep maxes, since one signed-in tablet trains two people.
  Adding, renaming and removing athletes is an admin's, and a member also renames the athlete they train as.
  Saying who trained in a session already logged needs Fix the logbook.

Removing the two variables switches the login off again and keeps the members for the next time.

## A newer release

Once a day, and at its start, the server asks GitHub for OpenWOD's latest release (`https://api.github.com/repos/RomanBoegli/OpenWOD/releases/latest`).
When that release is newer than the server, the library and the settings say so in a dialog with a link to the release's notes, **Remind me later** (three days) and **Dismiss** (not again for that release). Settings → General names the newer release for as long as the server is behind.
With the login on, only admins are told. The answers are kept on each device.

It is the only call the server makes to the outside. It carries no version, no identifier and nothing of the household; GitHub sees the address the call comes from, as any website does.
The devices ask nobody but the server. A call that fails changes nothing and is tried again the next day, so a server without a way out works as before and tells of nothing.
Set `RELEASE_CHECK=false` to leave the call out.
The static site has no server and tells of nothing: it is as new as its host serves it.

## HTTPS

The container serves plain HTTP unless it is given a key and a certificate, the same way Actual Budget does it.
Then it serves HTTPS on the same port, and the health check follows.
This is the route for a home network without a reverse proxy, with a certificate you make yourself.

1. Make the certificate on your computer with [mkcert](https://github.com/FiloSottile/mkcert), naming every address the app is opened at:

   ```sh
   mkcert -install
   mkcert -cert-file openwod-cert.pem -key-file openwod-key.pem YOUR_SERVER_ADDRESS openwod.local
   ```

   `mkcert -install` puts the root certificate into this computer's trust store.
   Every other device needs the root certificate once: `mkcert -CAROOT` names the folder holding `rootCA.pem`, which is sent to the phone, installed as a profile and, on iOS, switched on under Settings → General → About → Certificate Trust Settings.
   A device that already trusts a mkcert root for another app trusts this certificate too.
2. Hand the two files to the container, one of two ways.
   As stack variables, which needs no access to the server's files: each file becomes one line with its newlines written as `\n`, printed ready to paste into the stack's variables:

   ```sh
   printf 'HTTPS_CERT=%s\n' "$(awk 'NF { printf "%s\\n", $0 }' openwod-cert.pem)"
   printf 'HTTPS_KEY=%s\n' "$(awk 'NF { printf "%s\\n", $0 }' openwod-key.pem)"
   ```

   Or as files in the data volume, with `HTTPS_CERT=/data/cert.pem` and `HTTPS_KEY=/data/key.pem` as the variables.
   The server runs as the image's `node` user, and mkcert writes the key readable by its owner alone, so copy the files in owned by that user (uid 1000); a key the server cannot read stops it at every start:

   ```sh
   docker cp openwod-cert.pem openwod:/data/cert.pem
   docker cp openwod-key.pem openwod:/data/key.pem
   docker exec -u 0 openwod chown node:node /data/cert.pem /data/key.pem
   ```
3. Update the stack and open `https://YOUR_SERVER_ADDRESS:YOUR_PORT`, with the host port of the stack (`HTTP_PORT`, default `8080`).
   The log's first line names the protocol, and a key without a certificate, or the other way round, stops the container with a message naming the variable.

The private key is a secret: anyone holding it can impersonate the server on your network.
Keep the files out of the repository and renew them before the date mkcert prints.

## On a phone's home screen

The app installs as a web app: in Safari on iOS open the share sheet and choose Add to Home Screen, in Chrome on Android choose Install app or Add to Home screen from the menu.
It then opens full screen under its own icon, with the status bar in the theme's colour and no browser bars around the training view.
Install it from the HTTPS address when you have one, so the screen wake lock works in the installed app as well.
The installed app still loads from the server on every start and keeps the device cache and outbox like the browser does, so it is not an offline copy.
On an iPhone or iPad the installed app keeps its own storage and cookies, apart from Safari's, so with the [login](#login) on it asks for the sign-in once more.

## What the server stores

Workouts, collections, the movement catalogue's edits, the session log and the settings of the household live in the database.
Each device keeps a cache of them for an instant start and for reading while the server is away, and an outbox of changes that could not be uploaded yet.
A running session is checkpointed on its device first, and the player never waits for the server, so a server restart or redeploy during a workout changes nothing in the player.
In the background the device also sends each checkpoint and, every few seconds, a small progress record to the server, so that another device can continue the session (hand-over).
The table `live_sessions` holds the last of each per running session.
That copy is removed when the session is finished or discarded, and 12 hours after its device last wrote to it.
It is working state: the JSON export does not carry it and a restore clears it.
A phone used as a remote for a running session (the Remote button in the training view shows its address as a QR code) is relayed between open connections and never stored.
It uses event streams under `/api/v1`, so a reverse proxy in front must not buffer responses of type `text/event-stream`; the server asks for that with `X-Accel-Buffering: no`.
The phone must reach the server by the same address the tablet uses, and on an iPhone a scanned code opens in Safari, where a certificate of your own has to be trusted as on every other device.
Preferences such as names, theme and sound are the household's and follow every device (DAT-12).
The athletes of the household live in the database as well, each with their load levels and one-rep maxes, and every session says who trained.
The JSON export carries them.
Who trains on a device, lane A and lane B, is that device's own and is kept in its browser.
With the [login](#login) on, the members and the devices each is signed in on live in the database too: passwords as scrypt hashes, sign-ins as the hash of a random token.
The JSON export never carries them, and a restore from it leaves them as they are.

## Backup

The backup is a consistent copy of the database, taken with the SQLite backup API while the server keeps running.
Take it from the app under Settings → General → Download backup, or with a request:

```sh
curl --fail -o openwod-$(date +%F).sqlite http://docker-host:8080/api/v1/backup
```

With the [login](#login) on, sign in first and send the cookie along:

```sh
curl --fail -c openwod.cookie -H 'content-type: application/json' -d '{"username":"admin","password":"…"}' http://docker-host:8080/api/v1/login
curl --fail -b openwod.cookie -o openwod-$(date +%F).sqlite http://docker-host:8080/api/v1/backup
```

The backup holds the members with the hashes of their passwords when an admin takes it, so a stack restored from it keeps its members, and no sign-in of any device.
A member's copy holds no password hashes.
Keep either as private as the database itself.
The server answers at most six backups, exports and restores a minute per address.

Keep the file outside the container and the volume.
An offline copy with the stack stopped works too, but it must take the main file and its `-wal` and `-shm` companions together:

```sh
docker compose -p openwod stop openwod
docker run --rm -v openwod_openwod-data:/data -v "$PWD":/out alpine sh -c 'cp /data/app.sqlite* /out/'
docker compose -p openwod start openwod
```

The server also writes a backup by itself before every schema migration, under `/data/backups/`, named `pre-migration-v<from>-to-v<to>-<timestamp>.sqlite`.
Export all data under Settings → General is the same data as JSON.
It is not a sharing file, but it restores into any OpenWOD, a household server or the static site.

## Restore from a JSON export

Settings → General → Restore from backup reads an `openwod.export` file, from this server or from the static site, and shows its counts and export date before anything changes.
After the confirmation it replaces the household's whole library, for every device.
With the [login](#login) on, restoring is for admins, and it changes neither the members nor who is signed in.
The server first writes a copy of the current database under `/data/backups/`, named `pre-restore-<timestamp>.sqlite`, and then replaces everything in one transaction, so an invalid file or a failure changes nothing.
A file written by a newer OpenWOD is refused with a request to update first.
An export written before 1.10.0 (format version 1) restores as before and leaves the household without athletes.
The athletes are replaced with the rest, and a member who trained as an athlete the backup does not hold trains as nobody until an admin links them again.
The same restore is `POST /api/v1/import/restore` with the export as the body.

## Restore into a fresh stack

1. Create and start the stack as above, then stop its container: `docker compose -p openwod stop openwod`.
2. Copy the backup into the volume, replacing the empty database and any journal files:

   ```sh
   docker run --rm -v openwod_openwod-data:/data -v "$PWD":/in alpine sh -c 'rm -f /data/app.sqlite /data/app.sqlite-wal /data/app.sqlite-shm && cp /in/openwod-backup.sqlite /data/app.sqlite && chown 1000:1000 /data/app.sqlite'
   ```

3. Start the container and check `/api/v1/health/ready` reports `persistence: true` and the expected `schemaVersion`.

With the [login](#login) on, give the fresh stack the same two admin variables.
A backup an admin downloaded brings the members back with their passwords, and every device signs in again, since no backup holds a sign-in.
A backup a member downloaded holds the members without their passwords: an admin then sets each one anew under Settings → Members.

The script `scripts/rehearse-restore.sh` runs exactly this against a throwaway stack built from source, with the login on, and checks that a saved workout and a member survive.
Run it before a release.

## Upgrade

Select a newer tested image, re-pull and redeploy the same stack.
Every release also moves the tag `latest`, so a stack with `APP_IMAGE=ghcr.io/YOUR_GITHUB_OWNER/openwod:latest` upgrades by re-pulling the image and redeploying, with no variable to change.
Nothing upgrades by itself: `latest` is fetched only when you re-pull.
A version tag or a digest stays the way to know exactly what runs, and the way back (see Rollback) is to set `APP_IMAGE` to the previous version's tag.
The `/data` volume stays attached.
If the new version carries a schema migration, the server first writes the pre-migration backup under `/data/backups/`, then migrates inside a transaction, then starts serving.
Watch the container logs for the line `Database migrated.` and the health check turning healthy.
Schema version 4 adds the table `live_sessions` for the hand-over between devices and changes no existing table.
Schema version 5 adds the tables `accounts` and `sign_ins` for the [login](#login) and changes no existing table.
An upgrade to it locks nobody out: the login stays off until both admin variables are set.
Schema version 6 adds the table `athletes`, four columns to `sessions` (who trained, and a signature of each scored block, by which bests are compared) and one to `accounts`.
It signs the sessions already stored inside the migration, so on a logbook of some thousand sessions the first start takes a moment longer before the health check turns healthy.
Sessions logged before stay without athletes until somebody assigns them in the logbook.
The JSON export is at format version 2 from 1.10.0 on, which an older OpenWOD refuses to restore.
A running player is not interrupted by a redeploy: its assets are content-hashed and already loaded, and the session is checkpointed on the device.
Still, finish the session first when you can.

## Verify a release

From 1.9.0 on, every release is signed by the workflow that built it, through GitHub, with no key of anyone's involved.
With the [GitHub CLI](https://cli.github.com/), check that an image was built by this repository's release workflow before pulling it:

```sh
gh attestation verify oci://ghcr.io/romanboegli/openwod:v1.9.0 --owner RomanBoegli
```

The static site's zip verifies the same way, `gh attestation verify openwod-static-v1.9.0.zip --owner RomanBoegli`, and the GitHub Release itself with `gh release verify v1.9.0 --repo RomanBoegli/OpenWOD`.
Releases are immutable: once published, a release's tag and zip cannot be changed.
Each release's notes end with these three commands for its own version.

## Rollback

Rolling back is choosing the previous image.
If the previous image understands the current schema, nothing else is needed.
If the schema is newer than that image supports, the old image refuses to start and says so in its log, because it would otherwise misread the data.
Then restore the matching pre-migration backup from `/data/backups/` as above.
Schema version 4 is such a case: a 1.5.x image supports schema version 3 at most and refuses a database that a newer image has migrated.
Going back to 1.5.x therefore needs the backup the server wrote by itself before that migration, `/data/backups/pre-migration-v3-to-v4-<timestamp>.sqlite`.
Schema versions 5 and 6 are another, and both arrive with 1.10.0: a 1.9.x image supports schema version 4 at most, and going back to it needs `/data/backups/pre-migration-v4-to-v6-<timestamp>.sqlite`.
Anything written after that migration is lost by that restore, so decide knowingly.

Stopping or recreating a stack keeps its named volume.
Renaming the stack creates a separate, empty one.

## Local preview from source

```sh
docker compose -f deploy/compose.dev.yaml up --build -d
docker compose -f deploy/compose.dev.yaml logs openwod
docker compose -f deploy/compose.dev.yaml down
```

The preview stack is named `openwod-preview`, binds to loopback on port 8080, and keeps its own volume.
The image build renders the five recorded voices with Piper, about 7000 clips (ten minutes or more the first time, cached afterwards).
Pass `--build-arg CUES=0` to skip them.
With the preview running, `npm run test:production` runs the same real-interval and recorded-voice tests used to gate release images, in all three browser engines.
Set `OPENWOD_PRODUCTION_URL` to test a candidate container on a different URL or port.

## Trusted network only

Without the [login](#login) anyone who can reach the server can read and change its library and logbook.
Keep such a server on your own network or behind an authenticating proxy.
With the login on, serve it over HTTPS before it is reached from anywhere but home, and keep the image up to date.

## Troubleshooting

- Unhealthy at startup: check the container logs, the image architecture, that the host port is free, and that the volume is writable by user 1000.
  A log line starting with `The database was written by a newer OpenWOD` means a rollback hit a newer schema.
- "Server unreachable" in the app header: the browser cannot reach `/api/v1`.
  The library keeps working from the device's cache and uploads later.
  Check the proxy path and the container health.
- The sign-in screen says "Wrong username or password": usernames are in lower case, and the admin's two are the stack variables as they are set now.
  A forgotten admin password is reset by changing `ADMIN_PASSWORD` and redeploying, a member's by an admin under Settings → Members.
- "Too many attempts": five wrong passwords for one username, or twenty from one address, pause the sign-in for 15 minutes.
  A restart of the container clears the count.
  If the whole household is paused together behind a reverse proxy, set `TRUST_PROXY` to the proxy's address, so each device counts for itself.
- "Signed out" in the app header during a workout: the sign-in ended on this device, by Sign out other devices, a new password or an admin.
  The workout plays on, and its result uploads after the next sign-in.
- Every save fails with "This request comes from another site" behind a reverse proxy over plain HTTP: the proxy rewrites the `Host` header, so the address in the browser and the one the server sees differ.
  Let the proxy pass the host on, or serve the app over HTTPS, where the browser says by itself that the request is the page's own.
- The container stops at start with a line naming `ADMIN_USERNAME` or `ADMIN_PASSWORD`: set both or neither, a password of at least 8 characters, and a username no member has.
- The remote says the other device is not listening: that device's screen is off, the app is closed there, or it left the training view.
  Wake it and open the session. Behind a reverse proxy, check that event streams are not buffered.
- A workout shows "Not yet on the server": it waits in the device's outbox.
  It uploads as soon as the server answers, or shows a conflict notice in the library if someone changed the same workout meanwhile.
- No sound: use Test sound in settings.
  Check the browser and device volume.
  The recorded voices need the image built with `CUES=1` (the default).
  The settings page says so when they are missing.
- No screen wake lock: it needs a secure context (HTTPS or localhost) and a supporting browser.
  The app says so in the player.
- Opened over plain HTTP on a LAN address (for example `http://YOUR_SERVER_ADDRESS:8080` on a phone): everything works, including playing a workout, saving and sharing.
  Only two things still need HTTPS, because the browser offers them in a secure context alone: the screen wake lock and the single-tab lock that stops a second tab from controlling the same session.
  The [HTTPS](#https) section gives the container its own certificate for them.
  Without HTTPS the player says so for the wake lock and a second tab is only warned best-effort.
