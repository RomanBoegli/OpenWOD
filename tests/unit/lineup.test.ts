import { describe, expect, it } from 'vitest';
import type { Athlete } from '../../packages/household/src/athletes';
import { laneLook, readLineup, resolveLineup, sessionLineup, withLane } from '../../apps/web/src/lineup';

const athlete = (id: string, name: string, change: Partial<Athlete> = {}): Athlete => ({ id, name, loads: 'men', levels: {}, maxes: [], createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...change });
const anna = athlete('a1', 'Anna', { loads: 'women' }), ben = athlete('b1', 'Ben'), gone = athlete('g1', 'Gone', { archivedAt: '2026-12-02T10:00:00.000Z' });

describe('the device’s lineup (UI-36)', () => {
  it('reads what the browser stored, and nothing from what it cannot read', () => {
    expect(readLineup(JSON.stringify({ accountId: 'kim', A: 'a1', B: 'b1' }))).toEqual({ accountId: 'kim', A: 'a1', B: 'b1' });
    expect(readLineup(JSON.stringify({ A: 'a1', B: 'a1' }))).toEqual({ A: 'a1' });
    expect(readLineup(JSON.stringify({ A: 7, B: '' }))).toEqual({});
    for (const raw of [null, 'nonsense', '[]', '"a1"']) expect(readLineup(raw) ?? {}).toEqual({});
  });

  it('starts lane A as the signed-in account’s athlete when nothing is stored, or somebody else stored it', () => {
    expect(resolveLineup(undefined, {})).toEqual({});
    expect(resolveLineup(undefined, { accountId: 'kim', athleteId: 'a1' })).toEqual({ accountId: 'kim', A: 'a1' });
    // The account's own choice stands, also when it put somebody else on lane A.
    expect(resolveLineup({ accountId: 'kim', A: 'b1', B: 'a1' }, { accountId: 'kim', athleteId: 'a1' })).toEqual({ accountId: 'kim', A: 'b1', B: 'a1' });
    // Another account signs in on the shared tablet: it takes lane A, and whoever was there moves over.
    expect(resolveLineup({ accountId: 'kim', A: 'a1', B: 'b1' }, { accountId: 'ben', athleteId: 'b1' })).toEqual({ accountId: 'ben', A: 'b1', B: 'a1' });
    expect(resolveLineup({ accountId: 'kim', A: 'a1' }, { accountId: 'ben', athleteId: 'b1' })).toEqual({ accountId: 'ben', A: 'b1', B: 'a1' });
    expect(resolveLineup({ accountId: 'kim', A: 'a1', B: 'c1' }, { accountId: 'ben', athleteId: 'b1' })).toEqual({ accountId: 'ben', A: 'b1', B: 'c1' });
    // An account that trains as nobody changes nothing, and neither does a device without a login.
    expect(resolveLineup({ accountId: 'kim', A: 'a1', B: 'b1' }, { accountId: 'guest' })).toEqual({ accountId: 'guest', A: 'a1', B: 'b1' });
    expect(resolveLineup({ A: 'a1', B: 'b1' }, {})).toEqual({ A: 'a1', B: 'b1' });
  });

  it('drops an athlete who was removed once the athletes are known, and keeps the ids until then', () => {
    const stored = { A: 'g1', B: 'b1' };
    expect(resolveLineup(stored, {})).toEqual(stored);
    expect(resolveLineup(stored, {}, [anna, ben, gone])).toEqual({ B: 'b1' });
    expect(resolveLineup({ A: 'unknown', B: 'a1' }, {}, [anna])).toEqual({ B: 'a1' });
    expect(resolveLineup(undefined, { accountId: 'kim', athleteId: 'g1' }, [anna, gone])).toEqual({ accountId: 'kim' });
  });

  it('swaps two athletes when one is picked for the other’s lane', () => {
    expect(withLane({ A: 'a1', B: 'b1' }, 'B', 'a1')).toEqual({ A: 'b1', B: 'a1' });
    expect(withLane({ A: 'a1' }, 'B', 'a1')).toEqual({ B: 'a1' });
    expect(withLane({ accountId: 'kim', A: 'a1', B: 'b1' }, 'A', undefined)).toEqual({ accountId: 'kim', B: 'b1' });
    expect(withLane({ A: 'a1' }, 'B', 'b1')).toEqual({ A: 'a1', B: 'b1' });
  });

  it('names lane A alone in a solo session, and nobody when nobody is picked', () => {
    expect(sessionLineup({ A: anna, B: ben }, 2)).toEqual({ A: { id: 'a1', name: 'Anna' }, B: { id: 'b1', name: 'Ben' } });
    expect(sessionLineup({ A: anna, B: ben }, 1)).toEqual({ A: { id: 'a1', name: 'Anna' } });
    expect(sessionLineup({ B: ben }, 1)).toBeUndefined();
    expect(sessionLineup({}, 2)).toBeUndefined();
  });

  it('reads a lane by its athlete, and by the settings where nobody is picked or the athlete is not known here', () => {
    const settings = { names: { A: 'Athlete A', B: 'Athlete B' }, loadsFor: { A: 'men' as const, B: 'women' as const } };
    const byId = (id?: string) => [anna, ben].find(item => item.id === id);
    expect(laneLook(undefined, byId, settings)).toEqual(settings);
    expect(laneLook({ A: { id: 'a1', name: 'Anna' } }, byId, settings)).toEqual({ names: { A: 'Anna', B: 'Athlete B' }, loadsFor: { A: 'women', B: 'women' } });
    // The session's own name labels a lane whose athlete this device no longer knows (a sign-out cleared its cache).
    expect(laneLook({ A: { id: 'x', name: 'Xena' }, B: { id: 'b1', name: 'Ben then' } }, byId, settings)).toEqual({ names: { A: 'Xena', B: 'Ben then' }, loadsFor: { A: 'men', B: 'men' } });
  });
});
