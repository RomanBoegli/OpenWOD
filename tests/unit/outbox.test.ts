import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src/schema';
import { ApiError } from '../../apps/web/src/data/client';
import { closeIdb, idbGet, idbPut, openIdb } from '../../apps/web/src/data/idb';

const putWorkout = vi.fn<(workout: Workout, expectedRevision: number) => Promise<void>>();
vi.mock('../../apps/web/src/data/backend', () => ({ backend: { putWorkout: (workout: Workout, expectedRevision: number) => putWorkout(workout, expectedRevision) } }));
const { enqueue, flush, listOutbox } = await import('../../apps/web/src/data/outbox');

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
