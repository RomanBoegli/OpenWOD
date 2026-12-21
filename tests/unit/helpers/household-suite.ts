import { describe, expect, it } from 'vitest';
import { bundledWorkout } from '../../../packages/domain/src/bundled';
import { compileWorkout } from '../../../packages/domain/src/compiler';
import { emptyMasterData } from '../../../packages/domain/src/master-data';
import { normaliseForComparison } from '../../../packages/domain/src/pack';
import { blockSignatures } from '../../../packages/domain/src/signature';
import type { Workout } from '../../../packages/domain/src/schema';
import type { Athlete, AthleteOp } from '../../../packages/household/src/athletes';
import type { Household } from '../../../packages/household/src/core';
import { EXPORT_FORMAT, EXPORT_VERSION, parseExportDocument } from '../../../packages/household/src/export';
import type { ExportDocument, RestoreReport } from '../../../packages/household/src/types';
import { playedSession } from './session';
import { QUICK_TIMER_ID } from '../../../packages/domain/src/library';
import { DEFAULT_QUICK_TIMER, quickTimerWorkout } from '../../../packages/domain/src/quick-timer';

type Methods = 'listWorkouts' | 'getWorkout' | 'putWorkout' | 'archiveWorkout' | 'getMasterData' | 'putMasterData' | 'putSession' | 'listSessions' | 'assignSessions' | 'getSession' | 'correctSession' | 'deleteSession' | 'importDevice' | 'importPack';
type Async<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never };
/** The household as any backend offers it: the core's methods, asynchronous, plus the export and a validating restore. */
export type HouseholdApi = Async<Pick<Household, Methods>> & { listAthletes(): Promise<Athlete[]>; athleteOp(operation: AthleteOp): Promise<Athlete>; exportAll(): Promise<ExportDocument>; restore(document: unknown): Promise<RestoreReport> };
export type OpenHousehold = () => Promise<{ household: HouseholdApi; close: () => void | Promise<void> }>;

const own = (id: string, revision = 1): Workout => ({ ...bundledWorkout('fran'), id, revision, title: `Own ${id}`, sharing: undefined });
const clean = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const withoutStamp = ({ exportedAt: _exportedAt, ...rest }: ExportDocument) => rest;

/** Runs `fn` against a fresh household and closes it afterwards. */
async function using(open: OpenHousehold, fn: (household: HouseholdApi) => Promise<void>) {
  const { household, close } = await open();
  try { await fn(household); } finally { await close(); }
}

/** Fills a household with one of everything: an active and an archived workout, master data, a corrected session. */
async function seed(household: HouseholdApi) {
  await household.putWorkout(own('a'), undefined);
  await household.putWorkout(own('a', 2), 1);
  await household.putWorkout(own('gone'), undefined);
  await household.archiveWorkout('gone', 1);
  await household.putMasterData({ ...emptyMasterData(), collections: [{ id: 'mine', title: 'Mine', workoutIds: ['a'] }] }, 0);
  const session = playedSession('s1', bundledWorkout('fran'));
  await household.putSession(session);
  await household.putSession(playedSession('s2', own('a', 2)));
  await household.correctSession('s1', session.results.map(result => ({ ...result, sectionMs: result.sectionMs + 1000 })), 'typo', 1);
}

/**
 * The household semantics every backend must keep (DAT-01, DAT-03, DAT-05, SHR-04, SHR-06, DAT-12). The suite only
 * awaits the API and asserts errors by status and code, so it runs against SQLite on the server and IndexedDB in
 * the browser alike.
 */
