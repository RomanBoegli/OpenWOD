import type { Workout } from '../../../../packages/domain/src/schema';
import { compileWorkout } from '../../../../packages/domain/src/compiler';
import { WorkoutEngine, type EngineSnapshot, type Status } from '../../../../packages/engine/src';
import type { SessionAthletes, SessionRecord } from '../../../../packages/engine/src/records';
import { idbGetAll, idbPut, transaction } from './idb';
import { outboxEvents, sessionItemId, type OutboxItem } from './outbox';

/**
 * Durable session state on this device (ENG-11/12, DAT-02): a full checkpoint after every accepted command and
 * transition, plus a small progress record about once a second that names the checkpoint it extends. Recovery
 * applies a progress record only to its own checkpoint, so incompatible records are never combined.
 */
export interface Checkpoint {
  sessionId: string;
  workoutId: string;
  workoutRevision: number;
  /** The workout as it is being played; an edit to the library never changes a running session (AT-14). */
  workout: Workout;
  snapshot: EngineSnapshot;
  revision: number;
  status: Status;
  savedAt: string;
  startedAt?: string;
  /**
   * Who trains (ENG-17): fixed when the session started and kept with it through a reload, a recovery and a hand-over.
   * Absent while nobody is picked, and on a checkpoint a page from before 1.10.0 wrote.
   */
  athletes?: SessionAthletes;
  /**
   * On a session taken over from another device that has not been resumed here yet (ENG-15): that device's name and,
   * on this device's clock, when it last saved. The player asks before continuing and says where the session comes from.
   */
  handover?: { from: string; savedAt: string };
}
export interface Progress { sessionId: string; checkpointRevision: number; phaseMs: number; activeMs: number; sectionMs: number; savedAt: string }
export interface Recovery { checkpoint: Checkpoint; progress?: Progress }
export type CheckpointStatus = 'unknown' | 'ok' | 'failed';

/** Keeps only the latest value and writes it after the one in flight; the timing path never waits on it. */
export class WriteQueue<T> {
  private latest: T | undefined;
  private inFlight: Promise<void> | undefined;
  private failed = false;
  constructor(private readonly write: (value: T) => Promise<void>, private readonly onStatus: (status: CheckpointStatus, error?: unknown) => void) {}
  push(value: T) {
    this.latest = value;
    if (!this.inFlight) this.inFlight = this.drain();
  }
  private async drain() {
    while (this.latest !== undefined) {
      const value = this.latest;
      this.latest = undefined;
      try { await this.write(value); if (this.failed) { this.failed = false; } this.onStatus('ok'); } catch (error) { if (!this.failed) { this.failed = true; this.onStatus('failed', error); } }
    }
    this.inFlight = undefined;
  }
  async flush() { while (this.inFlight) await this.inFlight; }
}

export const writeCheckpoint = (checkpoint: Checkpoint) => idbPut('checkpoints', checkpoint);
export const writeProgress = (progress: Progress) => idbPut('progress', progress);

/**
 * Whether this build can restore a saved session: its workout compiles and its engine state loads. One that cannot
 * (damaged, or written by a build whose workouts this one refuses) is left where it is and never offered, so the
 * player is never mounted with it and the app never fails on it again at every start.
 */
function restorable({ checkpoint, progress }: Recovery): boolean {
  try { WorkoutEngine.fromSnapshot(compileWorkout(checkpoint.workout), applyProgress(structuredClone(checkpoint.snapshot), progress), () => 0); return true; } catch { return false; }
}

const ENDED_KEY = 'openwod.ended.v1';
/** How many ended sessions are remembered: far more than a device can end before their checkpoints are gone. */
const ENDED_KEPT = 20;
function endedSessions(): string[] {
  try { const stored: unknown = JSON.parse(localStorage.getItem(ENDED_KEY) ?? '[]'); return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []; } catch { return []; }
}
const keepEnded = (ids: string[]) => { try { localStorage.setItem(ENDED_KEY, JSON.stringify(ids.slice(0, ENDED_KEPT))); } catch { /* No storage: the checkpoint's own removal has to do. */ } };

