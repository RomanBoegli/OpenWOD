import { describe, expect, it } from 'vitest';
import { aliasPhrases, Catalogue, isAbbreviated, MOVEMENT_ID_PATTERN, movementKey, movementSlug } from '../../packages/domain/src/catalogue';
import { seedMovements } from '../../packages/domain/src/movements';
import { bundledWorkouts } from '../../packages/domain/src/bundled';
import { equipmentName } from '../../packages/domain/src/library';
import type { WorkoutNode } from '../../packages/domain/src/schema';

const catalogue = new Catalogue(seedMovements);

const ALLOWED_EQUIPMENT = ['Barbell', 'Rowing Machine', 'Bike', 'SkiErg', 'Plyo Box', 'Medicine Ball', 'Slam Ball', 'Jump Rope', 'Pull-Up Bar', 'Rings', 'Kettlebell', 'Dumbbells', 'Bench', 'Sled', 'Sandbag', 'Climbing Rope', 'Wall', 'AbMat', 'Weight Plate', 'Parallettes', 'GHD', 'Battle Rope', 'Tyre', 'Yoke', 'Resistance Band', 'Trap Bar', 'Dip Bars', 'Suspension Trainer', 'Stability Ball', 'Foam Roller', 'Cable Machine', 'Leg Press Machine', 'Leg Extension Machine', 'Leg Curl Machine'];

// Title Case: every word capitalised except short articles, conjunctions and prepositions inside a name, inside hyphenated
// compounds too ("Toes-to-Bar"). Acronyms and brands (DB, AbMat) pass as written, numbers and the units after them ("10 s") or in
// brackets ("(cal)") too.
const MINOR = new Set(['a', 'an', 'the', 'and', 'or', 'nor', 'but', 'to', 'of', 'on', 'in', 'at', 'by', 'per', 'vs', 'via', 'as', 'for']);
const UNITS = new Set(['s', 'min', 'm', 'km', 'cal', 'kg', 'lb', 'sec', 'x']);
function isTitleCase(text: string): boolean {
  const words = text.split(' ');
  return words.every((word, index) => word.split('-').every((part, i) => {
    const bare = part.replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9]+$/, '');
    const inside = !(index === 0 && i === 0) && !(index === words.length - 1 && i === word.split('-').length - 1);
    return !bare || /^[A-Z0-9]/.test(bare) || (inside && MINOR.has(bare)) || part.startsWith('(') || (i === 0 && UNITS.has(bare) && /\d$/.test(words[index - 1] ?? ''));
  }));
}

function fixtureNames(): string[] {
  const names = new Set<string>();
  const walk = (node: WorkoutNode) => {
    if (node.type === 'timed' || node.type === 'task') { for (const prescription of [node.assignments.A, node.assignments.B]) if (prescription) names.add(prescription.name); }
    else if (node.type === 'sequence') node.children.forEach(walk);
    else if (node.type === 'repeat') walk(node.body);
  };
  for (const workout of bundledWorkouts) for (const section of workout.sections) walk(section.body);
  return [...names].sort();
}

