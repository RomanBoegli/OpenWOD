import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { MasterData } from '../../../packages/domain/src/master-data';
import type { Workout } from '../../../packages/domain/src/schema';
import type { SectionResult, Status } from '../../../packages/engine/src';
import type { BlockSignature } from '../../../packages/domain/src/signature';
import type { SessionAthletes, SessionCorrection, SessionRecord } from '../../../packages/engine/src/records';
import type { Athlete, AthleteLink, AthleteList, AthleteOp } from '../../../packages/household/src/athletes';
import { Household, type HouseholdTables } from '../../../packages/household/src/core';
import { EXPORT_VERSION, parseExportDocument } from '../../../packages/household/src/export';
import { PERMISSIONS, type Account, type Member, type Permission } from '../../../packages/household/src/types';
import { UNASSIGNED, type AssignReport, type SessionAssignment, type SessionQuery } from '../../../packages/household/src/types';
import type { DeviceImport, DeviceImportReport, ExportDocument, LiveCheckpoint, LiveProgress, LiveSession, LiveSessionAck, LiveSessionClaim, LiveSessionItem, LiveSessionList, LiveSessionPut, MasterRow, PackImport, PackImportReport, RestoreReport, SessionListItem, StoredSession, StoredWorkout } from '../../../packages/household/src/types';
import { hashPassword, RENEW_AFTER_MS, SIGN_IN_SECONDS, TOUCH_AFTER_MS, verifyPassword } from './auth';
import { backupTo, isMemory, migrate, openDatabase, schemaVersion } from './db';
import { ApiError, NotFoundError } from './errors';

export type { LiveSessionClaim, LiveSessionPut, PackDecision } from '../../../packages/household/src/types';

interface WorkoutRow { id: string; revision: number; sharing_origin: 'local' | 'imported'; document: string; created_at: string; updated_at: string; archived_at: string | null }
interface SessionRow { id: string; workout_id: string; workout_revision: number; title: string; workout_document: string; started_at: string; finished_at: string; outcome: SessionRecord['outcome']; interrupted: number; modified: number; completion: number; active_ms: number; results: string; events: string; device_id: string; received_at: string; revision: number; athletes: string | null; athlete_a: string | null; athlete_b: string | null; signatures: string | null }
interface AthleteRow { id: string; name: string; document: string; archived_at: string | null; created_at: string; updated_at: string }
/** A live session without its checkpoint, which is only read when a device asks for the bodies. */
interface LiveRow { id: string; workout_id: string; title: string; status: Status; active_ms: number; device_id: string; device_label: string; generation: number; revision: number; progress: string | null; saved_at: string; updated_at: string }
const LIVE_COLUMNS = 'id, workout_id, title, status, active_ms, device_id, device_label, generation, revision, progress, saved_at, updated_at';
/** A live session nobody has written to for this long is forgotten (ENG-15): its device is gone or the session was abandoned. */
const LIVE_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Whole milliseconds for the list; the snapshot is the player's own and is never trusted to hold a number. */
const wholeMs = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

/** The household tables over SQLite (DAT-01). Only ever called inside Store.transaction. */
class SqliteTables implements HouseholdTables {
  constructor(private readonly db: DatabaseSync) {}

  private rowToWorkout(row: WorkoutRow): StoredWorkout {
    return { id: row.id, revision: row.revision, origin: row.sharing_origin, createdAt: row.created_at, updatedAt: row.updated_at, ...(row.archived_at ? { archivedAt: row.archived_at } : {}), document: JSON.parse(row.document) as Workout };
  }

  private rowToSession(row: SessionRow): StoredSession;
  private rowToSession(row: SessionRow, full: false): SessionRecord & { receivedAt: string };
  private rowToSession(row: SessionRow, full = true): SessionRecord & { receivedAt: string } {
    const record: SessionRecord & { receivedAt: string } = {
      id: row.id, workoutId: row.workout_id, workoutRevision: row.workout_revision, title: row.title, startedAt: row.started_at, finishedAt: row.finished_at,
      outcome: row.outcome, interrupted: row.interrupted === 1, modified: row.modified === 1, completion: row.completion, activeMs: row.active_ms,
      results: JSON.parse(row.results) as SectionResult[], events: full ? JSON.parse(row.events) as SessionRecord['events'] : [], deviceId: row.device_id,
      ...(row.athletes ? { athletes: JSON.parse(row.athletes) as SessionAthletes } : {}), ...(row.signatures ? { signatures: JSON.parse(row.signatures) as BlockSignature[] } : {}), revision: row.revision, receivedAt: row.received_at,
    };
    if (full) {
      record.workout = JSON.parse(row.workout_document) as Workout;
      record.corrections = this.corrections(row.id);
    }
    return record;
  }

