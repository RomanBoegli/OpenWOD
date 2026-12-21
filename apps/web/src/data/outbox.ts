import { mergeMasterData, type MasterData } from '../../../../packages/domain/src/master-data';
import type { Workout } from '../../../../packages/domain/src/schema';
import type { SessionRecord } from '../../../../packages/engine/src/records';
import { UNAUTHENTICATED_MESSAGE } from '../../../../packages/household/src/types';
import { accountId, signedOut } from './auth';
import { ApiError, isSignedOut, NetworkError } from './client';
import { backend } from './backend';
import { idbDelete, idbGetAll, idbPut, settle, StorageUnavailableError, transaction } from './idb';

/**
 * Writes that have not reached the server yet (DAT-02/03). Every item is idempotent on the server side: sessions by
 * id, workouts and master data by expected revision. The flush is single-flight, retries with backoff, and never
 * blocks the player.
 *
 * A server that asks for a sign-in first (NFR-09) refuses nothing for good: every item is held as it is and goes up
 * after the next sign-in. On a device several people use, an item remembers whose it is, so a write its author may
 * make is not lost because somebody who may not was signed in when it was sent.
 */
export type OutboxKind = 'session' | 'workout' | 'archive' | 'master' | 'deleteSession';
export type OutboxState = 'pending' | 'rejected' | 'conflict';
export interface OutboxItem {
  id: string;
  kind: OutboxKind;
  /** The session record, the workout document, the archived or deleted id, or the master-data document. */
  body: SessionRecord | Workout | { id: string } | MasterData;
  expectedRevision?: number;
  createdAt: string;
  attempts: number;
  nextAttemptAt: number;
  state: OutboxState;
  error?: string;
  /** The status and code of the server's last refusal, beside its words. */
  status?: number;
  code?: string;
  /** Who queued it, where the server has a login. */
  accountId?: string;
  /** On a workout conflict: what the server holds now. */
  current?: { revision: number; document?: Workout };
}

export const MASTER_ITEM_ID = 'master';
export const outboxEvents = new EventTarget();
const notify = () => outboxEvents.dispatchEvent(new Event('change'));

/** 2 s, 4 s, 8 s … capped at one minute. */
const nextDelay = (attempts: number) => Math.min(60_000, 2000 * 2 ** Math.max(0, attempts - 1));

export type Failure = 'retry' | 'held' | 'rejected' | 'conflict';
/**
 * Network and server errors are retried; a server that asks for a sign-in holds the item as it is; a validation error
 * never will succeed; a revision conflict needs a decision.
 */
export function classifyFailure(error: unknown): Failure {
  if (error instanceof NetworkError) return 'retry';
  if (isSignedOut(error)) return 'held';
  if (error instanceof ApiError) return error.status === 409 ? 'conflict' : error.status >= 500 ? 'retry' : 'rejected';
  return 'retry';
}

