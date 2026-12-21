import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emptyMasterData, isEmptyMasterData, mergeMasterData, sanitiseMasterData, type MasterData } from '../../../../packages/domain/src/master-data';
import type { PackCollection } from '../../../../packages/domain/src/pack';
import type { Workout } from '../../../../packages/domain/src/schema';
import type { SectionResult } from '../../../../packages/engine/src';
import type { SessionRecord } from '../../../../packages/engine/src/records';
import { loadMasterData } from '../master-data';
import { loadSavedWorkouts } from '../library-store';
import { loadSessions } from '../session-log';
import { authEvents } from './auth';
import { ApiError, isAway, isSignedOut, NetworkError } from './client';
import { deviceId } from './device';
import { idbGet, idbPut, StorageUnavailableError } from './idb';
import { ASSIGN_LIMIT, UNASSIGNED, type ExportDocument, type RestoreReport, type SessionAssignment, type SessionQuery } from '../../../../packages/household/src/types';
import { backend, type BackendCounts } from './backend';
import { DATA_MODE, type DataMode } from './mode';
import { clearOutbox, deleteSessionItemId, enqueue, flush, listOutbox, MASTER_ITEM_ID, outboxEvents, removeOutboxItem, requeue, sessionItemId, wakeOutbox, type OutboxItem } from './outbox';
import { clearSession, finishSession, listRecoveries, type Recovery } from './checkpoints';
import { liveSessions } from './live-sessions';
import type { DeviceImportReport, PackDecision, PackImportReport, SessionListItem, StoredWorkout } from './remote';
import type { AthleteList } from '../../../../packages/household/src/athletes';
import { clearAthleteQueue, NO_ATHLETES, useAthleteData, type AthleteData } from './use-athletes';
import { releaseOf, type Release } from '../release-notice';

/**
 * The household's data as this device sees it (DAT-01/02/09): the server is authoritative, an IndexedDB cache makes
 * boot instant and offline reads possible, and writes that cannot reach the server wait in the outbox, labelled.
 * In the static shape (mode.ts) the backend is this browser's IndexedDB: there is no cache, nothing goes offline,
 * and the outbox empties as soon as it is flushed.
 */