  private corrections(id: string): SessionCorrection[] {
    const rows = this.db.prepare('SELECT corrected_at, previous_results, note FROM session_corrections WHERE session_id = ? ORDER BY id').all(id) as unknown as { corrected_at: string; previous_results: string; note: string | null }[];
    return rows.map((item): SessionCorrection => ({ correctedAt: item.corrected_at, previousResults: JSON.parse(item.previous_results) as SectionResult[], ...(item.note ? { note: item.note } : {}) }));
  }

  getWorkout(id: string): StoredWorkout | undefined {
    const row = this.db.prepare('SELECT * FROM workouts WHERE id = ?').get(id) as unknown as WorkoutRow | undefined;
    return row ? this.rowToWorkout(row) : undefined;
  }

  listWorkouts(includeArchived: boolean): StoredWorkout[] {
    const rows = this.db.prepare(`SELECT * FROM workouts ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY updated_at DESC, id`).all() as unknown as WorkoutRow[];
    return rows.map(row => this.rowToWorkout(row));
  }

  putWorkout(workout: StoredWorkout): void {
    this.db.prepare(`INSERT INTO workouts (id, revision, title, sharing_origin, document, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, title = excluded.title, sharing_origin = excluded.sharing_origin, document = excluded.document, created_at = excluded.created_at, updated_at = excluded.updated_at, archived_at = excluded.archived_at`)
      .run(workout.id, workout.revision, workout.document.title, workout.origin, JSON.stringify(workout.document), workout.createdAt, workout.updatedAt, workout.archivedAt ?? null);
  }

  getMaster(): MasterRow | undefined {
    const row = this.db.prepare('SELECT revision, document, updated_at FROM master_data WHERE id = 1').get() as unknown as { revision: number; document: string; updated_at: string } | undefined;
    return row ? { revision: row.revision, document: JSON.parse(row.document) as MasterData, updatedAt: row.updated_at } : undefined;
  }

  putMaster(row: MasterRow & { updatedAt: string }): void {
    this.db.prepare('INSERT INTO master_data (id, revision, document, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, document = excluded.document, updated_at = excluded.updated_at').run(row.revision, JSON.stringify(row.document), row.updatedAt);
  }

  hasSession(id: string): boolean { return Boolean(this.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(id)); }

  getSession(id: string): StoredSession | undefined {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRow | undefined;
    return row ? this.rowToSession(row) : undefined;
  }

  /** Writes the record and appends the corrections not yet stored; each correction row keeps the scores it set (the next one's previous, or the current). */
  putSession(session: StoredSession): void {
    this.db.prepare(`INSERT INTO sessions (id, workout_id, workout_revision, title, workout_document, started_at, finished_at, outcome, interrupted, modified, completion, active_ms, results, events, device_id, received_at, revision, athletes, athlete_a, athlete_b, signatures)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET workout_id = excluded.workout_id, workout_revision = excluded.workout_revision, title = excluded.title, workout_document = excluded.workout_document, started_at = excluded.started_at,
        finished_at = excluded.finished_at, outcome = excluded.outcome, interrupted = excluded.interrupted, modified = excluded.modified, completion = excluded.completion, active_ms = excluded.active_ms,
        results = excluded.results, events = excluded.events, device_id = excluded.device_id, received_at = excluded.received_at, revision = excluded.revision,
        athletes = excluded.athletes, athlete_a = excluded.athlete_a, athlete_b = excluded.athlete_b, signatures = excluded.signatures`).run(
      session.id, session.workoutId, session.workoutRevision, session.title, JSON.stringify(session.workout), session.startedAt, session.finishedAt, session.outcome,
      session.interrupted ? 1 : 0, session.modified ? 1 : 0, session.completion, session.activeMs, JSON.stringify(session.results), JSON.stringify(session.events), session.deviceId, session.receivedAt, session.revision,
      ...this.athleteColumns(session.athletes), session.signatures ? JSON.stringify(session.signatures) : null,
    );
    const stored = (this.db.prepare('SELECT COUNT(*) AS n FROM session_corrections WHERE session_id = ?').get(session.id) as { n: number }).n;
    const insert = this.db.prepare('INSERT INTO session_corrections (session_id, corrected_at, previous_results, results, note) VALUES (?, ?, ?, ?, ?)');
    session.corrections.forEach((correction, index) => {
      if (index < stored) return;
      const results = session.corrections[index + 1]?.previousResults ?? session.results;
      insert.run(session.id, correction.correctedAt, JSON.stringify(correction.previousResults), JSON.stringify(results), correction.note ?? null);
    });
  }

  /** Who trained as the row keeps it: the JSON as stored, and each lane's id in a column of its own, to filter by. */
  private athleteColumns(athletes: SessionAthletes | undefined): [string | null, string | null, string | null] {
    return [athletes ? JSON.stringify(athletes) : null, athletes?.A?.id ?? null, athletes?.B?.id ?? null];
  }

  setSessionAthletes(id: string, athletes: SessionAthletes | undefined): void {
    this.db.prepare('UPDATE sessions SET athletes = ?, athlete_a = ?, athlete_b = ? WHERE id = ?').run(...this.athleteColumns(athletes), id);
  }

