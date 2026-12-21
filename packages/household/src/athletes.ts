import { Type, type TProperties } from '@sinclair/typebox';
import type { Sex } from '../../domain/src/prescription';
import { LOAD_LEVELS, type LoadLevel } from '../../domain/src/schema';
import { compileSchema, issuesOf } from '../../domain/src/validate';
import { HouseholdError, NotFoundError } from './errors';

/**
 * The athletes of a household (LIB-10, LIB-11): the people who train, with or without a login of their own. An athlete
 * is changed by small operations, never by writing the whole record, and every operation can be repeated without
 * harm: two devices that change the same athlete never overwrite each other, and an operation that waited offline goes
 * up as it was made. The same code applies an operation on the server, in the browser's own library and on screen.
 */
/** A movement as a level or a max names it: the catalogue record when it was known, and always the name. Resolved through the catalogue when read, so a merged or new record needs no rewrite. */
export interface MovementRef { movement?: string; name: string }
export interface AthleteLevel extends MovementRef { level: LoadLevel }
/** One dated one-rep max. Earlier ones stay, and the newest date is the current one. */
export interface AthleteMax extends MovementRef { id: string; kg: number; /** The day it was lifted, YYYY-MM-DD. */ date: string }
export interface Athlete {
  id: string;
  name: string;
  /** Whose amounts this athlete is shown: the men's or the women's. */
  loads: Sex;
  /** The load level chosen per movement, by the movement's key (athleteKey). */
  levels: Record<string, AthleteLevel>;
  maxes: AthleteMax[];
  /** Removed: gone from every picker, kept on the sessions, and restorable. */
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}
/** An account's link to the athlete it trains as (server shape). */
export interface AthleteLink { accountId: string; name: string }
/** GET /api/v1/athletes: every athlete, archived ones included, and on a server with a login who is linked to whom. */
export interface AthleteList { athletes: Athlete[]; links: Record<string, AthleteLink> }
/** An athlete as a session names them: the id, and the name they had when it started. */
export interface SessionAthlete { id: string; name: string }
/** Who trained in a session, by lane. A solo session has lane A only, and an unassigned one neither. */
export type SessionAthletes = { A?: SessionAthlete; B?: SessionAthlete };

export const ATHLETE_LIMIT = 100;
export const ATHLETE_NAME_MAX = 40;
export const LEVEL_LIMIT = 500;
export const MAX_LIMIT = 2000;
const KEY_PATTERN = '^[a-z0-9][a-z0-9-]{0,79}$';

export type AthleteOp =
  | { type: 'create'; id: string; name: string; loads?: Sex }
  | { type: 'rename'; id: string; name: string }
  | { type: 'loads'; id: string; loads: Sex }
  | { type: 'archive'; id: string }
  | { type: 'restore'; id: string }
  | { type: 'setLevel'; id: string; key: string; movement?: string; name: string; level: LoadLevel }
  | { type: 'clearLevel'; id: string; key: string }
  | { type: 'addMax'; id: string; max: AthleteMax }
  | { type: 'removeMax'; id: string; maxId: string };

const id = Type.String({ minLength: 1, maxLength: 120, pattern: '^[A-Za-z0-9_.:-]+$' });
const name = Type.String({ minLength: 1, maxLength: ATHLETE_NAME_MAX });
const loads = Type.Union([Type.Literal('men'), Type.Literal('women')]);
const key = Type.String({ pattern: KEY_PATTERN });
const movement = { movement: Type.Optional(Type.String({ pattern: KEY_PATTERN })), name: Type.String({ minLength: 1, maxLength: 160 }) };
const stamp = Type.String({ minLength: 10, maxLength: 40 });
const LevelSchema = Type.Object({ ...movement, level: Type.Union(LOAD_LEVELS.map(level => Type.Literal(level))) }, { additionalProperties: false });
const MaxSchema = Type.Object({ id, ...movement, kg: Type.Number({ exclusiveMinimum: 0, maximum: 1000 }), date: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }) }, { additionalProperties: false });
/** An athlete as stored and exported. */
export const AthleteSchema = Type.Object({
  id, name, loads, levels: Type.Record(key, LevelSchema, { maxProperties: LEVEL_LIMIT }), maxes: Type.Array(MaxSchema, { maxItems: MAX_LIMIT }),
  archivedAt: Type.Optional(stamp), createdAt: stamp, updatedAt: stamp,
}, { additionalProperties: false });
const op = (type: string, properties: TProperties) => Type.Object({ type: Type.Literal(type), id, ...properties }, { additionalProperties: false });
const AthleteOpSchema = Type.Union([
  op('create', { name, loads: Type.Optional(loads) }), op('rename', { name }), op('loads', { loads }), op('archive', {}), op('restore', {}),
  op('setLevel', { key, ...movement, level: LevelSchema.properties.level }), op('clearLevel', { key }), op('addMax', { max: MaxSchema }), op('removeMax', { maxId: id }),
]);
/** An athlete as a session carries them. The name is clipped where it is stored, so a long one is no reason to refuse an upload. */
export const SessionAthletesSchema = Type.Object({
  A: Type.Optional(Type.Object({ id, name: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false })),
  B: Type.Optional(Type.Object({ id, name: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false })),
}, { additionalProperties: false });

