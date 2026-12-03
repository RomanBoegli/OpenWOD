import { describe, expect, it } from 'vitest';
import { compileSchema } from '../../packages/domain/src/validate';
import { emptyMasterData, isEmptyMasterData, MasterDataSchema, mergeMasterData, sanitiseMasterData, type MasterData } from '../../packages/domain/src/master-data';

const validate = compileSchema<MasterData>(MasterDataSchema);

describe('master data document', () => {
  it('keeps the removed bundled workouts, and reads a document from before they existed', () => {
    const data = sanitiseMasterData({ ...emptyMasterData(), hiddenWorkouts: ['fran', '', 3] });
    expect(data.hiddenWorkouts).toEqual(['fran']);
    expect(isEmptyMasterData(data)).toBe(false);
    const { hiddenWorkouts: _dropped, ...older } = emptyMasterData();
    expect(validate(older)).toBe(true);
    expect(sanitiseMasterData(older).hiddenWorkouts).toEqual([]);
    expect(mergeMasterData({ ...emptyMasterData(), hiddenWorkouts: ['fran'] }, { ...emptyMasterData(), hiddenWorkouts: ['cindy', 'fran'] }).hiddenWorkouts).toEqual(['fran', 'cindy']);
  });

  it('sanitises a stored document, dropping what is out of bounds, and the result validates', () => {
    const data = sanitiseMasterData({
      equipmentAliases: { 'kettle bells': 'Kettlebell', 'chin-up bar': 'Pull-up bar', '': 'nothing', bad: 42 },
      collections: [{ id: 'mine', title: 'Mine', workoutIds: ['fran', 7] }, { id: 'benchmarks', title: 'Benchmarks renamed', workoutIds: ['fran'] }, 'junk'],
      movements: [{ id: 'pogo-hop', name: 'Pogo hops', category: 'nonsense', equipment: ['jump rope'] }, { id: 'Bad Id', name: 'x' }],
      hiddenMovements: ['thruster', ''],
      movementAliases: { 'Wall-Ball Shots': 'wall-ball' },
      committed: ['equipment:kettle bell'],
    });
    // Equipment names stored by an older build come back in Title Case.
    expect(data.equipmentAliases).toEqual({ 'kettle bell': 'Kettlebell', 'chin-up bar': 'Pull-Up Bar' });
    expect(data.collections).toEqual([{ id: 'mine', title: 'Mine', workoutIds: ['fran'] }]);
    expect(data.collectionEdits.benchmarks?.title).toBe('Benchmarks renamed');
    expect(data.movements).toEqual([{ id: 'pogo-hop', name: 'Pogo hops', equipment: ['Jump Rope'] }]);
    expect(data.hiddenMovements).toEqual(['thruster']);
    expect(validate(data)).toBe(true);
    expect(validate({ ...data, extra: true })).toBe(false);
    expect(sanitiseMasterData('garbage')).toEqual(emptyMasterData());
    expect(isEmptyMasterData(emptyMasterData())).toBe(true);
    expect(isEmptyMasterData(data)).toBe(false);
  });

  it('merges two documents with the base winning on collisions, and merging is idempotent', () => {
    const base: MasterData = { ...emptyMasterData(), equipmentAliases: { kb: 'Kettlebell' }, collections: [{ id: 'a', title: 'A', workoutIds: ['fran'] }], movements: [{ id: 'pogo-hop', name: 'Pogo hops' }], hiddenMovements: ['x'], committed: ['one'] };
    const incoming: MasterData = { ...emptyMasterData(), equipmentAliases: { kb: 'KB', db: 'Dumbbell' }, collections: [{ id: 'a', title: 'Other A', workoutIds: [] }, { id: 'b', title: 'B', workoutIds: ['cindy'] }], movements: [{ id: 'pogo-hop', name: 'Pogo jumps' }, { id: 'new-one', name: 'New one' }], hiddenMovements: ['y'], committed: ['two'] };
    const merged = mergeMasterData(base, incoming);
    expect(merged.equipmentAliases).toEqual({ kb: 'Kettlebell', db: 'Dumbbell' });
    expect(merged.collections.map(item => item.title)).toEqual(['A', 'B']);
    expect(merged.movements.map(item => item.name)).toEqual(['Pogo hops', 'New one']);
    expect(merged.hiddenMovements).toEqual(['x', 'y']);
    expect(merged.committed).toEqual(['one', 'two']);
    expect(mergeMasterData(merged, incoming)).toEqual(merged);
  });
});

describe('merging movements and undoing it', async () => {
  const { effectiveCatalogue, freeMovementId, mergeMovements, removeMovementAlias, storedMovement, upsertMovement } = await import('../../apps/web/src/master-data');
  const { emptyMasterData: empty } = await import('../../packages/domain/src/master-data');

  it('brings a merged bundled record back, with every spelling it brought, by undoing its name', () => {
    const merged = mergeMovements(empty(), ['wall-ball', 'thruster'], 'thruster');
    expect(effectiveCatalogue(merged).byName('Wall Balls')?.id).toBe('thruster');
    const undone = removeMovementAlias(merged, 'Wall Balls');
    expect(effectiveCatalogue(undone).byName('Wall Balls')?.id).toBe('wall-ball');
    expect(effectiveCatalogue(undone).byName('WB')?.id).toBe('wall-ball');
    expect(undone.movementAliases).toEqual({});
    expect(undone.hiddenMovements).toEqual([]);
  });

  it('keeps a record of yours that was merged away, so undoing the merge brings it back whole', () => {
    const own = upsertMovement(empty(), { id: 'sled-drag', name: 'Sled Drags', aliases: ['Heavy Drags'], equipment: ['Sled'], notes: 'Backwards' });
    const merged = mergeMovements(own, ['sled-drag', 'thruster'], 'thruster');
    expect(effectiveCatalogue(merged).get('sled-drag')).toBeUndefined();
    const undone = removeMovementAlias(merged, 'Sled Drags');
    expect(effectiveCatalogue(undone).get('sled-drag')).toMatchObject({ name: 'Sled Drags', equipment: ['Sled'], notes: 'Backwards' });
    expect(effectiveCatalogue(undone).byName('Heavy Drags')?.id).toBe('sled-drag');
  });

  it('edits a merge target from its stored record, so the merged spellings never become its own', () => {
    const merged = mergeMovements(empty(), ['wall-ball', 'thruster'], 'thruster');
    expect(effectiveCatalogue(merged).get('thruster')?.aliases).toContain('Wall Balls');
    expect(storedMovement(merged, 'thruster')?.aliases).toEqual(['Barbell Thrusters']);
  });

  it('keeps families one level deep when merging into a variant', () => {
    // Snatches merged into Hang Power Cleans, a variant of Cleans: the snatch variants join Cleans, beside it.
    const merged = mergeMovements(empty(), ['snatch', 'hang-power-clean'], 'hang-power-clean');
    const catalogue = effectiveCatalogue(merged);
    expect(catalogue.get('power-snatch')?.family).toBe('clean');
    for (const variant of catalogue.records.filter(record => record.family)) expect(catalogue.get(variant.family!)?.family, variant.id).toBeUndefined();
  });

  it('finds a free id for a long name whose first 80 characters are taken, and stops', () => {
    const long = 'alternating-single-arm-dumbbell-hang-power-clean-to-push-press-with-pause-at-the-rack-position';
    const data = upsertMovement(empty(), { id: long.slice(0, 80), name: 'Long One' });
    const id = freeMovementId(long, effectiveCatalogue(data));
    expect(id).toHaveLength(80);
    expect(id.endsWith('-2')).toBe(true);
  });
});
