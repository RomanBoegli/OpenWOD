import { useAuth } from './data/auth';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { type Workout } from '../../../packages/domain/src';
import { MAX_PACK_BYTES, parseSharedFile, type PackCollection, type SharedFile } from '../../../packages/domain/src/pack';
import type { PackDecision } from './data/remote';
import { ImportPreview } from './ImportPreview';
import { authorOptions, equipmentName, equipmentOptions, matchesFilter, searchFields, sortSummaries, summariseWorkout, type DurationBucket, type LibraryFilter, type LibrarySort, type SummaryOptions, type WorkoutSummary } from '../../../packages/domain/src/library';
import { DIFFICULTY_LABELS, type DifficultyLevel } from '../../../packages/domain/src/difficulty';
import { FORMAT_LABELS, SECTION_FORMATS, type SectionFormat } from '../../../packages/domain/src/schema';
import type { Preferences } from './preferences';
import { collectionOf, type Collection } from './master-data';
import { lastDone } from './session-log';
import type { Connection, LegacyData, SessionView } from './data/use-library-data';
import type { DataMode } from './data/mode';
import type { OutboxItem } from './data/outbox';
import { elapsedText, lastSaved, type Recovery } from './data/checkpoints';
import { sessionHeadline } from './data/live-sessions';
import { probeSessionLock } from './data/session-lock';
import type { LiveOffers } from './data/use-live-sessions';
import { DifficultyChip, DifficultyFilterChip } from './DifficultyChip';
import { AthletesChip, Chip } from './Chip';
import { displayTime } from '../../../packages/engine/src';
import { rankBySearch } from '../../../packages/domain/src/search';
import { copyHref, draftHref, editHref, NEW_HREF, playHref, REMOTE_HREF, settingsHref, TIMER_HREF, workoutHref } from './router';
import { useStart } from './start';
import type { DeviceLineup } from './lineup';
import { LineupControl } from './LineupControl';
import { workoutToBuilder } from '../../../packages/domain/src/builder';
import { copySource, freeWorkoutId, NEW_DRAFT_ID, type StoredDraft } from './library-store';
import { Icon } from './Icon';
import { Travolta } from './Travolta';
import { ConfirmDialog } from './ConfirmDialog';
import { AuthoringGuideDialog } from './AuthoringGuideDialog';
import { equipmentRepertoire } from './equipment';
import { extractWorkoutYaml } from '../../../packages/domain/src/authoring-guide';
import type { Catalogue } from '../../../packages/domain/src/catalogue';
import styles from './Library.module.css';
import shared from './App.module.css';

export interface LibraryEntry { workout: Workout; summary: WorkoutSummary; source: 'bundled' | 'saved'; editable: boolean; /** Saved on this device, not yet on the household server. */ pending?: boolean; /** A saved edit of a bundled workout, under the same id. */ bundled?: boolean; origin?: 'local' | 'imported'; /** When a saved workout joined the library; bundled ones carry no date. */ addedAt?: string }

export function toEntry(workout: Workout, source: LibraryEntry['source'], options: SummaryOptions = {}): LibraryEntry {
  return { workout, summary: summariseWorkout(workout, options), source, editable: workoutToBuilder(workout) !== null };
}

interface LibraryProps {
  /** The static shape has no server: no reachability or legacy banners, and its own conflict wording. */
  mode: DataMode;
  entries: LibraryEntry[];
  collections: Collection[];
  sessions: SessionView[];
  /** Applies the decisions of the import preview (SHR-04) and, for a single workout, navigates to it: into the editor for a workout file or a pasted answer. */
  onImportPack: (workouts: Workout[], collections: PackCollection[], decisions: Record<string, PackDecision>, openEditor: boolean) => Promise<void>;
  /** A single editable file can open in the editor as an unsaved draft instead. */
  onImportDraft: (workout: Workout, fileName: string) => void;
  onExportLibrary: () => void;
  notice: string;
  onClearNotice: () => void;
  connection: Connection;
  legacy?: LegacyData;
  migrating: boolean;
  onMigrate: () => Promise<unknown>;
  conflicts: OutboxItem[];
  rejected: OutboxItem[];
  onResolveConflict: (item: OutboxItem, decision: 'copy' | 'discard', freeId?: string) => Promise<void>;
  onDismissRejected: (item: OutboxItem) => Promise<void>;
  recoveries: Recovery[];
  onDiscardRecovery: (sessionId: string) => Promise<void>;
  /** Sessions running on other devices of the household, offered to continue here (ENG-15); none in the static shape. */
  live: LiveOffers;
  /** Removes such a session from the server, for a device that is gone. */
  onDiscardLive: (sessionId: string) => Promise<void>;
  drafts: StoredDraft[];
  onDiscardDraft: (id: string) => void;
  preferences: Preferences;
  onPreferencesChange: (update: (value: Preferences) => Preferences) => void;
  /** The effective movement catalogue, listed in the authoring guide. */
  catalogue: Catalogue;
  /** Who trains on this device (UI-36), beside every Start. */
  lineup: DeviceLineup;
}

