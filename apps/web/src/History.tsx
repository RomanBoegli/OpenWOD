import { useAuth } from './data/auth';
import { useEffect, useState } from 'react';
import { displayTime } from '../../../packages/engine/src';
import type { SectionResult } from '../../../packages/engine/src';
import type { SessionAthletes, SessionRecord } from '../../../packages/engine/src/records';
import { UNASSIGNED, type SessionAssignment, type SessionListItem, type SessionQuery } from '../../../packages/household/src/types';
import { FormDialog } from './settings/FormDialog';
import type { Catalogue } from '../../../packages/domain/src/catalogue';
import type { WorkoutAudio } from './audio';
import { Chip } from './Chip';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { NumberInput } from './NumberInput';
import { TimeInput } from './TimeInput';
import type { LibraryEntry } from './Library';
import { Player } from './Player';
import { sessionScore } from './session-log';
import type { Preferences } from './preferences';
import { LOGBOOK_HREF, playHref, snapshotPlayHref, workoutHref } from './router';
import { QUICK_TIMER_ID } from '../../../packages/domain/src/library';
import { startReady, useStart } from './start';
import type { SessionView } from './data/use-library-data';
import type { LiveOffers } from './data/use-live-sessions';
import type { DataMode } from './data/mode';
import type { AthleteData } from './data/use-athletes';
import type { DeviceLineup } from './lineup';
import styles from './History.module.css';
import settings from './Settings.module.css';
import shared from './App.module.css';

