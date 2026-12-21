import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Workout } from '../../../packages/domain/src';
import { bundledWorkouts } from '../../../packages/domain/src/bundled';
import { authorOptions, collectPrescriptions, QUICK_TIMER_ID } from '../../../packages/domain/src/library';
import { quickTimerWorkout } from '../../../packages/domain/src/quick-timer';
import { WorkoutAudio } from './audio';
import { Library, toEntry, type LibraryEntry } from './Library';
import { exportPackFile, exportWorkoutFile } from './Player';
import { ConfirmDialog } from './ConfirmDialog';
import type { PackCollection } from '../../../packages/domain/src/pack';
import type { PackDecision } from './data/remote';
import { Player } from './Player';
import { Overview } from './Overview';
import { NotFound } from './NotFound';
import { Editor } from './Editor';
import { Settings } from './Settings';
import { SnapshotPlayer } from './History';
import { QuickTimerPage } from './QuickTimer';
import { loadQuickTimer } from './quick-timer-store';
import { builderToWorkout, emptyDraft, workoutToBuilder, type BuilderDraft } from '../../../packages/domain/src/builder';
import { copyDraftId, copySource, DRAFTS_KEY, freeWorkoutId, loadDrafts, NEW_DRAFT_ID, persistDrafts, SAVED_LIMIT, slugify, type StoredDraft } from './library-store';
import { allCollections, authorRepertoire, authorSpelling, canonicalAuthor, canonicalEquipment, effectiveCatalogue, upsertMovement, type Movement } from './master-data';
import { linkDraft } from './catalogue-link';
import { ATHLETES_HREF, draftHref, editHref, LOGBOOK_HREF, playHref, SETTINGS_HREF, TIMER_HREF, useRoute, workoutHref } from './router';
import { useTheme } from './theme';
import { Icon } from './Icon';
import { BrandMark } from './BrandMark';
import { installFeel } from './feel';
import { useLibraryData, type SaveResult } from './data/use-library-data';
import { checkLogin, useAuth } from './data/auth';
import { SignIn } from './SignIn';
import { useSharedPreferences } from './data/shared-preferences';
import { ShortcutsDialog } from './Shortcuts';
import { ReleaseDialog } from './ReleaseDialog';
import { dismissRelease, readReleaseAnswers, remindOfRelease, tellsOf, type Release } from './release-notice';
import { useLiveSessions } from './data/use-live-sessions';
import { Remote } from './Remote';
import { Athletes } from './Athletes';
import { AthletePage } from './AthletePage';
import { probeSessionLock, takeOverSession } from './data/session-lock';
import { listRecoveries, type Recovery } from './data/checkpoints';
import type { SessionRecord } from '../../../packages/engine/src/records';
import styles from './App.module.css';
import { newId } from './ids';
import { onStartSound, startPending } from './start';
import { useLineup } from './lineup';
import { sessionsCsv } from '../../../packages/household/src/csv';
import { downloadBlob } from './download';
import type { Athlete } from '../../../packages/household/src/athletes';

/** Set by a browser test before the page loads: the test build lets the background drift as a production build does (UI-39). */
declare global { interface Window { __openwodDrift?: boolean } }

const BUNDLED_IDS = new Set(bundledWorkouts.map(workout => workout.id));
/** The deployment shape in the footer, with a one-line explainer on hover or focus. */
const SHAPE_LABELS = { server: 'Server', static: 'Static' } as const;
const SHAPE_TIPS = {
  server: 'Your household server keeps the library, the session log and the settings for every device.',
  static: 'No server: the library lives in this browser only. Download a backup in Settings.',
} as const;

