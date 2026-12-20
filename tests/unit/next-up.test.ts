import { expect, it } from 'vitest';
import { earlyLeadMs, straightAfter } from '../../apps/web/src/next-up';
import { WorkoutEngine } from '../../packages/engine/src';
import { compileWorkout } from '../../packages/domain/src/compiler';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src';

/** A session of `workout`, past its prep, with a way to move its clock. */
function session(workout: Workout) {
  let now = 0;
  const engine = new WorkoutEngine(compileWorkout(workout), () => now, 'next-up-test');
  engine.command({ id: 'play', type: 'play', occurrenceId: 'ready' });
  const advance = (ms: number) => { now += ms; engine.tick(); };
  advance(workout.prepMs);
  return { engine, advance, command: (type: 'done' | 'ready') => engine.command({ id: `c${now}${type}`, type, occurrenceId: engine.occurrenceId }) };
}
const nextName = (engine: WorkoutEngine) => straightAfter(engine.project())?.assignments?.A.name;

it('names the movement a timed one leads straight into, and nothing where a rest presents it or nothing follows by itself', () => {
  // A minute each, back to back: every station names the one after it.
  const warmUp = session(bundledWorkout('partner-band-weight-upper-body'));
  expect(warmUp.engine.project().current.assignments?.A.name).toBe('High Knees');
  expect(nextName(warmUp.engine)).toBe('Arm Circles');
  warmUp.advance(60_000);
  expect(nextName(warmUp.engine)).toBe('Hip Hinges');
  // Ten seconds of rest between the stations: the rest shows and says what comes, so the station before it does not.
  const circuit = session(bundledWorkout('partner-circuit'));
  expect(circuit.engine.project().restBeforeNextMs).toBe(10_000);
  expect(nextName(circuit.engine)).toBeUndefined();
  circuit.advance(40_000); // In the rest itself there is no movement under way to lead out of.
  expect(circuit.engine.project().current.phase).toBe('transition');
  expect(nextName(circuit.engine)).toBeUndefined();
  // A movement ended by Done has no end the clock knows.
  const fran = session(bundledWorkout('fran'));
  expect(fran.engine.project().timing).toBe('manual');
  expect(fran.engine.project().nextWork?.assignments).toBeDefined();
  expect(nextName(fran.engine)).toBeUndefined();
});

it('names nothing before a Ready gate, the end of the workout or a block, in a movement ended by Done or inside a block', () => {
  const rule = (workout: Workout) => {
    const { engine, advance } = session(workout);
    const seen: { format: string; timing: string; gate: boolean; last: boolean; block: boolean; named: boolean }[] = [];
    for (let step = 0; step < 400 && !['completed', 'awaitingReady'].includes(engine.project().status); step++) {
      const view = engine.project(), next = view.nextWork;
      if (view.current.phase === 'work') seen.push({ format: view.format, timing: view.timing, gate: Boolean(next && next.sectionIndex !== view.current.sectionIndex && view.section.transitionAfter === 'manualReady'), last: !next, block: Boolean(view.tasks || (next && !next.assignments)), named: Boolean(straightAfter(view)) });
      if (view.timing === 'manual' || view.clockScope === 'elapsed') break;
      advance(view.current.durationMs || 1000);
    }
    return seen;
  };
  for (const id of ['full-body-partner', 'partner-band-weight-upper-body', 'fight-gone-bad', 'partner-emom-16', 'mixed-session']) {
    const seen = rule(bundledWorkout(id));
    expect(seen.length).toBeGreaterThan(0);
    for (const step of seen) if (step.gate || step.last || step.block || step.timing === 'manual') expect(step.named, `${id}: ${JSON.stringify(step)}`).toBe(false);
  }
});

it('brings the next movement in ten seconds before the end, and at half time in a movement shorter than twenty seconds', () => {
  expect(earlyLeadMs(60_000)).toBe(10_000);
  expect(earlyLeadMs(20_000)).toBe(10_000);
  expect(earlyLeadMs(14_000)).toBe(7_000);
  expect(earlyLeadMs(6_000)).toBe(3_000);
});

it('names the next interval of an EMOM that alternates, and nothing where the same stations come again', () => {
  // Row and Burpees swap every minute: each interval leads into another movement for both.
  const alternating = session(bundledWorkout('partner-emom-16'));
  expect(alternating.engine.project().timing).toBe('interval');
  expect(nextName(alternating.engine)).toBe('Burpees');
  alternating.advance(60_000);
  expect(nextName(alternating.engine)).toBe('Row');
  // The same row every two minutes, the same round of a Tabata, the same 90 seconds again: nothing new to say or show.
  for (const id of ['row-burpee-clean-jerk-e2mom-40', 'tabata-this', 'row-intervals-8x90']) {
    const { engine } = session(bundledWorkout(id));
    const view = engine.project();
    expect(JSON.stringify(view.nextWork?.assignments), id).toBe(JSON.stringify(view.current.assignments));
    expect(straightAfter(view), id).toBeUndefined();
  }
});
