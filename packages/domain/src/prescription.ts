import { LOAD_LEVELS, type LoadLevel, type LoadValue, type Prescription } from './schema';

/** Who an athlete lifts as; selects `value` or `women` on a load. */
export type Sex = 'men' | 'women';
/** Display unit for absolute loads; percentages are never converted. */
export type LoadUnit = 'kg' | 'lb';
export interface LoadOptions {
  /** Show absolute loads in this unit, converting when the file uses the other one. Default: as written. */
  unit?: LoadUnit;
  /** Show one athlete's amount only. Default: the men's amount with the women's in brackets, "34 (25)". */
  sex?: Sex;
}
export const LEVEL_LETTERS: Record<LoadLevel, string> = { light: 'L', medium: 'M', heavy: 'H' };

const LB_PER_KG = 2.20462;
/**
 * A plate-friendly number in a unit: kilograms to halves under 10 and whole numbers above, pounds to whole numbers
 * under 20 and fives above.
 */
export function roundLoad(amount: number, unit: LoadUnit): number {
  if (unit === 'lb') return amount < 20 ? Math.round(amount) : Math.round(amount / 5) * 5;
  return amount < 10 ? Math.round(amount * 2) / 2 : Math.round(amount);
}
/**
 * Converts between kg and lb and rounds to a plate-friendly number (34 kg → 75 lb, 43 kg → 95 lb, 29 kg → 65 lb). An
 * amount already in the unit asked for comes back as written.
 */
export function convertLoad(amount: number, from: LoadUnit, to: LoadUnit): number {
  if (from === to) return amount;
  return roundLoad(to === 'lb' ? amount * LB_PER_KG : amount / LB_PER_KG, to);
}
/**
 * A share of a one-rep max as a weight to put on the bar (LIB-11): the nearest 2.5 kg, which the smallest pair of
 * common plates makes, or the nearest 5 lb. Under 20 kg or 45 lb, where it is dumbbells and kettlebells, as roundLoad.
 */
export function percentOfMax(maxKg: number, percent: number, unit: LoadUnit): number {
  const amount = (unit === 'lb' ? maxKg * LB_PER_KG : maxKg) * percent / 100;
  if (unit === 'kg') return amount < 20 ? roundLoad(amount, 'kg') : Math.round(amount / 2.5) * 2.5;
  return roundLoad(amount, 'lb');
}
/** A one-rep max in the display unit, as close as the unit's scales weigh: halves of a kilogram, whole pounds. */
export const maxAmount = (kg: number, unit: LoadUnit): number => unit === 'lb' ? Math.round(kg * LB_PER_KG) : Math.round(kg * 2) / 2;
/** A weight typed in the display unit, as the kilograms a max is kept in. */
export const toKg = (amount: number, unit: LoadUnit): number => unit === 'lb' ? Math.round(amount / LB_PER_KG * 1000) / 1000 : amount;

/** The unit a load is shown in: the preference for absolute loads, `percent` untouched. */
export const loadDisplayUnit = (load: LoadValue, unit?: LoadUnit): LoadUnit | 'percent' => load.unit === 'percent' ? 'percent' : unit ?? load.unit;
export const loadUnitLabel = (unit: LoadUnit | 'percent') => unit === 'percent' ? '% 1RM' : unit;

/** The number(s) of a load without the unit: "34", "25" or "34 (25)". */
export function loadAmount(load: LoadValue, options: LoadOptions = {}): string {
  if (load.unit === 'percent') return String(load.value);
  const unit = loadDisplayUnit(load, options.unit) as LoadUnit;
  const men = convertLoad(load.value, load.unit, unit);
  const women = load.women === undefined ? undefined : convertLoad(load.women, load.unit, unit);
  if (options.sex === 'women') return String(women ?? men);
  if (options.sex === 'men' || women === undefined) return String(men);
  return `${men} (${women})`;
}

/** One load with its unit: "34 (25) kg", "75 lb", "70 % 1RM". */
export function loadText(load: LoadValue | undefined, options: LoadOptions = {}): string {
  if (!load) return '';
  return `${loadAmount(load, options)} ${loadUnitLabel(loadDisplayUnit(load, options.unit))}`;
}

/** What a load is shown with for one athlete (LIB-11): the level they chose for the movement and their one-rep max for it, beside the unit and whose amount. */
export interface LoadContext extends LoadOptions {
  /** The level the athlete chose for this movement. Without one, a levelled load shows every level. */
  level?: LoadLevel;
  /** The athlete's current one-rep max for this movement, in kg. With one, a percentage shows as a weight. */
  maxKg?: number;
}
/** One amount as it is shown: the number or numbers, the unit, and the percentage it was worked out from, if it was. */
export interface ShownLoad { amount: string; unit: LoadUnit | 'percent'; percent?: number }