export default function App() {
  const { route } = useRoute();
  const [preferences, setPreferences] = useSharedPreferences();
  const [drafts, setDrafts] = useState(loadDrafts);
  const [storageError, setStorageError] = useState('');
  const [performing, setPerforming] = useState(false);
  // The keyboard sheet (NFR-08): one for the app, opened from the footer on any page and by the player.
  const shortcuts = useRef<HTMLDialogElement>(null);
  const showShortcuts = useCallback(() => { shortcuts.current?.showModal(); }, []);
  const [clipsReady, setClipsReady] = useState<boolean>();
  const [packs, setPacks] = useState<{ id: string; label: string }[]>([]);
  const data = useLibraryData();
  // Who this device is signed in as, where the household server asks (NFR-09). The server is asked at the start and
  // whenever the page comes back, so a permission the admin changed meanwhile shows without a reload.
  const auth = useAuth();
  const mayEdit = auth.can('library');
  useEffect(() => {
    void checkLogin();
    const back = () => { if (document.visibilityState === 'visible') void checkLogin(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); };
  }, []);
  // Sessions running on other devices of the household, which this one may continue (ENG-15). Empty in the static shape.
  const live = useLiveSessions();
  const { saved, masterData, sessions, updateMasterData } = data;
  // Who trains on this device (UI-36), shown beside every Start and taken by a session when it starts.
  const lineup = useLineup(data.athletes, data.settled);
  const recordSession = useCallback((record: SessionRecord) => { void data.recordSession(record).catch(() => undefined); }, [data]);
  const clearSession = useCallback((sessionId: string) => { void data.clearRecovery(sessionId); }, [data]);
  const audioRef = useRef<WorkoutAudio>(null);
  audioRef.current ??= new WorkoutAudio();
  const audio = audioRef.current;
  audio.mode = preferences.soundMode;
  audio.cueSource = preferences.cueSource;
  audio.onClips = setClipsReady;
  audio.onPacks = setPacks;
  audio.cuePack = preferences.cuePack;
  audio.volume = preferences.volume;
  audio.beepVolume = preferences.beepVolume;
  audio.tone = preferences.beepTone;
  audio.fun = preferences.funButtons;
  audio.previewNext = preferences.announceNext;

  useTheme(preferences.theme, preferences.accent, preferences.restColor, preferences.background);
  useEffect(() => { void audio.listPacks(); }, [audio]);
  // A Start link's tap is the gesture that unlocks the sound, and the link waits until the workout can sound as chosen: the
  // player it then opens begins at once, with everything it plays loaded (start.ts). Test builds have no sound to wait for.
  useEffect(() => onStartSound({
    unlock: () => { if (!__OPENWOD_TEST__) void audio.unlock(); },
    ready: workout => __OPENWOD_TEST__ ? Promise.resolve() : audio.whenReady(workout && workout.id !== QUICK_TIMER_ID ? collectPrescriptions(workout).map(item => audio.nameKey(item)) : []),
  }), [audio]);
  useEffect(() => installFeel(), []);
  useEffect(() => { if (route.name !== 'play' && route.name !== 'historyPlay') window.scrollTo(0, 0); }, [route]);
  // The interrupted-session banners follow this device's checkpoints: read again on every route change (a player just left
  // has paused and saved) and when the page comes back into view. The play route's own choice is made once, further down.
  useEffect(() => { void data.refreshRecoveries(); }, [route, data.refreshRecoveries]);
  useEffect(() => {
    const visible = () => { if (document.visibilityState === 'visible') void data.refreshRecoveries(); };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [data.refreshRecoveries]);

  const collections = useMemo(() => allCollections(masterData), [masterData]);
  const catalogue = useMemo(() => effectiveCatalogue(masterData), [masterData]);
  audio.resolveMovement = lane => catalogue.resolve(lane)?.id;
  const summaryOptions = useCallback((id: string) => ({ canonicalEquipment: canonicalEquipment(masterData.equipmentAliases), canonicalAuthor: canonicalAuthor(masterData), catalogue, collections: collections.filter(collection => collection.workoutIds.includes(id)).map(collection => collection.id), difficulty: preferences.difficulty }), [masterData, catalogue, collections, preferences.difficulty]);
  // A bundled workout you edited is a saved workout with its id and takes its place; one you removed is listed in master data.
  const hiddenWorkouts = useMemo(() => new Set(masterData.hiddenWorkouts), [masterData.hiddenWorkouts]);
  const bundledEntries = useMemo(() => bundledWorkouts.filter(workout => !hiddenWorkouts.has(workout.id) && !saved.some(item => item.id === workout.id)).map(workout => toEntry(workout, 'bundled', summaryOptions(workout.id))), [summaryOptions, hiddenWorkouts, saved]);
  // A stored workout this build cannot summarise (written by a newer one, or damaged) is left out of the library rather
  // than failing the whole app on every start; it stays stored, and a matching build lists it again.
  const savedEntries = useMemo(() => saved.filter(item => !hiddenWorkouts.has(item.id)).flatMap(item => {
    try { return [{ ...toEntry(item.document, 'saved', summaryOptions(item.id)), pending: data.pendingIds.has(item.id), origin: item.origin, addedAt: item.createdAt, ...(BUNDLED_IDS.has(item.id) ? { bundled: true } : {}) }]; } catch (error) { console.warn(`OpenWOD left out workout "${item.id}": ${error instanceof Error ? error.message : String(error)}`); return []; }
  }), [saved, summaryOptions, data.pendingIds, hiddenWorkouts]);
  const entries = useMemo<LibraryEntry[]>(() => [...bundledEntries, ...savedEntries], [bundledEntries, savedEntries]);
  const authors = useMemo(() => authorRepertoire(masterData, authorOptions(entries.map(entry => entry.summary))), [masterData, entries]);
  /** Applies an import preview's decisions; a single imported workout opens its overview, or the editor for a workout file the editor can represent. */
  const importPack = useCallback(async (workouts: Workout[], packCollections: PackCollection[], decisions: Record<string, PackDecision>, openEditor = false) => {
    const report = await data.importPack(workouts, packCollections, decisions);
    const summary = [report.created.length ? `${report.created.length} imported` : '', report.replaced.length ? `${report.replaced.length} replaced` : '', report.skipped ? `${report.skipped} skipped` : '', report.collections ? `${report.collections} ${report.collections === 1 ? 'collection' : 'collections'} created` : ''].filter(Boolean).join(', ');
    setStorageError('');
    if (workouts.length === 1 && (report.created[0] || report.replaced[0])) { const id = report.created[0]?.to ?? report.replaced[0]; window.location.hash = openEditor && workoutToBuilder(workouts[0]) ? editHref(id) : workoutHref(id); return; }
    setImportReport(summary ? `Import done: ${summary}.` : 'Nothing was imported.');
  }, [data]);
  const [importReport, setImportReport] = useState('');
  // Sound problems outside a session (the Test sound button) land here; the player installs its own handler while it is mounted.
  const [audioNotice, setAudioNotice] = useState('');
  useEffect(() => { audio.onError = setAudioNotice; return () => { audio.onError = undefined; }; }, [audio]);
  /** A saved workout gets its sharing identity the first time it leaves the household (SHR-05); bundled ones carry theirs. */
  const ensureSharing = useCallback(async (workout: Workout): Promise<Workout> => {
    if (workout.sharing) return workout;
    const existing = saved.find(item => item.id === workout.id);
    // The identity is a change to the workout: an account that may not edit the library exports the file without one.
    if (!existing || !mayEdit) return workout;
    // A copy taken before the workout got its identity (a second tap, a pack dialog opened earlier) gets the one it has now.
    if (existing.document.sharing) return { ...workout, sharing: existing.document.sharing };
    const shared = { ...workout, revision: existing.revision + 1, sharing: { id: newId(), sourceRevision: existing.revision + 1 } };
    const result = await data.saveWorkout(shared, existing.revision);
    return result === 'saved' || result === 'queued' ? shared : workout;
  }, [saved, data, mayEdit]);
  const exportOne = useCallback(async (workout: Workout) => exportWorkoutFile(await ensureSharing(workout)), [ensureSharing]);
  const [exportRequest, setExportRequest] = useState<{ title: string; workouts: Workout[]; collections: PackCollection[] }>();
  /** Opens the export preview (SHR-03): what leaves the household is listed with its attribution before the file is written. */
  const requestPackExport = useCallback((title: string, workoutIds: string[], packCollections: PackCollection[] = []) => {
    const chosen = workoutIds.map(id => entries.find(entry => entry.workout.id === id)?.workout).filter((workout): workout is Workout => Boolean(workout));
    if (!chosen.length) { setStorageError('Nothing to export: the collection has no workouts in the library.'); return; }
    setExportRequest({ title, workouts: chosen, collections: packCollections.length ? packCollections : [{ title, workoutIds: chosen.map(workout => workout.id) }] });
  }, [entries]);
  const confirmPackExport = useCallback(async () => {
    if (!exportRequest) return;
    const workouts: Workout[] = [];
    for (const workout of exportRequest.workouts) workouts.push(await ensureSharing(workout));
    exportPackFile({ title: exportRequest.title, workouts, collections: exportRequest.collections.map(collection => ({ ...collection, workoutIds: collection.workoutIds.filter(id => workouts.some(workout => workout.id === id)) })) });
    setExportRequest(undefined);
  }, [exportRequest, ensureSharing]);
  const exportLibrary = useCallback(() => {
    const own = collections.filter(collection => !collection.builtIn);
    requestPackExport('My OpenWOD library', saved.map(item => item.id), own.map(collection => ({ title: collection.title, ...(collection.description ? { description: collection.description } : {}), workoutIds: collection.workoutIds.filter(id => saved.some(item => item.id === id)) })).filter(collection => collection.workoutIds.length));
  }, [collections, saved, requestPackExport]);
  /** The logbook as a CSV file (DAT-17): every session, or one athlete's. The mark at its start tells a spreadsheet that the text is UTF-8. */
  const exportCsv = useCallback(async (athlete?: Pick<Athlete, 'id' | 'name'>) => {
    const listed = await data.allSessions(athlete ? { athleteId: athlete.id } : {});
    const day = new Date(); const stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    downloadBlob(new Blob(['\uFEFF', sessionsCsv(listed)], { type: 'text/csv;charset=utf-8' }), `openwod-logbook-${athlete ? `${slugify(athlete.name) || 'athlete'}-` : ''}${stamp}.csv`);
  }, [data.allSessions]);
  // A bundled workout cannot be deleted, so removing one hides it (and any edits to it) until it is restored in settings.
  const removeWorkout = useCallback((id: string) => {
    if (BUNDLED_IDS.has(id)) updateMasterData(current => ({ ...current, hiddenWorkouts: [...new Set([...current.hiddenWorkouts, id])] }));
    else void data.archiveWorkout(id);
  }, [data, updateMasterData]);
  const addMovement = useCallback((record: Movement) => updateMasterData(current => upsertMovement(current, record)), [updateMasterData]);
  // Draft updates are functional so autosave never depends on a stale list and never changes identity.
  /** Whether the last write of the drafts failed: the editor then says its draft is kept by this tab alone. */
  const [draftsUnsaved, setDraftsUnsaved] = useState(false);
  const updateDrafts = useCallback((change: (current: StoredDraft[]) => StoredDraft[]) => setDrafts(current => { const next = change(current); const error = persistDrafts(next); setDraftsUnsaved(Boolean(error)); if (error) setStorageError(error); return next; }), []);
  const discardDraft = useCallback((id: string) => updateDrafts(current => current.filter(draft => draft.id !== id)), [updateDrafts]);
  // Another tab of this browser wrote the drafts: this tab takes its list, so its own next write keeps the other's drafts.
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === DRAFTS_KEY) setDrafts(loadDrafts()); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  /** An imported file becomes an unsaved draft in the editor, its movements linked to the catalogue where names match. */
  const importDraft = useCallback((workout: Workout, fileName: string) => {
    const builder = workoutToBuilder(workout);
    if (!builder) return;
    const id = freeWorkoutId(`import-${slugify(workout.title)}`, new Set(drafts.map(draft => draft.id)));
    updateDrafts(current => [{ id, mode: 'create', draft: linkDraft(builder, catalogue), updatedAt: new Date().toISOString(), importedFrom: fileName }, ...current]);
    window.location.hash = draftHref(id);
  }, [drafts, catalogue, updateDrafts]);
  const autosaveDraft = useCallback((id: string, mode: StoredDraft['mode'], draft: BuilderDraft, baseRevision?: number) => {
    updateDrafts(current => { const previous = current.find(item => item.id === id); return [{ id, mode, draft, updatedAt: new Date().toISOString(), ...(previous?.importedFrom ? { importedFrom: previous.importedFrom } : {}), ...(baseRevision !== undefined ? { baseRevision } : {}) }, ...current.filter(item => item.id !== id)]; });
  }, [updateDrafts]);
  /**
   * Saving a draft: replace the saved workout at the revision the edit started from (or the one the user chose to
   * overwrite after a conflict), so a change saved elsewhere meanwhile answers with a conflict instead of being
   * overwritten; or create a new saved workout with a free ID. A derivative of an imported or bundled workout gets its
   * own sharing identity and records where it came from (SHR-05).
   */
  const saveDraft = useCallback(async (id: string, mode: StoredDraft['mode'], draft: BuilderDraft, baseRevision?: number): Promise<SaveResult> => {
    const done = (result: SaveResult, target: string) => { if (result === 'saved' || result === 'queued') { updateDrafts(current => current.filter(item => item.id !== id)); window.location.hash = workoutHref(target); } return result; };
    const limitReached = () => { setStorageError(`The library keeps up to ${SAVED_LIMIT} saved workouts. Remove one before saving another.`); return 'failed' as const; };
    const derived = (sharing: Workout['sharing']) => sharing ? { id: newId(), sourceRevision: 1, derivedFrom: { id: sharing.id, sourceRevision: sharing.sourceRevision } } : undefined;
    if (mode === 'replace') {
      const existing = saved.find(item => item.id === id);
      const original = bundledWorkouts.find(workout => workout.id === id);
      // A draft from before 1.9 has no base: it saves at the revision known now, as it did then.
      const from = baseRevision ?? existing?.revision ?? 0;
      if (from === 0 && original) {
        // The first edit of a bundled workout saves it under the same id, as a derivative with its own sharing identity.
        if (!existing && saved.length >= SAVED_LIMIT) return limitReached();
        const sharing = derived(original.sharing);
        return done(await data.saveWorkout({ ...builderToWorkout(linkDraft(draft, catalogue), { id, revision: original.revision + 1 }), ...(sharing ? { sharing } : {}) }, 0), id);
      }
      if (from > 0) {
        const sharing = existing ? (existing.origin === 'imported' ? derived(existing.document.sharing) : existing.document.sharing) : derived(original?.sharing);
        return done(await data.saveWorkout({ ...builderToWorkout(linkDraft(draft, catalogue), { id, revision: from + 1 }), ...(sharing ? { sharing } : {}) }, from), id);
      }
    }
    if (saved.length >= SAVED_LIMIT) return limitReached();
    // A new workout avoids every id the household may hold: the listed ones, every bundled one (a removed one is only
    // hidden), and one the server answers is taken (a removed workout of this household stays stored, archived).
    const taken = new Set([...BUNDLED_IDS, ...saved.map(item => item.id), ...entries.map(entry => entry.workout.id)]);
    const source = derived(entries.find(entry => entry.workout.id === copySource(id))?.workout.sharing);
    for (let attempt = 0; attempt < 20; attempt++) {
      const freshId = freeWorkoutId(slugify(draft.title).slice(0, 100).replace(/-+$/, '') || 'workout', taken);
      const result = await data.saveWorkout({ ...builderToWorkout(linkDraft(draft, catalogue), { id: freshId, revision: 1 }), ...(source ? { sharing: source } : {}) }, 0);
      if (typeof result !== 'object') return done(result, freshId);
      taken.add(freshId);
    }
    return 'failed';
  }, [saved, entries, catalogue, data, updateDrafts]);

  // A session interrupted on this device: the player restores it instead of starting fresh (ENG-12); it survives an edit or removal of the workout.
  // The play route decides once, on entry, what it plays: the interrupted session it finds then, or a fresh one. A later read of the
  // list never swaps the player under a live session, whose own checkpoint joins that list within a second of Start, and the
  // finish screen stays when the checkpoint and the workout are both gone.
  const playId = route.name === 'play' ? route.id : undefined;
  // `turn` counts the sessions taken over from another device (ENG-15): each one mounts a new player, even for the same workout.
  const [played, setPlayed] = useState<{ id: string; recovery?: Recovery; turn: number }>();
  /** The workout whose handed-over session was latched just before its route opens, so the route's own look-up leaves it alone. */
  const adopted = useRef<string>(undefined);
  const findRecovery = useCallback(async (id: string) => { try { return (await listRecoveries()).find(item => item.checkpoint.workoutId === id); } catch { return undefined; } }, []);
  const clearRecovery = useRef(data.clearRecovery);
  clearRecovery.current = data.clearRecovery;
  useEffect(() => {
    if (playId === undefined) { setPlayed(undefined); return; }
    if (adopted.current === playId) { adopted.current = undefined; return; }
    let cancelled = false;
    void (async () => {
      let found = await findRecovery(playId);
      // Start on the quick timer's page plays the numbers just set (LIB-09): a timer interrupted earlier, of whatever numbers, is
      // over. A reload or a link to the player still restores it.
      for (let cleared = 0; found && playId === QUICK_TIMER_ID && startPending(playId) && cleared < 20; cleared++) { await clearRecovery.current(found.checkpoint.sessionId); found = await findRecovery(playId); }
      if (!cancelled) setPlayed({ id: playId, recovery: found, turn: 0 });
    })();
    return () => { cancelled = true; };
  }, [playId, findRecovery]);
  // The quick timer is built from its stored numbers when its player opens, and is no entry of the library.
  const quick = useMemo(() => playId === QUICK_TIMER_ID ? quickTimerWorkout(loadQuickTimer()) : undefined, [playId]);
  const recovery = played && played.id === playId ? played.recovery : undefined;
  /**
   * Continue here (ENG-15): claims a session another device runs and opens its player with it. The session arrives in
   * this device's checkpoints first, so from there it is an ordinary recovery: restored paused, asking before it goes on.
   */
  const continueSession = useCallback(async (sessionId: string) => {
    const taken = await live.continueHere(sessionId);
    if (!taken) return;
    void data.refreshRecoveries();
    const id = taken.checkpoint.workoutId;
    adopted.current = playId === id ? undefined : id;
    setPlayed(current => ({ id, recovery: taken, turn: (current?.turn ?? 0) + 1 }));
    if (playId !== id) window.location.hash = playHref(id);
  }, [live.continueHere, data.refreshRecoveries, playId]);
  const elsewhere = useMemo(() => ({ sessions: live.sessions, ageMs: live.ageMs, onContinue: continueSession }), [live.sessions, live.ageMs, continueSession]);
  // Another tab may be controlling the checkpointed session (ENG-14): ask before restoring it here.
  const [lockState, setLockState] = useState<{ sessionId: string; state: 'checking' | 'free' | 'held' }>();
  useEffect(() => {
    if (!recovery) { setLockState(undefined); return; }
    const sessionId = recovery.checkpoint.sessionId;
    let cancelled = false;
    setLockState({ sessionId, state: 'checking' });
    void probeSessionLock(sessionId).then(state => { if (!cancelled) setLockState({ sessionId, state }); });
    return () => { cancelled = true; };
  }, [recovery?.checkpoint.sessionId]);
  // Until the probe for this checkpoint has answered, the lock is unknown and the player must not mount (it would take the lock itself).
  const lockKnown = recovery ? (lockState?.sessionId === recovery.checkpoint.sessionId ? lockState.state : 'checking') : 'free';
  // The tab that handed over wrote its last checkpoint on the way out: read it again before restoring here.
  const takeOver = async () => { if (!recovery || playId === undefined) return; await takeOverSession(recovery.checkpoint.sessionId); const found = await findRecovery(playId); setPlayed({ id: playId, recovery: found, turn: 0 }); void data.refreshRecoveries(); setLockState({ sessionId: recovery.checkpoint.sessionId, state: 'free' }); };
  const current = route.name === 'copy' ? entries.find(entry => entry.workout.id === route.id) : route.name === 'library' || route.name === 'new' || route.name === 'timer' || route.name === 'settings' || route.name === 'draft' || route.name === 'historyPlay' || route.name === 'remote' || route.name === 'athletes' || route.name === 'athlete' || route.name === 'notFound' ? undefined : entries.find(entry => entry.workout.id === route.id);
  const importedDraft = route.name === 'draft' ? drafts.find(draft => draft.id === route.id) : undefined;
  // Editor inputs: a resumed draft wins; otherwise the workout itself, or a titled copy for Duplicate.
  // The editor's addresses are for accounts that may edit the library (UI-35): for anyone else they open the workout's page, or the library.
  const editing = !mayEdit ? undefined : route.name === 'new' ? { id: NEW_DRAFT_ID, mode: 'create' as const, initial: drafts.find(draft => draft.id === NEW_DRAFT_ID)?.draft ?? emptyDraft(2) }
    : importedDraft ? { id: importedDraft.id, mode: 'create' as const, initial: importedDraft.draft, importedFrom: importedDraft.importedFrom }
    : route.name === 'edit' && current ? (() => {
      const stored = drafts.find(draft => draft.id === current.workout.id && draft.mode === 'replace');
      const initial = stored?.draft ?? workoutToBuilder(current.workout);
      // The edit starts from the revision of what it opens: the stored draft's own, or the workout as listed now.
      const baseRevision = stored ? stored.baseRevision : saved.find(item => item.id === current.workout.id)?.revision ?? 0;
      return initial ? { id: current.workout.id, mode: 'replace' as const, initial, baseRevision } : undefined;
    })()
    : route.name === 'copy' && current ? (() => {
      // Earlier builds kept the copy of a bundled workout under that workout's own id.
      const stored = drafts.find(draft => draft.mode === 'create' && (draft.id === copyDraftId(current.workout.id) || draft.id === current.workout.id));
      const fromWorkout = workoutToBuilder(current.workout);
      const initial = stored?.draft ?? (fromWorkout && { ...fromWorkout, title: `Copy of ${fromWorkout.title}` });
      return initial ? { id: stored?.id ?? copyDraftId(current.workout.id), mode: 'create' as const, initial } : undefined;
    })() : undefined;
  const editingDraft = editing && drafts.find(draft => draft.id === editing.id);
  // A bundled id is the stock workout until the library says whether this household saved its own edit of it. The
  // editor and the player take their workout once, when they open, so they wait for that.
  const waitForLibrary = !data.settled && (route.name === 'edit' || route.name === 'copy' || (route.name === 'play' && !recovery)) && BUNDLED_IDS.has(route.id);
  const notice = [data.notice, storageError, importReport, live.notice].filter(Boolean).join(' ');
  // The sign-in screen takes the place of every page but a training view: a session under way never waits for a sign-in,
  // and the screen comes once it has ended. The quick timer needs no household at all.
  const training = route.name === 'play' || route.name === 'historyPlay' || route.name === 'timer';
  const signInFirst = data.mode === 'server' && auth.status === 'signed-out' && !training;
  // A device that never heard from this server waits for its first answer, so no library shows ahead of a sign-in screen.
  const askingServer = data.mode === 'server' && auth.status === 'unknown' && !data.loaded && !training;
  const pendingCount = data.pendingIds.size;
  // The version this page runs. A home-screen app that stays open is not reloaded by a deploy: when the server runs another
  // version, the page says so and offers the reload (never in the player, whose session must not be cut short).
  const appVersion = __OPENWOD_VERSION__;
  // A newer release (UI-40) is told on the library and in the settings, to whoever can do something about it: everybody
  // on a server without a login, the admins on one with it. Never in the training view or on the remote.
  const calm = (route.name === 'library' || route.name === 'settings') && data.loaded && !signInFirst && auth.can('admin');
  const [releaseTold, setReleaseTold] = useState<Release>();
  const newerRelease = data.release;
  useEffect(() => {
    if (!calm) { setReleaseTold(undefined); return; }
    if (!newerRelease) return;
    // Never under a hand: a field that has the focus or another open dialog keeps it away until the page is come to again.
    if (document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return;
    if (tellsOf(newerRelease, readReleaseAnswers())) setReleaseTold(newerRelease);
    // Asked when one of the two pages is come to and when the server first names the release. By its version: every
    // answer of the server brings the same release as a new object.
  }, [calm, route.name, newerRelease?.version]);
  const answerRelease = (answer: 'dismiss' | 'later') => {
    if (releaseTold) (answer === 'dismiss' ? dismissRelease : remindOfRelease)(releaseTold);
    setReleaseTold(undefined);
  };
  const otherVersion = data.serverVersion !== undefined && data.serverVersion !== __OPENWOD_VERSION__ ? data.serverVersion : undefined;
  const athlete = route.name === 'athlete' ? data.athletes.byId(route.id) : undefined;
  const backTarget = route.name === 'athlete' ? { href: ATHLETES_HREF, label: 'Athletes', aria: 'Back to the athletes' } : route.name === 'play' && route.id === QUICK_TIMER_ID ? { href: TIMER_HREF, label: 'Timer', aria: 'Back to the quick timer' } : current && (route.name === 'play' || route.name === 'edit' || route.name === 'copy') ? { href: workoutHref(current.workout.id), label: 'Overview', aria: 'Back to workout overview' } : current || route.name === 'new' || route.name === 'timer' || route.name === 'settings' || route.name === 'draft' || route.name === 'historyPlay' || route.name === 'remote' || route.name === 'athletes' || route.name === 'notFound' || (route.name !== 'library' && data.loaded) ? { href: '#/', label: 'Library', aria: 'Back to library' } : undefined;

  // `data-newer-release` is the release the server found (UI-40), whether or not anybody is told of it here.
  // `data-athlete-changes` counts the changes to athletes not yet stored: zero says that what the screen shows of them is what the household holds.
  // The background drifts behind every page but the training views and the remote, where only the clock may move (UI-39).
  // A test build holds it at rest unless the test asks for the drift (`window.__openwodDrift`): every click of the browser
  // suite waits for the page's frames, and a runner that draws without a graphics card would draw the lights in each of them.
  const backdrop = route.name !== 'play' && route.name !== 'historyPlay' && route.name !== 'remote';
  return <div className={styles.app} data-performing={performing} data-drift={backdrop || undefined} data-athlete-changes={data.athletes.waiting} data-newer-release={newerRelease?.version}>
    {backdrop && <div className={styles.backdrop} data-testid="backdrop" data-held={(__OPENWOD_TEST__ && !window.__openwodDrift) || undefined} aria-hidden="true" />}
    <header className={styles.header}>
      <a href="#/" className={styles.brand} aria-label="OpenWOD library"><BrandMark className={styles.brandMark} /><span className={styles.wordmarkBlock}><span className={styles.wordmark}>Open<b>WOD</b></span><span className={styles.brandVersion}>v{appVersion}</span></span></a>
      {backTarget ? <a href={backTarget.href} className={styles.backLink} aria-label={backTarget.aria}><Icon name="back" size={17} /><span>{backTarget.label}</span></a> : <span className={styles.headerNote}>Not born. <em className={styles.made}>Made.</em></span>}
      <div className={styles.headerActions}>
        {/* The sign-in screen says it itself: the pill is for the training view, which goes on signed out. */}
        {data.mode === 'server' && !signInFirst && (data.connection === 'offline' || data.connection === 'unreachable' || data.connection === 'signedOut' || pendingCount > 0) && <span className={styles.pill} data-state={data.connection === 'signedOut' ? 'unreachable' : data.connection} title={data.connection === 'online' ? 'Changes are waiting to be uploaded' : data.connection === 'signedOut' ? 'This device is signed out; it keeps what waits and uploads after the next sign-in' : 'The household server cannot be reached; this device keeps working and uploads later'}>
          <Icon name={data.connection === 'online' ? 'upload' : 'alert'} size={14} />{data.connection === 'offline' ? 'Offline' : data.connection === 'unreachable' ? 'Server unreachable' : data.connection === 'signedOut' ? 'Signed out' : 'Syncing'}{pendingCount > 0 && ` · ${pendingCount} ${pendingCount === 1 ? 'change' : 'changes'} waiting`}
        </span>}
        <button className={styles.quietButton} onClick={() => void audio.test()} disabled={preferences.soundMode === 'silent'}><Icon name="sound" /><span>Test sound</span></button>
        <a className={styles.iconButton} aria-label="Athletes" href={ATHLETES_HREF}><Icon name="users" /></a>
        <a className={styles.iconButton} aria-label="Logbook" href={LOGBOOK_HREF}><Icon name="clock" /></a>
        <a className={styles.iconButton} aria-label="Settings" href={SETTINGS_HREF}><Icon name="settings" /></a>
      </div>
    </header>

    <main className={styles.main}>
      {otherVersion && route.name !== 'play' && route.name !== 'historyPlay' && <div className={styles.notice} role="status" style={{ marginBottom: 18 }}>The household server runs OpenWOD {otherVersion}; this page still runs {appVersion}. <button type="button" className={styles.quietButton} onClick={() => window.location.reload()}>Reload</button></div>}
      {audioNotice && route.name !== 'play' && <div className={styles.notice} role="status" style={{ marginBottom: 18 }}>{audioNotice} <button type="button" className={styles.quietButton} onClick={() => setAudioNotice('')}>Dismiss</button></div>}
      {live.notice && route.name !== 'library' && <div className={styles.notice} role="alert" style={{ marginBottom: 18 }}>{live.notice} <button type="button" className={styles.quietButton} onClick={live.clearNotice}>Dismiss</button></div>}
      {/* A change made on a settings page that did not go through is told there, not only in the library. */}
      {(data.notice || storageError) && (route.name === 'settings' || route.name === 'athletes' || route.name === 'athlete') && <div className={styles.notice} role="alert" style={{ marginBottom: 18 }}>{[data.notice, storageError].filter(Boolean).join(' ')} <button type="button" className={styles.quietButton} onClick={() => { data.clearNotice(); setStorageError(''); }}>Dismiss</button></div>}
      {signInFirst ? <SignIn waiting={pendingCount} />
        : askingServer || waitForLibrary ? <p className={styles.headerNote}>Loading the library…</p>
        : route.name === 'play' && (played?.id !== route.id || lockKnown === 'checking') ? <p className={styles.headerNote}>Checking for an interrupted session…</p>
        : route.name === 'play' && recovery && lockKnown === 'held' ? <section className={styles.recovery} role="region" aria-label="Session in another tab"><div><strong>“{recovery.checkpoint.workout.title}” is running in another tab.</strong><p>Only one tab controls a session. Take it over here and the other tab pauses and hands over, or go back and use that tab.</p></div><div className={styles.dialogActions}><a className={styles.quietButton} href={workoutHref(recovery.checkpoint.workoutId)}>Back to overview</a><button className={styles.primaryButton} onClick={() => void takeOver()}><Icon name="play" />Take over here</button></div></section>
        : route.name === 'play' && (recovery || current || quick) ? <Player key={`${route.id}:${played?.turn ?? 0}`} workout={recovery ? recovery.checkpoint.workout : (current?.workout ?? quick)!} recovery={recovery} live={elsewhere} lineup={lineup} athletes={data.athletes} audio={audio} preferences={preferences} catalogue={catalogue} onPreferencesChange={setPreferences} onPerformingChange={setPerforming} onSessionEnd={recordSession} onSessionClear={clearSession} onShortcuts={showShortcuts} />
        : route.name === 'historyPlay' ? <SnapshotPlayer sessionId={route.id} fetchSession={data.fetchSession} live={elsewhere} lineup={lineup} athletes={data.athletes} audio={audio} preferences={preferences} catalogue={catalogue} onPreferencesChange={setPreferences} onPerformingChange={setPerforming} onSessionEnd={recordSession} onSessionClear={clearSession} onShortcuts={showShortcuts} />
        : route.name === 'remote' ? <Remote preferences={preferences} />
        : route.name === 'athletes' ? <Athletes athletes={data.athletes} lineup={lineup} />
        : route.name === 'athlete' && athlete ? <AthletePage key={athlete.id} athlete={athlete} athletes={data.athletes} entries={entries} catalogue={catalogue} loadUnit={preferences.loadUnit} listed={sessions} onSessions={data.allSessions} onCsv={exportCsv} />
        : route.name === 'athlete' && data.settled ? <div className={styles.notice} role="status">That athlete is not in this household. <a href={ATHLETES_HREF}>Back to the athletes</a>.</div>
        : route.name === 'athlete' ? <p className={styles.headerNote}>Loading the athletes…</p>
        : route.name === 'timer' ? <QuickTimerPage />
        : route.name === 'settings' ? <Settings section={route.section} preferences={preferences} onPreferencesChange={setPreferences} masterData={masterData} onMasterDataChange={updateMasterData} athletes={data.athletes} catalogue={catalogue} entries={entries} clipsReady={clipsReady} packs={packs} audio={audio} household={{ mode: data.mode, stats: data.stats, onRestore: data.restore, onExportAll: data.exportAll, connection: data.connection, schemaVersion: data.schemaVersion, serverVersion: data.serverVersion, release: data.release, pendingCount, legacy: data.legacy, migrating: data.migrating, onMigrate: data.migrateDevice, onRefresh: data.refresh, exportPack: requestPackExport, exportCsv: () => exportCsv() }} logbook={{ sessions, onCorrect: data.correctSession, onDelete: data.deleteSession, onLoadMore: data.loadMoreSessions, fetchSession: data.fetchSession, onQuery: data.querySessions, onAssign: data.assignSessions }} />
        : editing ? <Editor key={`${editing.id}:${editing.mode}`} mode={editing.mode} workoutId={editing.mode === 'replace' ? editing.id : undefined} initial={editing.initial} importedFrom={'importedFrom' in editing ? editing.importedFrom : undefined} catalogue={catalogue} difficulty={preferences.difficulty} onAddMovement={addMovement} authors={authors} authorSpelling={authorSpelling(masterData)} savedAt={draftsUnsaved ? undefined : editingDraft?.updatedAt} draftUnsaved={draftsUnsaved} baseRevision={'baseRevision' in editing ? editing.baseRevision : undefined} onAutosave={(draft, base) => autosaveDraft(editing.id, editing.mode, draft, base)} onSave={(draft, base) => saveDraft(editing.id, editing.mode, draft, base)} onDiscard={() => { discardDraft(editing.id); window.location.hash = editing.mode === 'replace' ? workoutHref(editing.id) : route.name === 'copy' ? workoutHref(route.id) : '#/'; }} />
        : route.name === 'draft' && mayEdit ? <div className={styles.notice} role="status">That imported draft is no longer on this device. <a href="#/">Back to the library</a>.</div>
        : (route.name === 'edit' || route.name === 'copy') && current && mayEdit ? <div className={styles.notice} role="status">“{current.summary.title}” uses a structure the editor cannot change yet. You can still export it or read through it. <a href={workoutHref(current.workout.id)}>Back to the overview</a>.</div>
        : current ? <Overview key={current.workout.id} entry={current} names={preferences.names} collections={collections.filter(collection => collection.workoutIds.includes(current.workout.id))} sessions={sessions.filter(session => session.workoutId === current.workout.id)} live={elsewhere} lineup={lineup} athletes={data.athletes} catalogue={catalogue} onSessions={data.allSessions} loadsFor={preferences.loadsFor} loadUnit={preferences.loadUnit} onRemove={removeWorkout} onExport={workout => { void exportOne(workout); }} />
        : route.name === 'notFound' ? <NotFound />
        : route.name !== 'library' && !data.loaded ? <p className={styles.headerNote}>Loading the library…</p>
        : route.name !== 'library' && !((route.name === 'new' || route.name === 'draft') && !mayEdit) ? <NotFound missingId={'id' in route ? route.id : undefined} />
        : <Library mode={data.mode} entries={entries} collections={collections} sessions={sessions} onImportPack={importPack} onImportDraft={importDraft} onExportLibrary={exportLibrary} notice={notice} onClearNotice={() => { data.clearNotice(); setStorageError(''); setImportReport(''); live.clearNotice(); }} drafts={drafts} onDiscardDraft={discardDraft} preferences={preferences} onPreferencesChange={setPreferences} catalogue={catalogue} connection={data.connection} legacy={data.legacy} migrating={data.migrating} onMigrate={data.migrateDevice} conflicts={data.conflicts} rejected={data.rejected} onResolveConflict={data.resolveConflict} onDismissRejected={data.dismissRejected} recoveries={data.recoveries} onDiscardRecovery={data.clearRecovery} live={elsewhere} onDiscardLive={live.discard} lineup={lineup} />}
      <ConfirmDialog open={Boolean(exportRequest)} title={`Export “${exportRequest?.title ?? ''}” as a pack?`} confirmLabel={`Export ${exportRequest?.workouts.length ?? 0} ${exportRequest?.workouts.length === 1 ? 'workout' : 'workouts'}`} cancelLabel="Cancel" onClose={() => setExportRequest(undefined)} onConfirm={confirmPackExport}>
        <p>The file carries the workouts below with their attribution. Household names, results and settings stay here.</p>
        <ul className={styles.exportList}>{exportRequest?.workouts.map(workout => <li key={workout.id}><strong>{workout.title}</strong>{workout.attribution && <small>{[workout.attribution.author ? `by ${workout.attribution.author}` : '', workout.attribution.sourceUrl ?? '', workout.attribution.notes ?? ''].filter(Boolean).join(' · ')}</small>}</li>)}</ul>
      </ConfirmDialog>
      <footer className={styles.footer}><span>NOT BORN. <em className={styles.made}>MADE.</em></span><span className={styles.footerLinks}><span className={styles.footerMode} tabIndex={0} data-tip={SHAPE_TIPS[data.mode]} aria-label={`${SHAPE_LABELS[data.mode]}: ${SHAPE_TIPS[data.mode]}`}>{SHAPE_LABELS[data.mode]}</span><button type="button" className={styles.footerKeys} onClick={showShortcuts}>Shortcuts</button><a href={`${__OPENWOD_REPO__}/releases/tag/v${appVersion}`} target="_blank" rel="noreferrer" title="Release notes">v{appVersion}</a><a className={styles.footerRepo} href={__OPENWOD_REPO__} target="_blank" rel="noreferrer" title="Source code on GitHub"><Icon name="github" size={15} />Source</a><a href={`${import.meta.env.BASE_URL}LICENSE`} target="_blank" rel="noreferrer" title="GNU General Public License, version 3">GPLv3</a></span></footer>
      <ShortcutsDialog dialog={shortcuts} preferences={preferences} />
      <ReleaseDialog release={releaseTold} running={data.serverVersion} onAnswer={answerRelease} />
    </main>
  </div>;
}