export const listOutbox = (): Promise<OutboxItem[]> => idbGetAll<OutboxItem>('outbox').then(items => items.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
export const removeOutboxItem = (id: string) => idbDelete('outbox', id).then(notify);
/** The outbox id of a finished session's upload (checkpoints.ts finishSession) and of its deletion. */
export const sessionItemId = (sessionId: string) => `session:${sessionId}`;
export const deleteSessionItemId = (sessionId: string) => `delete-session:${sessionId}`;
/** Drops every queued write (after a restore replaced the household they were meant for). */
export const clearOutbox = () => transaction(['outbox'], 'readwrite', get => { get('outbox').clear(); }).then(notify);

export async function enqueue(item: Omit<OutboxItem, 'createdAt' | 'attempts' | 'nextAttemptAt' | 'state'>): Promise<void> {
  await transaction(['outbox'], 'readwrite', async get => {
    const store = get('outbox');
    const author = accountId();
    let next: OutboxItem = { ...item, createdAt: new Date().toISOString(), attempts: 0, nextAttemptAt: 0, state: 'pending', ...(author ? { accountId: author } : {}) };
    // A second edit of a workout whose first edit is still queued replaces it, but the server has seen neither: the
    // write keeps the first one's expected revision, or the server would answer it with a conflict with itself.
    const queued = item.kind === 'workout' ? await settle(store.get(item.id) as IDBRequest<OutboxItem | undefined>) : undefined;
    if (queued?.kind === 'workout' && queued.state === 'pending') {
      const expectedRevision = queued.expectedRevision ?? 0;
      next = { ...next, createdAt: queued.createdAt, expectedRevision, body: { ...(item.body as Workout), revision: expectedRevision + 1 } };
    }
    store.put(next);
  });
  notify();
}

/** Re-queues a conflicted or rejected item with a new body (after the user decided). */
export async function requeue(item: OutboxItem, changes: Partial<OutboxItem>): Promise<void> {
  await idbPut('outbox', { ...item, ...changes, attempts: 0, nextAttemptAt: 0, state: 'pending', error: undefined, status: undefined, code: undefined, current: undefined } satisfies OutboxItem);
  notify();
}

export interface FlushResult { uploaded: OutboxItem[]; failed: OutboxItem[]; skipped: number }

/**
 * An item a page from before the login marked as refused for good, because that page took the server's "sign in
 * first" for a refusal: a session finished in a player that an upgrade deliberately did not reload (NFR-13). The text
 * of that answer never changes, so the item is found by it and waits like any other.
 */
const refusedForSignIn = (item: OutboxItem): boolean => item.state === 'rejected' && (item.code === 'UNAUTHENTICATED' || item.error === UNAUTHENTICATED_MESSAGE);

/** Lets every waiting item go at the next flush, whatever its backoff says: somebody has just signed in. */
export async function wakeOutbox(): Promise<void> {
  try {
    const items = await listOutbox();
    for (const item of items) if (item.state === 'pending' && item.nextAttemptAt > 0) await idbPut('outbox', { ...item, nextAttemptAt: 0 });
  } catch { /* no storage: nothing is queued */ }
}
let inFlight: Promise<FlushResult> | undefined;

/** Uploads every pending item whose retry time has come. Safe to call from anywhere; concurrent calls share one run. */
export function flush(now = Date.now()): Promise<FlushResult> {
  inFlight ??= run(now).finally(() => { inFlight = undefined; });
  return inFlight;
}

async function run(now: number): Promise<FlushResult> {
  const result: FlushResult = { uploaded: [], failed: [], skipped: 0 };
  let items: OutboxItem[];
  try { items = await listOutbox(); } catch (error) { if (error instanceof StorageUnavailableError) return result; throw error; }
  let revived = false;
  for (const [index, item] of items.entries()) {
    if (!refusedForSignIn(item)) continue;
    items[index] = { ...item, state: 'pending', attempts: 0, nextAttemptAt: 0, error: undefined, status: undefined, code: undefined };
    await idbPut('outbox', items[index]);
    revived = true;
  }
  // Signed out, every item would only be answered with "sign in first".
  if (signedOut()) { result.skipped = items.length; if (revived) notify(); return result; }
  for (const [index, item] of items.entries()) {
    if (item.state !== 'pending' || item.nextAttemptAt > now) { result.skipped++; continue; }
    try {
      await upload(item);
      await idbDelete('outbox', item.id);
      result.uploaded.push(item);
    } catch (error) {
      let failure = classifyFailure(error);
      // The sign-in ended under this flush: nothing is counted against the item, and the rest waits with it.
      if (failure === 'held') { result.skipped += items.length - index; break; }
      // Refused for want of a permission, but queued by somebody else on this device: it waits for its author.
      if (failure === 'rejected' && error instanceof ApiError && error.status === 403 && item.accountId !== undefined && item.accountId !== accountId()) failure = 'retry';
      const message = error instanceof Error ? error.message : String(error);
      const refusal = error instanceof ApiError ? { status: error.status, code: error.code } : {};
      const attempts = item.attempts + 1;
      const next: OutboxItem = failure === 'retry'
        ? { ...item, attempts, nextAttemptAt: now + nextDelay(attempts), error: message, ...refusal }
        : { ...item, attempts, state: failure, error: message, ...refusal, ...(error instanceof ApiError && error.payload?.current ? { current: error.payload.current as OutboxItem['current'] } : {}) };
      await idbPut('outbox', next);
      result.failed.push(next);
      // The server is away: stop hammering it this round. A server error on one item leaves the others to go ahead.
      if (failure === 'retry' && !(error instanceof ApiError)) { result.skipped += items.length - index - 1; break; }
    }
  }
  if (result.uploaded.length || result.failed.length || revived) notify();
  return result;
}

/** A document as data, whatever the order of its keys. */
function canonical(value: unknown): string {
  const sorted = (node: unknown): unknown => Array.isArray(node) ? node.map(sorted) : node && typeof node === 'object' ? Object.fromEntries(Object.entries(node).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, sorted(child)])) : node;
  return JSON.stringify(sorted(value));
}

async function upload(item: OutboxItem): Promise<void> {
  switch (item.kind) {
    case 'session': await backend.putSession(item.body as SessionRecord); return;
    case 'workout': {
      const workout = item.body as Workout;
      try { await backend.putWorkout(workout, item.expectedRevision ?? 0); } catch (error) {
        // An earlier try that reached the server but whose answer was lost: the server holds exactly this revision already.
        const current = error instanceof ApiError && error.status === 409 ? error.payload?.current as OutboxItem['current'] : undefined;
        if (current?.revision === workout.revision && current.document && canonical(current.document) === canonical(workout)) return;
        throw error;
      }
      return;
    }
    case 'archive': await backend.archiveWorkout((item.body as { id: string }).id, item.expectedRevision); return;
    case 'deleteSession': await backend.deleteSession((item.body as { id: string }).id); return;
    case 'master': {
      try { await backend.putMasterData(item.body as MasterData, item.expectedRevision ?? 0); } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        // Someone else saved settings meanwhile: fold ours on top of theirs and try once more.
        const server = await backend.getMasterData();
        await backend.putMasterData(mergeMasterData(item.body as MasterData, server.document), server.revision);
      }
      return;
    }
    // A kind this build does not know was queued by a newer one in another tab: it stays, and is never taken for uploaded.
    // Raised like a server error, which holds this one item back and lets the others go ahead.
    default: throw new ApiError(503, 'UNKNOWN_KIND', `This version cannot upload a queued "${String((item as { kind: unknown }).kind)}" change. Reload the page.`);
  }
}
