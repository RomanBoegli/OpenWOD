import type { Catalogue } from './catalogue';
import { compileWorkout, type DurationKind } from './compiler';
import { searchScore, type SearchField } from './search';
import { rateDifficulty, type Difficulty, type DifficultyCalibration, type DifficultyLevel } from './difficulty';
import type { Prescription, SectionFormat, Workout, WorkoutNode } from './schema';

/** Presentation-ready facts about a workout, computed once per library entry. */
export interface WorkoutSummary {
  id: string;
  title: string;
  description: string;
  participants: 1 | 2;
  /** Equipment as declared by the author. */
  equipment: string[];
  /** Declared equipment plus what the movement names imply, deduplicated. */
  equipmentNeeded: string[];
  movements: string[];
  formats: SectionFormat[];
  sections: number;
  /** Timed content excluding prep and manual Ready waits; capped manual sections count their cap. */
  activeMs: number;
  /** Timed content including the prep countdown. */
  totalMs: number;
  durationKind: DurationKind;
  difficulty: Difficulty;
  /** Ids of the collections this workout belongs to (set by the app, not the model). */
  collections: string[];
  /** The author in its canonical spelling; absent when the workout names none or the author was deleted. */
  author?: string;
}

export type DurationBucket = 'short' | 'medium' | 'long';
export type LibrarySort = 'title' | 'shortest' | 'longest' | 'easiest' | 'hardest';
/** Filters accumulate: a list matches when the workout has ANY of the chosen values; lists combine with AND. */
export interface LibraryFilter {
  query?: string;
  participants?: 1 | 2;
  /** Any of these equipment items is needed. */
  equipment?: string[];
  /** Only workouts whose needed equipment is covered by this list; an empty list means bodyweight only. */
  onlyEquipment?: string[];
  duration?: DurationBucket[];
  difficulty?: DifficultyLevel[];
  format?: SectionFormat[];
  /** Any of these collection ids. */
  collections?: string[];
  /** Any of these authors (compared loosely, see authorKey). */
  authors?: string[];
}

const SHORT_MAX_MS = 20 * 60_000;
const MEDIUM_MAX_MS = 40 * 60_000;

export function durationBucket(totalMs: number): DurationBucket {
  return totalMs <= SHORT_MAX_MS ? 'short' : totalMs <= MEDIUM_MAX_MS ? 'medium' : 'long';
}

/** Every prescription in a workout, in authored order, each name once. */
export function collectPrescriptions(workout: Workout): Prescription[] {
  const found: Prescription[] = [];
  const walk = (node: WorkoutNode) => {
    if (node.type === 'timed' || node.type === 'task') {
      for (const prescription of [node.assignments.A, node.assignments.B]) if (prescription && !found.some(item => item.name === prescription.name)) found.push(prescription);
    } else if (node.type === 'sequence') node.children.forEach(walk);
    else if (node.type === 'repeat') walk(node.body);
  };
  for (const section of workout.sections) walk(section.body);
  return found;
}

/** A band as a word of its own ("Band walks", "Banded squats", "Mini-band rows"); the IT band is anatomy, and "husband" or "bandage" are other words. */
const BAND = /^(?!.*\b(?:it.?|iliotibial )band).*\b(?:mini)?band(?:ed|s)?\b/;
/** Movement keyword → the equipment it implies. Checked against normalised movement names; every match counts. */
const EQUIPMENT_RULES: [RegExp, string][] = [
  [/barbell|thruster|deadlift|clean|jerk|snatch|back squat|front squat|overhead squat|push press|strict press|bench press|sumo deadlift/, 'Barbell'],
  [/\brow\b|rowing|rower/, 'Rowing Machine'],
  [/assault|echo bike|air bike|bike erg|\bbike\b|cycling/, 'Bike'],
  [/ski ?erg|\bski\b/, 'SkiErg'],
  [/box jump|box step|step.?over|step.?up/, 'Plyo Box'],
  [/wall ?ball|medicine ball|med ball/, 'Medicine Ball'],
  [/slam ball/, 'Slam Ball'],
  [/double.?under|single.?under|jump rope|skipping/, 'Jump Rope'],
  [/pull.?up|chin.?up|toes.?to.?bar|knee raise|dead hang|bar muscle|chest.?to.?bar|hanging/, 'Pull-Up Bar'],
  [/ring (row|dip|muscle|support)|rings\b|ring muscle/, 'Rings'],
  [/kettlebell|\bkb\b/, 'Kettlebell'],
  [/dumbbell|\bdb\b/, 'Dumbbells'],
  [/bench press|floor press|bench\b/, 'Bench'],
  [/sled/, 'Sled'],
  [/sandbag/, 'Sandbag'],
  [/rope climb/, 'Climbing Rope'],
  [/handstand|wall walk|hspu/, 'Wall'],
  [BAND, 'Resistance Band'],
];

