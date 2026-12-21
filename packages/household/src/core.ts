import { bundledWorkouts } from '../../domain/src/bundled';
import { compileWorkout } from '../../domain/src/compiler';
import { freeWorkoutId, QUICK_TIMER_ID, slugify } from '../../domain/src/library';
import { builtInCollections, COLLECTION_LIMIT, emptyMasterData, isEmptyMasterData, mergeMasterData, sanitiseMasterData, type Collection, type MasterData } from '../../domain/src/master-data';
import type { Workout } from '../../domain/src/schema';
import { parseWorkout } from '../../domain/src/validate';
import type { SectionResult } from '../../engine/src';
import { CORRECTION_LIMIT, type SessionRecord } from '../../engine/src/records';
import { blockSignatures } from '../../domain/src/signature';
import { applyAthleteOp, ATHLETE_LIMIT, parseAthleteOp, sanitiseSessionAthletes, sortAthletes, type Athlete, type AthleteOp } from './athletes';
import { ConflictError, HouseholdError, NotFoundError } from './errors';
import { EXPORT_FORMAT, EXPORT_VERSION, summariseExport } from './export';
import { ASSIGN_LIMIT, type AssignReport, type DeviceImport, type DeviceImportReport, type ExportDocument, type MasterRow, type PackImport, type PackImportReport, type RestoreReport, type SessionAssignment, type SessionListItem, type SessionQuery, type StoredSession, type StoredWorkout } from './types';

/**
 * The storage a household lives in, reduced to the rows the semantics need. Every call is synchronous, so a backend
 * runs one whole operation between opening and committing its transaction (an import or a restore is all or
 * nothing). Rows go in and come out as values: a backend never hands back an object it keeps.
 */
export interface HouseholdTables {
  getWorkout(id: string): StoredWorkout | undefined;
  /** Every stored workout, archived ones included when asked, in any order. */
  listWorkouts(includeArchived: boolean): StoredWorkout[];
  /** Inserts or replaces the row of `workout.id`. */
  putWorkout(workout: StoredWorkout): void;
  getMaster(): MasterRow | undefined;
  putMaster(row: MasterRow & { updatedAt: string }): void;
  hasSession(id: string): boolean;
  getSession(id: string): StoredSession | undefined;
  /** Inserts or replaces the session; corrections only ever grow, so a backend may append the new ones. */
  putSession(session: StoredSession): void;
  /** Newest first by `finishedAt` (then id), at most `limit`, without the events, snapshot and corrections. */
  /** `before` alone is strict; with `beforeId` the sessions finished at `before` itself follow when their id sorts after it. */
  /** `athleteId` keeps the sessions that athlete trained in, on either lane, and `none` (UNASSIGNED) the ones that name nobody. */
  listSessions(query: SessionQuery & { limit: number }): SessionListItem[];
  /** Every session in full, newest first. */
  allSessions(): StoredSession[];
  /** Writes who trained in a stored session and nothing else of it: no revision, no correction. */
  setSessionAthletes(id: string, athletes: StoredSession['athletes']): void;
  /** Removes the session and its score corrections; nothing happens when it is not stored. */
  deleteSession(id: string): void;
  /** True when the session id was deleted once (a tombstone), so an upload of it is acknowledged and never stored again. */
  isDeletedSession(id: string): boolean;
  /** Records the tombstone of a deleted session id; writing one twice keeps the first. */
  putDeletedSession(row: { id: string; deletedAt: string }): void;
  /** Every athlete, archived ones included, in any order. */
  listAthletes(): Athlete[];
  getAthlete(id: string): Athlete | undefined;
  /** Inserts or replaces the athlete of that id. */
  putAthlete(athlete: Athlete): void;
  /** Removes every row: workouts, master data, sessions with their corrections, and athletes. The tombstones of deleted sessions stay. */
  clear(): void;
}

/** Key-sorted JSON, so two workouts compare by content and not by the order their fields were written. */
export const canonicalWorkout = (workout: Workout) => JSON.stringify(sortKeys(workout));
const sortKeys = (value: unknown): unknown => Array.isArray(value) ? value.map(sortKeys) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, sortKeys(child)])) : value;
const bundledIds = new Set(bundledWorkouts.map(workout => workout.id));
/** The page size listSessions serves: 50 by default, clamped to 1 … 200. A backend that reads ahead uses the same number. */
export const sessionPageSize = (limit = 50) => Math.max(1, Math.min(200, Math.floor(limit)));
/** A list query as the tables take it: the clamped page size, and only the filters that were given. */
export const sessionQuery = ({ limit, before, beforeId, workoutId, athleteId }: SessionQuery): SessionQuery & { limit: number } =>
  ({ limit: sessionPageSize(limit), ...(before ? { before, ...(beforeId ? { beforeId } : {}) } : {}), ...(workoutId ? { workoutId } : {}), ...(athleteId ? { athleteId } : {}) });
