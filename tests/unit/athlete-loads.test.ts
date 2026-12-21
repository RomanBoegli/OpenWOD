import { describe, expect, it } from 'vitest';
import { Catalogue } from '../../packages/domain/src/catalogue';
import { athleteKey, currentMax, levelOf, maxHistory, maxMovements, sameMovement } from '../../packages/household/src/athlete-loads';
import type { Athlete } from '../../packages/household/src/athletes';

const catalogue = new Catalogue([
  { id: 'clean', name: 'Cleans' },
  { id: 'hang-power-clean', name: 'Hang Power Cleans', family: 'clean', aliases: ['HPC'] },
  { id: 'thruster', name: 'Thrusters' },
]);
const athlete = (change: Partial<Athlete>): Athlete => ({ id: 'a1', name: 'Anna', loads: 'women', levels: {}, maxes: [], createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...change });

describe('what is kept for an athlete, found for a movement (LIB-11)', () => {
  it('keys a movement by its catalogue record, and by its own name where it has none', () => {
    expect(athleteKey({ name: 'thruster' }, catalogue)).toBe('thruster');
    expect(athleteKey({ movement: 'hang-power-clean', name: 'Whatever It Is Called' }, catalogue)).toBe('hang-power-clean');
    expect(athleteKey({ name: 'My Own Moves' }, catalogue)).toBe('my-own-move');
    expect(sameMovement({ name: 'HPC' }, { name: 'hang power clean' }, catalogue)).toBe(true);
    expect(sameMovement({ name: 'My Own Moves' }, { name: 'my own move' }, catalogue)).toBe(true);
    expect(sameMovement({ name: 'My Own Moves' }, { name: 'Thrusters' }, catalogue)).toBe(false);
  });

  it('keeps a max with its own movement: a variant never reads its family’s', () => {
    const anna = athlete({ maxes: [{ id: 'm1', movement: 'clean', name: 'Cleans', kg: 80, date: '2026-11-01' }] });
    expect(currentMax(anna, { name: 'Cleans' }, catalogue)?.kg).toBe(80);
    expect(currentMax(anna, { movement: 'hang-power-clean', name: 'Hang Power Cleans' }, catalogue)).toBeUndefined();
  });

  it('takes the max dated last as the current one, and keeps the earlier ones as history', () => {
    const anna = athlete({ maxes: [
      { id: 'm2', name: 'Thrusters', kg: 62.5, date: '2026-12-01' },
      { id: 'm1', movement: 'thruster', name: 'Thrusters', kg: 65, date: '2026-10-01' },
      { id: 'm3', name: 'thruster', kg: 60, date: '2026-12-01' },
      { id: 'x1', name: 'Cleans', kg: 80, date: '2026-12-20' },
    ] });
    expect(maxHistory(anna, { name: 'Thrusters' }, catalogue).map(max => max.id)).toEqual(['m1', 'm2', 'm3']);
    // The last one of the newest day, not the heaviest ever.
    expect(currentMax(anna, { movement: 'thruster', name: 'Thrusters' }, catalogue)).toMatchObject({ id: 'm3', kg: 60 });
    expect(maxMovements(anna, catalogue)).toEqual([{ movement: 'clean', name: 'Cleans' }, { movement: 'thruster', name: 'Thrusters' }]);
  });

  it('finds a level through the catalogue as it is now: after a merge, a new record, or under the name alone', () => {
    const anna = athlete({ levels: { thruster: { movement: 'thruster', name: 'Thrusters', level: 'heavy' }, 'my-own-move': { name: 'My Own Moves', level: 'light' }, 'wall-ball-shot': { name: 'Wall-Ball Shots', level: 'medium' } } });
    expect(levelOf(anna, { name: 'thruster' }, catalogue)).toBe('heavy');
    expect(levelOf(anna, { name: 'my own move' }, catalogue)).toBe('light');
    expect(levelOf(anna, { name: 'Cleans' }, catalogue)).toBeUndefined();
    // Wall-ball shots got a record after the level was kept, under another id and with the old name as an alias.
    const later = new Catalogue([...catalogue.records, { id: 'wall-ball', name: 'Wall Balls', aliases: ['Wall-Ball Shots'] }]);
    expect(levelOf(anna, { movement: 'wall-ball', name: 'Wall Balls' }, later)).toBe('medium');
    expect(levelOf(anna, { name: 'Wall-Ball Shots' }, catalogue)).toBe('medium');
  });
});
