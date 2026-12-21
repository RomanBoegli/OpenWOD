import { appVersion, createServer } from './app';
import { readConfig } from './config';
import { SchemaNewerError } from './db';
import { watchReleases, type ReleaseWatch } from './release';
import { Store } from './store';

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig();
} catch (error) {
  // DEP-07: a misconfigured variable stops the container with one line naming it, not a stack trace.
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
const version = appVersion();
let opened: Awaited<ReturnType<typeof Store.open>>;
try {
  opened = await Store.open(config.databasePath, { appVersion: version });
} catch (error) {
  // DAT-08: never serve against a schema this build does not understand.
  console.error(error instanceof SchemaNewerError ? error.message : `Could not open the database at ${config.databasePath}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
const { store, migration } = opened;
let admin: Awaited<ReturnType<typeof store.ensureAdmin>> | undefined;
try {
  if (config.admin) admin = await store.ensureAdmin(config.admin.username, config.admin.password);
} catch (error) {
  // DEP-07 again: an admin name a member already has stops the container with the variable's name.
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
let releases: ReleaseWatch | undefined;
const app = await createServer({ logger: { level: config.logLevel }, trustProxy: config.trustProxy, store, scopes: config.testScopes, version, release: () => releases?.newer(), ...(config.webRoot ? { webRoot: config.webRoot } : {}), ...(config.https ? { https: config.https } : {}) });
if (migration.to !== migration.from) app.log.info({ from: migration.from, to: migration.to, backup: migration.backup }, 'Database migrated.');
app.log.info({ path: config.databasePath, schemaVersion: store.schemaVersion, version }, 'Datastore ready.');
if (config.admin) app.log.info({ admin: config.admin.username, account: admin }, 'Login is on: every device signs in.');
else app.log.warn('No ADMIN_USERNAME and ADMIN_PASSWORD: this server runs without a login. Anyone who can reach it can read and change its library and logbook.');
// The test server never asks: its browser tests hand the page a release of their own.
if (config.releaseCheck && !config.testScopes) {
  releases = watchReleases({ version, onMiss: reason => app.log.debug({ reason }, 'The latest release could not be read.') });
  app.log.info('Asks GitHub once a day for the latest release (RELEASE_CHECK=false leaves that out).');
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { releases?.stop(); void app.close().then(() => store.close()).catch(error => { app.log.error(error); process.exitCode = 1; }); });
await app.listen({ host: config.host, port: config.port });