export interface LogbookProps {
  mode: DataMode;
  sessions: SessionView[];
  entries: LibraryEntry[];
  /** The household's athletes: a row names who trained, and the list can be narrowed to one of them (DAT-16). */
  athletes: AthleteData;
  onCorrect: (id: string, results: SectionResult[], note: string | undefined, revision: number) => Promise<string | undefined>;
  onDelete: (id: string) => Promise<boolean>;
  /** Reads the next page; false when it was the last. */
  onLoadMore: () => Promise<boolean>;
  fetchSession: (id: string) => Promise<(SessionRecord & { receivedAt: string }) | undefined>;
  /** A page of one athlete's sessions, or of the unassigned ones, from the household. */
  onQuery: (query: SessionQuery) => Promise<SessionListItem[]>;
  /** Says who trained in sessions already logged; resolves with what went wrong, if anything did. */
  onAssign: (ids: string[], assignment: SessionAssignment) => Promise<string | undefined>;
}

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const thisYear = new Date().getFullYear();
/** "Oct 27, 15:59", with the year only when it is not this one. */
const shortWhen = (iso: string) => { const date = new Date(iso); return date.toLocaleString([], { month: 'short', day: 'numeric', ...(date.getFullYear() === thisYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' }); };

/** The page size of the session list (use-library-data SESSION_PAGE): a full first page means there may be more. */
const PAGE = 50;
/** Who trained, as a row says it: "Anna · Ben", or nothing for a session nobody is assigned to. */
export const trainedText = (athletes: SessionAthletes | undefined): string => [athletes?.A?.name, athletes?.B?.name].filter(Boolean).join(' · ');
const trainedBy = (filter: string) => ({ athletes }: Pick<SessionView, 'athletes'>): boolean => filter === UNASSIGNED ? !athletes?.A && !athletes?.B : athletes?.A?.id === filter || athletes?.B?.id === filter;

/**
 * The logbook under Settings (UI-22): every session played, newest first, with who trained, outcome, flags, scores,
 * Repeat, score corrections (DAT-05) and Delete (DAT-14). It narrows to one athlete or to the sessions nobody is
 * assigned to, and an account that may fix the logbook says who trained in a session afterwards (DAT-16).
 */
export function Logbook({ mode, sessions, entries, athletes, onCorrect, onDelete, onLoadMore, fetchSession, onQuery, onAssign }: LogbookProps) {
  const { starting, start } = useStart();
  // Correcting a score, deleting a session and saying who trained are for accounts that may fix the logbook (UI-35). Repeating is everyone's.
  const mayFix = useAuth().can('logbook');
  const [correcting, setCorrecting] = useState<SessionView>();
  const [deleting, setDeleting] = useState<SessionView>();
  const [assigning, setAssigning] = useState<{ sessions: SessionView[]; all: boolean }>();
  const [loadingMore, setLoadingMore] = useState(false);
  // Once a full page was listed more may exist, even after a delete shortens the list, until a page comes back short.
  const [paged, setPaged] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  useEffect(() => { if (sessions.length >= PAGE) setPaged(true); }, [sessions.length]);
  const entryOf = (id: string) => entries.find(entry => entry.workout.id === id);

  // One athlete's sessions, or the unassigned ones: read from the household, which knows them all, and from what this
  // device has listed when the household cannot be reached. `round` counts the changes made here, each of which reads again.
  const [filter, setFilter] = useState('');
  const [round, setRound] = useState(0);
  const [found, setFound] = useState<{ filter: string; rows: SessionListItem[]; more: boolean }>();
  useEffect(() => {
    if (!filter) { setFound(undefined); return; }
    let cancelled = false;
    void onQuery({ athleteId: filter, limit: PAGE }).then(rows => { if (!cancelled) setFound({ filter, rows, more: rows.length >= PAGE }); }, () => { if (!cancelled) setFound(undefined); });
    return () => { cancelled = true; };
  }, [filter, round, onQuery]);
  const narrowed = filter && found?.filter === filter ? found : undefined;
  // What still waits on this device for its upload is no row of the household yet, and is listed on top.
  const listed: SessionView[] = !filter ? sessions : narrowed ? [...sessions.filter(item => item.pending && trainedBy(filter)(item) && !narrowed.rows.some(row => row.id === item.id)), ...narrowed.rows] : sessions.filter(trainedBy(filter));
  const more = filter ? Boolean(narrowed?.more) : paged && !exhausted;
  const loadMore = () => {
    setLoadingMore(true);
    const last = narrowed?.rows.at(-1);
    const next = narrowed && last
      ? onQuery({ athleteId: filter, limit: PAGE, before: last.finishedAt, beforeId: last.id }).then(rows => setFound(current => current && current.filter === filter ? { filter, rows: [...current.rows, ...rows.filter(row => !current.rows.some(known => known.id === row.id))], more: rows.length >= PAGE } : current), () => undefined)
      : onLoadMore().then(further => { if (!further) setExhausted(true); });
    void next.finally(() => setLoadingMore(false));
  };
  const everyone = athletes.all;
  const filterName = filter === UNASSIGNED ? 'nobody' : athletes.byId(filter)?.name ?? '';
  const assignable = listed.filter(session => !session.pending);

  return <section className={settings.card} aria-labelledby="logbook-title">
    <div className={settings.cardHeading}><h2 id="logbook-title">Logbook</h2><span className={settings.hint}>{listed.length === 1 ? '1 session' : `${listed.length}${more ? '+' : ''} sessions`}</span></div>
    <p className={settings.hint}>{mode === 'static' ? 'Every session played in this browser, newest first.' : 'Every session the household played, newest first.'} Repeat one, correct a score (the earlier value stays on record), or delete a session for good.</p>
    {everyone.length > 0 && <div className={styles.filter}>
      <label className={settings.field}>Trained by<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">Everybody</option>
        {everyone.map(athlete => <option key={athlete.id} value={athlete.id}>{athlete.name}{athlete.archivedAt ? ' (removed)' : ''}</option>)}
        <option value={UNASSIGNED}>Nobody assigned</option>
      </select></label>
      {mayFix && filter === UNASSIGNED && assignable.length > 0 && athletes.active.length > 0 && <button type="button" className={shared.quietButton} onClick={() => setAssigning({ sessions: assignable, all: true })}><Icon name="users" size={16} />Assign {assignable.length === 1 ? 'this session' : `these ${assignable.length} sessions`}</button>}
    </div>}
    {listed.length === 0 ? <div className={styles.empty}>{filter ? <><h3>No session</h3><p>{filter === UNASSIGNED ? 'Every session names who trained.' : `${filterName} has no session in the logbook yet.`}</p></> : <><h3>Nothing yet</h3><p>Finish a workout and it shows up here.</p></>}</div> : <ul className={styles.list} aria-label="Sessions">
      {listed.map(session => {
        const entry = entryOf(session.workoutId);
        const outcome = session.outcome === 'capped' ? 'Capped' : session.outcome === 'aborted' ? `Ended early · ${Math.round(session.completion * 100)} %` : undefined;
        const score = sessionScore(session);
        const who = trainedText(session.athletes);
        return <li key={session.id} className={styles.row} data-pending={session.pending || undefined}>
          <div className={styles.main}>
            <div className={styles.titleLine}>
              <span className={styles.title}>{entry ? <a href={workoutHref(session.workoutId)}>{session.title}</a> : session.title}</span>
              {outcome && <Chip kind="neutral">{outcome}</Chip>}
              {session.interrupted && <Chip kind="neutral" title="Recovered from a checkpoint after a reload or a closed tab">Interrupted</Chip>}
              {session.modified && <Chip kind="neutral" title="Steps were skipped or repeated during the session">Modified</Chip>}
              {(session.revision ?? 1) > 1 && <Chip kind="neutral" title="The score was corrected; the earlier value is kept">Corrected</Chip>}
              {session.pending && <Chip kind="neutral" title="Waiting for the household server">Not yet uploaded</Chip>}
            </div>
            <p className={styles.meta}>{who && <><span data-testid="trained">{who}</span> · </>}<time dateTime={session.finishedAt}>{shortWhen(session.finishedAt)}</time> · {displayTime(session.activeMs, 'floor')}{score ? ` · ${score}` : ''}</p>
          </div>
          <div className={styles.actions}>
            <a className={shared.iconButton} href={entry ? playHref(session.workoutId) : snapshotPlayHref(session.id)} onClick={event => start(event, session.workoutId, entry?.workout, session.id)} aria-busy={starting === session.id || undefined} aria-label="Repeat" title={entry ? 'Repeat' : session.workoutId === QUICK_TIMER_ID ? 'Repeat this timer' : 'Repeat the copy saved with the session: the workout is no longer in the library'}><Icon name={starting === session.id ? 'loading' : 'play'} size={16} /></a>
            {mayFix && !session.pending && everyone.length > 0 && <button type="button" className={shared.iconButton} aria-label="Assign athletes" title="Say who trained" onClick={() => setAssigning({ sessions: [session], all: false })}><Icon name="users" size={16} /></button>}
            {mayFix && !session.pending && session.results.length > 0 && <button type="button" className={shared.iconButton} aria-label="Correct score" title="Correct score" onClick={() => setCorrecting(session)}><Icon name="edit" size={16} /></button>}
            {mayFix && <button type="button" className={shared.iconButton} aria-label="Delete" title="Delete" onClick={() => setDeleting(session)}><Icon name="trash" size={16} /></button>}
          </div>
        </li>;
      })}
    </ul>}
    {more && <div><button type="button" className={shared.quietButton} disabled={loadingMore} onClick={loadMore}>Load earlier sessions</button></div>}
    {correcting && <CorrectionDialog session={correcting} sectionTitle={sectionId => entryOf(correcting.workoutId)?.workout.sections.find(section => section.id === sectionId)?.title ?? sectionId} fetchSession={fetchSession} onClose={() => setCorrecting(undefined)} onSave={async (results, note) => { const failure = await onCorrect(correcting.id, results, note, correcting.revision ?? 1); if (!failure) { setCorrecting(undefined); setRound(value => value + 1); } return failure; }} />}
    {assigning && <AssignDialog sessions={assigning.sessions} all={assigning.all} athletes={athletes} pair={assigning.all || assigning.sessions.some(session => session.athletes?.B || (session.workoutId !== QUICK_TIMER_ID && entryOf(session.workoutId)?.workout.participants !== 1))} onClose={() => setAssigning(undefined)} onSave={async assignment => { const failure = await onAssign(assigning.sessions.map(session => session.id), assignment); if (!failure) { setAssigning(undefined); setRound(value => value + 1); } return failure; }} />}
    <ConfirmDialog open={Boolean(deleting)} title="Delete this session?" confirmLabel="Delete" cancelLabel="Keep it" onClose={() => setDeleting(undefined)} onConfirm={() => { if (deleting) void onDelete(deleting.id).then(() => setRound(value => value + 1)); setDeleting(undefined); }}>
      <p>{deleting ? `${deleting.title}, ${when(deleting.finishedAt)}.` : ''} The session and its score corrections are deleted for good{mode === 'static' ? ' from this browser' : ' on every device'}. This cannot be undone, and restoring an older backup does not bring it back.</p>
    </ConfirmDialog>
  </section>;
}

/**
 * Who trained in sessions already logged (DAT-16): one session, or every unassigned one listed. A lane takes an athlete
 * or nobody, and an athlete picked for both lanes stays on the one picked last. The household keeps lane A alone for a
 * solo session, so the second lane shows only where a session may be a pair's.
 */
function AssignDialog({ sessions, all, athletes, pair, onClose, onSave }: { sessions: SessionView[]; all: boolean; athletes: AthleteData; pair: boolean; onClose: () => void; onSave: (assignment: SessionAssignment) => Promise<string | undefined> }) {
  const first = sessions[0];
  const [lanes, setLanes] = useState<{ A: string; B: string }>(() => all ? { A: '', B: '' } : { A: first?.athletes?.A?.id ?? '', B: first?.athletes?.B?.id ?? '' });
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState(false);
  const pick = (role: 'A' | 'B', id: string) => setLanes(current => { const other = role === 'A' ? 'B' : 'A'; return { ...current, [role]: id, ...(id && current[other] === id ? { [other]: '' } : {}) } as { A: string; B: string }; });
  // An athlete removed since stays a choice where a session names them, so the form shows what is stored.
  const choices = (role: 'A' | 'B') => { const held = athletes.byId(lanes[role]); return [...athletes.active, ...(held && held.archivedAt ? [held] : [])]; };
  const save = async () => { setSaving(true); try { setFailure(await onSave({ A: lanes.A || null, B: pair ? lanes.B || null : null })); } finally { setSaving(false); } };
  return <FormDialog open title={all ? `Who trained in ${sessions.length === 1 ? 'this session' : `these ${sessions.length} sessions`}?` : `Who trained in “${first?.title ?? ''}”?`} submitLabel={all && sessions.length > 1 ? `Assign ${sessions.length} sessions` : 'Assign'} disabled={saving} onSubmit={() => void save()} onClose={onClose}>
    <div className={styles.form}>
      {(['A', 'B'] as const).filter(role => role === 'A' || pair).map(role => <label key={role}>{pair ? `Lane ${role}` : 'Athlete'}<select value={lanes[role]} onChange={event => pick(role, event.target.value)}>
        <option value="">Nobody</option>
        {choices(role).map(athlete => <option key={athlete.id} value={athlete.id}>{athlete.name}{athlete.archivedAt ? ' (removed)' : ''}</option>)}
      </select></label>)}
      {pair && all && <p className={styles.prior}>A solo session takes lane A only.</p>}
      {failure && <p className={styles.prior} role="alert">{failure}</p>}
    </div>
  </FormDialog>;
}

function CorrectionDialog({ session, sectionTitle, fetchSession, onClose, onSave }: { session: SessionView; sectionTitle: (sectionId: string) => string; fetchSession: LogbookProps['fetchSession']; onClose: () => void; onSave: (results: SectionResult[], note?: string) => Promise<string | undefined> }) {
  const [failure, setFailure] = useState<string>();
  const [results, setResults] = useState<SectionResult[]>(() => structuredClone(session.results));
  const [times, setTimes] = useState<number[]>(() => session.results.map(result => result.sectionMs));
  const [note, setNote] = useState('');
  const [history, setHistory] = useState<SessionRecord['corrections']>();
  useEffect(() => { if ((session.revision ?? 1) > 1) void fetchSession(session.id).then(full => setHistory(full?.corrections)); }, [session, fetchSession]);
  const update = (index: number, patch: Partial<SectionResult>) => setResults(current => current.map((result, at) => at === index ? { ...result, ...patch } : result));
  return <ConfirmDialog open title={`Correct the score of “${session.title}”`} confirmLabel="Save correction" cancelLabel="Keep as is" onClose={onClose} onConfirm={async () => { const fixed = results.map((result, index) => result.format === 'forTime' || result.format === 'strength' ? { ...result, sectionMs: times[index] } : result); setFailure(await onSave(fixed, note.trim() || undefined)); }}>
    <div className={styles.form}>
      {results.map((result, index) => <fieldset key={result.sectionId} className={styles.section}>
        <legend>{sectionTitle(result.sectionId)}</legend>
        {result.counter && <div className={styles.pair}>
          <label>Rounds<NumberInput value={result.counter.rounds} onChange={rounds => { if (rounds !== '') update(index, { counter: { rounds, reps: result.counter!.reps } }); }} /></label>
          <label>Reps<NumberInput value={result.counter.reps} onChange={reps => { if (reps !== '') update(index, { counter: { rounds: result.counter!.rounds, reps } }); }} /></label>
        </div>}
        {(result.format === 'forTime' || result.format === 'strength') && <label>Time (mm:ss)<TimeInput value={times[index]} stepMs={1000} onChange={ms => setTimes(current => current.map((time, at) => at === index ? ms : time))} /></label>}
        {result.teamRounds !== undefined && <div className={styles.pair}>
          <label>Team rounds<NumberInput value={result.teamRounds} onChange={teamRounds => { if (teamRounds !== '') update(index, { teamRounds }); }} /></label>
          <label>Turns<NumberInput value={result.turns ?? 0} onChange={turns => { if (turns !== '') update(index, { turns }); }} /></label>
        </div>}
      </fieldset>)}
      <label>Note<input value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
      <p className={styles.prior}>Current: {sessionScore({ activeMs: -1, results: session.results }) || 'no score'}</p>
      {failure && <p className={styles.prior} role="alert">{failure}</p>}
      {history?.map((item, index) => <p key={index} className={styles.prior}>Before {when(item.correctedAt)}: {sessionScore({ activeMs: -1, results: item.previousResults }) || 'no score'}{item.note ? ` (${item.note})` : ''}</p>)}
    </div>
  </ConfirmDialog>;
}

interface SnapshotPlayerProps {
  sessionId: string;
  fetchSession: LogbookProps['fetchSession'];
  audio: WorkoutAudio;
  preferences: Preferences;
  catalogue: Catalogue;
  onPreferencesChange: (update: (value: Preferences) => Preferences) => void;
  onPerformingChange: (performing: boolean) => void;
  onSessionEnd: (record: SessionRecord) => void;
  onSessionClear?: (sessionId: string) => void;
  onShortcuts: () => void;
  /** Sessions on other devices (ENG-15), for the player's take-over and offer. */
  live?: LiveOffers;
  /** Who trains on this device, and the household's athletes (UI-36), handed on to the player. */
  lineup: DeviceLineup;
  athletes: AthleteData;
}

/** Plays the workout exactly as it was saved with a past session, for workouts that have since left the library (DAT-05/09). */
export function SnapshotPlayer({ sessionId, fetchSession, ...player }: SnapshotPlayerProps) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'missing' } | { status: 'ready'; record: SessionRecord }>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    void fetchSession(sessionId).then(async record => {
      // Repeat was pressed on a copy that is only known now: its names load before the player opens and starts (start.ts).
      if (record?.workout) await startReady(record.workout);
      if (!cancelled) setState(record?.workout ? { status: 'ready', record } : { status: 'missing' });
    });
    return () => { cancelled = true; };
  }, [sessionId, fetchSession]);
  if (state.status === 'loading') return <p className={shared.notice} role="status">Loading the saved workout…</p>;
  if (state.status === 'missing') return <p className={shared.notice} role="status">That session has no saved workout to repeat. <a href={LOGBOOK_HREF}>Back to the logbook</a>.</p>;
  return <Player key={sessionId} workout={state.record.workout!} {...player} />;
}
