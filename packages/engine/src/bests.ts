import { QUICK_TIMER_ID } from '../../domain/src/library';
import type { SectionFormat, Workout } from '../../domain/src/schema';
import { blockSignatures } from '../../domain/src/signature';
import { displayTime, type SectionResult } from './index';
import { sectionScore, type SessionRecord } from './records';

/**
 * Bests and history (DAT-05, UI-38): the sessions of one workout and one athlete in, and per scored block the best
 * result, the last results and the trend out. Pure, and the same for the server and the browser's own library.
 *
 * What counts as a best:
 * - For time: the lowest time of a block that was completed.
 * - AMRAP: the most rounds, then reps, of a block that ran to its cap.
 * - You go, I go: the most team rounds of a block that ran to its cap or its rounds.
 * - Never a block that was ended early or skipped, and never a session whose steps were skipped or repeated.
 * A result is compared only with results of the same work: the block as it is written now, told by its signature
 * (packages/domain/src/signature.ts). Editing the block starts its bests anew, and what was scored before stays listed
 * as history. Timed circuits, EMOM and strength keep no score: for them it is how often, and when.
 */
export type BestSession = Pick<SessionRecord, 'id' | 'workoutId' | 'finishedAt' | 'outcome' | 'completion' | 'modified' | 'results' | 'signatures'>;
/** Why a listed result is no candidate for the best, where it is none. */
export type ResultNote = 'earlier version' | 'ended early' | 'capped' | 'skipped' | 'modified session' | 'no score';
export interface BlockEntry { sessionId: string; finishedAt: string; /** The score in words: "03:42", "14 rounds + 5 reps", "6 team rounds". */ text: string; /** The score as one number, for the trend. Absent where the result has none. */ value?: number; note?: ResultNote }
export interface BlockBests {
  sectionId: string;
  title: string;
  format: SectionFormat;
  /** Whether less is better (a time) or more (rounds). */
  better: 'lower' | 'higher';
  best?: BlockEntry;
  /** The last results of the block, newest first, the ones that do not count and those of an earlier version included and marked. */
  recent: BlockEntry[];
  /** Every result that counts, oldest first: the trend. */
  trend: BlockEntry[];
}
export interface WorkoutBests { blocks: BlockBests[]; /** Sessions that were finished, or covered enough of the plan to count as done. */ done: number; /** When the newest of those ended. */ last?: string }

const RECENT = 5;
const DONE_SHARE = .8;

/** A block's score as words and as one number, or nothing where the result carries none (an AMRAP nobody counted). */
export function scoreValue(result: SectionResult): { text: string; value: number; better: 'lower' | 'higher' } | undefined {
  const score = sectionScore(result);
  if (result.format === 'forTime' && score.timeMs !== undefined) return { text: displayTime(score.timeMs, 'floor'), value: score.timeMs, better: 'lower' };
  // Reps never reach a thousand within a round, so one number orders rounds first and reps second.
  if (result.format === 'amrap' && score.rounds !== undefined) return { text: `${score.rounds} ${score.rounds === 1 ? 'round' : 'rounds'}${score.reps ? ` + ${score.reps} reps` : ''}`, value: score.rounds * 1000 + Math.min(999, score.reps ?? 0), better: 'higher' };
  if (result.format === 'youGoIGo' && score.teamRounds !== undefined) return { text: `${score.teamRounds} team ${score.teamRounds === 1 ? 'round' : 'rounds'}`, value: score.teamRounds, better: 'higher' };
  return undefined;
}

/** Whether a block's result is a candidate for the best, by how the block ended. */
function noteOf(result: SectionResult, modified: boolean): ResultNote | undefined {
  if (result.outcome === 'skipped') return 'skipped';
  if (result.outcome === 'finished') return 'ended early';
  if (result.format === 'forTime' && result.outcome === 'capped') return 'capped';
  // An AMRAP is over when its cap is: one that reads completed was left by a skip, not played out.
  if (result.format === 'amrap' && result.outcome !== 'capped') return 'ended early';
  return modified ? 'modified session' : undefined;
}

/**
 * The bests of a workout as it is written now, from the sessions of one athlete (or of anybody: the caller decides
 * what it hands in). Sessions may come in any order, and sessions of another workout or of the quick timer are left out.
 */
export function workoutBests(workout: Workout, sessions: readonly BestSession[]): WorkoutBests {
  const own = sessions.filter(session => session.workoutId === workout.id && workout.id !== QUICK_TIMER_ID).sort((a, b) => a.finishedAt < b.finishedAt ? -1 : a.finishedAt > b.finishedAt ? 1 : a.id.localeCompare(b.id));
  const finished = own.filter(session => session.outcome !== 'aborted' || session.completion >= DONE_SHARE);
  const signed = blockSignatures(workout);
  const blocks = signed.map(({ sectionId, signature }, index): BlockBests => {
    const section = workout.sections.find(item => item.id === sectionId)!;
    // Two blocks written alike (a workout of two equal AMRAPs) share a signature: the first stands for the first, the second for the second.
    const nth = signed.slice(0, index).filter(item => item.signature === signature).length;
    const better: BlockBests['better'] = section.format === 'forTime' ? 'lower' : 'higher';
    const entries: BlockEntry[] = [];
    for (const session of own) {
      const same = (session.signatures ?? []).filter(item => item.signature === signature)[nth];
      // A block that is written differently now was this block then if it kept its id, or else if it stood at this
      // place among the scored blocks (the editor gives a saved block a new id): what it scored is history under the
      // same heading, and never a candidate.
      const earlier = same ? undefined : session.results.find(item => item.sectionId === sectionId)?.sectionId ?? session.signatures?.[index]?.sectionId;
      const result = session.results.find(item => item.sectionId === (same?.sectionId ?? earlier));
      if (!result || result.format !== section.format) continue;
      const score = scoreValue(result);
      const note: ResultNote | undefined = !same ? 'earlier version' : !score ? 'no score' : noteOf(result, session.modified);
      entries.push({ sessionId: session.id, finishedAt: session.finishedAt, text: score?.text ?? '', ...(score ? { value: score.value } : {}), ...(note ? { note } : {}) });
    }
    const trend = entries.filter(entry => !entry.note && entry.value !== undefined);
    // The first to reach a value holds it: a later equal result is no new best.
    const best = trend.reduce<BlockEntry | undefined>((held, entry) => !held || (better === 'lower' ? entry.value! < held.value! : entry.value! > held.value!) ? entry : held, undefined);
    return { sectionId, title: section.title, format: section.format, better, ...(best ? { best } : {}), recent: entries.slice(-RECENT).reverse(), trend };
  });
  return { blocks, done: finished.length, ...(finished.length ? { last: finished[finished.length - 1].finishedAt } : {}) };
}
