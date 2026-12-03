import { normalise } from './library';

/**
 * Movements as first-class records. The model is deliberately flat: every variant ("Hang power cleans",
 * "Kipping pull-ups") is its own record with its own names and equipment, and an optional `family` links it
 * to one parent record ("Cleans", "Pull-ups"). There is no modifier algebra and no generated naming; families only
 * group the picker, roll up search and give housekeeping a "variants of" view. Workout files keep their free-text
 * names and may carry a `movement` id beside them (SHR-02); editing a record never rewrites a workout (LIB-02).
 */
export type MovementCategory = 'weightlifting' | 'gymnastics' | 'monostructural' | 'strength' | 'conditioning' | 'mobility';
export const MOVEMENT_CATEGORIES: MovementCategory[] = ['weightlifting', 'gymnastics', 'monostructural', 'strength', 'conditioning', 'mobility'];
export const CATEGORY_LABELS: Record<MovementCategory, string> = { weightlifting: 'Weightlifting', gymnastics: 'Gymnastics', monostructural: 'Monostructural', strength: 'Strength', conditioning: 'Conditioning', mobility: 'Mobility' };

export interface Movement {
  /** Stable slug such as `hang-power-clean`; this is what a prescription's `movement` key points at. */
  id: string;
  /** Display name as workouts write it, usually plural: "Thrusters". */
  name: string;
  /** Shorter display name for the player, when the name is long. */
  shortName?: string;
  /** What the device voice says, when the name reads badly aloud ("DB" → "dumbbell"). */
  spokenName?: string;
  /** Other spellings that resolve to this record: "Wall-ball shots", "WB". */
  aliases?: string[];
  /** Parent record id for a variant; one level only. */
  family?: string;
  /** Canonical equipment names as the library uses them ("Barbell", "Pull-Up Bar"). Empty means bodyweight. */
  equipment?: string[];
  category?: MovementCategory;
  /** Standards, scaling, coaching notes. Never executed. */
  notes?: string;
}

/** Loose identity for movement names: case, accents, punctuation and a plural s per word are ignored ("Push presses" ≈ "push press", "Toes-to-bar" ≈ "toe to bar"). */
export function movementKey(name: string): string {
  return normalise(name).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map(singular).join(' ');
}
function singular(word: string): string {
  if (word.length <= 3 || !word.endsWith('s') || word.endsWith('ss')) return word;
  if (/(ss|sh|ch|x)es$/.test(word)) return word.slice(0, -2);
  return word.slice(0, -1);
}

/**
 * A looser key for a name the exact key misses: the plural of a short word ("Push-Up" ≈ "Push-Ups", "V-Up" ≈ "V-Ups")
 * and -ies ("Overhead Carry" ≈ "Overhead Carries"). Only lookups use it, after the exact key: slugs, record ids and the
 * voice packs' clip names keep movementKey.
 */
function looseKey(key: string): string {
  return key.split(' ').map(word => word.length === 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word.length >= 4 && word.endsWith('ie') ? `${word.slice(0, -2)}y` : word).join(' ');
}

export const MOVEMENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;
export function movementSlug(name: string): string {
  return movementKey(name).replace(/\s+/g, '-').slice(0, 80) || 'movement';
}

/** A token of capitals, digits or "&" with a capital in it and an optional plural s: "DB", "C2B", "RDLs", "C&J". */
const ABBREVIATION = /^(?=.*[A-Z])[A-Z0-9&]{2,}s?$/;
/** A name written short: it has such a token, a unit in brackets ("Row (cal)") or a cut-off word ("Hip & Back Ext."). Read aloud it is letters ("DUs" comes out as "doo"). */
export const isAbbreviated = (name: string): boolean => /[(.]/.test(name) || name.split(/[\s-]+/).some(token => ABBREVIATION.test(token));

/**
 * What the voice packs record beside one clip per record (AUD-10): every alias of other words, as written and under the
 * slug of its text ("Plank Rows" is not read as "Renegade Rows"). An abbreviation needs no clip of its own: it is said
 * in full, with its record's clip ("DB RDLs" as "Dumbbell Romanian Deadlifts").
 */
export function aliasPhrases(records: Movement[]): Map<string, string> {
  const phrases = new Map<string, string>();
  for (const record of records) for (const alias of record.aliases ?? []) if (!isAbbreviated(alias)) phrases.set(movementSlug(alias), alias);
  return phrases;
}

/** A catalogue with its lookups built once; records are never mutated. */
export class Catalogue {
  readonly records: Movement[];
  private readonly byId = new Map<string, Movement>();
  private readonly byKey = new Map<string, Movement>();
  /** By looseKey, for names the exact key misses; a loose key of two records is no key (null). */
  private readonly byLooseKey = new Map<string, Movement | null>();

  constructor(records: Movement[]) {
    this.records = [...records].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    for (const record of this.records) this.byId.set(record.id, record);
    // Names win over aliases so an alias never shadows another record's proper name.
    for (const record of this.records) for (const alias of record.aliases ?? []) if (!this.byKey.has(movementKey(alias))) this.byKey.set(movementKey(alias), record);
    for (const record of this.records) this.byKey.set(movementKey(record.name), record);
    for (const [key, record] of this.byKey) {
      const loose = looseKey(key);
      const known = this.byLooseKey.get(loose);
      this.byLooseKey.set(loose, known === undefined || known === record ? record : null);
    }
  }

  get(id: string): Movement | undefined { return this.byId.get(id); }
  /** The record for a prescription: its `movement` id when it resolves, otherwise a name or alias match. */
  resolve(prescription: { movement?: string; name: string }): Movement | undefined {
    return (prescription.movement && this.byId.get(prescription.movement)) || this.byName(prescription.name);
  }
  byName(name: string): Movement | undefined {
    const key = movementKey(name);
    return this.byKey.get(key) ?? this.byLooseKey.get(looseKey(key)) ?? undefined;
  }
  /** A known name as its record writes it, whatever case, plural or punctuation it was typed in: the record's name, or the alias that matched ("toes to bar" → "Toes-to-Bar"). */
  spelling(name: string): string | undefined {
    const record = this.byName(name);
    const key = movementKey(name);
    return record && ([record.name, ...(record.aliases ?? [])].find(known => movementKey(known) === key) ?? [record.name, ...(record.aliases ?? [])].find(known => looseKey(movementKey(known)) === looseKey(key)));
  }
  /** The family head for a record, or the record itself when it has no parent or the parent is unknown. */
  head(record: Movement): Movement { return (record.family && this.byId.get(record.family)) || record; }
  variants(id: string): Movement[] { return this.records.filter(record => record.family === id); }
  /** Records that are family heads or stand alone, each followed by its variants, alphabetical within. */
  grouped(): { head: Movement; variants: Movement[] }[] {
    return this.records.filter(record => !record.family || !this.byId.has(record.family)).map(head => ({ head, variants: this.variants(head.id) }));
  }
  /** Equipment for a prescription from its record, or an empty list when unknown. */
  equipmentOf(prescription: { movement?: string; name: string }): string[] { return [...(this.resolve(prescription)?.equipment ?? [])]; }
}
