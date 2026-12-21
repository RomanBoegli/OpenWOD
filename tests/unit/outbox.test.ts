import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src/schema';
import { UNAUTHENTICATED_MESSAGE, type Account, type Permission } from '../../packages/household/src/types';
import { ApiError, isAway, isSignedOut, NetworkError } from '../../apps/web/src/data/client';
import { closeIdb, idbGet, idbPut, openIdb } from '../../apps/web/src/data/idb';

const putWorkout = vi.fn<(workout: Workout, expectedRevision: number) => Promise<void>>();
vi.mock('../../apps/web/src/data/backend', () => ({ backend: { putWorkout: (workout: Workout, expectedRevision: number) => putWorkout(workout, expectedRevision) } }));
const { enqueue, flush, listOutbox, wakeOutbox, classifyFailure } = await import('../../apps/web/src/data/outbox');
const { setAuthForTest, can, authState } = await import('../../apps/web/src/data/auth');
const SIGN_IN_FIRST = () => new ApiError(401, 'UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
const account = (id: string, permissions: Permission[] = []): Account => ({ id, username: id, name: id, admin: false, bootstrap: false, permissions });

const own = (revision: number, title = 'Mine'): Workout => ({ ...bundledWorkout('fran'), id: 'mine', revision, title, sharing: undefined });

describe('the outbox (DAT-02/03)', () => {
  beforeEach(async () => { await closeIdb(); globalThis.indexedDB = new IDBFactory(); putWorkout.mockReset(); });
  afterEach(() => closeIdb());

  it('keeps the first queued edit’s expected revision when a second edit of the same workout replaces it', async () => {
    await enqueue({ id: 'workout:mine', kind: 'workout', body: own(2, 'First'), expectedRevision: 1 });
    await enqueue({ id: 'workout:mine', kind: 'workout', body: own(3, 'Second'), expectedRevision: 2 });
    const [item] = await listOutbox();
    expect(item).toMatchObject({ expectedRevision: 1, body: { revision: 2, title: 'Second' } });
    // A workout created offline and edited before it reached the server is still a create.
    await enqueue({ id: 'workout:new', kind: 'workout', body: { ...own(1), id: 'new' }, expectedRevision: 0 });
    await enqueue({ id: 'workout:new', kind: 'workout', body: { ...own(2, 'Edited'), id: 'new' }, expectedRevision: 1 });
    expect((await listOutbox()).find(entry => entry.id === 'workout:new')).toMatchObject({ expectedRevision: 0, body: { revision: 1, title: 'Edited' } });
  });

  it('holds an item of a kind it does not know, which a newer build queued in another tab, and uploads the rest', async () => {
    await idbPut('outbox', { id: 'future:1', kind: 'future', body: { id: 'x' }, createdAt: '2026-12-01T10:00:00.000Z', attempts: 0, nextAttemptAt: 0, state: 'pending' });
    await enqueue({ id: 'workout:mine', kind: 'workout', body: own(1), expectedRevision: 0 });
    putWorkout.mockResolvedValueOnce();
    const result = await flush();
    expect(result.uploaded.map(item => item.id)).toEqual(['workout:mine']);
    expect(await listOutbox()).toMatchObject([{ id: 'future:1', state: 'pending', attempts: 1, code: 'UNKNOWN_KIND' }]);
  });

  it('takes a conflict that holds exactly the queued revision as uploaded: an earlier try got through, its answer did not', async () => {
    const queued = own(2, 'Mine');
    await enqueue({ id: 'workout:mine', kind: 'workout', body: queued, expectedRevision: 1 });
    putWorkout.mockRejectedValueOnce(new ApiError(409, 'REVISION_CONFLICT', 'Expected revision 1 but the stored revision is 2.', undefined, { current: { revision: 2, document: JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(queued).reverse()))) } }));
    const result = await flush();
    expect(result.uploaded).toHaveLength(1);
    expect(await listOutbox()).toEqual([]);
    // Another device's revision 2 is a real conflict.
    await enqueue({ id: 'workout:mine', kind: 'workout', body: own(2, 'Mine'), expectedRevision: 1 });
    putWorkout.mockRejectedValueOnce(new ApiError(409, 'REVISION_CONFLICT', 'Conflict.', undefined, { current: { revision: 2, document: own(2, 'Theirs') } }));
    await flush();
    expect((await listOutbox())[0]).toMatchObject({ state: 'conflict' });
  });

  it('goes on with the other items when the server fails one of them, and stops only when it cannot be reached', async () => {
    await enqueue({ id: 'workout:a', kind: 'workout', body: { ...own(1), id: 'a' }, expectedRevision: 0 });
    await enqueue({ id: 'workout:b', kind: 'workout', body: { ...own(1), id: 'b' }, expectedRevision: 0 });
    putWorkout.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something broke.')).mockResolvedValueOnce();
    const result = await flush();
    expect(result.uploaded.map(item => item.id)).toEqual(['workout:b']);
    expect((await listOutbox()).map(item => [item.id, item.state])).toEqual([['workout:a', 'pending']]);
  });
});

