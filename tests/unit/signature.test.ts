import { describe, expect, it } from 'vitest';
import { bundledWorkout, bundledWorkouts } from '../../packages/domain/src/bundled';
import { builderToWorkout, workoutToBuilder } from '../../packages/domain/src/builder';
import type { Workout, WorkoutNode } from '../../packages/domain/src/schema';
import { blockSignatures } from '../../packages/domain/src/signature';

const fran = bundledWorkout('fran');
/** Fran with every task of its scored block changed by `change`. */
const edited = (change: (node: Extract<WorkoutNode, { type: 'task' }>) => WorkoutNode): Workout => {
  const walk = (node: WorkoutNode): WorkoutNode => node.type === 'task' ? change(node) : node.type === 'sequence' ? { ...node, children: node.children.map(walk) } : node.type === 'repeat' ? { ...node, body: walk(node.body) } : node;
  return { ...fran, sections: fran.sections.map(section => ({ ...section, body: walk(section.body) })) };
};

describe('block signatures (DAT-16)', () => {
  it('signs the scored blocks of a workout in order, and no other', () => {
    expect(blockSignatures(fran)).toEqual([{ sectionId: fran.sections[0].id, signature: expect.stringMatching(/^b1:[0-9a-f]{16}$/) }]);
    expect(blockSignatures(bundledWorkout('tabata-this'))).toEqual([]);
    expect(blockSignatures(bundledWorkout('cindy')).map(item => item.sectionId)).toEqual(bundledWorkout('cindy').sections.filter(section => section.format === 'amrap').map(section => section.id));
    // A snapshot nobody can read has nothing to compare, and breaks nothing.
    expect(blockSignatures(undefined)).toEqual([]);
    expect(blockSignatures({ sections: 'none' } as unknown as Workout)).toEqual([]);
    expect(blockSignatures({ ...fran, sections: [] })).toEqual([]);
  });

  it('keeps the signature through a new name, note, id, catalogue link, key order and what follows the block', () => {
    const before = blockSignatures(fran)[0].signature;
    const renamed = edited(node => ({ ...node, id: `${node.id}-x`, assignments: { A: { ...node.assignments.A, notes: 'Unbroken', shortName: 'Short', spokenName: 'Spoken', movement: 'something-else' } } }));
    renamed.sections[0] = { ...renamed.sections[0], id: 'other', title: 'Another Title', transitionAfter: renamed.sections[0].transitionAfter === 'automatic' ? 'manualReady' : 'automatic' };
    const retitled: Workout = { ...renamed, title: 'Not Fran', description: 'Changed' };
    expect(blockSignatures(retitled)[0]).toEqual({ sectionId: 'other', signature: before });
    const reordered: Workout = { ...fran, sections: [Object.fromEntries(Object.entries(fran.sections[0]).reverse()) as Workout['sections'][number]] };
    expect(blockSignatures(reordered)[0].signature).toBe(before);
  });

  it('signs the work and not the layout of its file: wrapped in a list, saved by the editor, or with another rest after it', () => {
    const before = blockSignatures(fran)[0].signature;
    const wrapped: Workout = { ...fran, sections: [{ ...fran.sections[0], body: { id: 'wrap', type: 'sequence', children: [fran.sections[0].body] } }] };
    expect(blockSignatures(wrapped)[0].signature).toBe(before);
    const rested: Workout = { ...fran, sections: [{ ...fran.sections[0], body: { id: 'wrap', type: 'sequence', children: [fran.sections[0].body, { id: 'after', type: 'rest', durationMs: 120_000, kind: 'blockRest' }] } }] };
    expect(blockSignatures(rested)[0].signature).toBe(before);
    const cindy = bundledWorkout('cindy');
    const counted: Workout = { ...cindy, sections: cindy.sections.map(section => section.format === 'amrap' ? { ...section, counter: section.counter === 'rounds' ? 'roundsAndReps' : 'rounds' } : section) };
    expect(blockSignatures(counted)).toEqual(blockSignatures(cindy));
    // Whatever the editor can open it saves as the same work: no save resets a best by itself.
    for (const workout of bundledWorkouts) {
      const draft = workoutToBuilder(workout);
      if (draft) expect(blockSignatures(builderToWorkout(draft, { id: workout.id, revision: workout.revision + 1 })).map(item => item.signature), workout.id).toEqual(blockSignatures(workout).map(item => item.signature));
    }
  });

  it('starts anew with another target, load, movement or cap', () => {
    const before = blockSignatures(fran)[0].signature;
    const changed = [
      edited(node => ({ ...node, assignments: { A: { ...node.assignments.A, reps: (node.assignments.A.reps ?? 1) + 1 } } })),
      edited(node => ({ ...node, assignments: { A: { ...node.assignments.A, load: { value: 20, unit: 'kg' } } } })),
      edited(node => ({ ...node, assignments: { A: { ...node.assignments.A, name: 'Burpees' } } })),
      { ...fran, sections: [{ ...fran.sections[0], capMs: 123_000 }] },
    ].map(workout => blockSignatures(workout)[0].signature);
    expect(new Set([before, ...changed]).size).toBe(5);
  });
});