  listSessions({ limit, before, beforeId, workoutId, athleteId }: SessionQuery & { limit: number }): SessionListItem[] {
    // The page after a row continues behind it in the list's own order (finished_at DESC, id), so rows that tie on time are never skipped.
    const who = athleteId === UNASSIGNED ? 'athlete_a IS NULL AND athlete_b IS NULL' : athleteId ? '(athlete_a = ? OR athlete_b = ?)' : '';
    const where = [before ? (beforeId ? '(finished_at < ? OR (finished_at = ? AND id > ?))' : 'finished_at < ?') : '', workoutId ? 'workout_id = ?' : '', who].filter(Boolean);
    const params = [...(before ? (beforeId ? [before, before, beforeId] : [before]) : []), ...(workoutId ? [workoutId] : []), ...(athleteId && athleteId !== UNASSIGNED ? [athleteId, athleteId] : [])];
    const rows = this.db.prepare(`SELECT * FROM sessions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY finished_at DESC, id LIMIT ?`).all(...params, limit) as unknown as SessionRow[];
    return rows.map(row => { const { events: _events, workout: _workout, ...item } = this.rowToSession(row, false); return item; });
  }

  allSessions(): StoredSession[] {
    const rows = this.db.prepare('SELECT * FROM sessions ORDER BY finished_at DESC, id').all() as unknown as SessionRow[];
    return rows.map(row => this.rowToSession(row));
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM session_corrections WHERE session_id = ?').run(id);
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  isDeletedSession(id: string): boolean { return Boolean(this.db.prepare('SELECT 1 FROM deleted_sessions WHERE id = ?').get(id)); }

  putDeletedSession(row: { id: string; deletedAt: string }): void { this.db.prepare('INSERT INTO deleted_sessions (id, deleted_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING').run(row.id, row.deletedAt); }

  /** The name and the dates are columns, what the athlete chose (loads, levels, maxes) one JSON document. */
  private rowToAthlete(row: AthleteRow): Athlete {
    const { loads, levels, maxes } = JSON.parse(row.document) as Pick<Athlete, 'loads' | 'levels' | 'maxes'>;
    return { id: row.id, name: row.name, loads, levels, maxes, ...(row.archived_at ? { archivedAt: row.archived_at } : {}), createdAt: row.created_at, updatedAt: row.updated_at };
  }

  listAthletes(): Athlete[] { return (this.db.prepare('SELECT * FROM athletes').all() as unknown as AthleteRow[]).map(row => this.rowToAthlete(row)); }

  getAthlete(id: string): Athlete | undefined {
    const row = this.db.prepare('SELECT * FROM athletes WHERE id = ?').get(id) as unknown as AthleteRow | undefined;
    return row ? this.rowToAthlete(row) : undefined;
  }

  putAthlete(athlete: Athlete): void {
    this.db.prepare(`INSERT INTO athletes (id, name, document, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, document = excluded.document, archived_at = excluded.archived_at, created_at = excluded.created_at, updated_at = excluded.updated_at`)
      .run(athlete.id, athlete.name, JSON.stringify({ loads: athlete.loads, levels: athlete.levels, maxes: athlete.maxes }), athlete.archivedAt ?? null, athlete.createdAt, athlete.updatedAt);
  }

  /** Everything but the tombstones in deleted_sessions, which outlive a restore (DAT-14). */
  clear(): void { this.db.exec('DELETE FROM session_corrections; DELETE FROM sessions; DELETE FROM master_data; DELETE FROM workouts; DELETE FROM athletes;'); }
}

/**
 * The household datastore on SQLite: the semantics live in packages/household (Household), this class owns the
 * database file, its migrations and backups, and runs every operation in one transaction.
 */
export class Store {
  private depth = 0;
  private readonly core: Household;
  private constructor(readonly db: DatabaseSync, readonly path: string, private readonly now: () => Date, private readonly backupOption?: string) { this.core = new Household(new SqliteTables(db), now); }

  static async open(path: string, { appVersion = '0.0.0', backupDir, now = () => new Date() }: { appVersion?: string; backupDir?: string; now?: () => Date } = {}): Promise<{ store: Store; migration: { from: number; to: number; backup?: string } }> {
    const db = openDatabase(path);
    try {
      const migration = await migrate(db, { path, appVersion, backupDir, now });
      return { store: new Store(db, path, now, backupDir), migration };
    } catch (error) { db.close(); throw error; }
  }

  close() { this.db.close(); }
  get schemaVersion(): number { return schemaVersion(this.db); }
  /** Where pre-migration and pre-restore copies go: the `backupDir` option, else `backups/` beside the database file; empty in memory. */
  get backupDir(): string { return isMemory(this.path) ? '' : this.backupOption ?? join(dirname(this.path), 'backups'); }

