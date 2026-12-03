import { displayTime, type SectionResult } from '../../../packages/engine/src';
import type { SessionOutcome, SessionRecord } from '../../../packages/engine/src/records';
export type { SessionRecord } from '../../../packages/engine/src/records';

/**
 * Sessions on this device: logged when a workout finishes, was played to at least 80 % of its timed or capped
 * length, or was recovered from a checkpoint. The household server keeps the authoritative history; browser
 * storage holds the records written before the server milestone until they are moved.
 */

const KEY = 'openwod.sessions.v1';
const SESSION_LIMIT = 500;
const DONE_THRESHOLD = 0.8;

export function loadSessions(): SessionRecord[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter((item): item is SessionRecord => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.workoutId === 'string' && typeof item.finishedAt === 'string' && typeof item.activeMs === 'number')).slice(0, SESSION_LIMIT);
  } catch { return []; }
}

/** Does a session count as done? Completed always; an ended session when it covered enough of a known-length workout. */
export function countsAsDone(outcome: SessionOutcome, activeMs: number, plannedMs: number, open: boolean): boolean {
  if (outcome === 'completed' || outcome === 'capped') return true;
  if (open || plannedMs <= 0) return false;
  return activeMs / plannedMs >= DONE_THRESHOLD;
}

/** The share of an ended workout that was played: 0 when its length is unknown, so it never reads as done (and never NaN). */
export function abortedCompletion(activeMs: number, plannedMs: number, open: boolean): number {
  if (open || !(plannedMs > 0)) return 0;
  return Math.max(0, Math.min(1, activeMs / plannedMs));
}

export type SessionSummary = Pick<SessionRecord, 'id' | 'workoutId' | 'finishedAt' | 'outcome' | 'completion'>;
/** A session counts as done on the cards when it finished or covered enough of the plan; an abandoned one is history, not a tick. */
export const isDone = (session: Pick<SessionRecord, 'outcome' | 'completion'>) => session.outcome !== 'aborted' || session.completion >= DONE_THRESHOLD;

export function lastDone<T extends SessionSummary>(sessions: T[], workoutId: string): T | undefined {
  return sessions.filter(item => item.workoutId === workoutId && isDone(item)).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))[0];
}

export function timesDone(sessions: SessionSummary[], workoutId: string): number {
  return sessions.filter(item => item.workoutId === workoutId && isDone(item)).length;
}

/** "today", "3 days ago", "2 months ago". */
export function agoText(iso: string, now = Date.now()): string {
  // Calendar days in the device's time zone: a session at 23:00 is yesterday at 08:00, not today.
  const midnight = (stamp: number) => { const date = new Date(stamp); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  const days = Math.round((midnight(now) - midnight(new Date(iso).getTime())) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

/**
 * The scores of a session in one line, without what the row already says: no section outcomes (the outcome chip
 * carries the session's) and no section time when a single section's time is the active time shown beside it.
 */
export function sessionScore(session: { activeMs: number; results: SectionResult[] }): string {
  const active = displayTime(session.activeMs, 'floor');
  return session.results.flatMap(result => {
    const parts: string[] = [];
    if (result.counter) parts.push(`${result.counter.rounds} ${result.counter.rounds === 1 ? 'round' : 'rounds'}${result.counter.reps ? ` + ${result.counter.reps} reps` : ''}`);
    if (result.teamRounds !== undefined) parts.push(`${result.teamRounds} team ${result.teamRounds === 1 ? 'round' : 'rounds'}, ${result.turns} turns`);
    const time = displayTime(result.sectionMs, 'floor');
    if ((result.format === 'forTime' || result.format === 'strength') && !(session.results.length === 1 && time === active)) parts.push(time);
    if (result.unacknowledged.length) parts.push(`${result.unacknowledged.length} unreported`);
    return parts;
  }).join(' · ');
}