let validate: ReturnType<typeof compileSchema> | undefined;
/** Checks an operation as every backend takes it, and returns it with its name trimmed. A refusal names the field. */
export function parseAthleteOp(value: unknown): AthleteOp {
  validate ??= compileSchema(AthleteOpSchema);
  const trimmed = value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string' ? { ...value, name: (value as { name: string }).name.trim() } : value;
  if (!validate(trimmed)) {
    const issues = issuesOf(validate, 'Invalid value.');
    // A union reports every member it tried; the fields of the operation that was meant are what helps.
    throw new HouseholdError(400, 'VALIDATION_FAILED', 'This change to an athlete is not valid.', issues.find(issue => issue.path && issue.path !== '/' && issue.path !== '/type')?.path ?? '/', { issues });
  }
  return trimmed as AthleteOp;
}

/**
 * Applies one operation to an athlete as stored and returns the athlete after it, or the same object when nothing
 * changed. Creating one that exists, archiving twice, adding a max that is there and removing one that is not all
 * change nothing, so an operation sent twice is harmless. Anything but a creation of an athlete that is not there is
 * not found.
 */
export function applyAthleteOp(current: Athlete | undefined, operation: AthleteOp, at: string): Athlete {
  if (!current) {
    if (operation.type !== 'create') throw new NotFoundError(`Athlete "${operation.id}"`);
    return { id: operation.id, name: operation.name, loads: operation.loads ?? 'men', levels: {}, maxes: [], createdAt: at, updatedAt: at };
  }
  const changed = (patch: Partial<Athlete>): Athlete => ({ ...current, ...patch, updatedAt: at });
  switch (operation.type) {
    case 'create': return current;
    case 'rename': return operation.name === current.name ? current : changed({ name: operation.name });
    case 'loads': return operation.loads === current.loads ? current : changed({ loads: operation.loads });
    case 'archive': return current.archivedAt ? current : changed({ archivedAt: at });
    case 'restore': { if (!current.archivedAt) return current; const { archivedAt: _archivedAt, ...rest } = current; return { ...rest, updatedAt: at }; }
    case 'setLevel': {
      const held = current.levels[operation.key];
      const next: AthleteLevel = { ...(operation.movement ? { movement: operation.movement } : {}), name: operation.name, level: operation.level };
      if (held && JSON.stringify(held) === JSON.stringify(next)) return current;
      if (!held && Object.keys(current.levels).length >= LEVEL_LIMIT) throw new HouseholdError(409, 'TOO_MANY_LEVELS', `An athlete keeps a load level for up to ${LEVEL_LIMIT} movements.`);
      return changed({ levels: { ...current.levels, [operation.key]: next } });
    }
    case 'clearLevel': { if (!(operation.key in current.levels)) return current; const { [operation.key]: _cleared, ...levels } = current.levels; return changed({ levels }); }
    case 'addMax': {
      if (current.maxes.some(max => max.id === operation.max.id)) return current;
      if (current.maxes.length >= MAX_LIMIT) throw new HouseholdError(409, 'TOO_MANY_MAXES', `An athlete keeps up to ${MAX_LIMIT} one-rep maxes.`);
      const { movement: record, ...max } = operation.max;
      return changed({ maxes: [...current.maxes, { ...max, ...(record ? { movement: record } : {}) }] });
    }
    case 'removeMax': return current.maxes.some(max => max.id === operation.maxId) ? changed({ maxes: current.maxes.filter(max => max.id !== operation.maxId) }) : current;
  }
}

/** Applies an operation to a list as a screen holds it, for showing it before the household has answered. One that does not apply (its athlete is gone) changes nothing. */
export function applyToList(athletes: Athlete[], operation: AthleteOp, at: string): Athlete[] {
  const index = athletes.findIndex(athlete => athlete.id === operation.id);
  try {
    const next = applyAthleteOp(athletes[index], operation, at);
    if (index === -1) return sortAthletes([...athletes, next]);
    return next === athletes[index] ? athletes : sortAthletes(athletes.map((athlete, at2) => at2 === index ? next : athlete));
  } catch { return athletes; }
}

/** By name, whatever its case, then by id: the order of every list and picker. */
export const sortAthletes = (athletes: Athlete[]): Athlete[] => [...athletes].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * Who trained, as a session is stored (ENG-17). An upload is never refused over it, since a refused upload is lost:
 * names are clipped, lane B goes when it names lane A's athlete or the workout is for one, and an id this household
 * does not know is kept as it came.
 */
export function sanitiseSessionAthletes(value: SessionAthletes | undefined, participants: number): SessionAthletes | undefined {
  const lane = (item: SessionAthlete | undefined): SessionAthlete | undefined => {
    const shown = typeof item?.name === 'string' ? item.name.trim().slice(0, ATHLETE_NAME_MAX) : '';
    return item && typeof item.id === 'string' && item.id && shown ? { id: item.id, name: shown } : undefined;
  };
  const A = lane(value?.A);
  const B = participants === 2 ? lane(value?.B) : undefined;
  const kept = { ...(A ? { A } : {}), ...(B && B.id !== A?.id ? { B } : {}) };
  return kept.A || kept.B ? kept : undefined;
}