/** `signedOut`: the server answers, and asks for a sign-in first (NFR-09). The device keeps what it has and what waits to go up. */
export type Connection = 'starting' | 'online' | 'offline' | 'unreachable' | 'signedOut';
export type SaveResult = 'saved' | 'queued' | 'failed' | { conflict: { revision: number; document?: Workout } };
export interface SessionView extends SessionListItem { pending?: boolean }
export interface LegacyData { workouts: Workout[]; masterData: MasterData; sessions: SessionRecord[] }
export interface LibraryData {
  mode: DataMode;
  saved: StoredWorkout[];
  /** True once the first load has answered (or failed), so a missing workout can be told from one still loading. */
  loaded: boolean;
  /** True once the household is known at all: from this device's cache or the first read (a bundled id may be the household's own edit). */
  settled: boolean;
  masterData: MasterData;
  /** The household's athletes and the ways to change them (LIB-10, use-athletes.ts). */
  athletes: AthleteData;
  sessions: SessionView[];
  connection: Connection;
  schemaVersion?: number;
  serverVersion?: string;
  /** A release newer than the household server, once the server has found one (UI-40). The static shape has none. */
  release?: Release;
  /** Workout and session ids waiting in the outbox. */
  pendingIds: Set<string>;
  conflicts: OutboxItem[];
  rejected: OutboxItem[];
  notice: string;
  legacy?: LegacyData;
  migrating: boolean;
  /** Static shape only: what this browser holds. */
  stats?: BackendCounts;
  saveWorkout: (workout: Workout, expectedRevision: number) => Promise<SaveResult>;
  archiveWorkout: (id: string) => Promise<void>;
  updateMasterData: (change: (current: MasterData) => MasterData) => void;
  recordSession: (record: SessionRecord) => Promise<void>;
  /** Sessions interrupted on this device, newest first (ENG-12). */
  recoveries: Recovery[];
  clearRecovery: (sessionId: string) => Promise<void>;
  refreshRecoveries: () => Promise<void>;
  /** Resolves with nothing when the correction is stored, or with what went wrong, to be shown where it was asked. */
  correctSession: (id: string, results: SectionResult[], note: string | undefined, revision: number) => Promise<string | undefined>;
  /** Deletes a session for good (DAT-14): gone from the list at once, from this device's outbox, and from the household. */
  deleteSession: (id: string) => Promise<boolean>;
  /** Reads the next page of sessions; false when it was the last. */
  loadMoreSessions: () => Promise<boolean>;
  fetchSession: (id: string) => Promise<(SessionRecord & { receivedAt: string }) | undefined>;
  /** A page of the sessions of one workout or one athlete, straight from the household (DAT-16). Rejects when it cannot be reached. */
  querySessions: (query: SessionQuery) => Promise<SessionListItem[]>;
  /** Every session of the household, or of one athlete, newest first: read page by page, with what still waits on this device on top (DAT-17). */
  allSessions: (query?: Pick<SessionQuery, 'athleteId' | 'workoutId'>) => Promise<SessionView[]>;
  /** Says who trained in sessions already logged (DAT-16). Resolves with nothing when it is stored, or with what went wrong. */
  assignSessions: (ids: string[], assignment: SessionAssignment) => Promise<string | undefined>;
  importPack: (workouts: Workout[], collections: PackCollection[], decisions: Record<string, PackDecision>) => Promise<PackImportReport>;
  migrateDevice: () => Promise<DeviceImportReport | undefined>;
  resolveConflict: (item: OutboxItem, decision: 'copy' | 'discard', freeId?: string) => Promise<void>;
  dismissRejected: (item: OutboxItem) => Promise<void>;
  refresh: () => Promise<void>;
  clearNotice: () => void;
  /** Everything as one restorable JSON document (DAT-11). */
  exportAll: () => Promise<ExportDocument>;
  /** Replaces the household with a backup, drops queued writes, and reads everything again. */
  restore: (document: unknown) => Promise<RestoreReport & { backup?: string }>;
}

/** `athletes` joined in 1.10.0: a cache written before has none, and reads as no athletes until the household answers. */
interface Cache { workouts: StoredWorkout[]; master: { revision: number; document: MasterData }; sessions: SessionListItem[]; athletes?: AthleteList; fetchedAt: string }
const SESSION_PAGE = 50;
/** Coming back to the app reads the household again, but a focus, a visibility change and a reconnect often arrive together. */
const REFETCH_MIN_MS = 5000;
const LEGACY_KEYS = ['openwod.library.v1', 'openwod.master.v1', 'openwod.sessions.v1'];
const MIGRATION_KEY = 'migration';
const STATIC = DATA_MODE === 'static';
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const NO_STORAGE = "This browser's storage is not available. Workouts play, but nothing can be saved.";
const NO_STORAGE_CHANGE = 'This browser cannot store anything: browser storage is unavailable. The change is lost when this page closes.';

const toView = (record: SessionRecord): SessionView => { const { events: _events, workout: _workout, ...rest } = record; return { ...rest, receivedAt: '', pending: true }; };

