import type { SectionFormat, Workout, WorkoutSection } from './schema';

/**
 * What a scored block is, apart from what it is called (DAT-16): a short hash of the block as written, by which a
 * result is compared only with results of the same work. Ids, titles, descriptions, notes, the names a movement is
 * shown and spoken by, its link to the catalogue and what follows the block are left out, so renaming a block, adding a
 * note or linking a movement keeps its bests, while another movement, target, load, cap or rest starts them anew.
 */
export const SCORED_FORMATS: readonly SectionFormat[] = ['forTime', 'amrap', 'youGoIGo'];
export const isScored = (format: SectionFormat): boolean => SCORED_FORMATS.includes(format);
/** One scored block of a workout as played, in the workout's order. */
export interface BlockSignature { sectionId: string; signature: string }

const LEFT_OUT = new Set(['id', 'title', 'description', 'notes', 'shortName', 'spokenName', 'movement', 'transitionAfter']);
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

/** The signature of one block. The prefix names the rule above, should it ever change. */
export function sectionSignature(section: WorkoutSection): string {
  return `b1:${hash(JSON.stringify(strip(section)))}`;
}

/**
 * The signatures of a workout's scored blocks, in order. Tolerant of a document this build cannot read in full (a
 * stored snapshot from another build): what is no scored block is left out, and nothing throws.
 */
export function blockSignatures(workout: Pick<Workout, 'sections'> | undefined): BlockSignature[] {
  const sections = Array.isArray(workout?.sections) ? workout.sections : [];
  return sections.filter(section => section && typeof section === 'object' && typeof section.id === 'string' && isScored(section.format)).map(section => ({ sectionId: section.id, signature: sectionSignature(section) }));
}
