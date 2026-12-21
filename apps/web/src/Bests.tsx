import { useEffect, useMemo, useState } from 'react';
import { FORMAT_LABELS, type Workout } from '../../../packages/domain/src/schema';
import { workoutBests, type BlockBests, type BlockEntry, type WorkoutBests } from '../../../packages/engine/src/bests';
import type { SessionQuery } from '../../../packages/household/src/types';
import { UNASSIGNED } from '../../../packages/household/src/types';
import type { SessionView } from './data/use-library-data';
import { agoText } from './session-log';
import { Sparkline } from './Sparkline';
import styles from './Bests.module.css';

/** "5 Dec 2026" in the device's own words: the day a result was scored. */
export const dayText = (iso: string): string => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' });
const sparkPoints = (entries: readonly BlockEntry[]) => entries.map(entry => ({ label: `${entry.text} on ${dayText(entry.finishedAt)}`, value: entry.value ?? 0 }));
export const doneText = ({ done, last }: Pick<WorkoutBests, 'done' | 'last'>): string => done === 0 || !last ? 'Not done yet' : `Done ${done === 1 ? 'once' : `${done}×`} · last ${agoText(last)}`;

/**
 * One scored block's bests (UI-38): the best result with its date, the trend as a small line, and the last results.
 * Plain numbers. A result that is no candidate says why (ended early, capped, an earlier version of the block).
 */
export function BlockBestsRow({ block, heading }: { block: BlockBests; /** What the row is named by: the block's title on a workout's page, the workout's on an athlete's. */ heading?: string }) {
  return <div className={styles.block} role="group" aria-label={heading ?? block.title}>
    <div className={styles.name}><strong>{heading ?? block.title}</strong><small>{FORMAT_LABELS[block.format]}</small></div>
    <div className={styles.best}>{block.best ? <><small>Best</small><strong data-testid="best">{block.best.text}</strong><small>{dayText(block.best.finishedAt)}</small></> : <><small>Best</small><span className={styles.none}>None yet</span></>}</div>
    <Sparkline points={sparkPoints(block.trend)} label={`Trend of ${heading ?? block.title}`} />
    {/* Newest first, each with its day: the list reads from now backwards, where the line beside it runs up to now. */}
    {block.recent.length > 0 && <div className={styles.last}><small>Last, newest first</small><ol className={styles.recent} aria-label="Last results">{block.recent.map(entry => <li key={entry.sessionId} data-note={entry.note ? '' : undefined}><span>{entry.text || '—'}</span><small>{dayText(entry.finishedAt)}{entry.note ? ` · ${entry.note}` : ''}</small></li>)}</ol></div>}
  </div>;
}

/** The sessions the bests of one athlete are read from: every one of the workout, as far back as the household keeps them. */
export type SessionsOf = (query: Pick<SessionQuery, 'workoutId' | 'athleteId'>) => Promise<SessionView[]>;
const trainedBy = (athleteId: string) => ({ athletes }: SessionView): boolean => athleteId === UNASSIGNED ? !athletes?.A && !athletes?.B : athletes?.A?.id === athleteId || athletes?.B?.id === athleteId;

/**
 * The sessions of a workout per athlete, read from the household and, when it cannot be reached, taken from what this
 * device has listed. `listed` is that list for the workout: a change to it (a session just logged, a score corrected)
 * reads again.
 */
export function useAthleteSessions(workoutId: string, athleteIds: readonly string[], listed: readonly SessionView[], load: SessionsOf): Record<string, SessionView[] | undefined> {
  const [found, setFound] = useState<Record<string, SessionView[]>>({});
  const ids = athleteIds.join('\n');
  const stamp = listed.map(session => `${session.id}:${session.revision ?? 1}:${session.pending ? 'p' : ''}:${session.athletes?.A?.id ?? ''}:${session.athletes?.B?.id ?? ''}`).join('|');
  useEffect(() => {
    let cancelled = false;
    for (const athleteId of ids ? ids.split('\n') : []) {
      void load({ workoutId, athleteId }).catch(() => listed.filter(trainedBy(athleteId))).then(sessions => { if (!cancelled) setFound(current => ({ ...current, [`${workoutId}\n${athleteId}`]: sessions })); });
    }
    return () => { cancelled = true; };
    // `listed` is read as it stands when its stamp changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workoutId, ids, stamp, load]);
  return useMemo(() => Object.fromEntries(athleteIds.map(id => [id, found[`${workoutId}\n${id}`]])), [found, workoutId, ids]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Bests on a workout's page (UI-38): for each athlete of the device's lineup, how often and when they did it, and per
 * scored block the best, the trend and the last results. A workout of timed blocks alone has no score to compare, and
 * shows how often and when.
 */
export function WorkoutBestsSection({ workout, athletes, listed, load }: { workout: Workout; athletes: readonly { id: string; name: string }[]; listed: readonly SessionView[]; load: SessionsOf }) {
  const sessions = useAthleteSessions(workout.id, athletes.map(athlete => athlete.id), listed, load);
  if (!athletes.length) return null;
  return <section className={styles.bests} aria-label="Bests">
    <h2>Bests</h2>
    {athletes.map(athlete => {
      const own = sessions[athlete.id];
      const bests = own && workoutBests(workout, own);
      return <div key={athlete.id} className={styles.athlete} role="group" aria-label={`Bests of ${athlete.name}`}>
        <div className={styles.who}><strong>{athlete.name}</strong><span>{bests ? doneText(bests) : ''}</span></div>
        {bests?.blocks.map(block => <BlockBestsRow key={block.sectionId} block={block} />)}
      </div>;
    })}
  </section>;
}