/** The level of a load that stands for the one asked for: itself when the load has it, else the nearest one it has, the lighter of two equally near. */
export function nearestLevel(load: Partial<Record<LoadLevel, LoadValue>>, level: LoadLevel): LoadLevel | undefined {
  const at = LOAD_LEVELS.indexOf(level);
  return LOAD_LEVELS.filter(item => load[item]).sort((a, b) => Math.abs(LOAD_LEVELS.indexOf(a) - at) - Math.abs(LOAD_LEVELS.indexOf(b) - at) || LOAD_LEVELS.indexOf(a) - LOAD_LEVELS.indexOf(b))[0];
}

/** One load value as shown: a weight in the display unit, a percentage, or with a one-rep max the weight that percentage comes to. */
export function shownLoad(value: LoadValue, context: LoadContext = {}): ShownLoad {
  if (value.unit !== 'percent') return { amount: loadAmount(value, context), unit: loadDisplayUnit(value, context.unit) as LoadUnit };
  if (context.maxKg === undefined || !(context.maxKg > 0)) return { amount: String(value.value), unit: 'percent' };
  const unit = context.unit ?? 'kg';
  return { amount: String(percentOfMax(context.maxKg, value.value, unit)), unit, percent: value.value };
}

/**
 * The load an athlete at `level` lifts: their level, else the nearest defined level, else the single value. A levelled
 * load without a level chosen has no single answer and resolves to nothing: every level is shown then.
 */
export function resolveLoad(load: Prescription['load'], context: LoadContext = {}): (ShownLoad & { level?: LoadLevel }) | undefined {
  if (!load) return undefined;
  if ('value' in load) return shownLoad(load, context);
  const level = context.level && nearestLevel(load, context.level);
  return level ? { ...shownLoad(load[level]!, context), level } : undefined;
}

const shownText = (shown: ShownLoad): string => `${shown.amount} ${loadUnitLabel(shown.unit)}${shown.percent === undefined ? '' : ` (${shown.percent} %)`}`;

/**
 * A load in words for one athlete, where no chips can be drawn (the remote, a spoken line): the chosen level alone
 * ("H 34 kg"), a percentage as the weight it comes to ("60 kg (70 %)"), and otherwise every level as levelsText.
 */
export function loadViewText(load: Prescription['load'], context: LoadContext = {}): string {
  if (!load) return '';
  const resolved = resolveLoad(load, context);
  if (resolved) return `${resolved.level ? `${LEVEL_LETTERS[resolved.level]} ` : ''}${shownText(resolved)}`;
  if ('value' in load) return loadText(load, context);
  const levels = LOAD_LEVELS.filter(level => load[level]);
  const shown = levels.map(level => shownLoad(load[level]!, context));
  if (shown.some(item => item.unit !== shown[0]?.unit || item.percent !== undefined)) return levels.map((level, index) => `${LEVEL_LETTERS[level]} ${shownText(shown[index])}`).join(' · ');
  return levelsText(load, context);
}

/** Every level on one line, the unit once: "L 15 (12) · M 25 (19) · H 34 (25) kg"; a single value as loadText. */
export function levelsText(load: Prescription['load'], options: LoadOptions = {}): string {
  if (!load) return '';
  if ('value' in load) return loadText(load, options);
  const levels = LOAD_LEVELS.filter(level => load[level]);
  if (!levels.length) return '';
  const units = levels.map(level => loadUnitLabel(loadDisplayUnit(load[level]!, options.unit)));
  // A file may give its levels in different units (60 % of 1RM light, 100 kg heavy): then each level names its own.
  if (units.some(unit => unit !== units[0])) return levels.map((level, index) => `${LEVEL_LETTERS[level]} ${loadAmount(load[level]!, options)} ${units[index]}`).join(' · ');
  return `${levels.map(level => `${LEVEL_LETTERS[level]} ${loadAmount(load[level]!, options)}`).join(' · ')} ${units[0]}`;
}

function distanceText(distance: Prescription['distance']): string {
  return distance ? `${distance.value} ${distance.unit}` : '';
}

/** Targets as a short line: "21 reps · L 20 (15) · M 30 (20) · H 43 (29) kg", "12 cal", "1 km". Falls back to notes, then a steady-effort hint. */
export function prescriptionText(value: Prescription, options: LoadOptions = {}): string {
  const targets = [
    value.reps ? `${value.reps} reps` : '',
    value.calories ? `${value.calories} cal` : '',
    distanceText(value.distance),
    value.timeMs ? `${Math.round(value.timeMs / 1000)} s` : '',
    levelsText(value.load, options),
  ].filter(Boolean).join(' · ');
  return targets || value.notes || 'Steady effort. Your pace.';
}
