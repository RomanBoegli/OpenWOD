import { useAuth } from './data/auth';
import { Fragment, useMemo, useState } from 'react';
import { formatDuration } from '../../../packages/domain/src';
import { compileWorkout, type Phase } from '../../../packages/domain/src/compiler';
import { outlineWorkout, restMs, type OutlineSection } from '../../../packages/domain/src/outline';
import type { Workout } from '../../../packages/domain/src/schema';
import { prescriptionText } from '../../../packages/domain/src/prescription';
import { FORMAT_LABELS, type Prescription } from '../../../packages/domain/src/schema';
import { LoadLevels } from './LevelChip';
import { AthletesChip, Chip } from './Chip';
import type { LoadUnit, Sex } from '../../../packages/domain/src/prescription';
import type { Collection } from './master-data';
import { agoText, isDone, sessionScore } from './session-log';
import { elapsedText } from './data/checkpoints';
import { sessionHeadline } from './data/live-sessions';
import { DATA_MODE } from './data/mode';
import type { SessionView } from './data/use-library-data';
import type { LiveOffers } from './data/use-live-sessions';
import { displayTime } from '../../../packages/engine/src';
import { spanLabel, type LibraryEntry } from './Library';
import { copyHref, editHref, playHref } from './router';
import { useStart } from './start';
import { laneLook, sessionLineup, type DeviceLineup } from './lineup';
import { LineupControl } from './LineupControl';
import type { AthleteData } from './data/use-athletes';
import { useLoadOf } from './load-view';
import { WorkoutBestsSection, type SessionsOf } from './Bests';
import type { Catalogue } from '../../../packages/domain/src/catalogue';
import { ConfirmDialog } from './ConfirmDialog';
import { DifficultyChip } from './DifficultyChip';
import { Icon } from './Icon';
import styles from './Overview.module.css';
import shared from './App.module.css';
import transition from './Transition.module.css';

const REST_NAMES: Record<Phase, string> = { work: 'work', transition: 'transition', roundRest: 'round rest', blockRest: 'block rest' };
const restText = (segments: { kind: Phase; ms: number }[]) => segments.map(segment => `${formatDuration(segment.ms)} ${REST_NAMES[segment.kind]}`).join(' + ');

/** What happens after a section (BLD-14), as the tile between two section cards says it. */
function transitionText(section: OutlineSection): string {
  const rest = section.restAfterMs ? `Rest ${displayTime(section.restAfterMs)}, then ` : '';
  if (section.transitionAfter === 'manualReady') return rest ? `${rest}wait for Ready` : 'Wait for Ready';
  return rest ? `${rest}continues` : 'Continues straight away';
}

interface OverviewProps {
  entry: LibraryEntry; names: { A: string; B: string }; collections: Collection[]; sessions: SessionView[]; loadsFor: { A: Sex; B: Sex }; loadUnit: LoadUnit; onRemove: (id: string) => void; onExport: (workout: Workout) => void;
  /** Sessions running on other devices of the household (ENG-15); the ones of this workout are offered above the actions. */
  live: LiveOffers;
  /** Who trains on this device (UI-36): the lanes read by it, and it changes beside Start. */
  lineup: DeviceLineup;
  athletes: AthleteData;
  /** The movement catalogue, by which an athlete's level and one-rep max find their movement (LIB-11). */
  catalogue: Catalogue;
  /** Every session of this workout and one athlete, for the bests (UI-38). */
  onSessions: SessionsOf;
}

