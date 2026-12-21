import { authEvents } from './data/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compileWorkout } from '../../../packages/domain/src/compiler';
import type { Workout } from '../../../packages/domain/src';
import { isQuickTimer } from '../../../packages/domain/src/quick-timer';
import { WorkoutEngine, type ClockValues, type Command, type CommandType, type Status } from '../../../packages/engine/src';
import type { SessionAthletes } from '../../../packages/engine/src/records';
import type { WorkoutAudio } from './audio';
import { newId } from './ids';
import { applyProgress, lastSaved, writeCheckpoint, writeProgress, WriteQueue, type Checkpoint, type CheckpointStatus, type Progress, type Recovery } from './data/checkpoints';
import { liveUplink, type LiveController } from './data/live-sessions';
import { hostLink, REMOTE, type HostLink, type RemoteCommand, type RemoteView, type RemoteViewDraft, type RemoteWatchers } from './data/remote-control';
import { REMOTE_COMMANDS } from '../../../packages/household/src/types';

declare global {
  interface Window {
    __openwodTest?: { advance: (ms: number) => void; snapshot: () => { projection: ReturnType<WorkoutEngine['project']>; clocks: ClockValues; events: WorkoutEngine['events'] }; command: (type: CommandType, extra?: Partial<Command>) => boolean; flushCheckpoints: () => Promise<void>; checkpointRevision: () => number };
  }
}

export interface WorkoutOptions {
  /** A checkpoint to restore instead of starting fresh; the engine comes back paused with reason `recovered`. */
  recovery?: Recovery;
  /** Who trains on this device now (UI-36), read once when a new session starts. */
  lineup?: () => SessionAthletes | undefined;
}

const PROGRESS_INTERVAL_MS = 1000;
/**
 * A double tap's second tap lands on whatever the first one brought up: the next task's Done, or Finish block where
 * Set done was. Done and Finish within this long of the start of the step on screen are taken as such a tap and
 * dropped. Measured on the session's own clock, so a browser test that advances it taps on as before.
 */
const TAP_GUARD_MS = 400;
/** While running, the progress record also goes to the household server this often (ENG-15), counted on the engine's clock. */
const UPLINK_INTERVAL_MS = 3000;

