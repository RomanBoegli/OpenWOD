import { movementKey, movementSlug, type Catalogue } from '../../domain/src/catalogue';
import type { LoadLevel } from '../../domain/src/schema';
import type { Athlete, AthleteMax, MovementRef } from './athletes';

/**
 * What an athlete chose and lifted, found for a movement (LIB-11). A level and a max name their movement by its
 * catalogue record, when it had one, and always by name. Both are resolved through the catalogue as it is now, so a
 * movement merged into another, renamed, or given a record after the fact still finds what was kept for it, and
 * nothing stored is ever rewritten. A max belongs to its own movement: the Hang Power Clean's is not the Clean's.
 */
type Movements = Pick<Catalogue, 'resolve'>;

/** The key a new level is kept under: the catalogue record's id, or for a movement without a record the slug of its name. */
export const athleteKey = (movement: MovementRef, catalogue: Movements): string => catalogue.resolve(movement)?.id ?? movementSlug(movement.name);

/** Whether two references are the same movement: the same record, or without one the same name, whatever its case or plural. */
export function sameMovement(a: MovementRef, b: MovementRef, catalogue: Movements): boolean {
  const first = catalogue.resolve(a), second = catalogue.resolve(b);
  return first || second ? first?.id === second?.id : movementKey(a.name) === movementKey(b.name);
}

/** The key a movement's level is stored under, if the athlete has one: its own key first, then any entry that names the same movement. */
export function levelKeyOf(athlete: Pick<Athlete, 'levels'>, movement: MovementRef, catalogue: Movements): string | undefined {
  const key = athleteKey(movement, catalogue);
  if (athlete.levels[key] && sameMovement(athlete.levels[key], movement, catalogue)) return key;
  return Object.keys(athlete.levels).find(other => sameMovement(athlete.levels[other], movement, catalogue));
}
export const levelOf = (athlete: Pick<Athlete, 'levels'>, movement: MovementRef, catalogue: Movements): LoadLevel | undefined => {
  const key = levelKeyOf(athlete, movement, catalogue);
  return key === undefined ? undefined : athlete.levels[key].level;
};

/** The maxes of one movement, oldest first: by their date, and for one day in the order they were added. */
export function maxHistory(athlete: Pick<Athlete, 'maxes'>, movement: MovementRef, catalogue: Movements): AthleteMax[] {
  return athlete.maxes.map((max, index) => ({ max, index })).filter(({ max }) => sameMovement(max, movement, catalogue)).sort((a, b) => a.max.date.localeCompare(b.max.date) || a.index - b.index).map(({ max }) => max);
}
/** The current one-rep max of a movement: the one dated last, which need not be the heaviest. */
export const currentMax = (athlete: Pick<Athlete, 'maxes'>, movement: MovementRef, catalogue: Movements): AthleteMax | undefined => maxHistory(athlete, movement, catalogue).at(-1);

/** Every movement the athlete has a max for, once each, by name: the name its catalogue record has now, or the one the max was added under. */
export function maxMovements(athlete: Pick<Athlete, 'maxes'>, catalogue: Movements): MovementRef[] {
  const found: MovementRef[] = [];
  for (const max of athlete.maxes) {
    if (found.some(known => sameMovement(known, max, catalogue))) continue;
    const record = catalogue.resolve(max);
    found.push(record ? { movement: record.id, name: record.name } : { name: max.name });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}
