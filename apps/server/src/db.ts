import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { blockSignatures } from '../../../packages/domain/src/signature';

/**
 * The SQLite datastore (DAT-01) and its versioned migrations (DAT-08). Every migration runs in its own transaction;
 * a database written by a newer schema is refused rather than reinterpreted, and an existing file is backed up with
 * the SQLite backup API before any migration touches it (DAT-07).
 */
export interface Migration { version: number; name: string; up: string; /** Runs after `up`, in its transaction, for what SQL alone cannot write. */ then?: (db: DatabaseSync) => void }

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'workouts, master data, sessions, corrections',
    up: `
      CREATE TABLE workouts (
        id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        title TEXT NOT NULL,
        sharing_origin TEXT NOT NULL DEFAULT 'local',
        document TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE INDEX workouts_updated ON workouts(updated_at DESC);
      CREATE TABLE master_data (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        document TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        workout_id TEXT NOT NULL,
        workout_revision INTEGER NOT NULL,
        title TEXT NOT NULL,
        workout_document TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'capped', 'aborted')),
        interrupted INTEGER NOT NULL DEFAULT 0,
        modified INTEGER NOT NULL DEFAULT 0,
        completion REAL NOT NULL,
        active_ms INTEGER NOT NULL,
        results TEXT NOT NULL,
        events TEXT NOT NULL,
        device_id TEXT NOT NULL,
        received_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX sessions_finished ON sessions(finished_at DESC);
      CREATE INDEX sessions_workout ON sessions(workout_id, finished_at DESC);
      CREATE TABLE session_corrections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        corrected_at TEXT NOT NULL,
        previous_results TEXT NOT NULL,
        results TEXT NOT NULL,
        note TEXT
      );
    `,
  },
  {
    version: 2,
    name: 'household settings',
    up: `
      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        document TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: 'deleted sessions',
    // Additive: the tombstones of deleted session ids (DAT-14), so a later upload of one is acknowledged and not stored.
    up: `
      CREATE TABLE deleted_sessions (
        id TEXT PRIMARY KEY,
        deleted_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: 'live sessions',
    // Additive: the running session of each device with its last checkpoint and progress record (ENG-15), so another
    // device can continue it. Rows are short-lived: gone when the session is finished, discarded or 12 hours stale.
    up: `
      CREATE TABLE live_sessions (
        id TEXT PRIMARY KEY,
        workout_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        active_ms INTEGER NOT NULL,
        device_id TEXT NOT NULL,
        device_label TEXT NOT NULL,
        generation INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        checkpoint TEXT NOT NULL,
        progress TEXT,
        saved_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: 'accounts and sign-ins',
    // Additive: who may sign in (NFR-09) and on which devices. A password is kept as its scrypt hash and a sign-in as
    // the SHA-256 of its token, so the file alone signs nobody in. Server shape only: no export or restore carries these.
    up: `
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        admin INTEGER NOT NULL DEFAULT 0,
        bootstrap INTEGER NOT NULL DEFAULT 0,
        permissions TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE sign_ins (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        device_label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        renewed_at TEXT NOT NULL,
        last_used_at TEXT NOT NULL
      );
      CREATE INDEX sign_ins_account ON sign_ins(account_id);
    `,
  },
  {
    version: 6,
    name: 'athletes, who trained, block signatures',
    // Additive: the athletes of the household (LIB-10), who trained in a session by lane (ENG-17) with plain columns to
    // filter by, the signatures of a session's scored blocks (DAT-16) and the athlete an account trains as. Sessions
    // stored before stay unassigned, and get the signatures of their own snapshot here, once.
    up: `
      CREATE TABLE athletes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        document TEXT NOT NULL,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      ALTER TABLE sessions ADD COLUMN athletes TEXT;
      ALTER TABLE sessions ADD COLUMN athlete_a TEXT;
      ALTER TABLE sessions ADD COLUMN athlete_b TEXT;
      ALTER TABLE sessions ADD COLUMN signatures TEXT;
      CREATE INDEX sessions_athlete_a ON sessions(athlete_a, finished_at DESC);
      CREATE INDEX sessions_athlete_b ON sessions(athlete_b, finished_at DESC);
      ALTER TABLE accounts ADD COLUMN athlete_id TEXT;
    `,
    then(db) {
      const ids = (db.prepare('SELECT id FROM sessions ORDER BY workout_id, workout_revision').all() as unknown as { id: string }[]).map(row => row.id);
      const read = db.prepare('SELECT workout_document FROM sessions WHERE id = ?');
      const write = db.prepare('UPDATE sessions SET signatures = ? WHERE id = ?');
      // One snapshot at a time: a household's years of sessions never sit in memory together. A household repeats its
      // workouts, so the snapshot before is often this one again, and is signed once.
      let last: { document: string; signatures: string } | undefined;
      for (const id of ids) {
        const { workout_document: document } = read.get(id) as { workout_document: string };
        if (last?.document !== document) {
          let signatures: ReturnType<typeof blockSignatures> = [];
          try { signatures = blockSignatures(JSON.parse(document) as Parameters<typeof blockSignatures>[0]); } catch { /* a snapshot nobody can read has no scored block to compare */ }
          last = { document, signatures: JSON.stringify(signatures) };
        }
        write.run(last.signatures, id);
      }
    },
  },
];
const latestSchemaVersion = () => MIGRATIONS[MIGRATIONS.length - 1].version;

export class SchemaNewerError extends Error {
  constructor(readonly found: number, readonly supported: number) {
    super(`The database was written by a newer OpenWOD (schema version ${found}; this build supports up to ${supported}). Update the image, or restore the pre-migration backup from /data/backups before rolling back.`);
    this.name = 'SchemaNewerError';
  }
}

export const isMemory = (path: string) => path === ':memory:' || path.startsWith('file::memory:');

export function openDatabase(path: string): DatabaseSync {
  if (!isMemory(path)) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (!isMemory(path)) db.exec('PRAGMA journal_mode = WAL;');
  return db;
}

export function schemaVersion(db: DatabaseSync): number {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return 0;
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number | null };
  return row.version ?? 0;
}

export async function backupTo(db: DatabaseSync, path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  await backup(db, path);
}

export interface MigrateOptions { path: string; appVersion: string; backupDir?: string; now?: () => Date }

/** Brings the database to the latest schema, backing up an existing file first. Returns the versions it went from and to. */
export async function migrate(db: DatabaseSync, { path, appVersion, backupDir, now = () => new Date() }: MigrateOptions): Promise<{ from: number; to: number; backup?: string }> {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)');
  const latest = latestSchemaVersion();
  const from = schemaVersion(db);
  if (from > latest) throw new SchemaNewerError(from, latest);
  const pending = MIGRATIONS.filter(migration => migration.version > from);
  if (!pending.length) return { from, to: from };
  let backupPath: string | undefined;
  if (from > 0 && !isMemory(path)) {
    backupPath = join(backupDir ?? join(dirname(path), 'backups'), `pre-migration-v${from}-to-v${latest}-${now().toISOString().replace(/[:.]/g, '-')}.sqlite`);
    await backupTo(db, backupPath);
  }
  for (const migration of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.up);
      migration.then?.(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at, app_version) VALUES (?, ?, ?, ?)').run(migration.version, migration.name, now().toISOString(), appVersion);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { from, to: latest, ...(backupPath ? { backup: backupPath } : {}) };
}