describe('seed movement catalogue', () => {
  it('has unique well-formed ids, unique names and no alias shadowing another record name', () => {
    const ids = seedMovements.map(record => record.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(MOVEMENT_ID_PATTERN);
    const nameKeys = seedMovements.map(record => movementKey(record.name));
    expect(new Set(nameKeys).size).toBe(nameKeys.length);
    const byNameKey = new Map(seedMovements.map(record => [movementKey(record.name), record.id]));
    for (const record of seedMovements) for (const alias of record.aliases ?? []) {
      const owner = byNameKey.get(movementKey(alias));
      expect(owner === undefined || owner === record.id, `alias "${alias}" of ${record.id} equals the name of ${owner}`).toBe(true);
    }
  });

  it('keeps aliases useful: none repeats a name of its record, none belongs to two records, and every short name resolves', () => {
    const owners = new Map<string, string>();
    for (const record of seedMovements) {
      const keys = [movementKey(record.name)];
      for (const alias of record.aliases ?? []) {
        const key = movementKey(alias);
        expect(keys, `alias "${alias}" of ${record.id} only repeats another of its names`).not.toContain(key);
        keys.push(key);
        const owner = owners.get(key);
        expect(owner === undefined || owner === record.id, `alias "${alias}" belongs to ${owner} and ${record.id}`).toBe(true);
        owners.set(key, record.id);
      }
      if (record.shortName) expect(catalogue.byName(record.shortName)?.id, `short name "${record.shortName}" of ${record.id}`).toBe(record.id);
    }
  });

  it('gives a typed name the spelling its record has, for the name and for an alias', () => {
    expect(catalogue.spelling('romanian deadlifts')).toBe('Romanian Deadlifts');
    expect(catalogue.spelling('push ups')).toBe('Push-Ups');
    expect(catalogue.spelling('burpee')).toBe('Burpees');
    expect(catalogue.spelling('TOES TO BAR')).toBe('Toes-to-Bar');
    expect(catalogue.spelling('rdl')).toBe('RDL');
    expect(catalogue.spelling('press ups')).toBe('Press-Ups');
    expect(catalogue.spelling('pogo skips')).toBeUndefined();
  });

  it('writes movement names, equipment names, workout titles and block titles in Title Case', () => {
    const offending = (text: string) => !isTitleCase(text);
    const names = seedMovements.flatMap(record => [record.name, record.shortName ?? '', ...(record.aliases ?? [])]).filter(Boolean);
    expect(names.filter(offending)).toEqual([]);
    expect(fixtureNames().filter(offending)).toEqual([]);
    expect(bundledWorkouts.map(workout => workout.title).filter(offending)).toEqual([]);
    expect(bundledWorkouts.flatMap(workout => workout.sections.map(section => section.title)).filter(offending)).toEqual([]);
    // Equipment follows the same convention, and the app's own rule would respell none of the names it ships.
    const equipment = [...new Set([...ALLOWED_EQUIPMENT, ...bundledWorkouts.flatMap(workout => workout.equipment)])];
    expect(equipment.filter(offending)).toEqual([]);
    expect(equipment.filter(name => equipmentName(name) !== name)).toEqual([]);
  });

  it('lists in every bundled workout the equipment its movements need', () => {
    for (const workout of bundledWorkouts) {
      const needed = new Set<string>();
      const walk = (node: WorkoutNode) => {
        if (node.type === 'timed' || node.type === 'task') { for (const prescription of [node.assignments.A, node.assignments.B]) if (prescription) for (const item of catalogue.byName(prescription.name)?.equipment ?? []) needed.add(item); }
        else if (node.type === 'sequence') node.children.forEach(walk);
        else if (node.type === 'repeat') walk(node.body);
      };
      for (const section of workout.sections) walk(section.body);
      expect([...needed].filter(item => !workout.equipment.includes(item)), workout.id).toEqual([]);
    }
  });

  it('links every variant to a family head that is itself not a variant', () => {
    for (const record of seedMovements) {
      if (!record.family) continue;
      const head = catalogue.get(record.family);
      expect(head, `${record.id} points at unknown family ${record.family}`).toBeDefined();
      expect(head?.family, `${record.family} is both a head and a variant`).toBeUndefined();
    }
  });

  it('uses only the canonical equipment names', () => {
    for (const record of seedMovements) for (const item of record.equipment ?? []) expect(ALLOWED_EQUIPMENT, `${record.id} uses "${item}"`).toContain(item);
  });

  it('resolves every movement name used by the bundled workouts (the registry bundle enforces this too)', () => {
    const names = fixtureNames();
    expect(names.length).toBeGreaterThan(50);
    expect(names.filter(name => !catalogue.byName(name))).toEqual([]);
  });

  it('tells an abbreviation from an alias of other words, and records the one in full and the other as written', () => {
    for (const name of ['DB Cleans', 'C2B', 'RDLs', 'DUs', 'C&J', 'S2OH', 'Row (cal)', 'EZ-Bar Curls', 'Strict HSPU', 'KB Clean & Press', 'Hip & Back Ext.']) expect(isAbbreviated(name), name).toBe(true);
    for (const name of ['Plank Rows', 'T-Bar Rows', 'L-Sit Hold', 'Warrior 1', 'Figure 8s', 'Sun Salutation A', 'Clean & Press', 'Ab Mat Sit-Ups', 'Concept2 Row']) expect(isAbbreviated(name), name).toBe(false);
    const phrases = aliasPhrases(seedMovements);
    const aliases = seedMovements.flatMap(record => record.aliases ?? []);
    expect(phrases.size).toBe(aliases.filter(alias => !isAbbreviated(alias)).length);
    expect(phrases.get('press-ups')).toBe('Press-Ups');
    expect(phrases.has('kb-swing')).toBe(false);
    // An abbreviation never reaches the voice as letters: no clip is made of one, and what its record's clip says has none.
    expect([...phrases.values()].filter(isAbbreviated)).toEqual([]);
    const abbreviated = seedMovements.filter(record => record.aliases?.some(isAbbreviated));
    expect(abbreviated.length).toBeGreaterThan(100);
    expect(abbreviated.map(record => record.spokenName ?? record.name).filter(isAbbreviated)).toEqual([]);
  });

  it('gives a new record the id the app gives a household record of that name, so the two merge', () => {
    // The first 277 records keep the ids they shipped with ("push-up" for "Push-Ups"); from 1.8.0 on the id is the name's slug.
    for (const id of ['kettlebell-halo', 'bottom-up-kettlebell-press', 'renegade-row-push-ups', 'diamond-push-ups', 'lat-pulldown', '90-90-hip-switch']) expect(movementSlug(catalogue.get(id)!.name), id).toBe(id);
  });

  it('matches loosely on name and groups variants under their head', () => {
    expect(movementKey('Push Presses')).toBe(movementKey('push press'));
    expect(movementKey('Toes-to-Bar')).toBe(movementKey('toes to bar'));
    expect(movementKey('Thruster')).toBe(movementKey('Thrusters'));
    expect(catalogue.byName('C2B')?.id).toBe('chest-to-bar-pull-up');
    expect(catalogue.byName('Wall-Ball Shots')?.id).toBe('wall-ball');
    const cleans = catalogue.grouped().find(group => group.head.id === 'clean');
    expect(cleans?.variants.length).toBeGreaterThanOrEqual(4);
    expect(cleans?.variants.map(record => record.id)).toContain('hang-power-clean');
    expect(seedMovements.length).toBeGreaterThanOrEqual(550);
    expect(seedMovements.length).toBeLessThanOrEqual(900);
  });
});

describe('names in the singular', () => {
  it('find the record of a short word or an -ies plural, and never another record', async () => {
    const { Catalogue: Lookup } = await import('../../packages/domain/src/catalogue');
    const { seedMovements: seeds } = await import('../../packages/domain/src/movements');
    const catalogue = new Lookup(seeds);
    expect(catalogue.byName('Handstand Push-Up')?.id).toBe('handstand-push-up');
    expect(catalogue.byName('V-Up')?.id).toBe('v-up');
    expect(catalogue.byName('Overhead Carry')?.id).toBe('overhead-carry');
    expect(catalogue.spelling('handstand push-up')).toBe('Handstand Push-Ups');
    for (const record of seeds) {
      for (const name of [record.name, ...(record.aliases ?? [])]) expect(catalogue.byName(name), name).toBeDefined();
      const found = catalogue.byName(record.name.replace(/s\b/g, ''));
      if (found) expect(found.id, record.name).toBe(record.id);
    }
  });
});