/**
 * Notes at once that a session has ended on this device and left no record to keep. Its checkpoint is removed by a
 * storage transaction, which a page closed or reloaded in the same moment never finishes: the checkpoint, written while
 * the session still ran, would then be offered as an interrupted session. This note is written within the call, so it
 * is there whatever happens to the page, and listRecoveries leaves such a session out and removes what is left of it.
 */
export function markEnded(sessionId: string) { keepEnded([sessionId, ...endedSessions().filter(id => id !== sessionId)]); }
/** A session written to this device again (claimed back from another one) is no longer over here. */
const unmarkEnded = (sessionId: string) => { const ids = endedSessions(); if (ids.includes(sessionId)) keepEnded(ids.filter(id => id !== sessionId)); };

/** Sessions that were moving when the page went away, newest first. One that has ended since (markEnded) is none of them. */
export async function listRecoveries(): Promise<Recovery[]> {
  const [checkpoints, progress] = await Promise.all([idbGetAll<Checkpoint>('checkpoints'), idbGetAll<Progress>('progress')]);
  const ended = new Set(endedSessions());
  for (const { sessionId } of checkpoints) if (ended.has(sessionId)) void clearSession(sessionId).catch(() => undefined);
  return checkpoints
    .filter(checkpoint => !ended.has(checkpoint.sessionId))
    .filter(checkpoint => checkpoint.status !== 'completed' && checkpoint.status !== 'aborted' && checkpoint.status !== 'ready')
    .sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''))
    .map((checkpoint): Recovery => { const record = progress.find(item => item.sessionId === checkpoint.sessionId); return { checkpoint, ...(record && record.checkpointRevision === checkpoint.revision ? { progress: record } : {}) }; })
    .filter(restorable);
}

/** When a recoverable session was last saved: its checkpoint, or the progress record on top of it. */
export const lastSaved = ({ checkpoint, progress }: Recovery): string => progress && progress.checkpointRevision === checkpoint.revision && progress.savedAt > checkpoint.savedAt ? progress.savedAt : checkpoint.savedAt;

/** Applies a progress record to the checkpoint it names: only the clock offsets move, nothing else. */
export function applyProgress(snapshot: EngineSnapshot, progress?: Progress): EngineSnapshot {
  if (!progress || progress.checkpointRevision !== snapshot.revision || progress.activeMs < snapshot.activeMs) return snapshot;
  return { ...snapshot, phaseMs: progress.phaseMs, activeMs: progress.activeMs, sectionMs: progress.sectionMs };
}

export const clearSession = (sessionId: string) => transaction(['checkpoints', 'progress'], 'readwrite', get => { get('checkpoints').delete(sessionId); get('progress').delete(sessionId); });

/** Ends a session on this device in one transaction: its checkpoint and progress go, its record (if any) enters the outbox. */
export async function finishSession(sessionId: string, record?: SessionRecord): Promise<void> {
  await transaction(['checkpoints', 'progress', 'outbox'], 'readwrite', get => {
    get('checkpoints').delete(sessionId);
    get('progress').delete(sessionId);
    if (record) get('outbox').put({ id: sessionItemId(record.id), kind: 'session', body: record, createdAt: new Date().toISOString(), attempts: 0, nextAttemptAt: 0, state: 'pending' } satisfies OutboxItem);
  });
  if (record) outboxEvents.dispatchEvent(new Event('change'));
}

/**
 * Takes over a session claimed from another device (ENG-15) in one transaction: its checkpoint replaces this device's
 * copy, and the progress record of that session is the claimed one or none. A record this device still holds from an
 * earlier turn at the session would otherwise extend a checkpoint it does not belong to. The checkpoint carries its
 * `handover` note, which the ordinary recovery then finds with it. The function is async so that a record IndexedDB
 * refuses aborts the transaction instead of leaving the checkpoint written alone.
 */
export function adoptSession(checkpoint: Checkpoint, progress?: Progress): Promise<void> {
  unmarkEnded(checkpoint.sessionId);
  return transaction(['checkpoints', 'progress'], 'readwrite', async get => {
    get('checkpoints').put(checkpoint);
    if (progress && progress.sessionId === checkpoint.sessionId && progress.checkpointRevision === checkpoint.revision) get('progress').put(progress);
    else get('progress').delete(checkpoint.sessionId);
  });
}


/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function elapsedText(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
