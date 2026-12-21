import { Type } from '@sinclair/typebox';
import { MAX_OCCURRENCES } from '../../domain/src/compiler';
import { SECTION_FORMATS, WorkoutSchema, type Workout } from '../../domain/src/schema';
import type { BlockSignature } from '../../domain/src/signature';
import type { EngineEvent, SectionResult, Status } from './index';

/**
 * The record of one played session, as the player writes it and the server stores it. It carries the workout
 * document as it was played (DAT-09: archiving or editing the workout later never changes history), the engine's
 * section results and its event log, and the DAT-04 flags: `interrupted` when the session was recovered from a
 * checkpoint, `modified` when the player navigated or skipped. Since 1.10.0 it also says who trained (ENG-17).
 */
export type SessionOutcome = 'completed' | 'capped' | 'aborted';
export interface SessionCorrection { correctedAt: string; previousResults: SectionResult[]; note?: string }
/** An athlete as a session names them: the id, and the name they had when it started. */
export interface SessionAthlete { id: string; name: string }
/** Who trained in a session, by lane (ENG-17). A solo session has lane A only, and an unassigned one neither. */
export type SessionAthletes = { A?: SessionAthlete; B?: SessionAthlete };
export interface SessionRecord {
  id: string;
  workoutId: string;
  workoutRevision: number;
  title: string;
  startedAt: string;
  finishedAt: string;
  outcome: SessionOutcome;
  interrupted: boolean;
  modified: boolean;
  /** Share of the planned duration that was played (1 for completed, otherwise activeMs / planned). */
  completion: number;
  activeMs: number;
  results: SectionResult[];
  events: EngineEvent[];
  /** The workout as played; present on upload and on a single-session read, omitted from lists. */
  workout?: Workout;
  deviceId: string;
  /** Who trained, fixed when the session started. Absent on a session nobody is assigned to. */
  athletes?: SessionAthletes;
  /** Household-managed: the signatures of the scored blocks as played (DAT-16), by which a result finds the results of the same work. */
  signatures?: BlockSignature[];
  /** Server-managed: 1 when stored, +1 per score correction. */
  revision?: number;
  corrections?: SessionCorrection[];
}

/** Every occurrence starts and ends with an event, and taps add more: the largest plan the compiler takes still fits. */
const EVENT_LIMIT = 2 * MAX_OCCURRENCES + 10_000;
/** Score corrections one session keeps; the household refuses a further one, so every stored session stays restorable. */
export const CORRECTION_LIMIT = 100;
const iso = Type.String({ minLength: 10, maxLength: 40 });
// Occurrence ids join the section, node and anchor ids with the repeat path, visit and turn: about 400 characters from
// ids of 120, so the record allows well beyond that.
const id = Type.String({ minLength: 1, maxLength: 1000 });
export const SectionResultSchema = Type.Object({
  sectionId: id,
  format: Type.Union(SECTION_FORMATS.map(format => Type.Literal(format))),
  outcome: Type.Union([Type.Literal('completed'), Type.Literal('capped'), Type.Literal('finished'), Type.Literal('skipped')]),
  sectionMs: Type.Integer({ minimum: 0 }),
  counter: Type.Optional(Type.Object({ rounds: Type.Integer({ minimum: 0 }), reps: Type.Integer({ minimum: 0 }) }, { additionalProperties: false })),
  turns: Type.Optional(Type.Integer({ minimum: 0 })),
  teamRounds: Type.Optional(Type.Integer({ minimum: 0 })),
  skippedTurns: Type.Optional(Type.Integer({ minimum: 0 })),
  unacknowledged: Type.Array(id, { maxItems: 10_000 }),
}, { additionalProperties: false });
const EngineEventSchema = Type.Object({
  id, sequence: Type.Integer({ minimum: 0 }), type: Type.String({ minLength: 1, maxLength: 40 }), occurrenceId: id, activeMs: Type.Integer({ minimum: 0 }),
  payload: Type.Optional(Type.Record(Type.String({ maxLength: 40 }), Type.Union([Type.String({ maxLength: 200 }), Type.Number(), Type.Boolean()]))),
}, { additionalProperties: false });
/** The name is clipped where it is stored, so a long one is no reason to refuse an upload, which would be lost. */
const SessionAthleteSchema = Type.Object({ id: Type.String({ minLength: 1, maxLength: 120 }), name: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false });
export const SessionAthletesSchema = Type.Object({ A: Type.Optional(SessionAthleteSchema), B: Type.Optional(SessionAthleteSchema) }, { additionalProperties: false });
const BlockSignatureSchema = Type.Object({ sectionId: id, signature: Type.String({ minLength: 1, maxLength: 80 }) }, { additionalProperties: false });
export const SessionCorrectionSchema = Type.Object({ correctedAt: iso, previousResults: Type.Array(SectionResultSchema, { maxItems: 100 }), note: Type.Optional(Type.String({ maxLength: 500 })) }, { additionalProperties: false });
export const SessionRecordSchema = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 120 }),
  workoutId: Type.String({ minLength: 1, maxLength: 120 }),
  workoutRevision: Type.Integer({ minimum: 1 }),
  title: Type.String({ minLength: 1, maxLength: 160 }),
  startedAt: iso,
  finishedAt: iso,
  outcome: Type.Union([Type.Literal('completed'), Type.Literal('capped'), Type.Literal('aborted')]),
  interrupted: Type.Boolean(),
  modified: Type.Boolean(),
  completion: Type.Number({ minimum: 0, maximum: 1 }),
  activeMs: Type.Integer({ minimum: 0 }),
  results: Type.Array(SectionResultSchema, { maxItems: 100 }),
  events: Type.Array(EngineEventSchema, { maxItems: EVENT_LIMIT }),
  workout: Type.Optional(WorkoutSchema),
  deviceId: Type.String({ minLength: 1, maxLength: 80 }),
  athletes: Type.Optional(SessionAthletesSchema),
  signatures: Type.Optional(Type.Array(BlockSignatureSchema, { maxItems: 100 })),
  revision: Type.Optional(Type.Integer({ minimum: 1 })),
  corrections: Type.Optional(Type.Array(SessionCorrectionSchema, { maxItems: CORRECTION_LIMIT })),
}, { $id: 'SessionRecord', additionalProperties: false });

/** Round persisted durations to the API's whole milliseconds while the engine keeps its full clock precision. */
export function roundSessionTimes(record: SessionRecord): SessionRecord {
  return {
    ...record,
    activeMs: Math.round(record.activeMs),
    results: record.results.map(result => ({ ...result, sectionMs: Math.round(result.sectionMs) })),
    events: record.events.map(event => ({ ...event, activeMs: Math.round(event.activeMs) })),
  };
}

/** Completed unless the engine aborted, capped when any section ran into its cap. */
export function sessionOutcome(status: Status, results: SectionResult[]): SessionOutcome {
  if (status === 'aborted') return 'aborted';
  return results.some(result => result.outcome === 'capped') ? 'capped' : 'completed';
}