export const normalise = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();
/** Loose identity for equipment names: case, accents and a trailing plural s are ignored ("Kettlebells" ≈ "kettlebell"). */
export const equipmentKey = (name: string) => normalise(name).replace(/\s+/g, ' ').replace(/s$/, '');
const JOINING_WORDS = new Set(['a', 'an', 'and', 'the', 'or', 'of', 'to', 'in', 'on', 'for', 'with']);
/**
 * Equipment names are shown in Title Case however a file, an older build or a keyboard wrote them ("pull-up bar" →
 * "Pull-Up Bar"). A part with a capital of its own stays as it is ("SkiErg", "GHD"), a joining word inside a name
 * stays small, and so does what starts with a digit or follows a number ("16 kg").
 */
export const equipmentName = (name: string): string => {
  const words = name.trim().split(/\s+/);
  return words.map((word, index) => word.split('-').map((part, at, parts) => {
    const inside = !(index === 0 && at === 0) && !(index === words.length - 1 && at === parts.length - 1);
    if (/\p{Lu}/u.test(part) || (inside && JOINING_WORDS.has(part)) || (at === 0 && /\d$/.test(words[index - 1] ?? ''))) return part;
    return part.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (_, lead: string, letter: string) => lead + letter.toUpperCase());
  }).join('-')).join(' ');
};
/** Loose identity for author names: case, accents, punctuation and spacing are ignored ("Cross-Fit" ≈ "crossfit "). */
export const authorKey = (name: string) => normalise(name).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Equipment implied by movement names. A barbell is only inferred when nothing says the lift is done with a
 * dumbbell, kettlebell, ball or band, and not at all when the author declared handheld weights but no barbell.
 */
export function inferEquipment(movements: string[], declared: string[] = []): string[] {
  const found: string[] = [];
  const declaredText = normalise(declared.join(' '));
  const noBarbell = /dumbbell|kettlebell/.test(declaredText) && !/barbell/.test(declaredText);
  for (const movement of movements) {
    const text = normalise(movement);
    const handheld = noBarbell || /dumbbell|\bdb\b|kettlebell|\bkb\b|sandbag|medicine ball|wall ?ball|slam ball|goblet|single.?arm|one.?arm/.test(text) || (BAND.test(text) && !/barbell/.test(text));
    for (const [pattern, equipment] of EQUIPMENT_RULES) {
      if (equipment === 'Barbell' && handheld) continue;
      if (pattern.test(text) && !found.includes(equipment)) found.push(equipment);
    }
  }
  return found;
}

export interface SummaryOptions {
  /** Maps an equipment name to its canonical spelling (master data merges). */
  canonicalEquipment?: (name: string) => string;
  /** Maps an author to its canonical spelling (master data merges), or to nothing for a deleted author. */
  canonicalAuthor?: (name: string) => string | undefined;
  collections?: string[];
  /** When given, equipment comes from the movement records of recognised movements; keywords only cover the rest. */
  catalogue?: Catalogue;
  /** The device's difficulty calibration; the defaults otherwise. */
  difficulty?: DifficultyCalibration;
}

export function summariseWorkout(workout: Workout, options: SummaryOptions = {}): WorkoutSummary {
  const plan = compileWorkout(workout);
  const prescriptions = collectPrescriptions(workout);
  const movements = prescriptions.map(item => item.name);
  // A saved workout keeps the spelling it was written with, so the case is settled here, after the merges.
  const canonical = (name: string) => equipmentName(options.canonicalEquipment ? options.canonicalEquipment(name) : name);
  const known = options.catalogue ? prescriptions.filter(item => options.catalogue!.resolve(item)) : [];
  const unknown = prescriptions.filter(item => !known.includes(item)).map(item => item.name);
  const inferred = [...known.flatMap(item => options.catalogue!.equipmentOf(item)), ...inferEquipment(unknown, workout.equipment)];
  const equipmentNeeded: string[] = [];
  for (const item of [...workout.equipment, ...inferred].map(canonical)) if (!equipmentNeeded.some(known => equipmentKey(known) === equipmentKey(item) || normalise(known).includes(normalise(item)))) equipmentNeeded.push(item);
  const formats: SectionFormat[] = [];
  for (const section of workout.sections) if (!formats.includes(section.format)) formats.push(section.format);
  const named = workout.attribution?.author?.trim();
  const author = named ? (options.canonicalAuthor ? options.canonicalAuthor(named) : named) : undefined;
  return {
    id: workout.id, title: workout.title, description: workout.description ?? '', participants: workout.participants,
    equipment: [...workout.equipment], equipmentNeeded, movements, formats, sections: workout.sections.length,
    activeMs: plan.durationMs, totalMs: plan.durationMs + workout.prepMs, durationKind: plan.durationKind, difficulty: rateDifficulty(plan, options.difficulty),
    collections: options.collections ?? [],
    ...(author ? { author } : {}),
  };
}