describe('the outbox under a login (DAT-15)', () => {
  beforeEach(async () => { await closeIdb(); globalThis.indexedDB = new IDBFactory(); putWorkout.mockReset(); setAuthForTest({ status: 'open' }); });
  afterEach(async () => { setAuthForTest({ status: 'open' }); await closeIdb(); });

  it('tells a server that asks for a sign-in from one that refuses, and from a wrong password typed into a form', () => {
    expect([isSignedOut(SIGN_IN_FIRST()), isAway(SIGN_IN_FIRST()), isAway(new NetworkError())]).toEqual([true, true, true]);
    expect(classifyFailure(SIGN_IN_FIRST())).toBe('held');
    for (const error of [new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong username or password.'), new ApiError(403, 'FORBIDDEN', 'No.'), new ApiError(400, 'VALIDATION_FAILED', 'No.')]) expect([isSignedOut(error), isAway(error), classifyFailure(error)]).toEqual([false, false, 'rejected']);
  });

  it('holds every item as it is when the server asks for a sign-in, and sends them after it', async () => {
    setAuthForTest({ status: 'signed-in', account: account('kim', ['library']) });
    await enqueue({ id: 'workout:a', kind: 'workout', body: { ...own(1), id: 'a' }, expectedRevision: 0 });
    await enqueue({ id: 'workout:b', kind: 'workout', body: { ...own(1), id: 'b' }, expectedRevision: 0 });
    putWorkout.mockRejectedValueOnce(SIGN_IN_FIRST());
    const first = await flush();
    // Nothing is counted against either item: no attempt, no backoff, no error, and the second was not even tried.
    expect([first.uploaded.length, first.failed.length, first.skipped, putWorkout.mock.calls.length]).toEqual([0, 0, 2, 1]);
    expect((await listOutbox()).map(item => [item.id, item.state, item.attempts, item.nextAttemptAt, item.error])).toEqual([['workout:a', 'pending', 0, 0, undefined], ['workout:b', 'pending', 0, 0, undefined]]);
    // Signed out, a flush asks the server nothing at all.
    setAuthForTest({ status: 'signed-out' });
    expect((await flush()).skipped).toBe(2);
    expect(putWorkout).toHaveBeenCalledTimes(1);
    setAuthForTest({ status: 'signed-in', account: account('kim', ['library']) });
    putWorkout.mockResolvedValue();
    expect((await flush()).uploaded.map(item => item.id)).toEqual(['workout:a', 'workout:b']);
    expect(await listOutbox()).toEqual([]);
  });

  it('keeps a write for its author when the server refuses it to whoever is signed in now', async () => {
    setAuthForTest({ status: 'signed-in', account: account('parent', ['library']) });
    await enqueue({ id: 'workout:a', kind: 'workout', body: { ...own(1), id: 'a' }, expectedRevision: 0 });
    expect((await listOutbox())[0].accountId).toBe('parent');
    // A child signs in on the same tablet and the queued edit goes up under their sign-in.
    setAuthForTest({ status: 'signed-in', account: account('child') });
    const refused = () => new ApiError(403, 'FORBIDDEN', 'Your account may not change the library.', undefined, { permission: 'library' });
    putWorkout.mockRejectedValueOnce(refused());
    await flush();
    expect((await listOutbox())[0]).toMatchObject({ state: 'pending', attempts: 1, status: 403, code: 'FORBIDDEN' });
    // The author is back: the item goes at once, whatever its backoff says.
    setAuthForTest({ status: 'signed-in', account: account('parent', ['library']) });
    expect((await flush()).uploaded).toEqual([]);
    await wakeOutbox();
    putWorkout.mockResolvedValueOnce();
    expect((await flush()).uploaded.map(item => item.id)).toEqual(['workout:a']);
    // A refusal of the author's own write is final, and says why.
    await enqueue({ id: 'workout:b', kind: 'workout', body: { ...own(1), id: 'b' }, expectedRevision: 0 });
    putWorkout.mockRejectedValueOnce(refused());
    await flush();
    expect((await listOutbox())[0]).toMatchObject({ id: 'workout:b', state: 'rejected', code: 'FORBIDDEN', error: 'Your account may not change the library.' });
  });

  it('sends again what a page from before the login marked as refused for good', async () => {
    // As 1.9.x left it after the upgrade: a session finished in a player that was not reloaded, refused with the server's 401.
    await idbPut('outbox', { id: 'workout:a', kind: 'workout', body: { ...own(1), id: 'a' }, expectedRevision: 0, createdAt: '2026-12-21T08:00:00.000Z', attempts: 1, nextAttemptAt: 0, state: 'rejected', error: UNAUTHENTICATED_MESSAGE });
    await idbPut('outbox', { id: 'workout:b', kind: 'workout', body: { ...own(1), id: 'b' }, expectedRevision: 0, createdAt: '2026-12-21T08:00:01.000Z', attempts: 1, nextAttemptAt: 0, state: 'rejected', error: 'The content is not a valid OpenWOD document.' });
    // Still signed out: it waits again instead of being listed as lost.
    setAuthForTest({ status: 'signed-out' });
    await flush();
    expect((await listOutbox()).map(item => [item.id, item.state, item.error])).toEqual([['workout:a', 'pending', undefined], ['workout:b', 'rejected', 'The content is not a valid OpenWOD document.']]);
    setAuthForTest({ status: 'signed-in', account: account('kim', ['library']) });
    putWorkout.mockResolvedValue();
    expect((await flush()).uploaded.map(item => item.id)).toEqual(['workout:a']);
  });

  it('offers what the account may do, everything on a server without a login, and nothing while signed out', () => {
    setAuthForTest({ status: 'signed-in', account: account('kim', ['logbook']) });
    expect([can('logbook'), can('library'), can('admin'), authState().status]).toEqual([true, false, false, 'signed-in']);
    setAuthForTest({ status: 'signed-in', account: { ...account('boss'), admin: true } });
    expect([can('library'), can('admin')]).toEqual([true, true]);
    for (const status of ['open', 'unknown'] as const) { setAuthForTest({ status }); expect([can('library'), can('admin')]).toEqual([true, true]); }
    setAuthForTest({ status: 'signed-out' });
    expect([can('library'), can('admin')]).toEqual([false, false]);
  });
});

describe('the shared IndexedDB connection', () => {
  beforeEach(async () => { await closeIdb(); globalThis.indexedDB = new IDBFactory(); });
  afterEach(() => closeIdb());

  it('opens anew when the browser closed it underneath, instead of failing until a reload', async () => {
    await idbPut('meta', { key: 'k', value: 1 });
    // WebKit closes connections on its own after a sleep; every transaction on such a connection throws.
    (await openIdb()).close();
    expect(await idbGet('meta', 'k')).toEqual({ key: 'k', value: 1 });
    await idbPut('meta', { key: 'k', value: 2 });
    expect(await idbGet('meta', 'k')).toEqual({ key: 'k', value: 2 });
  });
});