  /** One transaction around a write; nested calls join the outer one, so an import is all or nothing. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) { this.depth++; try { return fn(); } finally { this.depth--; } }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try { const result = fn(); this.db.exec('COMMIT'); return result; } catch (error) { this.db.exec('ROLLBACK'); throw error; } finally { this.depth = 0; }
  }

  listWorkouts(includeArchived = false): StoredWorkout[] { return this.transaction(() => this.core.listWorkouts(includeArchived)); }
  getWorkout(id: string): StoredWorkout | undefined { return this.transaction(() => this.core.getWorkout(id)); }
  /** All ids a new workout must avoid: stored (even archived) and bundled ones. */
  takenIds(): Set<string> { return this.transaction(() => this.core.takenIds()); }
  putWorkout(document: Workout, expectedRevision: number | undefined, origin: 'local' | 'imported' = 'local'): { created: boolean; revision: number; updatedAt: string } { return this.transaction(() => this.core.putWorkout(document, expectedRevision, origin)); }
  archiveWorkout(id: string, expectedRevision?: number): void { this.transaction(() => this.core.archiveWorkout(id, expectedRevision)); }

  getMasterData(): { revision: number; document: MasterData; updatedAt?: string } { return this.transaction(() => this.core.getMasterData()); }
  putMasterData(document: MasterData, expectedRevision: number | undefined): { revision: number; updatedAt: string } { return this.transaction(() => this.core.putMasterData(document, expectedRevision)); }

  /** Every athlete by name, and on a server with a login the account each one is linked to (LIB-10). */
  listAthletes(): AthleteList {
    return this.transaction(() => {
      const athletes = this.core.listAthletes();
      const links: Record<string, AthleteLink> = {};
      if (this.loginRequired) for (const row of this.db.prepare('SELECT id, name, athlete_id FROM accounts WHERE athlete_id IS NOT NULL').all() as unknown as { id: string; name: string; athlete_id: string }[]) links[row.athlete_id] = { accountId: row.id, name: row.name };
      return { athletes, links };
    });
  }
  getAthlete(id: string): Athlete | undefined { return this.transaction(() => this.core.getAthlete(id)); }
  athleteOp(operation: AthleteOp): Athlete { return this.transaction(() => this.core.athleteOp(operation)); }

  /**
   * The household's settings (theme, sounds, names, units, equipment, difficulty): one document every device follows.
   * The last write wins, so there is no expected revision. A missing row reads as revision 0 with no document.
   */
  getSettings(): { revision: number; document?: Record<string, unknown>; updatedAt?: string } {
    const row = this.db.prepare('SELECT revision, document, updated_at FROM settings WHERE id = 1').get() as unknown as { revision: number; document: string; updated_at: string } | undefined;
    return row ? { revision: row.revision, document: JSON.parse(row.document) as Record<string, unknown>, updatedAt: row.updated_at } : { revision: 0 };
  }
  putSettings(document: Record<string, unknown>): { revision: number; updatedAt: string } {
    return this.transaction(() => {
      const revision = this.getSettings().revision + 1;
      const updatedAt = this.now().toISOString();
      this.db.prepare('INSERT INTO settings (id, revision, document, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, document = excluded.document, updated_at = excluded.updated_at').run(revision, JSON.stringify(document), updatedAt);
      return { revision, updatedAt };
    });
  }

  /**
   * Stores a finished session and ends its live row (ENG-15). An aborted record from a device that no longer controls
   * the live row is acknowledged but not stored: a device that was taken over and then ends its stale copy must not put
   * that where the continuing device's result will go (the id is stored once, DAT-03). A completed or capped record is
   * a workout somebody did finish, typically offline before another device took a stale copy over, and is kept.
   */
  putSession(record: SessionRecord & { workout: Workout }): 'created' | 'existing' {
    return this.transaction(() => {
      const live = this.liveRow(record.id);
      if (live && live.device_id !== record.deviceId && record.outcome === 'aborted') return 'existing';
      const stored = this.core.putSession(record);
      if (live) this.dropLive(record.id);
      return stored;
    });
  }
  listSessions(query: SessionQuery = {}): SessionListItem[] { return this.transaction(() => this.core.listSessions(query)); }
  assignSessions(ids: string[], assignment: SessionAssignment): AssignReport { return this.transaction(() => this.core.assignSessions(ids, assignment)); }
  getSession(id: string): StoredSession | undefined { return this.transaction(() => this.core.getSession(id)); }
  correctSession(id: string, results: SectionResult[], note: string | undefined, expectedRevision: number | undefined): { revision: number } { return this.transaction(() => this.core.correctSession(id, results, note, expectedRevision)); }
  /** Deletes a session with its corrections and keeps a tombstone of the id (DAT-14); a live row of that id goes with it. */
  deleteSession(id: string): 'deleted' | 'absent' { return this.transaction(() => { const result = this.core.deleteSession(id); this.dropLive(id); return result; }); }

  // ---- Live sessions (ENG-15) ------------------------------------------------------------------------------
  // Hand-over between devices, server shape only: like the settings these rows are plain SQL here and not part of the
  // household core, an export or a restore. One device controls a session; only it may write, any device may claim.