type Sort = LibrarySort | 'newest' | 'longestAgo' | 'random';
/** The name a pasted answer goes by in the preview, the editor and the drafts list. */
const PASTED_NAME = 'pasted answer';
const DURATIONS: [DurationBucket, string][] = [['short', 'Up to 20 min'], ['medium', '20 to 40 min'], ['long', 'Over 40 min']];
/**
 * A time among the facts of a workout's page and the editor's summary: the plain time, which for capped work is its cap.
 * Where open-ended work comes on top of what the clock knows, the known part carries a plus, so an edit still moves the
 * number by its exact time, and a workout the clock knows nothing of reads Open.
 */
export const spanLabel = (kind: WorkoutSummary['durationKind'], ms: number) => kind !== 'open' ? displayTime(ms) : ms ? `${displayTime(ms)}+` : 'Open';
/** The duration on a card, without the prep countdown: the plain time, or Open where the athletes' pace decides. */
export const durationLabel = (summary: WorkoutSummary) => summary.durationKind === 'open' ? 'Open' : displayTime(summary.activeMs);
const toggle = <T,>(list: T[], item: T) => list.includes(item) ? list.filter(value => value !== item) : [...list, item];

/** A seeded Fisher–Yates shuffle stays stable across renders and library navigation. */
function shuffled<T>(items: T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  for (let index = result.length - 1; index > 0; index--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const other = Math.floor(state / 0x1_0000_0000 * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/** Filters, sort and whether the filter panel is open survive navigation within the browser session; every read is validated. */
interface StoredFilters { open: boolean; query: string; participants: '' | 1 | 2; equipment: string[]; duration: DurationBucket[]; difficulty: DifficultyLevel[]; format: SectionFormat[]; collectionIds: string[]; authors: string[]; sort: Sort; randomSeed: number }
const FILTER_KEY = 'openwod.libraryFilters';
const emptyFilters = (): StoredFilters => ({ open: false, query: '', participants: '', equipment: [], duration: [], difficulty: [], format: [], collectionIds: [], authors: [], sort: 'title', randomSeed: 0 });
function loadFilters(): StoredFilters {
  try {
    const stored = JSON.parse(sessionStorage.getItem(FILTER_KEY) ?? 'null') as Partial<StoredFilters> | null;
    if (!stored || typeof stored !== 'object') return emptyFilters();
    const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    return {
      open: stored.open === true,
      query: typeof stored.query === 'string' ? stored.query.slice(0, 200) : '',
      participants: stored.participants === 1 || stored.participants === 2 ? stored.participants : '',
      equipment: strings(stored.equipment).map(equipmentName), duration: strings(stored.duration).filter((item): item is DurationBucket => ['short', 'medium', 'long'].includes(item)),
      difficulty: Array.isArray(stored.difficulty) ? stored.difficulty.filter((item): item is DifficultyLevel => [1, 2, 3, 4].includes(item as number)) : [],
      format: strings(stored.format).filter((item): item is SectionFormat => (SECTION_FORMATS as readonly string[]).includes(item)),
      collectionIds: strings(stored.collectionIds),
      authors: strings(stored.authors),
      sort: typeof stored.sort === 'string' && ['title', 'shortest', 'longest', 'easiest', 'hardest', 'newest', 'longestAgo', 'random'].includes(stored.sort) ? stored.sort as Sort : 'title',
      randomSeed: Number.isInteger(stored.randomSeed) && stored.randomSeed! >= 0 && stored.randomSeed! <= 0xffff_ffff ? stored.randomSeed! : 0,
    };
  } catch { return emptyFilters(); }
}

/** Pinboard packing for the workout grid: each card spans as many 8 px grid rows as its own height needs (plus the 16 px gap below it). */
function useMasonry(grid: RefObject<HTMLUListElement | null>) {
  useLayoutEffect(() => {
    const list = grid.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const fit = (item: Element) => { (item as HTMLElement).style.gridRowEnd = `span ${Math.max(1, Math.ceil(((item as HTMLElement).offsetHeight + 16) / 8))}`; };
    // Spans are written in the next frame: writing them inside the observer callback reflows the grid mid-cycle and the browser reports an observer loop.
    const dirty = new Set<Element>();
    let frame = 0;
    const flush = () => { frame = 0; for (const item of dirty) fit(item); dirty.clear(); };
    const sizes = new ResizeObserver(entries => { for (const entry of entries) dirty.add(entry.target); frame ||= requestAnimationFrame(flush); });
    const watch = () => { sizes.disconnect(); for (const item of list.children) { fit(item); sizes.observe(item); } };
    watch();
    const children = new MutationObserver(watch);
    children.observe(list, { childList: true });
    return () => { sizes.disconnect(); children.disconnect(); if (frame) cancelAnimationFrame(frame); };
  });
}

export function Library({ mode, entries, collections, sessions, onImportPack, onImportDraft, onExportLibrary, notice, onClearNotice, drafts, onDiscardDraft, preferences, onPreferencesChange, catalogue, connection, legacy, migrating, onMigrate, conflicts, rejected, onResolveConflict, onDismissRejected, recoveries, onDiscardRecovery, live, onDiscardLive, lineup }: LibraryProps) {
  const { starting, start } = useStart();
  // New, import and the drafts are for accounts that may edit the library, moving a device's old data for an admin (UI-35).
  const auth = useAuth();
  const mayEdit = auth.can('library');
  const [migrationHidden, setMigrationHidden] = useState(false);
  // A checkpoint on this device may belong to a session that is live in another tab (ENG-14). That one is not
  // interrupted, and discarding it would delete the save of a running session, so each banner asks the lock first.
  const [locks, setLocks] = useState<Record<string, 'free' | 'held'>>({});
  useEffect(() => {
    let cancelled = false;
    void Promise.all(recoveries.map(async ({ checkpoint }) => [checkpoint.sessionId, await probeSessionLock(checkpoint.sessionId)] as const)).then(found => { if (!cancelled) setLocks(current => found.length || Object.keys(current).length ? Object.fromEntries(found) : current); });
    return () => { cancelled = true; };
  }, [recoveries]);
  /** The session a Continue here is under way for: one claim at a time. */
  const [continuing, setContinuing] = useState<string>();
  const continueHere = (sessionId: string) => { setContinuing(sessionId); void live.onContinue(sessionId).finally(() => setContinuing(undefined)); };
  const grid = useRef<HTMLUListElement>(null);
  useMasonry(grid);
  const [migrationReport, setMigrationReport] = useState('');
  const [stored] = useState(loadFilters);
  const [filtersOpen, setFiltersOpen] = useState(stored.open);
  const [query, setQuery] = useState(stored.query);
  const [participants, setParticipants] = useState<'' | 1 | 2>(stored.participants);
  const [equipment, setEquipment] = useState<string[]>(stored.equipment);
  const [duration, setDuration] = useState<DurationBucket[]>(stored.duration);
  const [difficulty, setDifficulty] = useState<DifficultyLevel[]>(stored.difficulty);
  const [format, setFormat] = useState<SectionFormat[]>(stored.format);
  const [collectionIds, setCollectionIds] = useState<string[]>(stored.collectionIds);
  const [authors, setAuthors] = useState<string[]>(stored.authors);
  const [sort, setSort] = useState<Sort>(stored.sort);
  const [randomSeed, setRandomSeed] = useState(stored.randomSeed);
  useEffect(() => { try { sessionStorage.setItem(FILTER_KEY, JSON.stringify({ open: filtersOpen, query, participants, equipment, duration, difficulty, format, collectionIds, authors, sort, randomSeed } satisfies StoredFilters)); } catch { /* Session storage is a convenience only. */ } }, [filtersOpen, query, participants, equipment, duration, difficulty, format, collectionIds, authors, sort, randomSeed]);
  const [preview, setPreview] = useState<{ file: SharedFile; name: string; opened: number }>();
  const previews = useRef(0);
  const [importError, setImportError] = useState('');
  /** The import came from an assistant's answer pasted into the authoring guide, not from a file. */
  const [pasted, setPasted] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideEquipment = useMemo(() => guideOpen ? equipmentRepertoire(catalogue, entries.map(entry => entry.summary)) : [], [guideOpen, catalogue, entries]);
  const [discarding, setDiscarding] = useState<StoredDraft>();
  const importDialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const onlyMine = preferences.onlyMyEquipment;
  const setOnlyMine = (value: boolean) => onPreferencesChange(current => ({ ...current, onlyMyEquipment: value }));

  const equipmentList = useMemo(() => equipmentOptions(entries.map(entry => entry.summary)), [entries]);
  const authorList = useMemo(() => authorOptions(entries.map(entry => entry.summary)), [entries]);
  // A selection whose chip is gone (a collection removed, equipment merged under another name, an author renamed) would
  // filter out everything with no chip left to untick it: only what is still offered filters.
  const liveEquipment = useMemo(() => equipment.filter(item => equipmentList.includes(item)), [equipment, equipmentList]);
  const liveCollections = useMemo(() => collectionIds.filter(id => collections.some(collection => collection.id === id)), [collectionIds, collections]);
  const liveAuthors = useMemo(() => authors.filter(item => authorList.includes(item)), [authors, authorList]);
  const filter: LibraryFilter = { query, participants: participants || undefined, equipment: liveEquipment, duration, difficulty, format, collections: liveCollections, authors: liveAuthors, onlyEquipment: onlyMine ? preferences.myEquipment : undefined };
  const visible = useMemo(() => {
    const matching = entries.filter(entry => matchesFilter(entry.summary, filter)).map(entry => ({ ...entry.summary, entry }));
    // Never done first (alphabetically), then the longest-ago session first.
    const stamp = (id: string) => lastDone(sessions, id)?.finishedAt ?? '';
    // Recently added first: a workout still waiting for the server counts as the newest, and bundled ones, which carry no date, follow by title.
    const added = (item: typeof matching[number]) => item.entry.addedAt || (item.entry.pending ? '9' : '');
    const sorted = sort === 'random' ? matching : sort === 'newest' ? [...matching].sort((a, b) => added(b).localeCompare(added(a)) || a.title.localeCompare(b.title, 'en')) : sort !== 'longestAgo' ? sortSummaries(matching, sort) : [...matching].sort((a, b) => (stamp(a.id) === stamp(b.id) ? a.title.localeCompare(b.title, 'en') : stamp(a.id).localeCompare(stamp(b.id))));
    // With a query the best match comes first; the chosen sort breaks ties.
    const ranked = rankBySearch(sorted, query, item => searchFields(item)).map(item => item.entry);
    return sort === 'random' ? shuffled(ranked, randomSeed) : ranked;
  }, [entries, query, participants, liveEquipment, duration, difficulty, format, liveCollections, liveAuthors, onlyMine, preferences.myEquipment, sort, sessions, randomSeed]);
  const randomise = () => { setRandomSeed(Math.floor(Math.random() * 0x1_0000_0000)); setSort('random'); };
  const activeFilters = (participants ? 1 : 0) + liveEquipment.length + duration.length + difficulty.length + format.length + liveCollections.length + liveAuthors.length + (onlyMine ? 1 : 0);
  const filtering = Boolean(query || participants || liveEquipment.length || duration.length || difficulty.length || format.length || liveCollections.length || liveAuthors.length || onlyMine);
  const clearFilters = () => { setQuery(''); setParticipants(''); setEquipment([]); setDuration([]); setDifficulty([]); setFormat([]); setCollectionIds([]); setAuthors([]); setOnlyMine(false); };

  /** Opens the import dialog with a preview of the text `read` returns, or with what is wrong with it; `read` may throw. */
  async function openImport(name: string, read: () => string | Promise<string>) {
    try {
      const parsed = parseSharedFile(await read());
      // Compiles every workout: unsupported or unbounded content is rejected before anything is saved.
      for (const workout of parsed.kind === 'pack' ? parsed.pack.workouts : [parsed.workout]) summariseWorkout(workout);
      setPreview({ file: parsed, name, opened: ++previews.current }); setImportError('');
    } catch (error) { setPreview(undefined); setImportError(error instanceof Error ? error.message : 'This file could not be read.'); }
    importDialog.current?.showModal();
  }
  async function importFile(file?: File) {
    if (!file) return;
    setPasted(false);
    await openImport(file.name, () => {
      if (file.size > MAX_PACK_BYTES) throw new Error('Choose a workout file or pack smaller than 4 MB.');
      return file.text();
    });
    if (fileInput.current) fileInput.current.value = '';
  }
  const previewAnswer = (reply: string) => { setGuideOpen(false); setPasted(true); void openImport(PASTED_NAME, () => extractWorkoutYaml(reply)); };
  const closeImport = () => { importDialog.current?.close(); setPreview(undefined); };

  const group = (label: string, children: React.ReactNode) => <div className={styles.filterGroup} role="group" aria-label={label}><span className={styles.filterLabel}>{label}</span><div className={styles.chipRow}>{children}</div></div>;

  return <div className={styles.library}>
    <div className={styles.heading}>
      <div>
        <div className={shared.eyebrow}>YOUR LIBRARY <span>/</span> {entries.length} {entries.length === 1 ? 'WORKOUT' : 'WORKOUTS'}</div>
        <h1>Pick your next session</h1>
        <p className={shared.description}>Benchmarks, advanced pieces and the WODs you’ve built or imported, {mode === 'server' ? 'shared by every device in the household' : 'all on this device'}. Filter, then press Start.</p>
      </div>
      <div className={styles.headingActions}>
        <a className={shared.primaryButton} href={TIMER_HREF} title="Only the clock: Tabata, EMOM, AMRAP or For Time from a few numbers"><Icon name="clock" size={18} />Quick timer</a>
        {mayEdit && <a className={shared.quietButton} href={NEW_HREF}><Icon name="arrow" size={18} />New workout</a>}
        {mayEdit && <button className={shared.quietButton} onClick={() => setGuideOpen(true)} title="Write a workout with the AI assistant you use, then paste it here"><Icon name="spark" size={18} />Create with AI</button>}
        {mayEdit && <button className={shared.quietButton} onClick={() => fileInput.current?.click()}><Icon name="upload" size={18} />Import WOD</button>}
        {entries.some(entry => entry.source === 'saved') && <button className={shared.quietButton} onClick={onExportLibrary} title="Every saved workout and your collections as one .wods.yaml pack"><Icon name="download" size={18} />Export library</button>}
        <input ref={fileInput} hidden type="file" accept=".yaml,.yml,.json,.wod.yaml,.wod.json,application/yaml,application/x-yaml,text/yaml,application/json" onChange={event => void importFile(event.target.files?.[0])} />
      </div>
    </div>

    {mayEdit && drafts.length > 0 && <section className={styles.drafts} aria-label="Drafts"><h2>Drafts</h2><ul>{drafts.map(draft => <li key={draft.id}><div><strong>{draft.draft.title.trim() || 'Untitled workout'}</strong><small>{draft.mode === 'replace' ? `Edits to “${entries.find(entry => entry.workout.id === draft.id)?.summary.title ?? draft.id}”` : draft.importedFrom ? `Imported from ${draft.importedFrom}, not saved yet` : draft.id === NEW_DRAFT_ID ? 'New workout' : `Copy of “${entries.find(entry => entry.workout.id === copySource(draft.id))?.summary.title ?? copySource(draft.id)}”`} · saved {new Date(draft.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</small></div><div className={styles.draftActions}><a className={shared.primaryButton} href={draft.id === NEW_DRAFT_ID ? NEW_HREF : draft.importedFrom ? draftHref(draft.id) : draft.mode === 'create' ? copyHref(copySource(draft.id)) : editHref(draft.id)}>Continue editing</a><button className={shared.quietButton} onClick={() => setDiscarding(draft)} aria-label={`Discard draft ${draft.draft.title.trim() || 'Untitled workout'}`}><Icon name="trash" size={16} />Discard</button></div></li>)}</ul></section>}
    {/* A session another device has taken over is that device's now: this device's older save of it is not offered. */}
    {recoveries.filter(({ checkpoint }) => !live.sessions.some(session => session.id === checkpoint.sessionId)).map(recovery => { const { checkpoint } = recovery; const lock = locks[checkpoint.sessionId]; return lock === 'held'
      ? <section key={checkpoint.sessionId} className={styles.banner} role="status" aria-label="Session in another tab"><div><strong>Running in another tab</strong><p>“{checkpoint.workout.title}”</p></div><div className={styles.bannerActions}><a className={shared.quietButton} href={playHref(checkpoint.workoutId)}>Open here</a></div></section>
      : <section key={checkpoint.sessionId} className={styles.banner} role="status" aria-label="Interrupted session"><div><strong>Interrupted session of “{checkpoint.workout.title}”</strong><p>Saved {elapsedText(Date.now() - new Date(lastSaved(recovery)).getTime())} on this device. Resume where it stopped, or discard it.</p></div><div className={styles.bannerActions}><a className={shared.primaryButton} href={playHref(checkpoint.workoutId)}><Icon name="play" size={16} />Resume</a>{lock === 'free' && <button type="button" className={shared.quietButton} onClick={() => void onDiscardRecovery(checkpoint.sessionId)}>Discard</button>}</div></section>; })}
    {live.sessions.map(session => <section key={session.id} className={styles.banner} role="status" aria-label="Session on another device"><div><strong>{sessionHeadline(session)}</strong><p>“{session.title}” · updated {elapsedText(live.ageMs(session))}</p></div><div className={styles.bannerActions}><button type="button" className={shared.primaryButton} disabled={continuing !== undefined} onClick={() => continueHere(session.id)}><Icon name="play" size={16} />Continue here</button><a className={shared.quietButton} href={REMOTE_HREF}><Icon name="remote" size={16} />Remote</a><button type="button" className={shared.quietButton} disabled={continuing !== undefined} onClick={() => void onDiscardLive(session.id)}>Discard</button></div></section>)}
    {notice && <p className={shared.notice} role="alert">{notice} <button type="button" className={styles.linkButton} onClick={onClearNotice}>Dismiss</button></p>}
    {mode === 'server' && connection === 'signedOut' && <p className={shared.notice} role="status">This device is signed out. The library shows what it last saw; anything you save waits here and uploads after the next sign-in.</p>}
    {mode === 'server' && connection === 'unreachable' && <p className={shared.notice} role="status">The household server cannot be reached. The library shows what this device last saw; anything you save waits here and uploads when the server is back.</p>}
    {mode === 'server' && legacy && !migrationHidden && auth.can('admin') && <section className={styles.banner} role="status" aria-label="Move device data">
      <div><strong>This device still holds data from before the household server.</strong><p>{[legacy.workouts.length ? `${legacy.workouts.length} saved ${legacy.workouts.length === 1 ? 'workout' : 'workouts'}` : '', legacy.sessions.length ? `${legacy.sessions.length} logged ${legacy.sessions.length === 1 ? 'session' : 'sessions'}` : '', 'your settings'].filter(Boolean).join(', ')}. Move them to the server so every device sees them; the browser copies are removed afterwards.</p></div>
      <div className={styles.bannerActions}><button type="button" className={shared.primaryButton} disabled={migrating || connection !== 'online'} onClick={() => { void onMigrate().then(report => { const summary = report as { workouts?: { created: number; renamed: { from: string; to: string }[] }; sessions?: { created: number } } | undefined; if (summary) setMigrationReport(`Moved ${summary.workouts?.created ?? 0} workouts and ${summary.sessions?.created ?? 0} sessions to the server${summary.workouts?.renamed.length ? ` (${summary.workouts.renamed.map(item => `${item.from} became ${item.to}`).join(', ')})` : ''}.`); }); }}><Icon name="upload" size={16} />{migrating ? 'Moving…' : 'Move to the server'}</button><button type="button" className={shared.quietButton} onClick={() => setMigrationHidden(true)}>Not now</button></div>
    </section>}
    {migrationReport && <p className={shared.notice} role="status">{migrationReport}</p>}
    {conflicts.map(item => { const workout = item.body as Workout; const taken = new Set(entries.map(entry => entry.workout.id)); return <p key={item.id} className={shared.notice} role="alert">“{workout.title}” could not be saved: {mode === 'static' ? <>another tab of this browser already saved revision {item.current?.revision ?? '?'} of it.</> : <>the household server already holds revision {item.current?.revision ?? '?'} of it, changed elsewhere.</>} {mayEdit && <><button type="button" className={styles.linkButton} onClick={() => void onResolveConflict(item, 'copy', freeWorkoutId(`${workout.id}-copy`, taken))}>Save mine as a copy</button> </>}<button type="button" className={styles.linkButton} onClick={() => void onResolveConflict(item, 'discard')}>Discard mine</button></p>; })}
    {rejected.map(item => <p key={item.id} className={shared.notice} role="alert">{mode === 'static' ? `A change could not be saved and will not be retried: ${item.error ?? 'it is not valid'}.` : `A change could not be uploaded and will not be retried: ${item.error ?? 'the server refused it'}.`} <button type="button" className={styles.linkButton} onClick={() => void onDismissRejected(item)}>Dismiss</button></p>)}

    <div className={styles.filters} role="search" aria-label="Filter workouts" data-open={filtersOpen}>
      <div className={styles.filterTop}>
        <label className={styles.search}><Icon name="search" size={18} /><input type="search" placeholder="Search titles, movements, equipment, authors (typos welcome)" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search workouts" /></label>
        {/* The sort sits in the bar only while the panel is open; its label lives inside the box, like the search hint. */}
        <label className={styles.sort}><span aria-hidden="true">Sort</span><select aria-label="Sort" value={sort} onChange={event => event.target.value === 'random' ? randomise() : setSort(event.target.value as Sort)}><option value="title">Title</option><option value="shortest">Shortest first</option><option value="longest">Longest first</option><option value="easiest">Easiest first</option><option value="hardest">Hardest first</option><option value="newest">Recently added</option><option value="longestAgo">Not done for longest</option><option value="random">Random</option></select></label>
        {/* Sorting and the filter groups fold away behind this button, so the workouts start right under the search. */}
        <button type="button" className={styles.filterToggle} aria-expanded={filtersOpen} aria-controls="library-filters" onClick={() => setFiltersOpen(open => !open)}><Icon name="filter" size={17} />Filters{activeFilters > 0 && <span className={styles.filterCount} aria-label={`${activeFilters} active`}>{activeFilters}</span>}</button>
        <button type="button" className={styles.randomButton} aria-label="Shuffle workouts" title="Shuffle the filtered workouts" aria-pressed={sort === 'random'} disabled={visible.length < 2} onClick={randomise}><Icon name="dice" size={22} /></button>
      </div>
      <div id="library-filters" className={styles.filterGroups}>
      {/* Workout-level filters first (athletes, collection, author, difficulty, duration), then block formats, then equipment. */}
      {group('Athletes', <>{([[1, 'Solo'], [2, 'Pair']] as const).map(([value, label]) => <Chip key={value} kind={value === 2 ? 'pair' : 'solo'} icon={value === 2 ? 'users' : 'user'} pressed={participants === value} onClick={() => setParticipants(current => current === value ? '' : value)}>{label}</Chip>)}</>)}
      {group('Collection', collections.map(collection => <Chip key={collection.id} kind="collection" pressed={collectionIds.includes(collection.id)} onClick={() => setCollectionIds(current => toggle(current, collection.id))}>{collection.title}</Chip>))}
      {authorList.length > 0 && group('Author', authorList.map(item => <Chip key={item} kind="neutral" pressed={authors.includes(item)} onClick={() => setAuthors(current => toggle(current, item))}>{item}</Chip>))}
      {group('Difficulty', ([1, 2, 3, 4] as const).map(level => <DifficultyFilterChip key={level} level={level} label={DIFFICULTY_LABELS[level]} pressed={difficulty.includes(level)} onClick={() => setDifficulty(current => toggle(current, level))} />))}
      {group('Duration', DURATIONS.map(([value, label]) => <Chip key={value} kind="neutral" pressed={duration.includes(value)} onClick={() => setDuration(current => toggle(current, value))}>{label}</Chip>))}
      {group('Block format', SECTION_FORMATS.map(item => <Chip key={item} kind="format" pressed={format.includes(item)} onClick={() => setFormat(current => toggle(current, item))}>{FORMAT_LABELS[item]}</Chip>))}
      {group('Equipment', <>
        <Chip kind="neutral" icon={onlyMine ? 'check' : undefined} pressed={onlyMine} title="Only workouts that need nothing beyond the gear ticked in settings" onClick={() => setOnlyMine(!onlyMine)}>Only my equipment</Chip>
        {equipmentList.map(item => <Chip key={item} kind="neutral" pressed={equipment.includes(item)} onClick={() => setEquipment(current => toggle(current, item))}>{item}</Chip>)}
      </>)}
      </div>
    </div>
    <div className={styles.resultLine} aria-live="polite"><span>{visible.length === entries.length ? `${entries.length} ${entries.length === 1 ? 'workout' : 'workouts'}` : `${visible.length} of ${entries.length} workouts`}{onlyMine && preferences.myEquipment.length === 0 && <> · bodyweight only, <a href={settingsHref('equipment')}>tick your gear in settings</a></>}</span>{filtering && <button className={shared.quietButton} onClick={clearFilters}><Icon name="close" size={15} />Clear filters</button>}</div>

    {visible.length === 0 ? <div className={styles.empty}><Travolta /><h2>Nothing matches yet</h2><p>Try a broader search, or import a .wod.yaml file.</p></div> : <ul ref={grid} className={styles.grid} aria-label="Workouts">
      {visible.map(({ workout, summary, source, pending }) => {
        // The whole tile opens the workout; its own links, buttons and a text selection keep their meaning.
        const open = (event: React.MouseEvent<HTMLLIElement>) => { if ((event.target as HTMLElement).closest('a, button') || window.getSelection()?.toString()) return; window.location.hash = workoutHref(workout.id).replace(/^#/, ''); };
        return <li key={workout.id} className={styles.card} data-source={source} data-ripple data-tilt onClick={open}>
          {/* Chips state what holds for the whole workout and never change with what was played: formats belong to its blocks, and when it was last done to its page. */}
          <div className={styles.cardTop}><span className={styles.badges}><AthletesChip participants={summary.participants} />{collectionOf(collections, workout.id) && <Chip kind="collection" title="Collection">{collectionOf(collections, workout.id)!.title}</Chip>}<DifficultyChip difficulty={summary.difficulty} />{pending && <Chip kind="neutral" icon="upload" title="Saved on this device; it reaches the household server when the server is back">Not yet on the server</Chip>}</span></div>
          <h2><a href={workoutHref(workout.id)}>{summary.title}</a></h2>
          {summary.description && <p className={styles.cardDescription}>{summary.description}</p>}
          <dl className={styles.facts}>
            <div><dt>Duration</dt><dd>{durationLabel(summary)}</dd></div>
            <div><dt>Blocks</dt><dd>{summary.sections}</dd></div>
            <div><dt>Movements</dt><dd>{summary.movements.length}</dd></div>
          </dl>
          <div className={styles.tags}>
            {summary.equipmentNeeded.length > 0 ? summary.equipmentNeeded.map(item => <button type="button" key={item} className={styles.tag} aria-pressed={equipment.includes(item)} onClick={() => setEquipment(current => toggle(current, item))}>{item}</button>) : <span className={styles.tag} data-plain>Bodyweight only</span>}
          </div>
          <div className={styles.cardActions}>
            <a className={shared.primaryButton} href={playHref(workout.id)} onClick={event => start(event, workout.id, workout)} aria-busy={starting === workout.id || undefined} aria-label={`Start ${summary.title}`}><Icon name={starting === workout.id ? 'loading' : 'play'} size={18} />Start</a>
            <a className={shared.quietButton} href={workoutHref(workout.id)} aria-label={`Details of ${summary.title}`}><Icon name="list" size={17} />Details</a>
            <LineupControl device={lineup} pair={summary.participants === 2} compact />
          </div>
        </li>;
      })}
    </ul>}

    <dialog ref={importDialog} className={`${shared.dialog} ${shared.dialogWide}`} aria-labelledby="import-title" onClose={() => setPreview(undefined)}><div className={shared.dialogHeading}><h2 id="import-title">Preview your WOD</h2><button className={shared.iconButton} aria-label="Close import preview" onClick={() => importDialog.current?.close()}><Icon name="close" /></button></div>
      {importError ? <>
        <p role="alert" className={shared.importError}>{importError}</p>
        {pasted && <><p>Copy this message back to your assistant: it names the place in the file that breaks a rule, so the assistant can fix it.</p><div className={shared.dialogActions}><button className={shared.quietButton} onClick={() => { importDialog.current?.close(); setGuideOpen(true); }}>Back to the answer</button></div></>}
      </> : preview && <ImportPreview key={preview.opened} file={preview.file} fileName={preview.name} entries={entries} difficulty={preferences.difficulty}
        onOpenInEditor={preview.file.kind === 'workout' && workoutToBuilder(preview.file.workout) ? workout => { closeImport(); onImportDraft(workout, preview.name); } : undefined}
        onConfirm={async (workouts, packCollections, decisions) => { await onImportPack(workouts, packCollections, decisions, preview.file.kind === 'workout'); closeImport(); }} onClose={closeImport} />}
    </dialog>

    <AuthoringGuideDialog open={guideOpen} catalogue={catalogue} equipment={guideEquipment} onClose={() => setGuideOpen(false)} onPreview={previewAnswer} />

    <ConfirmDialog open={Boolean(discarding)} title={`Discard “${discarding?.draft.title.trim() || 'Untitled workout'}”?`} confirmLabel="Discard draft" cancelLabel="Keep it" onClose={() => setDiscarding(undefined)} onConfirm={() => { if (discarding) onDiscardDraft(discarding.id); setDiscarding(undefined); }}><p>The draft is removed from this device. Saved workouts are not affected.</p></ConfirmDialog>
  </div>;
}
