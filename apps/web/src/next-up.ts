import type { Occurrence } from '../../../packages/domain/src/compiler';
import type { Projection } from '../../../packages/engine/src';

/** A rest this short carries no names: they would run into its countdown (AUD-04). */
export const SHORT_REST_MS = 5000;
/** How long before its end a timed movement gives the stage to the next one (UI-34), in milliseconds. */
export const EARLY_LEAD_MS = 10_000;

/**
 * The movement a timed one or an interval leads straight into, the one rule of the voice's "Next." (AUD-03) and of the
 * stage that brings the next movement in early (UI-34): the next work with stations of its own, reached by itself and at
 * once, or after a rest too short to present it, and not the very stations that are on already. Nothing where nothing
 * follows by itself (the end of the workout, a Ready gate), in a movement ended by Done, whose end the clock does not
 * know, in a block, and before a block, which has a list and no one station.
 */
export function straightAfter(projection: Pick<Projection, 'current' | 'nextWork' | 'restBeforeNextMs' | 'section' | 'timing' | 'tasks'>): Occurrence | undefined {
  const { current, nextWork } = projection;
  if (current.phase !== 'work' || (projection.timing !== 'timed' && projection.timing !== 'interval') || projection.tasks || !nextWork?.assignments) return undefined;
  if (nextWork.sectionIndex !== current.sectionIndex && projection.section.transitionAfter === 'manualReady') return undefined;
  if (projection.restBeforeNextMs > SHORT_REST_MS) return undefined;
  // The same movement again, with the same target, load and notes for everyone (every minute of an EMOM, each round of a Tabata): nothing new to say or show.
  return JSON.stringify(nextWork.assignments) === JSON.stringify(current.assignments) ? undefined : nextWork;
}

/** When the next movement comes in: ten seconds before the end, and at half time in a movement shorter than twenty. */
export const earlyLeadMs = (durationMs: number): number => Math.min(EARLY_LEAD_MS, durationMs / 2);
