import { compileWorkout, type Assignments, type ExecutionPlan } from './compiler';
import type { SectionFormat, Workout } from './schema';

/**
 * What a scored block is, apart from what it is called and how its file is laid out (DAT-16): a short hash of the work
 * the block compiles to, by which a result is compared only with results of the same work. It reads the compiled plan,
 * not the tree: the same work written as one task or as a list of one, or saved again by the editor, signs the same.
 * - Left out: ids, titles, descriptions, notes, the names a movement is shown and spoken by, its link to the catalogue,
 *   what follows the block (the wait for Ready, the rest after it) and whether an AMRAP counts reps beside rounds.
 * - Signed: the format, the cap, the rounds and turns, and every step in order with its timing, its length, its
 *   movements, targets and loads, and the rests between them.
 * So renaming a block, adding a note or linking a movement keeps its bests, while another movement, target, load, cap
 * or rest between the work starts them anew.
 */
export const SCORED_FORMATS: readonly SectionFormat[] = ['forTime', 'amrap', 'youGoIGo'];
export const isScored = (format: SectionFormat): boolean => SCORED_FORMATS.includes(format);
/** One scored block of a workout as played, in the workout's order. */
export interface BlockSignature { sectionId: string; signature: string }

const LEFT_OUT = new Set(['id', 'title', 'description', 'notes', 'shortName', 'spokenName', 'movement']);
/** Key-sorted and without the keys left out, so the same work reads the same however its file ordered it. */
const strip = (value: unknown): unknown => Array.isArray(value) ? value.map(strip)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key, child]) => !LEFT_OUT.has(key) && child !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, strip(child)]))
  : value;

/** FNV-1a over the text's code units, from two starting values: 64 bits as 16 hex digits. Runs anywhere, synchronously. */
function hash(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    a = Math.imul(a ^ unit, 0x01000193);
    b = Math.imul(b ^ unit, 0x85ebca6b) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

const lanes = (assignments?: Assignments) => assignments ? strip(assignments) : undefined;

/** The signatures of a compiled plan's scored blocks, in order. The prefix names the rule above, should it ever change. */
export function planSignatures(plan: ExecutionPlan): BlockSignature[] {
  return plan.sections.flatMap((section, sectionIndex): BlockSignature[] => {
    if (!isScored(section.format)) return [];
    const steps = plan.occurrences
      .filter((occurrence, index) => occurrence.sectionIndex === sectionIndex && index !== section.restAfter?.index)
      .map(occurrence => ({ phase: occurrence.phase, timing: occurrence.timing, durationMs: occurrence.durationMs, completion: occurrence.completion, assignments: lanes(occurrence.assignments), tasks: occurrence.tasks?.map(task => lanes(task.assignments)) }));
    const work = { format: section.format, capMs: section.capMs, youGoIGo: section.youGoIGo, steps };
    return [{ sectionId: section.id, signature: `b1:${hash(JSON.stringify(strip(work)))}` }];
  });
}

/**
 * The signatures of a workout's scored blocks, in order. A document this build cannot compile (a stored snapshot of
 * another build, a damaged one) has no block to compare: it signs nothing, and nothing throws.
 */
export function blockSignatures(workout: Workout | undefined): BlockSignature[] {
  if (!workout) return [];
  try { return planSignatures(compileWorkout(workout)); } catch { return []; }
}