export function useLibraryData(): LibraryData {
  const [saved, setSaved] = useState<StoredWorkout[]>([]);
  const [masterData, setMasterData] = useState<MasterData>(emptyMasterData);
  const [masterRevision, setMasterRevision] = useState(0);
  const [serverSessions, setServerSessions] = useState<SessionListItem[]>([]);
  const [athleteList, setAthleteList] = useState<AthleteList>(NO_ATHLETES);
  const [connection, setConnection] = useState<Connection>('starting');
  /** True once the first load has answered, so a workout link is only called missing after the library is known. */
  const [loaded, setLoaded] = useState(false);
  /** The household as this device last saw it is on screen: from the cache, or from the first read of the server. */
  const [cacheApplied, setCacheApplied] = useState(false);
  const [ready, setReady] = useState<{ schemaVersion?: number; version?: string; release?: Release }>({});
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [notice, setNotice] = useState('');
  const [legacy, setLegacy] = useState<LegacyData>();
  const [migrating, setMigrating] = useState(false);
  const [stats, setStats] = useState<BackendCounts>();
  const [recoveries, setRecoveries] = useState<Recovery[]>([]);
  const refreshRecoveries = useCallback(async () => { try { setRecoveries(await listRecoveries()); } catch { setRecoveries([]); } }, []);
  // A session dropped on this device is over: its live row on the server goes too, so no other device keeps offering it,
  // unless another device controls it by now (ENG-15). The static shape has no such row and the call does nothing.
  const clearRecovery = useCallback(async (sessionId: string) => {
    try { await clearSession(sessionId); } catch { /* nothing to clear */ }
    void liveSessions.remove(sessionId, { own: true }).catch(() => undefined);
    await refreshRecoveries();
  }, [refreshRecoveries]);
  const masterRef = useRef({ document: masterData, revision: masterRevision });
  masterRef.current = { document: masterData, revision: masterRevision };

  const readOutbox = useCallback(async () => { try { setOutbox(await listOutbox()); } catch { /* no storage: nothing is queued */ } }, []);

  // The cache holds the server's document as it came, possibly from an older build: it is sanitised like any stored copy.
  const applyCache = useCallback((cache: Cache) => { setSaved(cache.workouts); setMasterData(sanitiseMasterData(cache.master.document)); setMasterRevision(cache.master.revision); setServerSessions(cache.sessions); setAthleteList({ athletes: cache.athletes?.athletes ?? [], links: cache.athletes?.links ?? {} }); }, []);
  // The static shape keeps no cache: the household itself is already in this browser.
  const writeCache = useCallback((cache: Omit<Cache, 'fetchedAt'>) => STATIC ? Promise.resolve() : idbPut('cache', { key: 'household', ...cache, fetchedAt: new Date().toISOString() }).catch(() => undefined), []);

  const fetchAll = useCallback(async () => {
    // A server from before 1.10.0 (a stack rolled back under an open page) has no athletes to list, and none is no failure.
    const listAthletes = () => backend.listAthletes().catch(error => { if (error instanceof ApiError && error.status === 404) return NO_ATHLETES; throw error; });
    const [workouts, master, sessions, athletes] = await Promise.all([backend.listWorkouts(), backend.getMasterData(), backend.listSessions({ limit: SESSION_PAGE }), listAthletes()]);
    setSaved(workouts); setMasterData(master.document); setMasterRevision(master.revision); setAthleteList(athletes);
    // The first page replaces the newest rows; the earlier pages loaded since stay, so a refresh (any app switch, a
    // delete) never takes the logbook back to its first page. A first page that is not full holds every session.
    setServerSessions(current => {
      const last = sessions.at(-1);
      if (!last || sessions.length < SESSION_PAGE) return sessions;
      const listed = new Set(sessions.map(item => item.id));
      const behind = (item: SessionListItem) => item.finishedAt < last.finishedAt || (item.finishedAt === last.finishedAt && item.id > last.id);
      return [...sessions, ...current.filter(item => !listed.has(item.id) && behind(item))];
    });
    void writeCache({ workouts, master, sessions, athletes });
    if (backend.counts) void backend.counts().then(setStats, () => undefined);
  }, [writeCache]);

  const lastRefresh = useRef(0);
  const refresh = useCallback(async () => {
    lastRefresh.current = Date.now();
    if (STATIC) {
      // Nothing to reach: the library is always "online"; only the browser's storage can fail.
      setConnection('online');
      try {
        const status = await backend.ready();
        setReady({ schemaVersion: status.schemaVersion, version: status.version, release: releaseOf(status.release) });
        await fetchAll();
        void flush().then(result => { if (result.uploaded.length) void fetchAll().catch(() => undefined); });
      } catch (error) { setNotice(error instanceof StorageUnavailableError ? NO_STORAGE : error instanceof Error ? error.message : String(error)); }
      setLoaded(true);
      return;
    }
    try {
      const status = await backend.ready();
      setReady({ schemaVersion: status.schemaVersion, version: status.version, release: releaseOf(status.release) });
      await fetchAll();
      setConnection('online');
      // What the flush uploads leaves the outbox and its overlay: read again so it stays listed.
      void flush().then(result => { if (result.uploaded.length) void fetchAll().catch(() => undefined); });
    } catch (error) {
      setConnection(isSignedOut(error) ? 'signedOut' : error instanceof NetworkError || (error instanceof ApiError && error.status === 503) ? (navigator.onLine === false ? 'offline' : 'unreachable') : 'unreachable');
    }
    setLoaded(true);
  }, [fetchAll]);

  /** Static shape: moves pre-1.0 data from localStorage into this browser's library without asking (same import as the server's). */
  const migrateLegacy = useCallback(async (data: LegacyData) => {
    try {
      const report = await backend.importDevice({ deviceId: deviceId(), workouts: data.workouts, masterData: data.masterData, sessions: data.sessions });
      for (const key of LEGACY_KEYS) { try { localStorage.removeItem(key); } catch { /* fine */ } }
      try { await idbPut('meta', { key: MIGRATION_KEY, value: new Date().toISOString() }); } catch { /* fine */ }
      setNotice(`Moved ${plural(report.workouts.created, 'workout')} and ${plural(report.sessions.created, 'session')} into this browser's library.`);
      await fetchAll();
    } catch (error) { setNotice(error instanceof StorageUnavailableError ? NO_STORAGE : error instanceof Error ? error.message : String(error)); }
  }, [fetchAll]);

  // Boot: cache first for an instant library, then the server; legacy device data is offered for migration.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!STATIC) { try { const cache = await idbGet<Cache & { key: string }>('cache', 'household'); if (cache && !cancelled) { applyCache(cache); setCacheApplied(true); } } catch { /* no cache */ } }
      await readOutbox();
      await refreshRecoveries();
      if (cancelled) return;
      await refresh();
      try {
        const done = await idbGet<{ key: string; value: unknown }>('meta', MIGRATION_KEY);
        if (done) return;
      } catch { /* no storage: still offer, the server side is idempotent */ }
      const workouts = loadSavedWorkouts();
      const master = loadMasterData();
      const sessions = loadSessions();
      if (cancelled || !(workouts.length || sessions.length || !isEmptyMasterData(master))) return;
      if (STATIC) await migrateLegacy({ workouts, masterData: master, sessions }); else setLegacy({ workouts, masterData: master, sessions });
    })();
    return () => { cancelled = true; };
  }, [applyCache, readOutbox, refresh, refreshRecoveries, migrateLegacy]);

  // Outbox: react to changes, retry on reconnect and while anything is pending.
  useEffect(() => {
    const onChange = () => { void readOutbox(); };
    outboxEvents.addEventListener('change', onChange);
    const online = () => { setConnection('starting'); void refresh(); };
    const offline = () => setConnection('offline');
    // Another device may have changed the household while this one sat open: coming back reads it again, at most once in
    // five seconds. It is the same refresh as at boot, so queued changes of this device stay on top of what the server says.
    const comeBack = () => { if (!STATIC && Date.now() - lastRefresh.current >= REFETCH_MIN_MS) void refresh(); };
    const visible = () => { if (document.visibilityState !== 'visible') return; void flush().then(result => { if (result.uploaded.length) void fetchAll().catch(() => undefined); }); comeBack(); };
    // The static shape never goes offline: the network does not matter to it.
    if (!STATIC) { window.addEventListener('online', online); window.addEventListener('offline', offline); window.addEventListener('focus', comeBack); }
    document.addEventListener('visibilitychange', visible);
    // Somebody signed in: the household is read again, and what waited for a sign-in goes up at once, whatever its backoff said.
    const signedIn = () => { void wakeOutbox().then(refresh); };
    authEvents.addEventListener('signin', signedIn);
    return () => { authEvents.removeEventListener('signin', signedIn); outboxEvents.removeEventListener('change', onChange); window.removeEventListener('online', online); window.removeEventListener('offline', offline); window.removeEventListener('focus', comeBack); document.removeEventListener('visibilitychange', visible); };
  }, [readOutbox, refresh, fetchAll]);
  const pendingCount = outbox.filter(item => item.state === 'pending').length;
  useEffect(() => {
    // Signed out, nothing can go up: the timer rests until the sign-in starts it again.
    if (!pendingCount || connection === 'signedOut') return;
    const timer = setInterval(() => { void flush().then(result => { if (result.uploaded.length) { void fetchAll().catch(() => undefined); if (connection !== 'online') void refresh(); } }); }, 15_000);
    return () => clearInterval(timer);
  }, [pendingCount, fetchAll, refresh, connection]);

  const queue = useCallback(async (item: Parameters<typeof enqueue>[0]) => {
    try { await enqueue(item); } catch (error) { setNotice(error instanceof StorageUnavailableError ? (STATIC ? NO_STORAGE_CHANGE : 'This device cannot keep changes for later: browser storage is unavailable. The change is lost unless the server comes back while this page stays open.') : String(error)); throw error; }
  }, []);

  const saveWorkout = useCallback(async (workout: Workout, expectedRevision: number): Promise<SaveResult> => {
    const stamp = new Date().toISOString();
    const previous = saved;
    setSaved(current => { const index = current.findIndex(item => item.id === workout.id); const next: StoredWorkout = { id: workout.id, revision: workout.revision, origin: current[index]?.origin ?? 'local', createdAt: current[index]?.createdAt ?? stamp, updatedAt: stamp, document: workout }; return index === -1 ? [next, ...current] : current.map((item, at) => at === index ? next : item); });
    try {
      await backend.putWorkout(workout, expectedRevision);
      void fetchAll().catch(() => undefined);
      return 'saved';
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) { setSaved(previous); return { conflict: (error.payload?.current ?? { revision: 0 }) as { revision: number; document?: Workout } }; }
      // Away for now, offline or signed out: the edit waits in the outbox, as it does offline.
      if (isAway(error)) {
        try { await queue({ id: `workout:${workout.id}`, kind: 'workout', body: workout, expectedRevision }); void flush(); return 'queued'; } catch { setSaved(previous); return 'failed'; }
      }
      setSaved(previous);
      setNotice(error instanceof Error ? error.message : String(error));
      return 'failed';
    }
  }, [saved, fetchAll, queue]);

  const archiveWorkout = useCallback(async (id: string) => {
    const existing = saved.find(item => item.id === id);
    setSaved(current => current.filter(item => item.id !== id));
    try { await backend.archiveWorkout(id, existing?.revision); } catch (error) {
      if (isAway(error)) { try { await queue({ id: `archive:${id}`, kind: 'archive', body: { id }, expectedRevision: existing?.revision }); } catch { /* noticed */ } return; }
      if (error instanceof ApiError && error.status === 404) return;
      // Refused (not this account's to remove): the workout is back at once, whatever the read below does.
      if (existing) setSaved(current => current.some(item => item.id === id) ? current : [existing, ...current]);
      setNotice(error instanceof Error ? error.message : String(error));
      void fetchAll().catch(() => undefined);
    }
  }, [saved, fetchAll, queue]);

  const pushMaster = useCallback(async (document: MasterData, expected: number) => {
    try {
      const result = await backend.putMasterData(document, expected);
      setMasterRevision(result.revision);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const server = await backend.getMasterData();
        const merged = mergeMasterData(document, server.document);
        setMasterData(merged);
        const result = await backend.putMasterData(merged, server.revision);
        setMasterRevision(result.revision);
        return;
      }
      if (isAway(error)) { await queue({ id: MASTER_ITEM_ID, kind: 'master', body: document, expectedRevision: expected }); return; }
      throw error;
    }
  }, [queue]);

  const updateMasterData = useCallback((change: (current: MasterData) => MasterData) => {
    const previous = masterRef.current.document;
    const next = change(previous);
    const expected = masterRef.current.revision;
    masterRef.current = { document: next, revision: expected };
    setMasterData(next);
    // A document the household refuses would be refused again with every later change built on it, and this device
    // would show changes that are stored nowhere: it goes back to the household's copy, and says why.
    void pushMaster(next, expected).catch(error => {
      setNotice(`That change was not saved: ${error instanceof Error ? error.message : String(error)}`);
      // Back to what it was at once, unless a later change was built on it: the read below then brings the household's copy.
      setMasterData(current => current === next ? previous : current);
      void fetchAll().catch(() => undefined);
    });
  }, [pushMaster, fetchAll]);

  // One transaction ends the session on this device: checkpoint and progress out, the record into the outbox (DAT-02).
  const recordSession = useCallback(async (record: SessionRecord) => {
    try { await finishSession(record.id, record); } catch (error) {
      setNotice(error instanceof StorageUnavailableError ? (STATIC ? NO_STORAGE_CHANGE : 'This device cannot keep the session for later: browser storage is unavailable. It uploads now if the server answers, otherwise it is lost.') : String(error));
      try { await backend.putSession(record); void fetchAll().catch(() => undefined); } catch { /* reported above */ }
      return;
    }
    await refreshRecoveries();
    const result = await flush();
    if (result.uploaded.length) void fetchAll().catch(() => undefined);
  }, [fetchAll, refreshRecoveries]);

  // The revision is the one the correction was made on: the row may have left the list meanwhile (a refresh shows the first page only).
  const correctSession = useCallback(async (id: string, results: SectionResult[], note: string | undefined, revision: number) => {
    try {
      const result = await backend.correctSession(id, results, note, revision);
      setServerSessions(current => current.map(item => item.id === id ? { ...item, results, revision: result.revision } : item));
      return undefined;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.code === 'REVISION_CONFLICT') { void fetchAll().catch(() => undefined); return 'The score was corrected on another device meanwhile. Close this and open it again to see that correction.'; }
      if (error instanceof NetworkError) return 'The household server cannot be reached. Try again when it is back.';
      if (isSignedOut(error)) return 'This device is signed out. Sign in and correct the score again.';
      return error instanceof Error ? error.message : String(error);
    }
  }, [fetchAll]);

  const deleteSession = useCallback(async (id: string) => {
    const leave = () => setServerSessions(current => current.filter(item => item.id !== id));
    // With a server the row leaves at once, and a deletion that cannot reach it waits in the outbox. In the static shape the
    // deletion is one write in this browser, and the row leaves when it is in: a reload right after never brings the session back.
    if (!STATIC) leave();
    // A session still waiting for its upload on this device goes with it, and so does its row in the read cache.
    try { await removeOutboxItem(sessionItemId(id)); } catch { /* no storage: nothing was queued */ }
    if (!STATIC) void idbGet<Cache & { key: string }>('cache', 'household').then(cache => cache ? idbPut('cache', { ...cache, sessions: cache.sessions.filter(item => item.id !== id) }) : undefined).catch(() => undefined);
    // The household is told even then: an upload that reached it without an answer is deleted, one still on its way meets the tombstone.
    try {
      await backend.deleteSession(id);
      if (STATIC) leave();
      void fetchAll().catch(() => undefined);
      return true;
    } catch (error) {
      if (isAway(error)) { try { await queue({ id: deleteSessionItemId(id), kind: 'deleteSession', body: { id } }); return true; } catch { return false; } }
      setNotice(error instanceof Error ? error.message : String(error));
      void fetchAll().catch(() => undefined);
      return false;
    }
  }, [fetchAll, queue]);

  const loadMoreSessions = useCallback(async () => {
    const last = serverSessions[serverSessions.length - 1];
    if (!last) return false;
    try { const more = await backend.listSessions({ limit: SESSION_PAGE, before: last.finishedAt, beforeId: last.id }); setServerSessions(current => [...current, ...more.filter(item => !current.some(existing => existing.id === item.id))]); return more.length >= SESSION_PAGE; } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return true; }
  }, [serverSessions]);

  const fetchSession = useCallback(async (id: string) => { try { return await backend.getSession(id); } catch { return undefined; } }, []);
  const querySessions = useCallback((query: SessionQuery) => backend.listSessions(query), []);

  // An assignment needs the household: it is no change a device could make alone and send later, since the household
  // names the athletes. What the logbook has listed is read again afterwards, as far back as it was loaded.
  const assignSessions = useCallback(async (ids: string[], assignment: SessionAssignment) => {
    try {
      for (let start = 0; start < ids.length; start += ASSIGN_LIMIT) await backend.assignSessions(ids.slice(start, start + ASSIGN_LIMIT), assignment);
    } catch (error) {
      if (error instanceof NetworkError) return 'The household server cannot be reached. Try again when it is back.';
      if (isSignedOut(error)) return 'This device is signed out. Sign in and assign them again.';
      return error instanceof Error ? error.message : String(error);
    }
    try {
      const listed: SessionListItem[] = [];
      for (let page = await backend.listSessions({ limit: 200 }); page.length; page = await backend.listSessions({ limit: 200, before: listed.at(-1)!.finishedAt, beforeId: listed.at(-1)!.id })) {
        listed.push(...page);
        if (page.length < 200 || listed.length >= serverSessions.length) break;
      }
      setServerSessions(listed);
      if (!STATIC) void idbGet<Cache & { key: string }>('cache', 'household').then(cache => cache ? idbPut('cache', { ...cache, sessions: listed.slice(0, SESSION_PAGE) }) : undefined).catch(() => undefined);
    } catch { void fetchAll().catch(() => undefined); }
    return undefined;
  }, [serverSessions.length, fetchAll]);

  const importPack = useCallback(async (workouts: Workout[], collections: PackCollection[], decisions: Record<string, PackDecision>) => {
    const report = await backend.importPack({ workouts, collections, decisions });
    await fetchAll();
    return report;
  }, [fetchAll]);

  const migrateDevice = useCallback(async () => {
    if (!legacy) return undefined;
    setMigrating(true);
    try {
      const report = await backend.importDevice({ deviceId: deviceId(), workouts: legacy.workouts, masterData: legacy.masterData, sessions: legacy.sessions });
      for (const key of LEGACY_KEYS) { try { localStorage.removeItem(key); } catch { /* fine */ } }
      try { await idbPut('meta', { key: MIGRATION_KEY, value: new Date().toISOString() }); } catch { /* fine */ }
      setLegacy(undefined);
      await fetchAll();
      return report;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return undefined; } finally { setMigrating(false); }
  }, [legacy, fetchAll]);

  const resolveConflict = useCallback(async (item: OutboxItem, decision: 'copy' | 'discard', freeId?: string) => {
    if (decision === 'discard' || item.kind !== 'workout' || !freeId) { await removeOutboxItem(item.id); void fetchAll().catch(() => undefined); return; }
    const document = { ...(item.body as Workout), id: freeId, revision: 1 };
    await requeue({ ...item, id: `workout:${freeId}` }, { body: document, expectedRevision: 0 });
    await removeOutboxItem(item.id);
    void flush().then(() => fetchAll().catch(() => undefined));
  }, [fetchAll]);
  const dismissRejected = useCallback(async (item: OutboxItem) => { await removeOutboxItem(item.id); }, []);

  const exportAll = useCallback(() => backend.exportAll(), []);
  const pendingRef = useRef<SessionView[]>([]);
  const allSessions = useCallback(async (query: Pick<SessionQuery, 'athleteId' | 'workoutId'> = {}) => {
    const listed: SessionListItem[] = [];
    for (let page = await backend.listSessions({ ...query, limit: 200 }); page.length; page = await backend.listSessions({ ...query, limit: 200, before: listed.at(-1)!.finishedAt, beforeId: listed.at(-1)!.id })) {
      listed.push(...page);
      if (page.length < 200) break;
    }
    const known = new Set(listed.map(item => item.id));
    const mine = ({ athletes, workoutId }: SessionView) => (!query.workoutId || workoutId === query.workoutId) && (!query.athleteId || (query.athleteId === UNASSIGNED ? !athletes?.A && !athletes?.B : athletes?.A?.id === query.athleteId || athletes?.B?.id === query.athleteId));
    return [...pendingRef.current.filter(item => !known.has(item.id) && mine(item)), ...listed].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  }, []);
  // Queued writes belong to the household that was just replaced, so they go too (they would conflict or resurrect it).
  const restore = useCallback(async (document: unknown) => {
    const report = await backend.restore(document);
    try { await clearOutbox(); } catch { /* no storage: nothing was queued */ }
    await clearAthleteQueue();
    // The restore is done whatever the reload does next: a failed read must not tell the user that nothing changed.
    try { await fetchAll(); } catch { void refresh(); }
    return report;
  }, [fetchAll, refresh]);

  const refetch = useCallback(() => { void fetchAll().catch(() => undefined); }, [fetchAll]);
  const athletes = useAthleteData({ list: athleteList, onList: setAthleteList, refetch, onNotice: setNotice });

  const sessions = useMemo<SessionView[]>(() => {
    if (STATIC) return serverSessions;
    const pending = outbox.filter(item => item.kind === 'session').map(item => toView(item.body as SessionRecord));
    const known = new Set(serverSessions.map(item => item.id));
    const deleted = new Set(outbox.filter(item => item.kind === 'deleteSession').map(item => (item.body as { id: string }).id));
    return [...pending.filter(item => !known.has(item.id)), ...serverSessions].filter(item => !deleted.has(item.id)).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  }, [outbox, serverSessions]);
  pendingRef.current = sessions.filter(item => item.pending);
  const pendingIds = useMemo(() => STATIC ? new Set<string>() : new Set(outbox.filter(item => item.state === 'pending').map(item => item.kind === 'session' ? (item.body as SessionRecord).id : item.kind === 'workout' ? (item.body as Workout).id : item.kind === 'archive' || item.kind === 'deleteSession' ? (item.body as { id: string }).id : MASTER_ITEM_ID)), [outbox]);
  // Queued edits are what this device holds now, also over a stored copy that predates them (read from the cache after a reload).
  const savedWithQueued = useMemo(() => {
    const queued = new Map(outbox.filter(item => item.kind === 'workout' && item.state === 'pending').map(item => [(item.body as Workout).id, item.body as Workout]));
    const archived = new Set(outbox.filter(item => item.kind === 'archive' && item.state === 'pending').map(item => (item.body as { id: string }).id));
    const stored = saved.filter(item => !archived.has(item.id)).map(item => { const document = queued.get(item.id); return document && document.revision > item.revision ? { ...item, revision: document.revision, document } : item; });
    return [...stored, ...[...queued.values()].filter(document => !saved.some(item => item.id === document.id)).map((document): StoredWorkout => ({ id: document.id, revision: document.revision, origin: 'local', createdAt: '', updatedAt: '', document }))];
  }, [saved, outbox]);

  return {
    mode: DATA_MODE, stats, exportAll, restore, allSessions,
    saved: savedWithQueued, loaded, settled: loaded || cacheApplied, masterData, athletes, sessions, connection, schemaVersion: ready.schemaVersion, serverVersion: ready.version, release: ready.release, pendingIds,
    conflicts: outbox.filter(item => item.state === 'conflict'), rejected: outbox.filter(item => item.state === 'rejected'), notice, legacy, migrating,
    saveWorkout, archiveWorkout, updateMasterData, recordSession, recoveries, clearRecovery, refreshRecoveries, correctSession, deleteSession, loadMoreSessions, fetchSession, querySessions, assignSessions, importPack, migrateDevice, resolveConflict, dismissRejected, refresh, clearNotice: () => setNotice(''),
  };
}
