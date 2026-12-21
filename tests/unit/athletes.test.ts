import { describe, expect, it } from 'vitest';
import { applyAthleteOp, applyToList, parseAthleteOp, sanitiseSessionAthletes, type Athlete, type AthleteOp } from '../../packages/household/src/athletes';
import { UNAUTHENTICATED_MESSAGE } from '../../packages/household/src/types';
import { ApiError, NetworkError } from '../../apps/web/src/data/client';
import { classifyAthleteFailure, withQueued, type QueuedOp } from '../../apps/web/src/data/use-athletes';

const AT = '2026-12-01T10:00:00.000Z', LATER = '2026-12-02T10:00:00.000Z';
const anna: Athlete = { id: 'a1', name: 'Anna', loads: 'women', levels: {}, maxes: [], createdAt: AT, updatedAt: AT };
const queued = (op: AthleteOp, accountId?: string): QueuedOp => ({ key: `${op.type}:${op.id}`, op, at: LATER, ...(accountId ? { accountId } : {}) });

describe('athlete operations (LIB-10, LIB-11)', () => {
  it('returns the same athlete when an operation changes nothing, so a repeat writes nothing', () => {
    expect(applyAthleteOp(anna, { type: 'create', id: 'a1', name: 'Other' }, LATER)).toBe(anna);
    expect(applyAthleteOp(anna, { type: 'rename', id: 'a1', name: 'Anna' }, LATER)).toBe(anna);
    expect(applyAthleteOp(anna, { type: 'loads', id: 'a1', loads: 'women' }, LATER)).toBe(anna);
    expect(applyAthleteOp(anna, { type: 'restore', id: 'a1' }, LATER)).toBe(anna);
    expect(applyAthleteOp(anna, { type: 'clearLevel', id: 'a1', key: 'thruster' }, LATER)).toBe(anna);
    expect(applyAthleteOp(anna, { type: 'removeMax', id: 'a1', maxId: 'm1' }, LATER)).toBe(anna);
    const levelled = applyAthleteOp(anna, { type: 'setLevel', id: 'a1', key: 'thruster', name: 'Thrusters', level: 'heavy' }, LATER);
    expect(levelled).toMatchObject({ updatedAt: LATER, levels: { thruster: { name: 'Thrusters', level: 'heavy' } } });
    expect(applyAthleteOp(levelled, { type: 'setLevel', id: 'a1', key: 'thruster', name: 'Thrusters', level: 'heavy' }, AT)).toBe(levelled);
    expect(() => applyAthleteOp(undefined, { type: 'archive', id: 'a1' }, LATER)).toThrow(/not found/);
  });

  it('checks an operation field by field and trims its name', () => {
    expect(parseAthleteOp({ type: 'create', id: 'a1', name: '  Anna  ' })).toEqual({ type: 'create', id: 'a1', name: 'Anna' });
    for (const bad of [null, {}, { type: 'create', id: 'a1' }, { type: 'create', id: 'a 1', name: 'Anna' }, { type: 'rename', id: 'a1', name: 'Anna', extra: 1 }, { type: 'addMax', id: 'a1', max: { id: 'm1', name: 'Squat', kg: 2000, date: '2026-12-01' } }]) {
      expect(() => parseAthleteOp(bad)).toThrow(expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }));
    }
  });

  it('shows what waits to go up on top of what the household holds, and skips what no longer applies', () => {
    const list = withQueued([anna], [queued({ type: 'create', id: 'b1', name: 'Ben' }), queued({ type: 'rename', id: 'a1', name: 'Zoe' }), queued({ type: 'archive', id: 'gone' }), queued({ type: 'loads', id: 'b1', loads: 'women' })]);
    expect(list.map(athlete => [athlete.name, athlete.loads])).toEqual([['Ben', 'women'], ['Zoe', 'women']]);
    expect(applyToList([anna], { type: 'archive', id: 'gone' }, LATER)).toEqual([anna]);
  });

  it('keeps an operation for later when the household is away, and for its author when somebody else may not', () => {
    const mine = queued({ type: 'create', id: 'b1', name: 'Ben' }, 'admin');
    expect(classifyAthleteFailure(new NetworkError(), mine, 'admin')).toBe('wait');
    expect(classifyAthleteFailure(new ApiError(401, 'UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE), mine, undefined)).toBe('wait');
    expect(classifyAthleteFailure(new ApiError(503, 'NOT_READY', 'Starting.'), mine, 'admin')).toBe('wait');
    expect(classifyAthleteFailure(new ApiError(403, 'FORBIDDEN', 'Only an admin may do this.'), mine, 'kim')).toBe('wait');
    expect(classifyAthleteFailure(new ApiError(403, 'FORBIDDEN', 'Only an admin may do this.'), mine, 'admin')).toBe('drop');
    expect(classifyAthleteFailure(new ApiError(404, 'NOT_FOUND', 'Gone.'), mine, 'admin')).toBe('drop');
    expect(classifyAthleteFailure(new ApiError(400, 'VALIDATION_FAILED', 'No.'), queued({ type: 'archive', id: 'a1' }), undefined)).toBe('drop');
  });
});

describe('who trained, as a session keeps it (ENG-17)', () => {
  it('clips names, drops lane B of a solo workout or of the same athlete, and keeps nothing of nobody', () => {
    const a = { id: 'a1', name: 'Anna' }, b = { id: 'b1', name: 'Ben' };
    expect(sanitiseSessionAthletes({ A: a, B: b }, 2)).toEqual({ A: a, B: b });
    expect(sanitiseSessionAthletes({ A: a, B: b }, 1)).toEqual({ A: a });
    expect(sanitiseSessionAthletes({ A: a, B: { ...a, name: 'Twice' } }, 2)).toEqual({ A: a });
    expect(sanitiseSessionAthletes({ B: b }, 2)).toEqual({ B: b });
    expect(sanitiseSessionAthletes({ A: { id: 'a1', name: ` ${'n'.repeat(60)} ` } }, 1)).toEqual({ A: { id: 'a1', name: 'n'.repeat(40) } });
    expect(sanitiseSessionAthletes({ A: { id: 'a1', name: '   ' } }, 1)).toBeUndefined();
    expect(sanitiseSessionAthletes({}, 2)).toBeUndefined();
    expect(sanitiseSessionAthletes(undefined, 2)).toBeUndefined();
  });
});