/** The weighted fields the library search ranks: title first, then movements, equipment and the author, then the description. */
export const searchFields = (summary: WorkoutSummary): SearchField[] => [
  { text: summary.title, weight: 3 },
  { text: summary.movements.join(' '), weight: 2 },
  { text: summary.equipmentNeeded.join(' '), weight: 1.5 },
  { text: summary.author ?? '', weight: 1.5 },
  { text: summary.description, weight: 1 },
];

/** Every query token must match (exactly, as a prefix, inside a word or with a small typo) in some searched field. */
export function matchesFilter(summary: WorkoutSummary, filter: LibraryFilter): boolean {
  if (filter.participants && summary.participants !== filter.participants) return false;
  if (filter.equipment?.length && !filter.equipment.some(wanted => summary.equipmentNeeded.some(item => equipmentKey(item) === equipmentKey(wanted)))) return false;
  if (filter.onlyEquipment) {
    const owned = filter.onlyEquipment.map(equipmentKey);
    if (!summary.equipmentNeeded.every(item => owned.includes(equipmentKey(item)))) return false;
  }
  // The time the card shows decides, and a workout of unknown length is in no bucket (LIB-04 tells it apart).
  if (filter.duration?.length && (summary.durationKind === 'open' || !filter.duration.includes(durationBucket(summary.activeMs)))) return false;
  if (filter.difficulty?.length && !filter.difficulty.includes(summary.difficulty.level)) return false;
  if (filter.format?.length && !filter.format.some(format => summary.formats.includes(format))) return false;
  if (filter.collections?.length && !filter.collections.some(id => summary.collections.includes(id))) return false;
  if (filter.authors?.length && !(summary.author && filter.authors.some(name => authorKey(name) === authorKey(summary.author!)))) return false;
  return searchScore(filter.query ?? '', searchFields(summary)) > 0;
}

export function sortSummaries<T extends WorkoutSummary>(summaries: T[], sort: LibrarySort): T[] {
  const compare: Record<LibrarySort, (a: T, b: T) => number> = {
    title: (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }),
    // By the time the card shows; a workout of unknown length comes last either way.
    shortest: (a, b) => Number(a.durationKind === 'open') - Number(b.durationKind === 'open') || a.activeMs - b.activeMs || a.title.localeCompare(b.title, 'en'),
    longest: (a, b) => Number(a.durationKind === 'open') - Number(b.durationKind === 'open') || b.activeMs - a.activeMs || a.title.localeCompare(b.title, 'en'),
    easiest: (a, b) => a.difficulty.score - b.difficulty.score || a.title.localeCompare(b.title, 'en'),
    hardest: (a, b) => b.difficulty.score - a.difficulty.score || a.title.localeCompare(b.title, 'en'),
  };
  return [...summaries].sort(compare[sort]);
}

/** All authors across the library, deduplicated loosely and alphabetised. */
export function authorOptions(summaries: WorkoutSummary[]): string[] {
  const seen = new Map<string, string>();
  for (const summary of summaries) if (summary.author && !seen.has(authorKey(summary.author))) seen.set(authorKey(summary.author), summary.author);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

/** All needed equipment names across the library, deduplicated loosely and alphabetised. */
export function equipmentOptions(summaries: WorkoutSummary[]): string[] {
  const seen = new Map<string, string>();
  for (const summary of summaries) for (const item of summary.equipmentNeeded) if (!seen.has(equipmentKey(item))) seen.set(equipmentKey(item), item);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

export function slugify(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workout';
}

/** The one id no stored workout has: the quick timer plays under it and is never saved (LIB-09, quick-timer.ts). */
export const QUICK_TIMER_ID = 'quick-timer';

/** A free workout ID for a copy: keeps the authored ID when free, otherwise appends a counter. */
export function freeWorkoutId(wanted: string, taken: Set<string>): string {
  if (!taken.has(wanted) && wanted !== QUICK_TIMER_ID) return wanted;
  for (let counter = 2; ; counter++) {
    const candidate = `${wanted.slice(0, 116)}-${counter}`;
    if (!taken.has(candidate)) return candidate;
  }
}
