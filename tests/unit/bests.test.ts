import { describe, expect, it } from 'vitest';
import { bundledWorkout, bundledWorkouts } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src/schema';
import { blockSignatures } from '../../packages/domain/src/signature';
import type { SectionResult } from '../../packages/engine/src';
import { workoutBests, type BestSession } from '../../packages/engine/src/bests';
import { Store } from '../../apps/server/src/store';
import { playedSession } from './helpers/session';

const fran = bundledWorkout('fran');
const cindy = bundledWorkout('cindy');
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T18:00:00.000Z`;
let count = 0;
/** A session of `workout` on day `n` whose scored blocks ended as `results` say, signed as the workout was written then. */
const session = (workout: Workout, n: number, results: Partial<SectionResult>[], change: Partial<BestSession> = {}): BestSession => ({
  id: `s${++count}`, workoutId: workout.id, finishedAt: day(n), outcome: 'completed', completion: 1, modified: false, signatures: blockSignatures(workout),
  results: blockSignatures(workout).map(({ sectionId }, index): SectionResult => ({ sectionId, format: workout.sections.find(section => section.id === sectionId)!.format, outcome: 'completed', sectionMs: 0, unacknowledged: [], ...results[index] })),
  ...change,
});
const time = (seconds: number, change: Partial<SectionResult> = {}): Partial<SectionResult> => ({ sectionMs: seconds * 1000, ...change });
const rounds = (n: number, reps = 0, change: Partial<SectionResult> = {}): Partial<SectionResult> => ({ outcome: 'capped', counter: { rounds: n, reps }, sectionMs: 20 * 60_000, ...change });

describe('bests and history (DAT-05, UI-38)', () => {
  it('takes the lowest time of a completed For time block, with the last results and the trend', () => {
    const { blocks, done, last } = workoutBests(fran, [session(fran, 3, [time(222)]), session(fran, 1, [time(250)]), session(fran, 5, [time(231)]), session(cindy, 6, [rounds(20)])]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ sectionId: fran.sections[0].id, title: fran.sections[0].title, format: 'forTime', better: 'lower', best: { text: '03:42', finishedAt: day(3), value: 222_000 } });
    expect(blocks[0].recent.map(entry => entry.text)).toEqual(['03:51', '03:42', '04:10']);
    expect(blocks[0].trend.map(entry => entry.value)).toEqual([250_000, 222_000, 231_000]);
    expect({ done, last }).toEqual({ done: 3, last: day(5) });
  });

  it('never counts a block that hit its cap, was ended early or skipped, nor a session whose steps were skipped', () => {
    const { blocks, done } = workoutBests(fran, [
      session(fran, 1, [time(300)]),
      session(fran, 2, [time(600, { outcome: 'capped' })], { outcome: 'capped' }),
      session(fran, 3, [time(90, { outcome: 'finished' })]),
      session(fran, 4, [time(0, { outcome: 'skipped' })], { modified: true }),
      session(fran, 5, [time(120)], { modified: true }),
      session(fran, 6, [time(60, { outcome: 'finished' })], { outcome: 'aborted', completion: .3 }),
    ]);
    expect(blocks[0].best).toMatchObject({ text: '05:00', finishedAt: day(1) });
    expect(blocks[0].trend).toHaveLength(1);
    expect(blocks[0].recent.map(entry => [entry.text, entry.note])).toEqual([['01:00', 'ended early'], ['02:00', 'modified session'], ['00:00', 'skipped'], ['01:30', 'ended early'], ['10:00', 'capped']]);
    // How often it was done is another question: every session but the one abandoned early.
    expect(done).toBe(5);
  });

  it('takes the most rounds, then reps, of an AMRAP that ran to its cap, and not of one that was ended', () => {
    const { blocks } = workoutBests(cindy, [
      session(cindy, 1, [rounds(14, 5)]),
      session(cindy, 2, [rounds(15, 0)]),
      session(cindy, 3, [rounds(15, 12)]),
      session(cindy, 4, [rounds(15, 12)]),
      session(cindy, 5, [rounds(30, 0, { outcome: 'finished' })]),
      session(cindy, 6, [rounds(31, 0, { outcome: 'completed' })]),
      session(cindy, 7, [{ outcome: 'capped', sectionMs: 20 * 60_000 }]),
    ]);
    // The first to reach 15 + 12 holds it.
    expect(blocks[0]).toMatchObject({ better: 'higher', best: { text: '15 rounds + 12 reps', finishedAt: day(3) } });
    expect(blocks[0].trend.map(entry => entry.text)).toEqual(['14 rounds + 5 reps', '15 rounds', '15 rounds + 12 reps', '15 rounds + 12 reps']);
    expect(blocks[0].recent.slice(0, 3).map(entry => entry.note)).toEqual(['no score', 'ended early', 'ended early']);
  });

  it('takes the most team rounds of a you-go-I-go that ran to its cap or its rounds', () => {
    const sprints = bundledWorkout('you-go-i-go-sprints');
    const scored = blockSignatures(sprints);
    const turns = (teamRounds: number, change: Partial<SectionResult> = {}): Partial<SectionResult>[] => scored.map(() => ({ outcome: 'capped', teamRounds, turns: teamRounds * 2, ...change }));
    const { blocks } = workoutBests(sprints, [session(sprints, 1, turns(5)), session(sprints, 2, turns(7, { outcome: 'completed' })), session(sprints, 3, turns(9, { outcome: 'finished' }))]);
    const block = blocks.find(item => item.format === 'youGoIGo')!;
    expect(block.best).toMatchObject({ text: '7 team rounds', finishedAt: day(2) });
    expect(block.trend).toHaveLength(2);
  });

  it('starts anew when the block is edited, and keeps what was scored before as history', () => {
    const edited: Workout = { ...fran, revision: fran.revision + 1, sections: fran.sections.map(section => ({ ...section, capMs: 9 * 60_000 })) };
    const renamed: Workout = { ...fran, revision: fran.revision + 1, sections: fran.sections.map(section => ({ ...section, title: 'Fran, as ever' })) };
    const before = [session(fran, 1, [time(200)]), session(fran, 2, [time(210)])];
    expect(workoutBests(edited, before).blocks[0]).toMatchObject({ trend: [], recent: [{ text: '03:30', note: 'earlier version' }, { text: '03:20', note: 'earlier version' }] });
    expect(workoutBests(edited, before).blocks[0]).not.toHaveProperty('best');
    const after = workoutBests(edited, [...before, session(edited, 3, [time(260)])]).blocks[0];
    expect(after.best).toMatchObject({ text: '04:20', finishedAt: day(3) });
    expect(after.recent.map(entry => entry.note)).toEqual([undefined, 'earlier version', 'earlier version']);
    // The editor saves a block under a new id: its earlier results are found by its place among the scored blocks.
    const resaved: Workout = { ...edited, sections: edited.sections.map(section => ({ ...section, id: 'saved-anew' })) };
    expect(workoutBests(resaved, before).blocks[0].recent.map(entry => [entry.text, entry.note])).toEqual([['03:30', 'earlier version'], ['03:20', 'earlier version']]);
    // A new name is no new work.
    expect(workoutBests(renamed, before).blocks[0]).toMatchObject({ title: 'Fran, as ever', best: { text: '03:20' } });
  });

  it('keeps two blocks that are written alike apart, by their place in the workout', () => {
    const amrap = cindy.sections.find(section => section.format === 'amrap')!;
    // The second block is the first again, under ids of its own: ids are unique within a workout, and no part of a signature.
    const again = JSON.parse(JSON.stringify(amrap).replace(/"id":"([^"]+)"/g, '"id":"$1-again"')) as typeof amrap;
    const twice: Workout = { ...cindy, id: 'twice', sections: [{ ...amrap, id: 'first', title: 'First' }, { ...again, id: 'second', title: 'Second' }] };
    expect(new Set(blockSignatures(twice).map(item => item.signature)).size).toBe(1);
    const [first, second] = workoutBests(twice, [session(twice, 1, [rounds(10), rounds(8)]), session(twice, 2, [rounds(9), rounds(9)])]).blocks;
    expect(first.best).toMatchObject({ text: '10 rounds', finishedAt: day(1) });
    expect(second.best).toMatchObject({ text: '9 rounds', finishedAt: day(2) });
  });

  it('has nothing to compare for a workout without a scored block, only how often and when', () => {
    const tabata = bundledWorkout('tabata-this');
    expect(workoutBests(tabata, [session(tabata, 1, []), session(tabata, 4, [])])).toEqual({ blocks: [], done: 2, last: day(4) });
    expect(workoutBests(fran, [])).toMatchObject({ done: 0, blocks: [{ recent: [], trend: [] }] });
    expect(workoutBests(fran, [])).not.toHaveProperty('last');
  });

  it('counts a pair’s result for both athletes: the household lists the session for each of them', async () => {
    const { store } = await Store.open(':memory:');
    try {
      // A workout for two with a scored block, logged as the player would: the block's result is the team's.
      const pair = bundledWorkouts.find(workout => workout.participants === 2 && blockSignatures(workout).length > 0)!;
      const scored = blockSignatures(pair)[0];
      const format = pair.sections.find(section => section.id === scored.sectionId)!.format;
      const result: SectionResult = { sectionId: scored.sectionId, format, outcome: format === 'forTime' ? 'completed' : 'capped', sectionMs: 300_000, unacknowledged: [], ...(format === 'amrap' ? { counter: { rounds: 7, reps: 3 } } : {}), ...(format === 'youGoIGo' ? { teamRounds: 6, turns: 12 } : {}) };
      const played = { ...playedSession('p1', pair), outcome: 'completed' as const, modified: false, results: [result] };
      store.putSession({ ...played, athletes: { A: { id: 'a1', name: 'Anna' }, B: { id: 'b1', name: 'Ben' } } });
      store.putSession({ ...played, id: 'p2', finishedAt: day(9), athletes: { A: { id: 'b1', name: 'Ben' } } });
      const of = (athleteId: string) => workoutBests(pair, store.listSessions({ workoutId: pair.id, athleteId })).blocks[0];
      expect(of('a1').trend.map(entry => entry.sessionId)).toEqual(['p1']);
      expect(of('b1').trend.map(entry => entry.sessionId)).toEqual(['p1', 'p2']);
      expect(of('a1').best).toMatchObject({ sessionId: 'p1', text: of('b1').best!.text });
    } finally { store.close(); }
  });
});