const newestFirst = (a: StoredSession, b: StoredSession) => a.finishedAt < b.finishedAt ? 1 : a.finishedAt > b.finishedAt ? -1 : a.id.localeCompare(b.id);

/**
 * The household semantics (DAT-01): workouts and master data as revisioned JSON documents, sessions as immutable
 * records with their workout snapshot, score corrections kept beside the record (DAT-05). The caller runs each
 * public method inside one transaction of its backend; methods call each other freely within it.
 */
export class Household {
  constructor(private readonly tables: HouseholdTables, private readonly now: () => Date = () => new Date()) {}

  // ---- Workouts --------------------------------------------------------------------------------------------

  listWorkouts(includeArchived = false): StoredWorkout[] {
    return this.tables.listWorkouts(includeArchived).sort((a, b) => a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }

  getWorkout(id: string): StoredWorkout | undefined { return this.tables.getWorkout(id); }

  /** All ids a new workout must avoid: stored (even archived) and bundled ones, and the quick timer's (LIB-09). */
  takenIds(): Set<string> { return new Set([QUICK_TIMER_ID, ...bundledIds, ...this.tables.listWorkouts(true).map(row => row.id)]); }

  /**
   * Creates (expected revision 0 or absent, document revision ≥ 1) or updates (expected = stored revision, document
   * revision = stored + 1). An archived workout written again comes back. The sharing origin flips to local when the
   * document carries a new sharing identity (a derivative).
   */
  putWorkout(document: Workout, expectedRevision: number | undefined, origin: 'local' | 'imported' = 'local'): { created: boolean; revision: number; updatedAt: string } {
    const stamp = this.now().toISOString();
    const existing = this.getWorkout(document.id);
    if (!existing) {
      if (document.id === QUICK_TIMER_ID) throw new HouseholdError(400, 'RESERVED_ID', `The id "${QUICK_TIMER_ID}" belongs to the quick timer, which is never saved.`, '/document/id');
      if (expectedRevision !== undefined && expectedRevision !== 0) throw new ConflictError(expectedRevision, { revision: 0 });
      this.tables.putWorkout({ id: document.id, revision: document.revision, origin, createdAt: stamp, updatedAt: stamp, document });
      return { created: true, revision: document.revision, updatedAt: stamp };
    }
    if (expectedRevision === undefined || expectedRevision !== existing.revision) throw new ConflictError(expectedRevision, { revision: existing.revision, document: existing.document });
    if (document.revision !== existing.revision + 1) throw new HouseholdError(400, 'REVISION_MISMATCH', `The document revision must be ${existing.revision + 1} to replace revision ${existing.revision}.`, '/document/revision');
    const nextOrigin = existing.origin === 'imported' && document.sharing?.id !== existing.document.sharing?.id ? 'local' : existing.origin;
    this.tables.putWorkout({ id: document.id, revision: document.revision, origin: nextOrigin, createdAt: existing.createdAt, updatedAt: stamp, document });
    return { created: false, revision: document.revision, updatedAt: stamp };
  }

  archiveWorkout(id: string, expectedRevision?: number): void {
    const existing = this.getWorkout(id);
    if (!existing) throw new NotFoundError(`Workout "${id}"`);
    if (expectedRevision !== undefined && expectedRevision !== existing.revision) throw new ConflictError(expectedRevision, { revision: existing.revision, document: existing.document });
    this.tables.putWorkout({ ...existing, archivedAt: this.now().toISOString() });
  }

  // ---- Master data -----------------------------------------------------------------------------------------

  getMasterData(): { revision: number; document: MasterData; updatedAt?: string } {
    const row = this.tables.getMaster();
    return row ? { revision: row.revision, document: sanitiseMasterData(row.document), updatedAt: row.updatedAt } : { revision: 0, document: emptyMasterData() };
  }

  putMasterData(document: MasterData, expectedRevision: number | undefined): { revision: number; updatedAt: string } {
    const stamp = this.now().toISOString();
    const current = this.getMasterData();
    if ((expectedRevision ?? 0) !== current.revision) throw new ConflictError(expectedRevision, { revision: current.revision, document: current.document });
    const revision = current.revision + 1;
    this.tables.putMaster({ revision, document: sanitiseMasterData(document), updatedAt: stamp });
    return { revision, updatedAt: stamp };
  }

  // ---- Athletes (LIB-10, LIB-11) ---------------------------------------------------------------------------

  /** Every athlete by name, archived ones included: a session may still name one, and a removal can be undone. */
  listAthletes(): Athlete[] { return sortAthletes(this.tables.listAthletes()); }

  getAthlete(id: string): Athlete | undefined { return this.tables.getAthlete(id); }

  /** Applies one operation (athletes.ts) and answers the athlete after it. Repeating an operation changes nothing. */
  athleteOp(value: AthleteOp): Athlete {
    const operation = parseAthleteOp(value);
    const current = this.tables.getAthlete(operation.id);
    if (!current && operation.type === 'create' && this.tables.listAthletes().length >= ATHLETE_LIMIT) throw new HouseholdError(409, 'TOO_MANY_ATHLETES', `A household keeps up to ${ATHLETE_LIMIT} athletes, removed ones included.`);
    const next = applyAthleteOp(current, operation, this.now().toISOString());
    if (next !== current) this.tables.putAthlete(next);
    return next;
  }

  // ---- Sessions --------------------------------------------------------------------------------------------

  /**
   * Idempotent by id (DAT-03): a repeated upload of the same session is acknowledged, never duplicated. A deleted
   * session's id is acknowledged the same way and stays deleted (DAT-14). Who trained is taken as the device fixed it
   * at the start, tidied and never refused (ENG-17), and the scored blocks are signed from the snapshot at hand (DAT-16).
   */
  putSession(record: SessionRecord & { workout: Workout }): 'created' | 'existing' {
    if (this.tables.hasSession(record.id) || this.tables.isDeletedSession(record.id)) return 'existing';
    const athletes = sanitiseSessionAthletes(record.athletes, record.workout.participants);
    this.tables.putSession({
      id: record.id, workoutId: record.workoutId, workoutRevision: record.workoutRevision, title: record.title, startedAt: record.startedAt, finishedAt: record.finishedAt,
      outcome: record.outcome, interrupted: record.interrupted, modified: record.modified, completion: record.completion, activeMs: record.activeMs,
      results: record.results, events: record.events, deviceId: record.deviceId, ...(athletes ? { athletes } : {}), signatures: blockSignatures(record.workout),
      revision: 1, receivedAt: this.now().toISOString(), workout: record.workout, corrections: [],
    });
    return 'created';
  }

  listSessions({ limit, before, beforeId, workoutId, athleteId }: SessionQuery = {}): SessionListItem[] {
    return this.tables.listSessions(sessionQuery({ limit, before, beforeId, workoutId, athleteId }));
  }

  /**
   * Says who trained in sessions already logged (DAT-16): the athletes named by id, as they are called now, on up to
   * 200 sessions at once. The last assignment stands. It is no score correction: the revision stays, and nothing of it
   * is kept as history. A solo session takes lane A only, and an id that is not stored is counted as missing.
   */
  assignSessions(ids: string[], assignment: SessionAssignment): AssignReport {
    if (ids.length > ASSIGN_LIMIT) throw new HouseholdError(400, 'VALIDATION_FAILED', `Up to ${ASSIGN_LIMIT} sessions are assigned at once.`, '/ids');
    const lane = (role: 'A' | 'B') => {
      const id = assignment[role];
      if (id === undefined || id === null) return undefined;
      const athlete = typeof id === 'string' ? this.tables.getAthlete(id) : undefined;
      if (!athlete) throw new HouseholdError(400, 'UNKNOWN_ATHLETE', `Athlete "${String(id)}" is not in this household.`, `/${role}`);
      return { id: athlete.id, name: athlete.name };
    };
    const lanes = { A: lane('A'), B: lane('B') };
    const report: AssignReport = { assigned: 0, missing: 0 };
    for (const id of new Set(ids)) {
      const session = this.tables.getSession(id);
      if (!session) { report.missing++; continue; }
      this.tables.setSessionAthletes(id, sanitiseSessionAthletes(lanes, session.workout.participants));
      report.assigned++;
    }
    return report;
  }

  getSession(id: string): StoredSession | undefined { return this.tables.getSession(id); }

  /** Replaces the scores, keeping the previous value and the time of the correction (DAT-05). */
  correctSession(id: string, results: SectionResult[], note: string | undefined, expectedRevision: number | undefined): { revision: number } {
    const session = this.tables.getSession(id);
    if (!session) throw new NotFoundError(`Session "${id}"`);
    if (expectedRevision !== session.revision) throw new ConflictError(expectedRevision, { revision: session.revision });
    if (session.corrections.length >= CORRECTION_LIMIT) throw new HouseholdError(409, 'TOO_MANY_CORRECTIONS', `This session has been corrected ${CORRECTION_LIMIT} times, which is as many as it keeps.`);
    const correction = { correctedAt: this.now().toISOString(), previousResults: session.results, ...(note ? { note } : {}) };
    this.tables.putSession({ ...session, results, revision: session.revision + 1, corrections: [...session.corrections, correction] });
    return { revision: session.revision + 1 };
  }

  /**
   * Deletes a session with its score corrections and leaves a tombstone of its id (DAT-14), so a later upload of the
   * same id (an outbox retry, another device) is acknowledged without storing it. Repeating it is harmless, and an
   * id not stored yet gets its tombstone too: an upload still on its way then never lands.
   */
  deleteSession(id: string): 'deleted' | 'absent' {
    const stored = this.tables.hasSession(id);
    if (stored) this.tables.deleteSession(id);
    if (!this.tables.isDeletedSession(id)) this.tables.putDeletedSession({ id, deletedAt: this.now().toISOString() });
    return stored ? 'deleted' : 'absent';
  }

  // ---- Imports ---------------------------------------------------------------------------------------------

  /** Moves a device's pre-1.0 library; safe to repeat (ids and identical content are skipped). */
  importDevice(payload: DeviceImport): DeviceImportReport {
    const report: DeviceImportReport = { workouts: { created: 0, skipped: 0, renamed: [] }, sessions: { created: 0, skipped: 0, orphaned: 0 }, masterData: 'unchanged' };
    const remap = new Map<string, string>();
    const taken = this.takenIds();
    const moved = new Map<string, Workout>();
    for (const workout of payload.workouts) {
      const existing = this.getWorkout(workout.id);
      if (existing && canonicalWorkout(existing.document) === canonicalWorkout(workout)) { report.workouts.skipped++; moved.set(workout.id, existing.document); continue; }
      let id = workout.id;
      if (existing || bundledIds.has(id) || id === QUICK_TIMER_ID) { id = freeWorkoutId(workout.id, taken); if (!remap.has(workout.id)) remap.set(workout.id, id); report.workouts.renamed.push({ from: workout.id, to: id }); }
      const document: Workout = { ...workout, id, revision: Math.max(1, workout.revision) };
      this.putWorkout(document, 0, 'local');
      taken.add(id);
      moved.set(workout.id, document);
      report.workouts.created++;
    }
    for (const session of payload.sessions) {
      const workoutId = remap.get(session.workoutId) ?? session.workoutId;
      const document = moved.get(session.workoutId) ?? session.workout ?? this.getWorkout(workoutId)?.document ?? bundledWorkouts.find(item => item.id === workoutId);
      if (!document) { report.sessions.orphaned++; continue; }
      const stored = this.putSession({ ...session, workoutId, workout: document, deviceId: session.deviceId || payload.deviceId });
      if (stored === 'created') report.sessions.created++; else report.sessions.skipped++;
    }
    const incoming = sanitiseMasterData({ ...payload.masterData, collections: payload.masterData.collections.map(collection => ({ ...collection, workoutIds: collection.workoutIds.map(id => remap.get(id) ?? id) })) });
    if (!isEmptyMasterData(incoming)) {
      const current = this.getMasterData();
      const merged = current.revision === 0 ? incoming : mergeMasterData(current.document, incoming);
      if (JSON.stringify(merged) !== JSON.stringify(current.document)) { this.putMasterData(merged, current.revision); report.masterData = current.revision === 0 ? 'created' : 'merged'; }
    }
    return report;
  }

  /** Applies a pack import with the user's per-workout decisions (SHR-04). */
  importPack(payload: PackImport): PackImportReport {
    const report: PackImportReport = { created: [], replaced: [], skipped: 0, collections: 0, masterRevision: this.getMasterData().revision };
    const taken = this.takenIds();
    const remap = new Map<string, string>();
    for (const workout of payload.workouts) {
      const decision = payload.decisions[workout.id] ?? { action: 'copy' };
      if (decision.action === 'skip') { report.skipped++; continue; }
      const clean = parseWorkout(workout);
      compileWorkout(clean);
      if (decision.action === 'replace') {
        const target = this.getWorkout(decision.id);
        if (!target) throw new NotFoundError(`Workout "${decision.id}"`);
        this.putWorkout({ ...clean, id: decision.id, revision: decision.expectedRevision + 1 }, decision.expectedRevision, 'imported');
        remap.set(workout.id, decision.id);
        report.replaced.push(decision.id);
        continue;
      }
      const id = freeWorkoutId(workout.id, taken);
      this.putWorkout({ ...clean, id, revision: 1 }, 0, 'imported');
      taken.add(id);
      remap.set(workout.id, id);
      report.created.push({ from: workout.id, to: id });
    }
    if (payload.collections.length) {
      const current = this.getMasterData();
      // A bundled collection's id is taken too: a collection stored under one would be read as an edit of it and replace its contents.
      const collectionIds = new Set([...builtInCollections.map(collection => collection.id), ...current.document.collections.map(collection => collection.id)]);
      const collections: Collection[] = [...current.document.collections];
      let changed = false;
      for (const collection of payload.collections) {
        const workoutIds = collection.workoutIds.map(id => remap.get(id)).filter((id): id is string => Boolean(id));
        if (!workoutIds.length) continue;
        // A collection of the same title already here (an earlier import of the pack) takes the new copies instead of a duplicate.
        const existing = collections.find(item => item.title.trim().toLowerCase() === collection.title.trim().toLowerCase());
        if (existing) { existing.workoutIds = [...new Set([...existing.workoutIds, ...workoutIds])]; changed = true; continue; }
        // Master data keeps a limited number of collections; one beyond it would be dropped on write, so it is not reported as created.
        if (collections.length >= COLLECTION_LIMIT) continue;
        const id = freeWorkoutId(slugify(collection.title), collectionIds);
        collectionIds.add(id);
        collections.push({ id, title: collection.title, ...(collection.description ? { description: collection.description } : {}), workoutIds });
        report.collections++;
        changed = true;
      }
      if (changed) report.masterRevision = this.putMasterData({ ...current.document, collections: collections.map(item => ({ ...item })) }, current.revision).revision;
    }
    return report;
  }

  // ---- Export and restore ----------------------------------------------------------------------------------

  /** Everything as one labelled document; `schemaVersion` is the backend's storage version, carried for information. */
  exportAll(schemaVersion: number): ExportDocument {
    return {
      format: EXPORT_FORMAT, formatVersion: EXPORT_VERSION, exportedAt: this.now().toISOString(), schemaVersion,
      workouts: this.listWorkouts(true), masterData: this.getMasterData(), sessions: this.tables.allSessions(), athletes: this.listAthletes(),
    };
  }

  /**
   * Replaces the whole household with a parsed export (parseExportDocument): archived workouts, revisions, master
   * data, score corrections and athletes come back as they were (a version 1 backup has no athletes, and leaves none).
   * With a session limit the oldest sessions beyond it are left
   * out and counted as pruned. The tombstones survive the restore: a session deleted after the backup was made stays
   * deleted, left out and counted as `deleted` (DAT-14).
   */
  restore(document: ExportDocument, { sessionLimit }: { sessionLimit?: number } = {}): RestoreReport {
    const live = document.sessions.filter(session => !this.tables.isDeletedSession(session.id));
    const deleted = document.sessions.length - live.length;
    const sessions = live.sort(newestFirst);
    const kept = sessionLimit === undefined ? sessions : sessions.slice(0, Math.max(0, sessionLimit));
    this.tables.clear();
    for (const workout of document.workouts) this.tables.putWorkout(workout);
    const master = document.masterData;
    if (master.revision > 0 || !isEmptyMasterData(master.document)) this.tables.putMaster({ revision: Math.max(1, master.revision), document: sanitiseMasterData(master.document), updatedAt: master.updatedAt ?? document.exportedAt });
    // What a backup says about a session's blocks is derived, and is derived again here: from the snapshot, by this build's rule.
    for (const session of kept) { const { athletes: _athletes, signatures: _signatures, ...rest } = session; const athletes = sanitiseSessionAthletes(session.athletes, session.workout.participants); this.tables.putSession({ ...rest, ...(athletes ? { athletes } : {}), signatures: blockSignatures(session.workout) }); }
    for (const athlete of document.athletes ?? []) this.tables.putAthlete(athlete);
    const pruned = sessions.length - kept.length;
    return { ...summariseExport({ ...document, sessions: kept }), masterRevision: this.getMasterData().revision, ...(pruned ? { pruned } : {}), ...(deleted ? { deleted } : {}) };
  }
}
