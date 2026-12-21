import { useEffect, useMemo, useState } from 'react';
import type { Catalogue } from '../../../packages/domain/src/catalogue';
import { QUICK_TIMER_ID } from '../../../packages/domain/src/library';
import { loadUnitLabel, maxAmount, toKg, type LoadUnit } from '../../../packages/domain/src/prescription';
import { LOAD_LEVELS, type LoadLevel, type Prescription, type Workout, type WorkoutNode } from '../../../packages/domain/src/schema';
import { displayTime } from '../../../packages/engine/src';
import { workoutBests } from '../../../packages/engine/src/bests';
import { sessionScore } from '../../../packages/engine/src/records';
import { currentMax, maxHistory, maxMovements, sameMovement } from '../../../packages/household/src/athlete-loads';
import { ATHLETE_NAME_MAX, type Athlete, type AthleteMax, type MovementRef } from '../../../packages/household/src/athletes';
import { LoadsChoice } from './Athletes';
import { BlockBestsRow, dayText, doneText, type SessionsOf } from './Bests';
import { ConfirmDialog } from './ConfirmDialog';
import { useAuth } from './data/auth';
import type { AthleteData } from './data/use-athletes';
import type { SessionView } from './data/use-library-data';
import { Icon } from './Icon';
import { newId } from './ids';
import { LEVEL_LABELS } from './LevelChip';
import type { LibraryEntry } from './Library';
import { MovementPicker } from './MovementPicker';
import { NumberInput } from './NumberInput';
import { ATHLETES_HREF, workoutHref } from './router';
import { agoText, isDone } from './session-log';
import { FormDialog } from './settings/FormDialog';
import { plural } from './settings/shared';
import { Sparkline } from './Sparkline';
import settings from './Settings.module.css';
import shared from './App.module.css';
import styles from './Athletes.module.css';

interface AthletePageProps {
  athlete: Athlete;
  athletes: AthleteData;
  entries: LibraryEntry[];
  catalogue: Catalogue;
  loadUnit: LoadUnit;
  /** The sessions this device has listed: what the page falls back on when the household cannot be reached, and what tells it to read again. */
  listed: readonly SessionView[];
  /** Every session of the athlete, from the household. */
  onSessions: SessionsOf;
  /** The athlete's logbook as a CSV file (DAT-17). */
  onCsv: (athlete: Pick<Athlete, 'id' | 'name'>) => Promise<void>;
}

const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
/** A max's day as written, read as a day and not as midnight somewhere else. */
const maxDay = (date: string) => dayText(`${date}T12:00:00`);
const weight = (kg: number, unit: LoadUnit) => `${maxAmount(kg, unit)} ${loadUnitLabel(unit)}`;
const trainedBy = (athleteId: string) => ({ athletes }: SessionView): boolean => athletes?.A?.id === athleteId || athletes?.B?.id === athleteId;

/** Every movement a workout prescribes as a share of a one-rep max, each once. */
function percentMovements(workout: Workout): Prescription[] {
  const found: Prescription[] = [];
  const percent = (load: Prescription['load']) => Boolean(load) && ('value' in load! ? load.unit === 'percent' : LOAD_LEVELS.some(level => load![level]?.unit === 'percent'));
  const walk = (node: WorkoutNode): void => {
    if (node.type === 'timed' || node.type === 'task') { for (const item of [node.assignments.A, node.assignments.B]) if (item && percent(item.load)) found.push(item); }
    else if (node.type === 'sequence') node.children.forEach(walk);
    else if (node.type === 'repeat') walk(node.body);
  };
  for (const section of workout.sections) walk(section.body);
  return found;
}

/**
 * An athlete's page (UI-37): everything that is kept for one person, in one place. Who they are and whose loads they
 * are shown, how much they trained, their bests workout by workout, their one-rep maxes, the load levels they chose,
 * and their last sessions with the logbook as CSV. Loads, levels and maxes are everybody's to set, since one tablet
 * trains two people. The name is an admin's to change, and the athlete's own account's.
 */