/** Targets only (no fallback hint), for table cells; loads are shown per level separately. */
const targetText = (value: Prescription) => value.reps || value.calories || value.distance || value.timeMs ? prescriptionText({ ...value, load: undefined }) : '';
/** The study view: everything the athletes will see, round by round, before anyone presses Start. */
export function Overview({ entry, names: settingsNames, collections, sessions, loadsFor: settingsLoads, loadUnit, onRemove, onExport, live, lineup, athletes, catalogue, onSessions }: OverviewProps) {
  const { workout, summary, source, editable } = entry;
  // The lanes as Start would name them now: by the device's lineup, and by the settings where nobody is picked.
  const who = sessionLineup(lineup.lineup, workout.participants);
  const { names, loadsFor } = laneLook(who, athletes.byId, { names: settingsNames, loadsFor: settingsLoads });
  const loadOf = useLoadOf({ who, athletes, catalogue, unit: loadUnit, pair: workout.participants === 2, loadsFor });
  // Editing, duplicating and removing are for accounts that may edit the library (UI-35). Starting and exporting are everyone's.
  const mayEdit = useAuth().can('library');
  /** Shipped with the app, edited or not: removing it only hides it. */
  const builtIn = source === 'bundled' || entry.bundled === true;
  const cell = (value: Prescription | undefined, role: 'A' | 'B') => value ? <>{value.name}{targetText(value) ? <small>{targetText(value)}</small> : null}{value.load ? <small><LoadLevels load={value.load} view={loadOf(role, value)} /></small> : null}</> : null;
  const { starting, start } = useStart();
  const [removing, setRemoving] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const plan = useMemo(() => compileWorkout(workout), [workout]);
  const sections = useMemo(() => outlineWorkout(plan), [plan]);
  // The facts at a glance: total is active plus rest, each written as on the library card.
  const rest = useMemo(() => restMs(plan), [plan]);
  const span = (ms: number) => spanLabel(plan.durationKind, ms);
  const pair = workout.participants === 2;
  const attribution = workout.attribution;
  const movementCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of plan.occurrences) if (item.phase === 'work') for (const lane of item.tasks ? item.tasks.flatMap(task => [task.assignments.A, task.assignments.B]) : [item.assignments?.A, item.assignments?.B]) if (lane) counts.set(lane.name, (counts.get(lane.name) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
  }, [plan]);

  // An abandoned session is history, not a tick (as on the cards): only finished ones, or ones that covered enough, count.
  const done = sessions.filter(isDone);
  return <div className={styles.overview}>
    {/* The workout's chips on one row, the title across the page, then the description beside a compact action box. */}
    <div className={styles.head}>
      <div className={shared.eyebrow}><a href="#/">YOUR LIBRARY</a> <span>/</span> {pair ? 'PARTNER SESSION' : 'SOLO SESSION'}{source === 'saved' && <><span>/</span>{DATA_MODE === 'server' ? 'SAVED FOR THE HOUSEHOLD' : 'SAVED ON THIS DEVICE'}</>}</div>
      {/* What holds for the whole workout; each block card names its own format. */}
      <div className={`${shared.metadata} ${styles.chips}`}><AthletesChip participants={workout.participants} />{collections.map(collection => <Chip key={collection.id} kind="collection">{collection.title}</Chip>)}<DifficultyChip difficulty={summary.difficulty} detailed />{done.length > 0 && <Chip kind="done" icon="check">{done.length === 1 ? 'Done once' : `Done ${done.length}×`} · {agoText(done[0].finishedAt)}</Chip>}</div>
      <h1>{workout.title}</h1>
      {live.sessions.filter(session => session.workoutId === workout.id).map(session => <section key={session.id} className={styles.live} role="status" aria-label="Session on another device">
        <strong>{sessionHeadline(session)} · updated {elapsedText(live.ageMs(session))}</strong>
        <button type="button" className={shared.primaryButton} disabled={continuing} onClick={() => { setContinuing(true); void live.onContinue(session.id).finally(() => setContinuing(false)); }}><Icon name="play" size={16} />Continue here</button>
      </section>)}
      <div className={styles.lead}>
        <div className={styles.leadText}>
          {workout.description && <p className={shared.description}>{workout.description}</p>}
          {attribution && <p className={styles.attribution}>{summary.author && <span>By {summary.author}</span>}{attribution.sourceUrl && <a href={attribution.sourceUrl} target="_blank" rel="noreferrer noopener">Source</a>}{attribution.licence && <span>{attribution.licence}</span>}{attribution.notes && <span>{attribution.notes}</span>}</p>}
        </div>
        <div className={styles.actions}>
          <a className={shared.primaryButton} href={playHref(workout.id)} onClick={event => start(event, workout.id, workout)} aria-busy={starting === workout.id || undefined}><Icon name={starting === workout.id ? 'loading' : 'play'} />Start workout</a>
          <LineupControl device={lineup} pair={workout.participants === 2} />
          {editable && mayEdit && <a className={shared.quietButton} href={editHref(workout.id)}><Icon name="edit" size={16} />Edit</a>}
          {editable && mayEdit && <a className={shared.quietButton} href={copyHref(workout.id)}><Icon name="copy" size={16} />Duplicate</a>}
          <button className={shared.quietButton} onClick={() => onExport(workout)}><Icon name="download" size={17} />Export</button>
          {mayEdit && <button className={shared.quietButton} onClick={() => setRemoving(true)}><Icon name="trash" size={17} />Remove</button>}
        </div>
      </div>
    </div>

    <dl className={styles.facts} aria-label="At a glance">
      <div><dt>Total time</dt><dd>{span(plan.durationMs)}</dd></div>
      <div><dt>Active time</dt><dd>{span(plan.durationMs - rest)}</dd></div>
      <div><dt>Rest time</dt><dd>{displayTime(rest)}</dd></div>
      <div><dt>Blocks</dt><dd>{sections.length}</dd></div>
      <div><dt>Movements</dt><dd>{summary.movements.length}</dd></div>
      <div><dt>Equipment</dt><dd>{summary.equipmentNeeded.length}</dd></div>
    </dl>

    <ol className={styles.sections} aria-label="Blocks">
      {sections.map((section, index) => <Fragment key={section.id}><li className={styles.section} data-tilt>
        <div className={styles.sectionHeading}>
          <div><span className={shared.eyebrow}>BLOCK {index + 1} OF {sections.length}</span><div className={styles.blockTitle}><h2>{section.title}</h2><Chip kind="format">{FORMAT_LABELS[section.format]}</Chip></div></div>
          <div className={styles.sectionFacts}><span>{section.durationKind === 'open' ? 'Open' : section.durationKind === 'capped' ? `Cap ${displayTime(section.capMs ?? section.durationMs)}` : displayTime(section.durationMs)}</span>{section.emom && <span>{section.emom.intervals} × {formatDuration(section.emom.intervalMs)}</span>}{section.youGoIGo?.rounds && <span>{section.youGoIGo.rounds} team rounds</span>}{section.youGoIGo?.turnMs && <span>{formatDuration(section.youGoIGo.turnMs)} per turn</span>}{index === sections.length - 1 && <span>{section.restAfterMs ? `Final block · then ${formatDuration(section.restAfterMs)} rest` : 'Final block'}</span>}</div>
        </div>
        {section.leadingRest.length > 0 && <p className={styles.restNote}>Starts with {restText(section.leadingRest)}.</p>}
        {section.rounds.map((round, roundIndex) => <div key={roundIndex} className={styles.round}>
          {(round.label || round.roundRestMs > 0 || round.block) && <div className={styles.roundHeading}><strong>{round.block ? section.format === 'amrap' ? 'One round · repeat until the cap' : 'One turn · then switch' : round.label || 'Once through'}</strong>{round.roundRestMs > 0 && <span>{formatDuration(round.roundRestMs)} rest between {section.format === 'strength' ? 'sets' : 'rounds'}</span>}</div>}
          <table className={styles.table}>
            <thead><tr><th scope="col">#</th><th scope="col">{pair ? names.A : 'Movement'}</th>{pair && <th scope="col">{names.B}</th>}<th scope="col">{round.block ? 'Clock' : 'Work'}</th><th scope="col">Then</th></tr></thead>
            <tbody>{round.rows.map((row, rowIndex) => <tr key={row.anchor + rowIndex}>
              <td>{String(rowIndex + 1).padStart(2, '0')}</td>
              <td>{cell(row.A, 'A')}</td>
              {pair && <td>{cell(row.B, 'B')}</td>}
              <td>{row.workMs !== undefined ? formatDuration(row.workMs) : round.block ? 'Your pace' : row.completion === 'both' ? 'Until both tap Done' : 'Until Done'}</td>
              <td>{row.restAfter.length ? restText(row.restAfter) : rowIndex === round.rows.length - 1 ? (round.block ? 'Next round' : round.roundRestMs && round.repetitions > 1 ? section.format === 'strength' ? 'Rest' : 'Round rest' : '—') : 'Next'}</td>
            </tr>)}</tbody>
          </table>
          {round.restAfter.length > 0 && <p className={styles.restNote}>Then {restText(round.restAfter)}.</p>}
        </div>)}
      </li>{index < sections.length - 1 && <li className={transition.tile} aria-label={`Between block ${index + 1} and ${index + 2}`}><span>Then</span><span>{transitionText(section)}</span></li>}</Fragment>)}
    </ol>

    <div className={styles.lists}>
      <section className={styles.movements} aria-label="Movements">
        <h2>Movements</h2>
        <ul>{movementCounts.map(([name, count]) => <li key={name}><span>{name}</span><small>×{count}</small></li>)}</ul>
      </section>
      <section className={styles.movements} aria-label="Equipment">
        <h2>Equipment</h2>
        {summary.equipmentNeeded.length > 0 ? <ul>{summary.equipmentNeeded.map(item => <li key={item}><span>{item}</span></li>)}</ul> : <p className={styles.restNote}>Bodyweight only. Nothing to set up.</p>}
      </section>
    </div>
    {/* Who the device's lineup names, lane A first: their bests of this workout, read as far back as the household keeps sessions. */}
    <WorkoutBestsSection workout={workout} athletes={[who?.A, who?.B].filter(athlete => athlete !== undefined)} listed={sessions} load={onSessions} />
    {sessions.length > 0 && <section className={styles.history} aria-label="Past sessions">
      <h2>Past sessions</h2>
      <ul>{sessions.slice(0, 10).map(session => <li key={session.id}><span>{new Date(session.finishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span><span>{[session.outcome === 'capped' ? 'Capped' : session.outcome === 'aborted' ? `Ended at ${Math.round(session.completion * 100)} %` : '', session.interrupted ? 'Interrupted' : '', `${displayTime(session.activeMs, 'floor')} active`].filter(Boolean).join(' · ')}</span><span>{sessionScore(session)}</span></li>)}</ul>
    </section>}

    <ConfirmDialog open={removing} title={`Remove “${summary.title}”?`} confirmLabel="Remove workout" cancelLabel="Keep it" onClose={() => setRemoving(false)} onConfirm={() => { setRemoving(false); onRemove(workout.id); window.location.hash = '#/'; }}>
      <p>{builtIn ? 'It leaves the library, edits included. Restore it any time under Settings → Collections.' : `It leaves the library ${DATA_MODE === 'server' ? 'on every device' : 'in this browser'}. Export it first if you want to keep a copy.`}</p>
    </ConfirmDialog>
  </div>;
}