export function describeHouseholdSemantics(name: string, open: OpenHousehold) {
  describe(`${name}: documents`, () => {
    it('creates, updates with the expected revision, refuses stale or mismatched revisions, and archives', () => using(open, async household => {
      expect(await household.putWorkout(own('a'), undefined)).toMatchObject({ created: true, revision: 1 });
      await expect(household.putWorkout(own('a', 2), undefined)).rejects.toMatchObject({ status: 409, code: 'REVISION_CONFLICT' });
      await expect(household.putWorkout(own('a', 3), 1)).rejects.toMatchObject({ status: 400, code: 'REVISION_MISMATCH' });
      expect(await household.putWorkout(own('a', 2), 1)).toMatchObject({ created: false, revision: 2 });
      await expect(household.putWorkout(own('a', 3), 1)).rejects.toMatchObject({ status: 409 });
      expect((await household.getWorkout('a'))?.document.revision).toBe(2);
      await household.archiveWorkout('a', 2);
      expect((await household.listWorkouts()).map(item => item.id)).toEqual([]);
      expect((await household.listWorkouts(true))[0]?.archivedAt).toBeTruthy();
      await expect(household.archiveWorkout('missing')).rejects.toMatchObject({ status: 404 });
      expect((await household.putWorkout(own('a', 3), 2)).created).toBe(false);
      expect((await household.getWorkout('a'))?.archivedAt).toBeUndefined();
    }));

    it('never stores the quick timer as a workout, logs its sessions, and renames an imported workout that carries its id (LIB-09)', () => using(open, async household => {
      const timer = quickTimerWorkout(DEFAULT_QUICK_TIMER);
      await expect(household.putWorkout(timer, undefined)).rejects.toMatchObject({ status: 400, code: 'RESERVED_ID', path: '/document/id' });
      expect(await household.putSession(playedSession('t1', timer))).toBe('created');
      expect((await household.listSessions({ limit: 50 })).map(item => [item.workoutId, item.title])).toEqual([[QUICK_TIMER_ID, 'Tabata: 8 × 0:20 / 0:10']]);
      expect((await household.getSession('t1'))?.workout).toEqual(timer);
      const report = await household.importPack({ workouts: [own(QUICK_TIMER_ID)], collections: [], decisions: {} });
      expect(report.created).toEqual([{ from: QUICK_TIMER_ID, to: `${QUICK_TIMER_ID}-2` }]);
      expect((await household.listWorkouts()).map(row => row.id)).toEqual([`${QUICK_TIMER_ID}-2`]);
    }));

    it('keeps one master-data document with a managed revision', () => using(open, async household => {
      expect(await household.getMasterData()).toEqual({ revision: 0, document: emptyMasterData() });
      const data = { ...emptyMasterData(), equipmentAliases: { 'kettle bell': 'Kettlebell' } };
      expect((await household.putMasterData(data, 0)).revision).toBe(1);
      await expect(household.putMasterData(data, 0)).rejects.toMatchObject({ status: 409, code: 'REVISION_CONFLICT' });
      expect((await household.putMasterData({ ...data, committed: ['equipment:kettle bell'] }, 1)).revision).toBe(2);
      expect((await household.getMasterData()).document.committed).toEqual(['equipment:kettle bell']);
    }));
  });

  describe(`${name}: sessions`, () => {
    it('stores a session once, lists without the heavy fields, and keeps score corrections with their history', () => using(open, async household => {
      const session = playedSession('s1', bundledWorkout('fran'));
      expect(await household.putSession(session)).toBe('created');
      expect(await household.putSession(session)).toBe('existing');
      const listed = await household.listSessions();
      expect(listed).toHaveLength(1);
      expect(listed[0]).not.toHaveProperty('workout');
      expect(listed[0]).not.toHaveProperty('events');
      const full = (await household.getSession('s1'))!;
      expect(full.workout?.id).toBe('fran');
      expect(full.events.length).toBeGreaterThan(5);
      expect(full.revision).toBe(1);
      const corrected = full.results.map(result => ({ ...result, sectionMs: result.sectionMs + 1000 }));
      await expect(household.correctSession('s1', corrected, 'typo', 2)).rejects.toMatchObject({ status: 409 });
      await expect(household.correctSession('missing', corrected, undefined, 1)).rejects.toMatchObject({ status: 404 });
      expect(await household.correctSession('s1', corrected, 'typo', 1)).toEqual({ revision: 2 });
      const after = (await household.getSession('s1'))!;
      expect(after.results[0].sectionMs).toBe(full.results[0].sectionMs + 1000);
      expect(after.corrections).toHaveLength(1);
      expect(after.corrections?.[0].previousResults[0].sectionMs).toBe(full.results[0].sectionMs);
      expect(after.corrections?.[0].note).toBe('typo');
      expect(after.corrections?.[0].correctedAt).toMatch(/^\d{4}-/);
      expect(await household.listSessions({ workoutId: 'cindy' })).toEqual([]);
      expect(await household.listSessions({ before: '2026-01-01T00:00:00.000Z' })).toEqual([]);
    }));

    it('lists newest first, filtered by workout and by time, within the clamped page size', () => using(open, async household => {
      await household.putSession(playedSession('s1', bundledWorkout('fran')));
      await household.putSession({ ...playedSession('s2', bundledWorkout('cindy')), finishedAt: '2026-10-26T11:00:00.000Z' });
      await household.putSession({ ...playedSession('s3', bundledWorkout('fran')), finishedAt: '2026-10-26T12:00:00.000Z' });
      expect((await household.listSessions()).map(item => item.id)).toEqual(['s3', 's2', 's1']);
      expect((await household.listSessions({ workoutId: 'fran' })).map(item => item.id)).toEqual(['s3', 's1']);
      expect((await household.listSessions({ before: '2026-10-26T12:00:00.000Z' })).map(item => item.id)).toEqual(['s2', 's1']);
      expect((await household.listSessions({ limit: 0 })).map(item => item.id)).toEqual(['s3']);
      expect((await household.listSessions())[0]).toMatchObject({ revision: 1, receivedAt: expect.stringMatching(/^\d{4}-/) });
    }));

    it('pages behind the last row, so sessions finished at the same moment are never skipped', () => using(open, async household => {
      const at = '2026-10-26T12:00:00.000Z';
      for (const id of ['t1', 't2', 't3', 't4']) await household.putSession({ ...playedSession(id, bundledWorkout('fran')), finishedAt: at });
      await household.putSession({ ...playedSession('older', bundledWorkout('fran')), finishedAt: '2026-10-26T11:00:00.000Z' });
      const seen: string[] = [];
      for (let page = await household.listSessions({ limit: 2 }); page.length; ) {
        seen.push(...page.map(item => item.id));
        const last = page[page.length - 1];
        page = await household.listSessions({ limit: 2, before: last.finishedAt, beforeId: last.id });
      }
      expect(seen).toEqual(['t1', 't2', 't3', 't4', 'older']);
      const last = { finishedAt: at, id: 't2' };
      expect((await household.listSessions({ workoutId: 'fran', limit: 10, before: last.finishedAt, beforeId: last.id })).map(item => item.id)).toEqual(['t3', 't4', 'older']);
    }));

    it('keeps at most 100 score corrections per session, so every stored session stays restorable', () => using(open, async household => {
      const session = playedSession('s1', bundledWorkout('fran'));
      await household.putSession(session);
      for (let revision = 1; revision <= 100; revision++) await household.correctSession('s1', session.results, undefined, revision);
      await expect(household.correctSession('s1', session.results, undefined, 101)).rejects.toMatchObject({ status: 409, code: 'TOO_MANY_CORRECTIONS' });
      expect((await household.getSession('s1'))?.corrections).toHaveLength(100);
      expect(parseExportDocument(clean(await household.exportAll())).sessions).toHaveLength(1);
    }));
  });

  describe(`${name}: deleted sessions (DAT-14)`, () => {
    it('deletes a session with its corrections and keeps the others', () => using(open, async household => {
      await seed(household);
      expect((await household.getSession('s1'))?.corrections).toHaveLength(1);
      expect(await household.deleteSession('s1')).toBe('deleted');
      expect(await household.getSession('s1')).toBeUndefined();
      expect((await household.listSessions()).map(item => item.id)).toEqual(['s2']);
      expect((await household.listSessions({ workoutId: 'fran' }))).toEqual([]);
      const exported = await household.exportAll();
      expect(exported.sessions.map(item => item.id)).toEqual(['s2']);
      expect(exported.sessions.flatMap(item => item.corrections)).toEqual([]);
      await expect(household.correctSession('s1', [], undefined, 2)).rejects.toMatchObject({ status: 404 });
      // Deleting again, or an id never stored, is harmless.
      expect(await household.deleteSession('s1')).toBe('absent');
      expect(await household.deleteSession('never')).toBe('absent');
    }));

    it('acknowledges a later upload of a deleted id without storing it, from a retry, another device or an import', () => using(open, async household => {
      const session = playedSession('s1', bundledWorkout('fran'));
      expect(await household.putSession(session)).toBe('created');
      await household.deleteSession('s1');
      expect(await household.putSession(session)).toBe('existing');
      expect(await household.putSession({ ...session, deviceId: 'device-2' })).toBe('existing');
      expect(await household.getSession('s1')).toBeUndefined();
      // An upload still on its way when the id was deleted never lands either.
      await household.deleteSession('in-flight');
      expect(await household.putSession(playedSession('in-flight', bundledWorkout('cindy')))).toBe('existing');
      const report = await household.importDevice({ deviceId: 'device-3', workouts: [], masterData: emptyMasterData(), sessions: [{ ...session, workout: undefined, events: [] }] });
      expect(report.sessions).toEqual({ created: 0, skipped: 1, orphaned: 0 });
      expect(await household.listSessions()).toEqual([]);
      // Other ids are unaffected.
      expect(await household.putSession(playedSession('s2', bundledWorkout('fran')))).toBe('created');
    }));

    it('keeps a session deleted after a backup was made out of its restore, and counts it', () => using(open, async household => {
      await seed(household);
      const exported = clean(await household.exportAll());
      await household.deleteSession('s1');
      const report = await household.restore(exported);
      expect(report).toMatchObject({ sessions: 1, corrections: 0, deleted: 1 });
      expect(await household.getSession('s1')).toBeUndefined();
      expect((await household.listSessions()).map(item => item.id)).toEqual(['s2']);
      expect(await household.putSession(playedSession('s1', bundledWorkout('fran')))).toBe('existing');
      // A household that never deleted it restores it whole.
      await using(open, async target => {
        expect(await target.restore(exported)).not.toHaveProperty('deleted');
        expect((await target.getSession('s1'))?.corrections).toHaveLength(1);
      });
    }));
  });

  describe(`${name}: imports`, () => {
    it('moves a device library once: renames collisions, remaps sessions and collections, merges master data, skips repeats', () => using(open, async household => {
      await household.putWorkout(own('kept'), undefined);
      const device = {
        deviceId: 'device-9',
        workouts: [{ ...own('kept', 2), title: 'Changed kept' }, { ...bundledWorkout('fran'), title: 'My Fran', sharing: undefined }, own('same')],
        masterData: { ...emptyMasterData(), collections: [{ id: 'mine', title: 'Mine', workoutIds: ['fran', 'kept'] }] },
        sessions: [{ ...playedSession('s-old', bundledWorkout('fran'), ''), workoutId: 'fran', workout: undefined, events: [] }, { ...playedSession('s-lost', own('ghost'), ''), workout: undefined, events: [] }],
      };
      await household.putWorkout(own('same'), undefined);
      const report = await household.importDevice(clean(device));
      expect(report.workouts).toEqual({ created: 2, skipped: 1, renamed: [{ from: 'kept', to: 'kept-2' }, { from: 'fran', to: 'fran-2' }] });
      expect(report.sessions).toEqual({ created: 1, skipped: 0, orphaned: 1 });
      expect(report.masterData).toBe('created');
      expect((await household.getMasterData()).document.collections[0].workoutIds).toEqual(['fran-2', 'kept-2']);
      expect((await household.getSession('s-old'))?.workoutId).toBe('fran-2');
      expect((await household.getSession('s-old'))?.deviceId).toBe('device-9');
      const repeat = await household.importDevice(clean(device));
      expect(repeat.workouts.created).toBe(2);
      expect(repeat.sessions.skipped).toBe(1);
    }));

    it('imports a pack with copy, skip and replace decisions, remaps collections, and preserves meaning (SHR-06)', () => using(open, async household => {
      await household.putWorkout(own('mine'), undefined);
      const fran = bundledWorkout('fran');
      const cindy = bundledWorkout('cindy');
      const report = await household.importPack({
        workouts: [fran, cindy, { ...bundledWorkout('karen'), id: 'karen' }],
        collections: [{ title: 'Girls', workoutIds: ['fran', 'cindy', 'karen'] }],
        decisions: { fran: { action: 'copy' }, cindy: { action: 'replace', id: 'mine', expectedRevision: 1 }, karen: { action: 'skip' } },
      });
      expect(report.created).toEqual([{ from: 'fran', to: 'fran-2' }]);
      expect(report.replaced).toEqual(['mine']);
      expect(report.skipped).toBe(1);
      expect(report.collections).toBe(1);
      const copy = (await household.getWorkout('fran-2'))!;
      expect(copy.origin).toBe('imported');
      expect(copy.document.sharing).toEqual(fran.sharing);
      expect(normaliseForComparison(copy.document)).toEqual(normaliseForComparison(fran));
      expect(compileWorkout(copy.document).durationMs).toBe(compileWorkout(fran).durationMs);
      const replaced = (await household.getWorkout('mine'))!;
      expect(replaced.revision).toBe(2);
      expect(normaliseForComparison(replaced.document)).toEqual(normaliseForComparison(cindy));
      expect((await household.getMasterData()).document.collections).toEqual([{ id: 'girls', title: 'Girls', workoutIds: ['fran-2', 'mine'] }]);
      await expect(household.importPack({ workouts: [fran], collections: [], decisions: { fran: { action: 'replace', id: 'mine', expectedRevision: 1 } } })).rejects.toMatchObject({ status: 409 });
      expect((await household.listWorkouts()).map(item => item.id).sort()).toEqual(['fran-2', 'mine']);
    }));

    it('gives a pack collection titled like a bundled one its own id, leaving the bundled collection as it was', () => using(open, async household => {
      const report = await household.importPack({ workouts: [own('x'), own('y')], collections: [{ title: 'Benchmarks', workoutIds: ['x', 'y'] }], decisions: {} });
      expect(report.collections).toBe(1);
      const master = (await household.getMasterData()).document;
      expect(master.collectionEdits).toEqual({});
      expect(master.collections).toEqual([{ id: 'benchmarks-2', title: 'Benchmarks', workoutIds: ['x', 'y'] }]);
    }));
  });

  describe(`${name}: athletes (LIB-10, LIB-11)`, () => {
    const thruster = { movement: 'thruster', name: 'Thrusters' };

    it('creates, renames and sets loads by operations that can each be repeated', () => using(open, async household => {
      expect(await household.listAthletes()).toEqual([]);
      const anna = await household.athleteOp({ type: 'create', id: 'a1', name: '  Anna ', loads: 'women' });
      expect(anna).toMatchObject({ id: 'a1', name: 'Anna', loads: 'women', levels: {}, maxes: [], createdAt: expect.stringMatching(/^\d{4}-/) });
      // The same creation again, from a retry or another device, changes nothing, whatever it carries.
      expect(await household.athleteOp({ type: 'create', id: 'a1', name: 'Somebody Else' })).toEqual(anna);
      expect(await household.athleteOp({ type: 'create', id: 'b1', name: 'ben' })).toMatchObject({ loads: 'men' });
      expect((await household.listAthletes()).map(athlete => athlete.name)).toEqual(['Anna', 'ben']);
      expect(await household.athleteOp({ type: 'rename', id: 'b1', name: 'Ben' })).toMatchObject({ name: 'Ben' });
      expect(await household.athleteOp({ type: 'loads', id: 'b1', loads: 'women' })).toMatchObject({ loads: 'women' });
      expect(await household.athleteOp({ type: 'loads', id: 'b1', loads: 'women' })).toMatchObject({ loads: 'women' });
      await expect(household.athleteOp({ type: 'rename', id: 'nobody', name: 'X' })).rejects.toMatchObject({ status: 404 });
      await expect(household.athleteOp({ type: 'rename', id: 'b1', name: '   ' })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(household.athleteOp({ type: 'create', id: 'c1', name: 'x'.repeat(41) })).rejects.toMatchObject({ status: 400 });
      await expect(household.athleteOp({ type: 'loads', id: 'b1', loads: 'both' } as unknown as AthleteOp)).rejects.toMatchObject({ status: 400 });
      await expect(household.athleteOp({ type: 'erase', id: 'b1' } as unknown as AthleteOp)).rejects.toMatchObject({ status: 400 });
    }));

    it('archives an athlete instead of deleting them, and restores them', () => using(open, async household => {
      await household.athleteOp({ type: 'create', id: 'a1', name: 'Anna' });
      const archived = await household.athleteOp({ type: 'archive', id: 'a1' });
      expect(archived.archivedAt).toMatch(/^\d{4}-/);
      expect(await household.athleteOp({ type: 'archive', id: 'a1' })).toEqual(archived);
      // Still listed: a session may name them, and the removal can be undone.
      expect((await household.listAthletes()).map(athlete => [athlete.id, Boolean(athlete.archivedAt)])).toEqual([['a1', true]]);
      expect(await household.athleteOp({ type: 'restore', id: 'a1' })).not.toHaveProperty('archivedAt');
      expect(await household.athleteOp({ type: 'restore', id: 'a1' })).not.toHaveProperty('archivedAt');
    }));

    it('keeps a load level per movement and dated one-rep maxes, each written on its own', () => using(open, async household => {
      await household.athleteOp({ type: 'create', id: 'a1', name: 'Anna' });
      await household.athleteOp({ type: 'setLevel', id: 'a1', key: 'thruster', ...thruster, level: 'heavy' });
      await household.athleteOp({ type: 'setLevel', id: 'a1', key: 'my-own-move', name: 'My Own Move', level: 'light' });
      // Two devices changing different movements never undo each other, and the last word on one movement wins.
      expect((await household.athleteOp({ type: 'setLevel', id: 'a1', key: 'thruster', ...thruster, level: 'medium' })).levels).toEqual({ thruster: { ...thruster, level: 'medium' }, 'my-own-move': { name: 'My Own Move', level: 'light' } });
      expect((await household.athleteOp({ type: 'clearLevel', id: 'a1', key: 'my-own-move' })).levels).toEqual({ thruster: { ...thruster, level: 'medium' } });
      expect((await household.athleteOp({ type: 'clearLevel', id: 'a1', key: 'my-own-move' })).levels).toEqual({ thruster: { ...thruster, level: 'medium' } });
      await expect(household.athleteOp({ type: 'setLevel', id: 'a1', key: 'Not A Key', name: 'X', level: 'light' })).rejects.toMatchObject({ status: 400 });
      const first = { id: 'm1', ...thruster, kg: 60, date: '2026-11-01' };
      const second = { id: 'm2', ...thruster, kg: 62.5, date: '2026-12-01' };
      await household.athleteOp({ type: 'addMax', id: 'a1', max: first });
      await household.athleteOp({ type: 'addMax', id: 'a1', max: second });
      // The earlier max stays, and adding one twice adds it once.
      expect((await household.athleteOp({ type: 'addMax', id: 'a1', max: { ...second, kg: 999 } })).maxes).toEqual([first, second]);
      expect((await household.athleteOp({ type: 'removeMax', id: 'a1', maxId: 'm1' })).maxes).toEqual([second]);
      expect((await household.athleteOp({ type: 'removeMax', id: 'a1', maxId: 'm1' })).maxes).toEqual([second]);
      await expect(household.athleteOp({ type: 'addMax', id: 'a1', max: { ...first, id: 'm3', kg: 0 } })).rejects.toMatchObject({ status: 400 });
      await expect(household.athleteOp({ type: 'addMax', id: 'a1', max: { ...first, id: 'm3', date: 'yesterday' } })).rejects.toMatchObject({ status: 400 });
      await expect(household.athleteOp({ type: 'addMax', id: 'nobody', max: first })).rejects.toMatchObject({ status: 404 });
    }));

    it('carries the athletes in the export, and a restore replaces them', () => using(open, async source => {
      await seed(source);
      await source.athleteOp({ type: 'create', id: 'a1', name: 'Anna', loads: 'women' });
      await source.athleteOp({ type: 'setLevel', id: 'a1', key: 'thruster', ...thruster, level: 'heavy' });
      await source.athleteOp({ type: 'addMax', id: 'a1', max: { id: 'm1', ...thruster, kg: 60, date: '2026-11-01' } });
      await source.athleteOp({ type: 'create', id: 'gone', name: 'Gone' });
      await source.athleteOp({ type: 'archive', id: 'gone' });
      const exported = clean(await source.exportAll());
      expect(exported.athletes?.map(athlete => athlete.id)).toEqual(['a1', 'gone']);
      expect(withoutStamp(parseExportDocument(clean(exported)))).toEqual(withoutStamp(exported));
      await using(open, async target => {
        await target.athleteOp({ type: 'create', id: 'other', name: 'Other' });
        expect(await target.restore(exported)).toMatchObject({ athletes: 1 });
        expect(clean(await target.listAthletes())).toEqual(clean(await source.listAthletes()));
        // A backup from before athletes holds none, and leaves none.
        const { athletes: _athletes, ...version1 } = exported;
        expect(await target.restore({ ...version1, formatVersion: 1 })).toMatchObject({ athletes: 0, sessions: 2 });
        expect(await target.listAthletes()).toEqual([]);
      });
      await expect(source.restore({ ...exported, athletes: [...exported.athletes!, exported.athletes![0]] })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED', path: '/athletes/2/id' });
      await expect(source.restore({ ...exported, athletes: [{ ...exported.athletes![0], loads: 'both' }] })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    }));
  });

  describe(`${name}: who trained (ENG-17, DAT-16)`, () => {
    const anna = { id: 'a1', name: 'Anna' }, ben = { id: 'b1', name: 'Ben' };
    const pair = (id: string): Workout => ({ ...bundledWorkout('full-body-partner'), id });
    const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;

    it('keeps who trained as the device fixed it, tidied and never refused, and signs the scored blocks', () => using(open, async household => {
      const fran = bundledWorkout('fran');
      // A solo workout has lane A only, a lane cannot name the athlete of the other, a long name is clipped, and an id nobody knows is kept.
      await household.putSession({ ...playedSession('solo', fran), athletes: { A: anna, B: ben } });
      await household.putSession({ ...playedSession('twice', pair('p1')), athletes: { A: anna, B: { id: 'a1', name: 'Anna again' } } });
      await household.putSession({ ...playedSession('long', pair('p1')), athletes: { A: { id: 'stranger', name: `  ${'x'.repeat(80)}  ` }, B: ben } });
      await household.putSession({ ...playedSession('empty', fran), athletes: {} });
      await household.putSession(playedSession('old', fran));
      const stored = async (id: string) => (await household.getSession(id))!;
      expect((await stored('solo')).athletes).toEqual({ A: anna });
      expect((await stored('twice')).athletes).toEqual({ A: anna });
      expect((await stored('long')).athletes).toEqual({ A: { id: 'stranger', name: 'x'.repeat(40) }, B: ben });
      expect(await stored('empty')).not.toHaveProperty('athletes');
      expect(await stored('old')).not.toHaveProperty('athletes');
      // Whatever an upload says about its blocks, the household signs them from the snapshot.
      await household.putSession({ ...playedSession('claimed', fran), signatures: [{ sectionId: 'x', signature: 'made-up' }] });
      expect((await stored('claimed')).signatures).toEqual(blockSignatures(fran));
      const listed = await household.listSessions();
      expect(listed.find(item => item.id === 'solo')).toMatchObject({ athletes: { A: anna }, signatures: blockSignatures(fran) });
      expect(listed.find(item => item.id === 'long')?.signatures).toEqual(blockSignatures(pair('p1')));
    }));

    it('lists the sessions of one athlete, on either lane, or the ones that name nobody', () => using(open, async household => {
      const fran = bundledWorkout('fran'), cindy = bundledWorkout('cindy');
      await household.putSession({ ...playedSession('s1', fran), finishedAt: at(1), athletes: { A: anna } });
      await household.putSession({ ...playedSession('s2', pair('p1')), finishedAt: at(2), athletes: { A: ben, B: anna } });
      await household.putSession({ ...playedSession('s3', cindy), finishedAt: at(3) });
      await household.putSession({ ...playedSession('s4', fran), finishedAt: at(4), athletes: { A: ben } });
      await household.putSession({ ...playedSession('s5', fran), finishedAt: at(5), athletes: { A: anna } });
      const ids = async (query: Parameters<HouseholdApi['listSessions']>[0]) => (await household.listSessions(query)).map(item => item.id);
      expect(await ids({ athleteId: 'a1' })).toEqual(['s5', 's2', 's1']);
      expect(await ids({ athleteId: 'b1' })).toEqual(['s4', 's2']);
      expect(await ids({ athleteId: 'none' })).toEqual(['s3']);
      expect(await ids({ athleteId: 'nobody-known' })).toEqual([]);
      expect(await ids({ athleteId: 'a1', workoutId: 'fran' })).toEqual(['s5', 's1']);
      // A page of an athlete's sessions continues behind its last row like any other.
      expect(await ids({ athleteId: 'a1', limit: 2 })).toEqual(['s5', 's2']);
      expect(await ids({ athleteId: 'a1', limit: 2, before: at(2), beforeId: 's2' })).toEqual(['s1']);
    }));

    it('assigns athletes to sessions already logged, by id and as they are called now, without marking them corrected', () => using(open, async household => {
      await household.athleteOp({ type: 'create', id: 'a1', name: 'Anna' });
      await household.athleteOp({ type: 'create', id: 'b1', name: 'Ben' });
      const fran = playedSession('solo', bundledWorkout('fran'));
      await household.putSession(fran);
      await household.putSession(playedSession('pair', pair('p1')));
      await household.putSession({ ...playedSession('theirs', pair('p1')), athletes: { A: { id: 'x', name: 'X' } } });
      expect(await household.assignSessions(['solo', 'pair', 'gone', 'pair'], { A: 'a1', B: 'b1' })).toEqual({ assigned: 2, missing: 1 });
      const solo = (await household.getSession('solo'))!;
      expect(solo.athletes).toEqual({ A: anna });
      expect(solo).toMatchObject({ revision: 1, corrections: [], results: fran.results, signatures: blockSignatures(bundledWorkout('fran')) });
      expect(solo.events).toHaveLength(fran.events.length);
      expect((await household.getSession('pair'))?.athletes).toEqual({ A: anna, B: ben });
      expect((await household.listSessions({ athleteId: 'b1' })).map(item => item.id)).toEqual(['pair']);
      // The last assignment stands, a lane left out or null names nobody, and a renamed athlete is assigned by the new name.
      await household.athleteOp({ type: 'rename', id: 'b1', name: 'Benjamin' });
      expect(await household.assignSessions(['pair'], { A: 'b1', B: null })).toEqual({ assigned: 1, missing: 0 });
      expect((await household.getSession('pair'))?.athletes).toEqual({ A: { id: 'b1', name: 'Benjamin' } });
      expect(await household.assignSessions(['theirs'], {})).toEqual({ assigned: 1, missing: 0 });
      expect(await household.getSession('theirs')).not.toHaveProperty('athletes');
      expect((await household.listSessions({ athleteId: 'none' })).map(item => item.id)).toEqual(['theirs']);
      await expect(household.assignSessions(['pair'], { A: 'nobody' })).rejects.toMatchObject({ status: 400, code: 'UNKNOWN_ATHLETE', path: '/A' });
      await expect(household.assignSessions(Array.from({ length: 201 }, (_, index) => `s${index}`), { A: 'a1' })).rejects.toMatchObject({ status: 400 });
      // A score correction afterwards keeps who trained.
      await household.correctSession('solo', fran.results, undefined, 1);
      expect((await household.getSession('solo'))?.athletes).toEqual({ A: anna });
    }));

    it('carries who trained through the export and a restore, and signs the blocks again there', () => using(open, async source => {
      await source.athleteOp({ type: 'create', id: 'a1', name: 'Anna' });
      await source.putSession({ ...playedSession('s1', bundledWorkout('fran')), athletes: { A: anna } });
      const exported = clean(await source.exportAll());
      expect(exported.sessions[0]).toMatchObject({ athletes: { A: anna }, signatures: blockSignatures(bundledWorkout('fran')) });
      await using(open, async target => {
        exported.sessions[0].signatures = [{ sectionId: 'x', signature: 'stale' }];
        await target.restore(exported);
        expect(await target.getSession('s1')).toMatchObject({ athletes: { A: anna }, signatures: blockSignatures(bundledWorkout('fran')) });
        expect((await target.listSessions({ athleteId: 'a1' })).map(item => item.id)).toEqual(['s1']);
      });
    }));
  });

  describe(`${name}: export and restore`, () => {
    it('exports everything as one labelled document that parses as a backup', () => using(open, async household => {
      await seed(household);
      const exported = await household.exportAll();
      expect(exported).toMatchObject({ format: EXPORT_FORMAT, formatVersion: EXPORT_VERSION, schemaVersion: expect.any(Number), exportedAt: expect.stringMatching(/^\d{4}-/) });
      expect(exported.workouts.map(item => [item.id, item.revision, Boolean(item.archivedAt)]).sort()).toEqual([['a', 2, false], ['gone', 1, true]]);
      expect(exported.masterData).toMatchObject({ revision: 1, document: { collections: [{ id: 'mine' }] } });
      expect(exported.sessions.map(item => item.id).sort()).toEqual(['s1', 's2']);
      const corrected = exported.sessions.find(item => item.id === 's1')!;
      expect(corrected).toMatchObject({ revision: 2, workout: { id: 'fran' }, receivedAt: expect.stringMatching(/^\d{4}-/) });
      expect(corrected.events.length).toBeGreaterThan(5);
      expect(corrected.corrections).toHaveLength(1);
      expect(withoutStamp(parseExportDocument(clean(exported)))).toEqual(withoutStamp(clean(exported)));
    }));

    it('restores by replacing everything, keeping archived workouts, revisions, master data and corrections', () => using(open, async source => {
      await seed(source);
      const exported = clean(await source.exportAll());
      await using(open, async target => {
        await target.putWorkout(own('other'), undefined);
        await target.putSession(playedSession('s9', bundledWorkout('cindy')));
        await target.putMasterData({ ...emptyMasterData(), hiddenMovements: ['thruster'] }, 0);
        await target.putMasterData({ ...emptyMasterData(), hiddenMovements: ['burpee'] }, 1);
        const report = await target.restore(exported);
        expect(report).toMatchObject({ workouts: 1, archived: 1, sessions: 2, corrections: 1, masterRevision: 1, exportedAt: exported.exportedAt });
        expect(report).not.toHaveProperty('pruned');
        expect(await target.getWorkout('other')).toBeUndefined();
        expect(await target.getSession('s9')).toBeUndefined();
        expect(clean(await target.listWorkouts(true))).toEqual(clean(await source.listWorkouts(true)));
        expect(clean(await target.getSession('s1'))).toEqual(clean(await source.getSession('s1')));
        expect(clean(await target.getMasterData())).toEqual(clean(await source.getMasterData()));
        expect(withoutStamp(clean(await target.exportAll()))).toEqual(withoutStamp(exported));
        // The restored household carries on where the backup left off.
        expect((await target.putWorkout(own('a', 3), 2)).revision).toBe(3);
        expect((await target.putWorkout(own('gone', 2), 1)).created).toBe(false);
        expect(await target.correctSession('s1', exported.sessions.find(item => item.id === 's1')!.corrections[0].previousResults, undefined, 2)).toEqual({ revision: 3 });
        expect((await target.getSession('s1'))?.corrections).toHaveLength(2);
        expect((await target.putMasterData(emptyMasterData(), 1)).revision).toBe(2);
      });
    }));

    it('refuses a foreign format, a newer format version or an invalid document without writing anything', () => using(open, async household => {
      await seed(household);
      const exported = clean(await household.exportAll());
      const before = withoutStamp(clean(await household.exportAll()));
      await expect(household.restore({ ...exported, format: 'something.else' })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED', path: '/format' });
      await expect(household.restore({ ...exported, formatVersion: EXPORT_VERSION + 1 })).rejects.toMatchObject({ status: 400, code: 'FORMAT_NEWER' });
      await expect(household.restore({ ...exported, sessions: [...exported.sessions, { ...exported.sessions[0], id: 's3', workout: { nonsense: true } }] })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED', path: expect.stringMatching(/^\/sessions\/2\/workout/) });
      await expect(household.restore({ ...exported, workouts: [...exported.workouts, exported.workouts[0]] })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED', path: '/workouts/2/id' });
      await expect(household.restore({ ...exported, masterData: { revision: 1, document: { extra: true } } })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(household.restore(null)).rejects.toMatchObject({ status: 400 });
      expect(withoutStamp(clean(await household.exportAll()))).toEqual(before);
    }));
  });
}