export function AthletePage({ athlete, athletes, entries, catalogue, loadUnit, listed, onSessions, onCsv }: AthletePageProps) {
  const auth = useAuth();
  const mayRename = auth.can('admin') || auth.account?.athleteId === athlete.id;
  const link = athletes.links[athlete.id];
  const [sessions, setSessions] = useState<SessionView[]>();
  const stamp = listed.map(session => `${session.id}:${session.revision ?? 1}:${session.pending ? 'p' : ''}:${session.athletes?.A?.id ?? ''}:${session.athletes?.B?.id ?? ''}`).join('|');
  useEffect(() => {
    let cancelled = false;
    void onSessions({ athleteId: athlete.id }).catch(() => listed.filter(trainedBy(athlete.id))).then(found => { if (!cancelled) setSessions(found); });
    return () => { cancelled = true; };
    // `listed` is read as it stands when its stamp changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [athlete.id, stamp, onSessions]);

  const [renaming, setRenaming] = useState<string>();
  const [adding, setAdding] = useState<{ movement: Prescription; fixed: boolean; amount: number | ''; date: string }>();
  const [removing, setRemoving] = useState<AthleteMax>();
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState('');

  // The workouts the athlete trained, the one trained last first, each with what it scored.
  const workouts = useMemo(() => {
    const groups = new Map<string, SessionView[]>();
    for (const session of sessions ?? []) groups.set(session.workoutId, [...(groups.get(session.workoutId) ?? []), session]);
    return [...groups.entries()].map(([workoutId, own]) => {
      const entry = workoutId === QUICK_TIMER_ID ? undefined : entries.find(item => item.workout.id === workoutId);
      const done = own.filter(isDone);
      // A workout that left the library, and the quick timer, have no block to compare: how often, and when.
      const bests = entry ? workoutBests(entry.workout, own) : { blocks: [], done: done.length, ...(done[0] ? { last: done.map(session => session.finishedAt).sort().at(-1)! } : {}) };
      return { workoutId, title: entry?.summary.title ?? own[0].title, inLibrary: Boolean(entry), bests };
    });
  }, [sessions, entries]);
  const activeMs = (sessions ?? []).reduce((sum, session) => sum + session.activeMs, 0);

  const withMax = useMemo(() => maxMovements(athlete, catalogue), [athlete, catalogue]);
  // Movements the library prescribes as a percentage, for which the athlete has no max yet: each is one tap from having one.
  const wanted = useMemo(() => {
    const found: MovementRef[] = [];
    for (const entry of entries) for (const item of percentMovements(entry.workout)) {
      if (currentMax(athlete, item, catalogue) || found.some(known => sameMovement(known, item, catalogue))) continue;
      const record = catalogue.resolve(item);
      found.push(record ? { movement: record.id, name: record.name } : { name: item.name });
    }
    return found.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  }, [entries, athlete, catalogue]);
  const levels = Object.entries(athlete.levels).map(([key, level]) => ({ key, level, name: catalogue.resolve(level)?.name ?? level.name })).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  const openAdd = (movement?: MovementRef) => setAdding({ movement: { ...(movement?.movement ? { movement: movement.movement } : {}), name: movement?.name ?? '' }, fixed: Boolean(movement), amount: '', date: today() });
  const addMax = () => {
    if (!adding || adding.amount === '' || !adding.movement.name.trim()) return;
    const record = catalogue.resolve(adding.movement);
    void athletes.apply({ type: 'addMax', id: athlete.id, max: { id: newId(), ...(record ? { movement: record.id } : {}), name: (record?.name ?? adding.movement.name).trim(), kg: toKg(adding.amount, loadUnit), date: adding.date } });
    setAdding(undefined);
  };
  const csv = async () => { setCsvBusy(true); setCsvError(''); try { await onCsv(athlete); } catch (error) { setCsvError(`The logbook could not be written. ${error instanceof Error ? error.message : String(error)}`); } finally { setCsvBusy(false); } };
  /** Who the athlete trained with: the other lane of a pair's session. Their own name is the page's. */
  const partner = ({ athletes: lanes }: SessionView) => { const other = lanes?.A?.id === athlete.id ? lanes.B : lanes?.A; return other ? `with ${other.name}` : ''; };
  const newName = renaming?.trim() ?? '';

  return <div className={styles.page}>
    <div className={shared.workoutHeading}><div><div className={shared.eyebrow}><a href="#/">YOUR LIBRARY</a> <span>/</span> <a href={ATHLETES_HREF}>ATHLETES</a></div><h1>{athlete.name}</h1></div></div>
    <div className={settings.content}>
      <section className={settings.card} aria-labelledby="profile-title">
        <div className={settings.cardHeading}><h2 id="profile-title">Profile</h2>{athlete.archivedAt && <span className={settings.hint}>Removed {dayText(athlete.archivedAt)}</span>}</div>
        <div className={styles.profile}>
          <div className={settings.field}><span>Name</span><div className={styles.nameRow}><strong>{athlete.name}</strong>{mayRename && <button type="button" className={shared.quietButton} onClick={() => setRenaming(athlete.name)}><Icon name="edit" size={14} />Rename</button>}</div></div>
          <div className={settings.field}><span>Loads shown for</span><LoadsChoice athlete={athlete} onChange={loads => void athletes.apply({ type: 'loads', id: athlete.id, loads })} /></div>
        </div>
        {link && <p className={settings.hint}>{link.accountId === auth.account?.id ? 'Your account trains as this athlete: a device you sign in on starts with them on lane A.' : `${link.name} signs in and trains as this athlete.`}</p>}
        {athlete.archivedAt && auth.can('admin') && <div className={settings.rowActions}><button type="button" className={shared.quietButton} onClick={() => void athletes.apply({ type: 'restore', id: athlete.id })}><Icon name="undo" size={15} />Restore</button></div>}
        <dl className={settings.facts} aria-label="Totals">
          <div><dt>Sessions</dt><dd>{sessions ? sessions.length : '—'}</dd></div>
          <div><dt>Active time</dt><dd>{sessions ? displayTime(activeMs, 'floor') : '—'}</dd></div>
          <div><dt>Last trained</dt><dd>{sessions ? sessions[0] ? agoText(sessions[0].finishedAt) : 'Not yet' : '—'}</dd></div>
        </dl>
      </section>

      <section className={settings.card} aria-labelledby="bests-title">
        <div className={settings.cardHeading}><h2 id="bests-title">Bests</h2><span className={settings.hint}>{sessions ? plural(workouts.length, 'workout') : ''}</span></div>
        {sessions && workouts.length === 0 && <p className={settings.hint}>No session names {athlete.name} yet. Put them on a lane beside Start, or assign a logged session in the logbook.</p>}
        <ul className={styles.workouts} aria-label="Workouts done">{workouts.map(({ workoutId, title, inLibrary, bests }) => <li key={workoutId}>
          <div className={styles.workoutHead}><strong>{inLibrary ? <a href={workoutHref(workoutId)}>{title}</a> : title}</strong><span>{doneText(bests)}</span></div>
          {bests.blocks.map(block => <BlockBestsRow key={block.sectionId} block={block} />)}
        </li>)}</ul>
      </section>

      <section className={settings.card} aria-labelledby="maxes-title">
        <div className={settings.cardHeading}><h2 id="maxes-title">One-rep maxes</h2><button type="button" className={shared.quietButton} onClick={() => openAdd()}><Icon name="plus" size={15} />Add max</button></div>
        <p className={settings.hint}>The max of a movement is the one dated last, and the earlier ones stay. Where a workout asks for a percentage, {athlete.name} sees the weight it comes to.</p>
        {withMax.length > 0 && <ul className={styles.maxes} aria-label="One-rep maxes">{withMax.map(movement => {
          const history = maxHistory(athlete, movement, catalogue);
          const current = history.at(-1)!;
          return <li key={movement.movement ?? movement.name}>
            <div className={styles.maxHead}>
              <strong>{movement.name}</strong>
              <span className={styles.maxNow}><b data-testid="max">{weight(current.kg, loadUnit)}</b><small>{maxDay(current.date)}</small></span>
              <Sparkline points={history.map(max => ({ label: `${weight(max.kg, loadUnit)} on ${maxDay(max.date)}`, value: max.kg }))} label={`One-rep max of ${movement.name}`} width={110} height={30} />
              <button type="button" className={shared.quietButton} aria-label={`Add a max for ${movement.name}`} onClick={() => openAdd(movement)}><Icon name="plus" size={14} />New</button>
            </div>
            <details className={styles.history}><summary>{history.length === 1 ? '1 entry' : `${history.length} entries`}</summary>
              <ul>{[...history].reverse().map(max => <li key={max.id}><span>{weight(max.kg, loadUnit)}</span><small>{maxDay(max.date)}</small><button type="button" className={shared.quietButton} aria-label={`Remove the max of ${maxDay(max.date)}`} onClick={() => setRemoving(max)}><Icon name="trash" size={13} /></button></li>)}</ul>
            </details>
          </li>;
        })}</ul>}
        {wanted.length > 0 && <div className={styles.wanted} role="group" aria-label="Movements without a max"><span className={settings.hint}>Asked for as a percentage in the library, and no max yet:</span><div className={settings.chipRow}>{wanted.map(movement => <button key={movement.movement ?? movement.name} type="button" className={shared.quietButton} onClick={() => openAdd(movement)}><Icon name="plus" size={13} />{movement.name}</button>)}</div></div>}
      </section>

      <section className={settings.card} aria-labelledby="levels-title">
        <h2 id="levels-title">Load levels</h2>
        <p className={settings.hint}>The level {athlete.name} picked for a movement shows alone wherever that movement is written with levels. A level is picked on the load itself, in the training view or on a workout’s page.</p>
        {levels.length === 0 ? <p className={settings.hint}>No level picked yet.</p> : <ul className={styles.levels} aria-label="Load levels">{levels.map(({ key, level, name }) => <li key={key}>
          <strong>{name}</strong>
          <div className={shared.segmented} role="radiogroup" aria-label={`Level for ${name}`}>{LOAD_LEVELS.map((item: LoadLevel) => <label key={item} data-checked={level.level === item}><input type="radio" name={`level-${key}`} value={item} checked={level.level === item} onChange={() => void athletes.apply({ type: 'setLevel', id: athlete.id, key, ...(level.movement ? { movement: level.movement } : {}), name: level.name, level: item })} />{LEVEL_LABELS[item]}</label>)}</div>
          <button type="button" className={shared.quietButton} aria-label={`Clear the level for ${name}`} onClick={() => void athletes.apply({ type: 'clearLevel', id: athlete.id, key })}><Icon name="close" size={14} />Clear</button>
        </li>)}</ul>}
      </section>

      <section className={settings.card} aria-labelledby="recent-title">
        <div className={settings.cardHeading}><h2 id="recent-title">Recent sessions</h2><button type="button" className={shared.quietButton} disabled={csvBusy || !sessions?.length} onClick={() => void csv()}><Icon name="download" size={15} />{csvBusy ? 'Preparing…' : 'Logbook as CSV'}</button></div>
        {csvError && <p className={shared.notice} role="alert">{csvError}</p>}
        {sessions && sessions.length === 0 ? <p className={settings.hint}>Nothing yet.</p> : <ul className={styles.sessions} aria-label="Recent sessions">{(sessions ?? []).slice(0, 10).map(session => <li key={session.id}>
          <span>{dayText(session.finishedAt)}</span><strong>{session.title}</strong><span>{partner(session)}</span><span>{[displayTime(session.activeMs, 'floor'), sessionScore(session)].filter(Boolean).join(' · ')}</span>
        </li>)}</ul>}
      </section>
    </div>

    <FormDialog open={renaming !== undefined} title={`Rename ${athlete.name}`} submitLabel="Save name" disabled={!newName} onSubmit={() => { void athletes.apply({ type: 'rename', id: athlete.id, name: newName }); setRenaming(undefined); }} onClose={() => setRenaming(undefined)}>
      {renaming !== undefined && <div className={styles.form}><label className={settings.field}>Name<input value={renaming} maxLength={ATHLETE_NAME_MAX} autoComplete="off" onChange={event => setRenaming(event.target.value)} /></label></div>}
    </FormDialog>
    <FormDialog open={Boolean(adding)} title={adding?.fixed ? `One-rep max of ${adding.movement.name}` : 'Add a one-rep max'} submitLabel="Add max" disabled={!adding || adding.amount === '' || !adding.movement.name.trim() || !adding.date} onSubmit={addMax} onClose={() => setAdding(undefined)}>
      {adding && <div className={styles.form}>
        {!adding.fixed && <div className={`${settings.field} ${styles.movementField}`}><span>Movement</span><MovementPicker value={adding.movement} label="Movement" catalogue={catalogue} onChange={change => setAdding(current => current && { ...current, movement: change(current.movement) })} /></div>}
        <div className={styles.maxFields}>
          <label className={settings.field}>Weight ({loadUnitLabel(loadUnit)})<NumberInput aria-label={`Weight in ${loadUnitLabel(loadUnit)}`} value={adding.amount} decimal allowEmpty min={.5} max={loadUnit === 'lb' ? 2200 : 1000} step={loadUnit === 'lb' ? 5 : 2.5} onChange={amount => setAdding(current => current && { ...current, amount })} /></label>
          <label className={settings.field}>Lifted on<input type="date" value={adding.date} max={today()} onChange={event => setAdding(current => current && { ...current, date: event.target.value })} /></label>
        </div>
      </div>}
    </FormDialog>
    <ConfirmDialog open={Boolean(removing)} title="Remove this max?" confirmLabel="Remove" cancelLabel="Keep" onConfirm={() => { if (removing) void athletes.apply({ type: 'removeMax', id: athlete.id, maxId: removing.id }); setRemoving(undefined); }} onClose={() => setRemoving(undefined)}>
      <p>{removing ? `${weight(removing.kg, loadUnit)} for ${catalogue.resolve(removing)?.name ?? removing.name}, ${maxDay(removing.date)}.` : ''} The max dated last before it counts again.</p>
    </ConfirmDialog>
  </div>;
}