/** Hosts one engine per session: schedules its next deadline, feeds audio and clock subscribers, writes checkpoints, and owns platform concerns. */
export function useWorkout(workout: Workout, audio: WorkoutAudio, options: WorkoutOptions = {}) {
  // The recovery applies to the first engine only; later renders may drop it without restarting the session.
  const [recovery] = useState(options.recovery);
  /** A quick timer's cues name no movement (UI-30). Handed to the audio with every update, so no cue can come before it. */
  const nameless = isQuickTimer(workout);
  const clockOffset = useRef(0);
  const [session, setSession] = useState(0);
  const [checkpointStatus, setCheckpointStatus] = useState<CheckpointStatus>('unknown');
  // Browser tests advance only this injected clock; time spent waiting for UI or storage never moves it.
  const now = useCallback(() => __OPENWOD_TEST__ ? clockOffset.current : performance.now(), []);
  // One engine per (workout, session). Compile and session identity happen exactly once per session; a recovery only applies to the first.
  // `restoredRevision` is the revision a restored engine came back with: until it moves, no command has been taken since.
  const { engine, restoredRevision } = useMemo(() => {
    const plan = compileWorkout(workout);
    if (!recovery || session !== 0) return { engine: new WorkoutEngine(plan, now, newId()), restoredRevision: -1 };
    const restored = WorkoutEngine.fromSnapshot(plan, applyProgress(structuredClone(recovery.checkpoint.snapshot), recovery.progress), now);
    return { engine: restored, restoredRevision: restored.revision };
  }, [workout, session, recovery, now]);
  const startedAt = useRef<string | undefined>(recovery?.checkpoint.startedAt);
  // Who trains is fixed for a session exactly as its start is (ENG-17): taken from the device's lineup at the first save,
  // and from then on the session's own, through a reload, a recovery and a hand-over. A restored session keeps what its
  // checkpoint says, also when that is nobody (a page from before 1.10.0 wrote it): it is never filled in from the
  // device that happens to continue it.
  const [fixed, setFixed] = useState<{ athletes?: SessionAthletes } | undefined>(() => recovery ? { athletes: recovery.checkpoint.athletes } : undefined);
  const fixedNow = useRef(fixed);
  const readLineup = useRef(options.lineup);
  readLineup.current = options.lineup;
  // Checkpoints and progress records are written off the timing path (AT-16). Each queue keeps its own state, and the
  // player says it is not saving while either one's last write failed: a small progress record that still fits never
  // hides a checkpoint that does not.
  const queues = useMemo(() => {
    const states: Record<'checkpoint' | 'progress', CheckpointStatus> = { checkpoint: 'unknown', progress: 'unknown' };
    const report = (queue: keyof typeof states) => (status: CheckpointStatus) => {
      states[queue] = status;
      setCheckpointStatus(states.checkpoint === 'failed' || states.progress === 'failed' ? 'failed' : states.checkpoint === 'ok' || states.progress === 'ok' ? 'ok' : 'unknown');
    };
    return { checkpoint: new WriteQueue<Checkpoint>(writeCheckpoint, report('checkpoint')), progress: new WriteQueue<Progress>(writeProgress, report('progress')) };
  }, []);
  // The household server gets every checkpoint too and, every few seconds, the progress record, so another device can
  // continue the session (ENG-15). One uplink per session; the clock never waits for it, and a failed send is not this
  // device's storage failing. It answers when another device has taken the session, or has finished it already.
  const [elsewhere, setElsewhere] = useState<{ sessionId: string; controller?: LiveController }>();
  const uplink = useMemo(() => liveUplink({ onTakenOver: controller => setElsewhere({ sessionId: engine.sessionId, controller }), onFinished: () => setElsewhere({ sessionId: engine.sessionId }) }), [engine]);
  /** The session this player has handed over (another tab or device controls it): it writes and commands nothing any more. */
  const detached = useRef<string>(undefined);
  const lastCheckpoint = useRef<Checkpoint>(undefined);
  const lastProgress = useRef(0);
  const lastUplink = useRef(0);
  const checkpointRevision = useRef(-1);
  const [projected, setProjected] = useState(() => ({ engine, projection: engine.project(), revision: engine.revision }));
  if (projected.engine !== engine) setProjected({ engine, projection: engine.project(), revision: engine.revision });
  const projection = projected.projection;
  // The remote (ENG-16). The player hands over what its screen shows (publishRemote); it is sent on only while it is
  // what the engine holds, so a remote never sees a label of a step that has passed.
  const [watchers, setWatchers] = useState<RemoteWatchers>({ count: 0, labels: [] });
  const link = useRef<HostLink>(undefined);
  const remoteDraft = useRef<{ sessionId: string; revision: number; view: RemoteViewDraft }>(undefined);
  const remoteCommand = useRef<(command: RemoteCommand) => boolean>(() => false);
  const shownRevision = useRef(projected.revision);
  shownRevision.current = projected.revision;
  const [soundError, setSoundError] = useState('');
  const [wakeStatus, setWakeStatus] = useState('Checking screen wake');
  const revision = useRef(-1);
  const listeners = useRef(new Set<(clocks: ClockValues) => void>());
  const scheduleRef = useRef<() => void>(() => {});
  const lastNavigation = useRef(-Infinity);
  /**
   * A pause the host sends on its own (the page hidden, the player left, the session handed over). A boundary that is
   * already due is crossed first, so the pause names the occurrence that is current now and is never refused as stale.
   */
  const systemCommand = useCallback((type: 'pause', reason?: 'hidden') => {
    engine.tick();
    return engine.command({ id: newId(), occurrenceId: engine.occurrenceId, type, ...(reason ? { reason } : {}) });
  }, [engine]);
  // The player owns sound errors while mounted and hands the handler back to the app afterwards.
  useEffect(() => { const previous = audio.onError; audio.onError = setSoundError; return () => { audio.onError = previous; }; }, [audio]);

  /** Writes the checkpoint of the engine as it stands, on this device and to the household server. */
  const save = useCallback((status: Status) => {
    if (detached.current === engine.sessionId) return;
    if (['preparing', 'running'].includes(status)) startedAt.current ??= new Date().toISOString();
    if (!fixedNow.current) { const athletes = readLineup.current?.(); fixedNow.current = athletes ? { athletes } : {}; setFixed(fixedNow.current); }
    const athletes = fixedNow.current.athletes;
    // A restored session that has taken no command yet is still the save it came from: it keeps that save's time, so
    // another reload tells the same age, and after a hand-over the note of where it came from (ENG-12, ENG-15).
    const untouched = recovery && engine.revision === restoredRevision ? recovery : undefined;
    const checkpoint: Checkpoint = {
      sessionId: engine.sessionId, workoutId: workout.id, workoutRevision: workout.revision, workout, snapshot: engine.toJSON(), revision: engine.revision, status,
      savedAt: untouched ? lastSaved(untouched) : new Date().toISOString(), startedAt: startedAt.current, ...(athletes ? { athletes } : {}), ...(untouched?.checkpoint.handover ? { handover: untouched.checkpoint.handover } : {}),
    };
    checkpointRevision.current = engine.revision;
    lastCheckpoint.current = checkpoint;
    queues.checkpoint.push(checkpoint);
    // Written while the page is hidden (the pause of a hidden app), the send must outlive the page.
    uplink.push({ checkpoint, ...(document.hidden ? { keepalive: true } : {}) });
    lastProgress.current = lastUplink.current = now();
  }, [engine, restoredRevision, recovery, workout, queues, uplink, now]);

  /** Offers the household server what this device holds now. The uplink sends only what the server lacks, so asking again is free. */
  const offer = useCallback((keepalive: boolean) => {
    const checkpoint = lastCheckpoint.current;
    if (!checkpoint || checkpoint.sessionId !== engine.sessionId || detached.current === engine.sessionId) return;
    const { status } = engine.project();
    if (status === 'ready' || status === 'completed' || status === 'aborted') return;
    const progress: Progress | undefined = status === 'running' && checkpoint.revision === engine.revision ? { sessionId: engine.sessionId, checkpointRevision: engine.revision, ...engine.offsets(), savedAt: new Date().toISOString() } : undefined;
    uplink.push({ checkpoint, ...(progress ? { progress } : {}), ...(keepalive ? { keepalive } : {}) });
  }, [engine, uplink]);

  const refresh = useCallback(() => {
    // A horn's blast holds the clock at each boundary; other tones keep the plan's exact timing.
    engine.boundaryHoldMs = audio.boundaryHoldMs;
    // Out of view, a moving session pauses whenever it is looked at, not only when the page is hidden: a session
    // started or resumed while the page was already hidden would otherwise run on unseen.
    if (document.hidden && detached.current !== engine.sessionId && ['running', 'preparing'].includes(engine.project().status)) { systemCommand('pause', 'hidden'); audio.cancel(); }
    engine.tick();
    const next = engine.project();
    if (revision.current !== engine.revision) {
      revision.current = engine.revision;
      setProjected({ engine, projection: next, revision: engine.revision });
      if (next.status === 'completed' || next.status === 'aborted') uplink.end(engine.sessionId);
      else if (next.status !== 'ready') save(next.status);
    } else if (next.status === 'running' && detached.current !== engine.sessionId && now() - lastProgress.current >= PROGRESS_INTERVAL_MS) {
      lastProgress.current = now();
      const progress: Progress = { sessionId: engine.sessionId, checkpointRevision: engine.revision, ...engine.offsets(), savedAt: new Date().toISOString() };
      queues.progress.push(progress);
      if (lastCheckpoint.current?.revision === engine.revision && now() - lastUplink.current >= UPLINK_INTERVAL_MS) {
        lastUplink.current = now();
        uplink.push({ checkpoint: lastCheckpoint.current, progress });
        // A remote counts the clock on by itself; this sets it right again every few seconds.
        link.current?.publish();
      }
    }
    const clocks = engine.readClocks();
    if (!__OPENWOD_TEST__) audio.update(next, clocks, nameless);
    for (const listener of listeners.current) listener(clocks);
  }, [engine, audio, queues, uplink, save, now, nameless, systemCommand]);

  useEffect(() => {
    let frame = 0;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    revision.current = -1;
    const schedule = () => {
      if (deadline) clearTimeout(deadline);
      if (frame) cancelAnimationFrame(frame);
      refresh();
      // One timeout for the next semantic deadline; frames only repaint clocks in between. Open-ended manual work has no
      // deadline but its elapsed clocks still move, so frames continue while running.
      const live = () => engine.nextDeadline !== undefined || engine.project().status === 'running';
      if (!__OPENWOD_TEST__ && live() && !document.hidden && !disposed) {
        if (engine.nextDeadline !== undefined) deadline = setTimeout(schedule, Math.max(1, engine.nextDeadline - now()));
        const animate = () => {
          if (disposed || document.hidden) return;
          refresh();
          if (live()) frame = requestAnimationFrame(animate);
        };
        frame = requestAnimationFrame(animate);
      }
    };
    scheduleRef.current = schedule;
    schedule();
    const hidden = () => {
      if (document.hidden) {
        systemCommand('pause', 'hidden');
        audio.cancel();
      }
      schedule();
      // On the way out the browser finishes the send without the page; back in view, a send that failed is made up for.
      offer(document.hidden);
    };
    const leaving = () => offer(true);
    const online = () => offer(false);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leaving);
    window.addEventListener('online', online);
    // A checkpoint the server would not take while this device was signed out goes up when somebody signs in.
    authEvents.addEventListener('signin', online);
    if (__OPENWOD_TEST__) window.__openwodTest = {
      advance(ms) { clockOffset.current += ms; schedule(); },
      snapshot() { return { projection: engine.project(), clocks: engine.readClocks(), events: engine.events }; },
      command(type, extra = {}) { const accepted = engine.command({ id: newId(), occurrenceId: engine.occurrenceId, type, ...extra }); schedule(); return accepted; },
      flushCheckpoints: async () => { await queues.checkpoint.flush(); await queues.progress.flush(); await uplink.flush(); },
      checkpointRevision: () => checkpointRevision.current,
    };
    return () => { disposed = true; if (deadline) clearTimeout(deadline); cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', leaving); window.removeEventListener('online', online); authEvents.removeEventListener('signin', online); if (__OPENWOD_TEST__) delete window.__openwodTest; };
  }, [engine, refresh, offer, audio, queues, uplink, now, systemCommand]);

  // Leaving the player mid-session (Back, a link in the header) is a pause: the checkpoint says so at once, on this
  // device and on the server, and the library offers the session again (ENG-12). Only the unmount does this, whatever
  // the engine is by then, hence the ref.
  const leave = useRef(() => {});
  leave.current = () => { if (detached.current !== engine.sessionId && systemCommand('pause')) save('paused'); };
  useEffect(() => () => leave.current(), []);

  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let disposed = false;
    if (!('wakeLock' in navigator)) { setWakeStatus('Screen wake unavailable'); return; }
    if (!window.isSecureContext) { setWakeStatus('HTTPS needed for screen wake'); return; }
    // A session that stands still lets the screen sleep, unless a remote is open: a sleeping device could not hear its Resume.
    const held = ['preparing', 'running'].includes(projection.status) || (watchers.count > 0 && ['paused', 'awaitingReady'].includes(projection.status) && detached.current !== engine.sessionId);
    if (!held) { setWakeStatus('Screen wake ready'); return; }
    navigator.wakeLock.request('screen').then(value => {
      if (disposed) { void value.release(); return; }
      lock = value;
      setWakeStatus('Screen stays awake');
      value.addEventListener('release', () => { if (!disposed) setWakeStatus('Screen wake released'); });
    }).catch(() => { if (!disposed) setWakeStatus('Screen wake unavailable'); });
    return () => { disposed = true; void lock?.release(); };
  }, [projection.status, watchers.count, engine]);

  // A sound-mode change cancels queued cues and lets the next refresh schedule under the new mode.
  useEffect(() => { audio.cancel(); scheduleRef.current(); }, [audio, audio.mode]);
  useEffect(() => () => audio.cancel(), [audio]);

  /** Takes a command and says whether the engine accepted it. `from` is `remote` for one that came from another device (ENG-16). */
  const send = useCallback((type: CommandType, occurrenceId: string, extra: Pick<Command, 'athlete' | 'unit' | 'delta'> = {}, from: 'tap' | 'remote' = 'tap'): boolean => {
    if (detached.current === engine.sessionId) return false;
    if (['next', 'previous', 'nextSection', 'previousSection', 'switch', 'skipTurn', 'finish'].includes(type)) {
      if (performance.now() - lastNavigation.current < 350) return false;
      lastNavigation.current = performance.now();
    }
    if ((type === 'done' || type === 'finish') && occurrenceId === engine.occurrenceId && engine.offsets().phaseMs < TAP_GUARD_MS) return false;
    // Sound is unlocked by a gesture on this device, which a remote's command is not: it leaves the output as it is.
    if (from === 'tap') {
      if (['play', 'resume', 'ready'].includes(type)) { setSoundError(''); if (!__OPENWOD_TEST__) void audio.unlock(); }
      // Any other tap of the session may be the gesture that brings back sound an iOS interruption suspended.
      else if (!__OPENWOD_TEST__) audio.revive();
    }
    const accepted = engine.command({ id: newId(), occurrenceId, type, ...extra });
    scheduleRef.current();
    return accepted;
  }, [engine, audio]);

  // A remote's command is a tap from elsewhere: the same guards, the same engine, and only the commands a remote has.
  remoteCommand.current = command => {
    if (!(REMOTE_COMMANDS as readonly string[]).includes(command.type)) return false;
    return send(command.type, command.occurrenceId, { ...(command.athlete ? { athlete: command.athlete } : {}), ...(command.unit ? { unit: command.unit } : {}) }, 'remote');
  };
  // The stream the remotes' commands arrive on, for as long as the session is under way on this device.
  const underWay = !['ready', 'completed', 'aborted'].includes(projection.status);
  useEffect(() => {
    if (!REMOTE || !underWay) return;
    const sessionId = engine.sessionId;
    const view = (): RemoteView | undefined => {
      const held = remoteDraft.current;
      if (!held || held.sessionId !== sessionId || held.revision !== engine.revision || detached.current === sessionId) return undefined;
      const { clock, ...rest } = held.view;
      if (clock.direction === 'still') return { ...rest, clock: { ...clock, ms: Math.max(0, Math.round(clock.ms)), running: false } };
      const clocks = engine.readClocks(), status = engine.project().status;
      // What the colours follow is read with the clock, in the same instant: a remote counts both on together.
      const span = clock.timed && clocks.durationMs > 0 ? { span: { remainingMs: Math.max(0, Math.round(clocks.remainingMs)), durationMs: Math.round(clocks.durationMs) } } : {};
      return { ...rest, clock: { direction: clock.direction, caption: clock.caption, ms: Math.max(0, Math.round(clock.direction === 'down' ? clocks.remainingMs : clocks.sectionMs)), running: status === 'running' || status === 'preparing', ...span } };
    };
    const opened = hostLink({ sessionId, onCommand: command => remoteCommand.current(command), onWatchers: setWatchers, view, settled: () => uplink.flush() });
    link.current = opened;
    return () => { opened.close(); if (link.current === opened) link.current = undefined; setWatchers(current => current.count ? { count: 0, labels: [] } : current); };
  }, [engine, uplink, underWay]);
  /** The player's screen as a remote draws it. Sent on when a remote is open, and dropped when none is. */
  const publishRemote = useCallback((view: RemoteViewDraft) => {
    remoteDraft.current = { sessionId: engine.sessionId, revision: shownRevision.current, view };
    link.current?.publish();
  }, [engine]);

  const subscribeClock = useCallback((listener: (clocks: ClockValues) => void) => {
    listeners.current.add(listener);
    listener(engine.readClocks());
    return () => { listeners.current.delete(listener); };
  }, [engine]);

  // Train again is a new session: it starts at a new time, with whoever the device's lineup names then.
  const restart = useCallback(() => { audio.reset(); clockOffset.current = 0; startedAt.current = undefined; fixedNow.current = undefined; setFixed(undefined); setSession(value => value + 1); }, [audio]);

  /**
   * Hands the session over for good, to another tab (ENG-14) or another device (ENG-15): pauses, writes the last
   * checkpoint to this device, and from then on this player saves nothing and takes no command, so it can never
   * overwrite what the new controller writes. Resolves when this device's writes have settled.
   */
  const detach = useCallback(async () => {
    if (detached.current !== engine.sessionId) {
      systemCommand('pause');
      audio.cancel();
      scheduleRef.current();
      detached.current = engine.sessionId;
      link.current?.close();
    }
    await queues.checkpoint.flush(); await queues.progress.flush();
  }, [engine, audio, queues, systemCommand]);

  return {
    engine, plan: engine.plan, projection, send, subscribeClock, soundError, wakeStatus, restart, checkpointStatus, startedAt, detach,
    /** Who trains in this session once it has started: `athletes` is absent when nobody was picked. Undefined before the start. */
    lineup: fixed,
    /** The same as it stands this instant, for the record written when the session ends. */
    sessionAthletes: () => fixedNow.current?.athletes,
    /** The remotes open in the household (ENG-16), and the way the player's screen reaches them. */
    watchers, publishRemote,
    /** True while a restored session has taken no command since it was restored. */
    pristine: engine.revision === restoredRevision,
    /** The server's word that this session is another device's now (`controller`), or finished already (none). */
    elsewhere: elsewhere?.sessionId === engine.sessionId ? elsewhere : undefined,
  };
}