  private liveItem(row: LiveRow): LiveSessionItem {
    return { id: row.id, workoutId: row.workout_id, title: row.title, status: row.status, activeMs: row.active_ms, deviceId: row.device_id, deviceLabel: row.device_label, generation: row.generation, revision: row.revision, savedAt: row.saved_at, updatedAt: row.updated_at };
  }
  /** Forgets the rows no device has written to for 12 hours. Every live-session read runs it first, so no timer is needed. */
  private pruneLive(): void { this.db.prepare('DELETE FROM live_sessions WHERE updated_at < ?').run(new Date(this.now().getTime() - LIVE_SESSION_TTL_MS).toISOString()); }
  private liveRow(id: string): LiveRow | undefined {
    this.pruneLive();
    return this.db.prepare(`SELECT ${LIVE_COLUMNS} FROM live_sessions WHERE id = ?`).get(id) as unknown as LiveRow | undefined;
  }
  private dropLive(id: string): void { this.db.prepare('DELETE FROM live_sessions WHERE id = ?').run(id); }
  /** A session that was uploaded or deleted is over for good: no checkpoint of it is taken any more. */
  private refuseFinished(id: string): void {
    if (this.db.prepare('SELECT 1 FROM sessions WHERE id = ? UNION ALL SELECT 1 FROM deleted_sessions WHERE id = ?').get(id, id)) throw new ApiError(409, 'SESSION_FINISHED', 'This session is already finished.');
  }

  /** Every live session without its bodies, the one written to last first, with the server's clock to tell their age by. */
  listLiveSessions(): LiveSessionList {
    return this.transaction(() => {
      this.pruneLive();
      const rows = this.db.prepare(`SELECT ${LIVE_COLUMNS} FROM live_sessions ORDER BY updated_at DESC, id`).all() as unknown as LiveRow[];
      return { now: this.now().toISOString(), sessions: rows.map(row => this.liveItem(row)) };
    });
  }

  /** One live session with its checkpoint and, when one extends that checkpoint, its progress record. */
  getLiveSession(id: string): LiveSession | undefined {
    return this.transaction(() => {
      const row = this.liveRow(id);
      if (!row) return undefined;
      const { checkpoint } = this.db.prepare('SELECT checkpoint FROM live_sessions WHERE id = ?').get(id) as { checkpoint: string };
      return { ...this.liveItem(row), checkpoint: JSON.parse(checkpoint) as LiveCheckpoint, ...(row.progress ? { progress: JSON.parse(row.progress) as LiveProgress } : {}) };
    });
  }

  /**
   * Takes what the controlling device sends. The first checkpoint creates the row with its sender as the controller;
   * afterwards any other device gets SESSION_TAKEN_OVER with the controller's name, and a finished or deleted id gets
   * SESSION_FINISHED. A checkpoint saved before the stored one is ignored (requests may arrive out of order), unless
   * it carries a higher revision: after a hand-over the new controller's clock may be behind the old one's. A
   * progress record is kept only while it names the stored checkpoint revision, so the two are never combined wrongly.
   */
  putLiveSession(id: string, { deviceId, deviceLabel, checkpoint, progress }: LiveSessionPut): LiveSessionAck & { created: boolean } {
    return this.transaction(() => {
      this.refuseFinished(id);
      const stamp = this.now().toISOString();
      const row = this.liveRow(id);
      if (!row) {
        if (!checkpoint) throw new NotFoundError(`Live session "${id}"`);
        const kept = progress?.checkpointRevision === checkpoint.revision ? progress : undefined;
        this.db.prepare('INSERT INTO live_sessions (id, workout_id, title, status, active_ms, device_id, device_label, generation, revision, checkpoint, progress, saved_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)').run(
          id, checkpoint.workoutId, checkpoint.workout.title, checkpoint.status, Math.max(wholeMs(checkpoint.snapshot.activeMs), wholeMs(kept?.activeMs)), deviceId, deviceLabel, checkpoint.revision, JSON.stringify(checkpoint), kept ? JSON.stringify(kept) : null, checkpoint.savedAt, stamp,
        );
        return { id, generation: 1, revision: checkpoint.revision, savedAt: checkpoint.savedAt, created: true };
      }
      if (row.device_id !== deviceId) throw new ApiError(409, 'SESSION_TAKEN_OVER', `This session continues on ${row.device_label}.`, undefined, { controller: { deviceId: row.device_id, deviceLabel: row.device_label, generation: row.generation } });
      // The engine's revision only grows within a session, hand-overs included: a higher one is newer whatever the clock
      // of the device that saved it says, a lower one is a request that arrived late; the time decides a tie only.
      const fresh = checkpoint && (checkpoint.revision > row.revision || (checkpoint.revision === row.revision && checkpoint.savedAt >= row.saved_at)) ? checkpoint : undefined;
      const revision = fresh?.revision ?? row.revision;
      const naming = (record?: LiveProgress) => record?.checkpointRevision === revision ? record : undefined;
      // The stored record extended the checkpoint it came with: a new checkpoint starts over, even at the same revision.
      const held = fresh || !row.progress ? undefined : naming(JSON.parse(row.progress) as LiveProgress);
      const sent = naming(progress);
      const kept = sent && held && sent.savedAt < held.savedAt ? held : sent ?? held;
      if (fresh) this.db.prepare('UPDATE live_sessions SET workout_id = ?, title = ?, status = ?, revision = ?, checkpoint = ?, saved_at = ? WHERE id = ?').run(fresh.workoutId, fresh.workout.title, fresh.status, fresh.revision, JSON.stringify(fresh), fresh.savedAt, id);
      this.db.prepare('UPDATE live_sessions SET active_ms = ?, device_label = ?, progress = ?, updated_at = ? WHERE id = ?').run(Math.max(fresh ? wholeMs(fresh.snapshot.activeMs) : row.active_ms, wholeMs(kept?.activeMs)), deviceLabel, kept ? JSON.stringify(kept) : null, stamp, id);
      return { id, generation: row.generation, revision, savedAt: fresh?.savedAt ?? row.saved_at, created: false };
    });
  }

  /**
   * Hands the session to the calling device: it becomes the controller, the generation goes up by one, and the stored
   * checkpoint and progress come back for it to continue from. The previous controller learns of it from its next
   * write. A device claiming what it already controls (a repeated request) changes nothing.
   */
  claimLiveSession(id: string, { deviceId, deviceLabel }: LiveSessionClaim): LiveSession {
    return this.transaction(() => {
      this.refuseFinished(id);
      const row = this.liveRow(id);
      if (!row) throw new NotFoundError(`Live session "${id}"`);
      this.db.prepare('UPDATE live_sessions SET device_id = ?, device_label = ?, generation = ?, updated_at = ? WHERE id = ?').run(deviceId, deviceLabel, row.device_id === deviceId ? row.generation : row.generation + 1, this.now().toISOString(), id);
      return this.getLiveSession(id)!;
    });
  }

  /**
   * Discards a live session. Idempotent; a session that still runs somewhere appears again with its next checkpoint.
   * Any device may discard. With `deviceId` the row goes only while that device controls it: a device ending its own
   * session without a record to upload must not remove the row of the device that has since taken it over.
   */
  deleteLiveSession(id: string, deviceId?: string): void {
    this.transaction(() => { if (deviceId === undefined) this.dropLive(id); else this.db.prepare('DELETE FROM live_sessions WHERE id = ? AND device_id = ?').run(id, deviceId); });
  }

  importDevice(payload: DeviceImport): DeviceImportReport { return this.transaction(() => this.core.importDevice(payload)); }
  importPack(payload: PackImport): PackImportReport { return this.transaction(() => this.core.importPack(payload)); }

  /** The JSON export: one consistent read of everything. */
  exportAll(): ExportDocument { return this.transaction(() => this.core.exportAll(this.schemaVersion)); }

  /**
   * Replaces the household with a backup (DAT-11). The value is validated first; a file-backed database is then
   * copied to `pre-restore-<timestamp>.sqlite` under the backup directory before one transaction replaces everything.
   * The live sessions go too (ENG-15): they belong to the household that was replaced. The athletes are replaced with
   * the rest (DAT-16), and an account linked to one that is gone is linked to nobody.
   */
  async restore(value: unknown): Promise<RestoreReport & { backup?: string }> {
    const document = parseExportDocument(value, EXPORT_VERSION);
    let backup: string | undefined;
    if (!isMemory(this.path)) {
      backup = join(this.backupDir, `pre-restore-${this.now().toISOString().replace(/[:.]/g, '-')}.sqlite`);
      await this.backupTo(backup);
    }
    // The accounts stay as they are (DAT-15), but a link to an athlete the backup does not hold points at nobody.
    const report = this.transaction(() => { const restored = this.core.restore(document); this.db.exec('DELETE FROM live_sessions; UPDATE accounts SET athlete_id = NULL WHERE athlete_id IS NOT NULL AND athlete_id NOT IN (SELECT id FROM athletes);'); return restored; });
    return { ...report, ...(backup ? { backup } : {}) };
  }

  backupTo(path: string): Promise<void> { return backupTo(this.db, path); }

  /**
   * A copy for download (GET /api/v1/backup): the whole database without its sign-ins, which belong to the devices of
   * this server and would only go stale in a copy. Password hashes stay for an admin, so a stack restored from the file
   * keeps its members, and leave for anyone else: nobody but an admin carries the household's hashes away.
   */
  async downloadCopy(path: string, { withPasswords }: { withPasswords: boolean }): Promise<void> {
    await this.backupTo(path);
    const copy = new DatabaseSync(path);
    try {
      // The copy is one file when it is sent: no write-ahead log beside it.
      copy.exec('PRAGMA journal_mode = DELETE; DELETE FROM sign_ins;');
      if (!withPasswords) copy.exec("UPDATE accounts SET password_hash = ''");
      copy.exec('VACUUM');
    } finally { copy.close(); }
  }

  // ---- Accounts and sign-ins (NFR-09, API-04) ----------------------------------------------------------------
  // Server shape only and plain SQL here, like the settings and the live sessions: no part of the household core, of
  // an export or of a restore, so restoring a backup never changes who may sign in.

  /** Whether this server asks for a sign-in: once its admin is set from the stack variables (ensureAdmin). */
  loginRequired = false;

  private account(row: AccountRow): StoredAccount {
    let permissions: Permission[] = [];
    try { const stored = JSON.parse(row.permissions) as unknown; if (Array.isArray(stored)) permissions = PERMISSIONS.filter(permission => stored.includes(permission)); } catch { /* an unreadable list grants nothing */ }
    return { id: row.id, username: row.username, name: row.name, admin: row.admin === 1, bootstrap: row.bootstrap === 1, permissions, ...(row.athlete_id ? { athleteId: row.athlete_id } : {}), passwordHash: row.password_hash, createdAt: row.created_at };
  }
  accountById(id: string): StoredAccount | undefined {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as unknown as AccountRow | undefined;
    return row && this.account(row);
  }
  accountByUsername(username: string): StoredAccount | undefined {
    const row = this.db.prepare('SELECT * FROM accounts WHERE username = ?').get(username) as unknown as AccountRow | undefined;
    return row && this.account(row);
  }
  /** Every member, the admins first, with how many devices each is signed in on and when one was last used. */
  listMembers(): Member[] {
    this.pruneSignIns();
    const rows = this.db.prepare('SELECT a.*, COUNT(s.token_hash) AS sign_ins, MAX(s.last_used_at) AS last_used_at FROM accounts a LEFT JOIN sign_ins s ON s.account_id = a.id GROUP BY a.id ORDER BY a.bootstrap DESC, a.admin DESC, a.name COLLATE NOCASE, a.id').all() as unknown as (AccountRow & { sign_ins: number; last_used_at: string | null })[];
    return rows.map(row => { const { passwordHash: _hash, ...account } = this.account(row); return { ...account, signIns: row.sign_ins, ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}) }; });
  }
  /** An account trains as an athlete of this household, and an athlete is one account's at most (LIB-10). */
  private linkable(athleteId: string, accountId?: string): void {
    if (!this.core.getAthlete(athleteId)) throw new ApiError(400, 'UNKNOWN_ATHLETE', `Athlete "${athleteId}" is not in this household.`, '/athleteId');
    const holder = this.db.prepare('SELECT id, name FROM accounts WHERE athlete_id = ? AND id <> ?').get(athleteId, accountId ?? '') as unknown as { id: string; name: string } | undefined;
    if (holder) throw new ApiError(409, 'ATHLETE_LINKED', `${holder.name} already trains as this athlete.`, '/athleteId');
  }
  createAccount({ username, name, passwordHash, admin = false, bootstrap = false, permissions = [...PERMISSIONS], athleteId }: { username: string; name: string; passwordHash: string; admin?: boolean; bootstrap?: boolean; permissions?: Permission[]; athleteId?: string | null }): StoredAccount {
    return this.transaction(() => {
      if (this.accountByUsername(username)) throw new ApiError(409, 'USERNAME_TAKEN', `The username "${username}" is taken.`, '/username');
      if (athleteId) this.linkable(athleteId);
      const id = randomUUID();
      const stamp = this.now().toISOString();
      this.db.prepare('INSERT INTO accounts (id, username, name, password_hash, admin, bootstrap, permissions, athlete_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, username, name, passwordHash, admin ? 1 : 0, bootstrap ? 1 : 0, JSON.stringify(permissions), athleteId ?? null, stamp, stamp);
      return this.accountById(id)!;
    });
  }
  /** `athleteId` links the account to an athlete, `null` to nobody, and left out it stays as it is. */
  updateAccount(id: string, change: { username?: string; name?: string; passwordHash?: string; admin?: boolean; permissions?: Permission[]; athleteId?: string | null }): StoredAccount {
    return this.transaction(() => {
      const current = this.accountById(id);
      if (!current) throw new NotFoundError(`Member "${id}"`);
      if (change.username !== undefined && change.username !== current.username && this.accountByUsername(change.username)) throw new ApiError(409, 'USERNAME_TAKEN', `The username "${change.username}" is taken.`, '/username');
      if (change.athleteId && change.athleteId !== current.athleteId) this.linkable(change.athleteId, id);
      this.db.prepare('UPDATE accounts SET username = ?, name = ?, password_hash = ?, admin = ?, permissions = ?, athlete_id = ?, updated_at = ? WHERE id = ?').run(
        change.username ?? current.username, change.name ?? current.name, change.passwordHash ?? current.passwordHash, (change.admin ?? current.admin) ? 1 : 0, JSON.stringify(change.permissions ?? current.permissions),
        change.athleteId === undefined ? current.athleteId ?? null : change.athleteId, this.now().toISOString(), id,
      );
      return this.accountById(id)!;
    });
  }
  /** Removes a member with every sign-in of theirs. What they logged stays: it is the household's. Answers the sign-ins that ended. */
  deleteAccount(id: string): string[] {
    return this.transaction(() => { const ended = this.endSignIns(id); this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id); return ended; });
  }

  private pruneSignIns(): void { this.db.prepare('DELETE FROM sign_ins WHERE last_used_at < ?').run(new Date(this.now().getTime() - SIGN_IN_SECONDS * 1000).toISOString()); }
  createSignIn(accountId: string, tokenHash: string, deviceLabel: string): void {
    const stamp = this.now().toISOString();
    this.pruneSignIns();
    this.db.prepare('INSERT INTO sign_ins (token_hash, account_id, device_label, created_at, renewed_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)').run(tokenHash, accountId, deviceLabel, stamp, stamp, stamp);
  }
  /**
   * The account a token signs in, while the sign-in was used within the cookie's lifetime, and the note of this use.
   * The last use is written at most once a minute, since a running device asks every few seconds. `renewed` says once
   * a day that the cookie is due to be sent again, so a device in use never reaches its end.
   */
  useSignIn(tokenHash: string): { account: StoredAccount; renewed: boolean } | undefined {
    const row = this.db.prepare('SELECT account_id, renewed_at, last_used_at FROM sign_ins WHERE token_hash = ?').get(tokenHash) as unknown as { account_id: string; renewed_at: string; last_used_at: string } | undefined;
    const now = this.now().getTime();
    if (!row || new Date(row.last_used_at).getTime() < now - SIGN_IN_SECONDS * 1000) return undefined;
    const account = this.accountById(row.account_id);
    if (!account) return undefined;
    const stamp = new Date(now).toISOString();
    const renewed = now - new Date(row.renewed_at).getTime() > RENEW_AFTER_MS;
    if (renewed) this.db.prepare('UPDATE sign_ins SET renewed_at = ?, last_used_at = ? WHERE token_hash = ?').run(stamp, stamp, tokenHash);
    else if (now - new Date(row.last_used_at).getTime() > TOUCH_AFTER_MS) this.db.prepare('UPDATE sign_ins SET last_used_at = ? WHERE token_hash = ?').run(stamp, tokenHash);
    return { account, renewed };
  }
  endSignIn(tokenHash: string): void { this.db.prepare('DELETE FROM sign_ins WHERE token_hash = ?').run(tokenHash); }
  /** Ends every sign-in of an account, or every one but `except` (this device's). Answers the ones that ended, whose open streams then close. */
  endSignIns(accountId: string, except?: string): string[] {
    return this.transaction(() => {
      const rows = this.db.prepare('SELECT token_hash FROM sign_ins WHERE account_id = ? AND token_hash <> ?').all(accountId, except ?? '') as unknown as { token_hash: string }[];
      this.db.prepare('DELETE FROM sign_ins WHERE account_id = ? AND token_hash <> ?').run(accountId, except ?? '');
      return rows.map(row => row.token_hash);
    });
  }

  /**
   * The admin the stack variables name (DEP-20), brought in step at every start and found by its flag, not its name:
   * a new ADMIN_USERNAME renames it. Its password is hashed again only when ADMIN_PASSWORD no longer matches what is
   * stored, and that signs its devices out, so a plain restart signs out nobody. A username a member already has is
   * refused with the variable's name. From here on the server asks for a sign-in.
   */
  async ensureAdmin(username: string, password: string): Promise<'created' | 'updated' | 'unchanged'> {
    const row = this.db.prepare('SELECT * FROM accounts WHERE bootstrap = 1').get() as unknown as AccountRow | undefined;
    const current = row && this.account(row);
    const taken = this.accountByUsername(username);
    if (taken && taken.id !== current?.id) throw new Error(`ADMIN_USERNAME names "${username}", which is a member's username already. Choose another, or rename that member first.`);
    let result: 'created' | 'updated' | 'unchanged' = 'unchanged';
    if (!current) {
      this.createAccount({ username, name: username, passwordHash: await hashPassword(password), admin: true, bootstrap: true });
      result = 'created';
    } else {
      const samePassword = await verifyPassword(password, current.passwordHash);
      if (!samePassword || current.username !== username || !current.admin) {
        const passwordHash = samePassword ? undefined : await hashPassword(password);
        this.transaction(() => { this.updateAccount(current.id, { username, admin: true, ...(passwordHash ? { passwordHash } : {}) }); if (passwordHash) this.endSignIns(current.id); });
        result = 'updated';
      }
    }
    this.loginRequired = true;
    return result;
  }
}

interface AccountRow { id: string; username: string; name: string; password_hash: string; admin: number; bootstrap: number; permissions: string; athlete_id: string | null; created_at: string; updated_at: string }
/** An account as the server holds it: what the app sees of it, and its password hash. */
export interface StoredAccount extends Account { passwordHash: string; createdAt: string }
