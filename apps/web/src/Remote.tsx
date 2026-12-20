import { useEffect, useMemo, useRef, useState } from 'react';
import { displayTime } from '../../../packages/engine/src';
import { clockNow, commandOf, openRemoteFeed, outcomeText, REMOTE, remoteName, sendRemoteCommand, type RemoteControl, type RemoteFeed, type RemoteSession, type RemoteView } from './data/remote-control';
import { newId } from './ids';
import { Icon } from './Icon';
import shared from './App.module.css';
import styles from './Remote.module.css';

/**
 * The remote (ENG-16): this device as the buttons of a session another device runs. It shows what that device shows,
 * reduced to a phone's width, and sends Done, Switch, Pause, Resume, Start next block and the round counter. The
 * session stays where it is: this page holds no engine, no plan and no clock of its own, only the last view it was sent.
 */

/** A second tap that lands on the button the first one brought up is dropped, as on the running device. */
const TAP_GUARD_MS = 400;
const NOTE_MS = 5000;
const isDone = (control: RemoteControl) => control === 'done' || control.startsWith('done:');

/** The view's clock, counted on from the moment the running device read it. */
function Clock({ view, readAt, live }: { view: RemoteView; readAt: number; live: boolean }) {
  const { clock } = view;
  const node = useRef<HTMLDivElement>(null);
  const text = (now: number) => displayTime(clockNow(live ? clock : { ...clock, running: false }, now - readAt), clock.direction === 'up' ? 'floor' : 'ceil');
  useEffect(() => {
    const write = () => { const value = text(performance.now()); if (node.current && node.current.textContent !== value) node.current.textContent = value; };
    write();
    if (!live || !clock.running || clock.direction === 'still') return;
    const timer = setInterval(write, 200);
    return () => clearInterval(timer);
  });
  return <div ref={node} className={styles.clock} data-testid="remote-clock" aria-label="Clock">{text(performance.now())}</div>;
}

/** Keeps this device's screen on while a session moves, so the buttons are there when they are needed. */
function useScreenAwake(wanted: boolean) {
  useEffect(() => {
    if (!wanted || !('wakeLock' in navigator) || !window.isSecureContext) return;
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    const hold = () => { if (document.visibilityState !== 'visible') return; navigator.wakeLock.request('screen').then(value => { if (gone) void value.release(); else lock = value; }).catch(() => undefined); };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => { gone = true; document.removeEventListener('visibilitychange', hold); void lock?.release(); };
  }, [wanted]);
}

interface Shown { sessions: RemoteSession[]; at: number }

export function Remote() {
  const [shown, setShown] = useState<Shown>({ sessions: [], at: 0 });
  const [link, setLink] = useState<'connecting' | 'open' | 'down'>('connecting');
  const [chosen, setChosen] = useState<string>();
  const [pending, setPending] = useState<RemoteControl>();
  const [note, setNote] = useState('');
  /** A step has just come up: its Done is not taken yet, so the second tap of a double tap never lands on it. */
  const [guarded, setGuarded] = useState(false);

  useEffect(() => {
    if (!REMOTE) return;
    const feed: RemoteFeed = openRemoteFeed({ onSessions: sessions => setShown({ sessions, at: performance.now() }), onLink: setLink });
    return () => feed.close();
  }, []);

  const session = shown.sessions.find(item => item.id === chosen) ?? shown.sessions[0];
  const view = session?.view;
  const live = Boolean(session?.listening) && link === 'open';
  /** When the running device read the clock of the view in hand, on this device's own clock. */
  const readAt = shown.at - (session?.ageMs ?? 0);
  const step = view ? `${session!.id}/${view.occurrenceId}` : '';
  useEffect(() => { if (!step) return; setGuarded(true); const timer = setTimeout(() => setGuarded(false), TAP_GUARD_MS); return () => clearTimeout(timer); }, [step]);
  useScreenAwake(Boolean(view) && live && (view!.status === 'running' || view!.status === 'preparing'));
  useEffect(() => { if (!note) return; const timer = setTimeout(() => setNote(''), NOTE_MS); return () => clearTimeout(timer); }, [note]);

  const tap = (control: RemoteControl) => {
    if (!session || !view || pending || !live) return;
    if (isDone(control) && guarded) return;
    setPending(control);
    setNote('');
    void sendRemoteCommand(session.id, { id: newId(), occurrenceId: view.occurrenceId, from: remoteName(), ...commandOf(control) })
      .then(outcome => setNote(outcomeText(outcome, session.deviceLabel)))
      .finally(() => setPending(undefined));
  };
  const has = (control: RemoteControl) => Boolean(view?.controls.includes(control));
  const button = (control: RemoteControl, className: string, icon: Parameters<typeof Icon>[0]['name'], label: string) =>
    <button key={control} type="button" className={className} data-control={control} data-pending={pending === control || undefined} aria-disabled={(isDone(control) && guarded) || undefined} disabled={!live || pending !== undefined} onClick={() => tap(control)}><Icon name={pending === control ? 'loading' : icon} size={className === styles.big ? 26 : 18} />{label}</button>;

  const lanes = useMemo(() => (['A', 'B'] as const).flatMap(role => { const lane = view?.lanes?.[role]; return lane ? [{ role, lane }] : []; }), [view]);

  if (!REMOTE) return <section className={styles.remote}><p className={shared.notice} role="status">This copy of OpenWOD keeps everything in this browser, so it has no session on another device to be a remote for. <a href="#/">Back to the library</a>.</p></section>;

  return <section className={styles.remote} aria-label="Remote" data-tone={view?.tone} data-live={live}>
    {shown.sessions.length > 1 && <div className={styles.sessions} role="group" aria-label="Sessions">{shown.sessions.map(item => <button key={item.id} type="button" className={shared.quietButton} aria-pressed={item.id === session?.id} onClick={() => setChosen(item.id)}>{item.title} · {item.deviceLabel}</button>)}</div>}
    {!session ? <div className={styles.empty} role="status">
      <strong>{link === 'down' ? 'The household server is not reachable.' : link === 'connecting' ? 'Connecting…' : 'No session is running.'}</strong>
      {link === 'open' && <p>Start a workout on another device. It shows up here by itself.</p>}
    </div> : <>
      <header className={styles.head}>
        <span className={styles.eyebrow}>REMOTE · {session.deviceLabel}</span>
        <h1 data-testid="remote-title">{view?.block || session.title}</h1>
        {view?.position && <span className={styles.position}>{view.position}</span>}
      </header>
      {!live && <p className={shared.notice} role="status" data-testid="remote-away">{link !== 'open' ? 'The household server is not reachable. Trying again…' : `${session.deviceLabel} is not listening. Wake it, or open the session there.`}</p>}
      {view && <>
        <div className={styles.clockBlock}>
          <div className={styles.phase} role="status" data-testid="remote-phase">{view.phase}</div>
          <Clock view={view} readAt={readAt} live={live} />
          <div className={styles.caption}>{view.clock.caption}</div>
        </div>
        {(lanes.length > 0 || view.tasks) && <div className={styles.stage}>
          {view.heading && <div className={styles.heading}>{view.heading}</div>}
          {lanes.length > 0 && <div className={styles.lanes} data-count={lanes.length}>{lanes.map(({ role, lane }) => <article key={role} className={styles.lane} data-resting={lane.resting || undefined} data-athlete={role}>
            {view.pair && <div className={styles.athlete}><span className={styles.badge}>{role}</span><span>{view.names[role]}</span></div>}
            <h2 data-testid={`remote-movement-${role}`}>{lane.name}</h2>
            {lane.target && <div className={styles.target}>{lane.target}</div>}
            {lane.load && <div className={styles.load}>{lane.load}</div>}
            {lane.note && <p>{lane.note}</p>}
            {lane.state && <span className={styles.state}>{lane.state}</span>}
          </article>)}</div>}
          {view.tasks && <ol className={styles.tasks} data-pair={view.pair}>{view.tasks.map((task, index) => <li key={index}><span>{task.A}</span>{task.B !== undefined && <span>{task.B}</span>}</li>)}</ol>}
        </div>}
        <div className={styles.actions}>
          {has('done') && button('done', styles.big, 'check', view.doneLabel)}
          {has('done:A') && button('done:A', styles.big, 'check', `${view.names.A} done`)}
          {has('done:B') && button('done:B', styles.big, 'check', `${view.names.B} done`)}
          {has('switch') && button('switch', styles.big, 'switch', view.switchLabel)}
          {has('ready') && button('ready', styles.big, 'play', 'Start next block')}
          {has('resume') && button('resume', styles.big, 'play', 'Resume')}
          {view.counter && <div className={styles.counter} aria-label="Round counter"><span><strong data-testid="remote-rounds">{view.counter.rounds}</strong><small>rounds</small></span>{has('count:rep') && <span><strong data-testid="remote-reps">{view.counter.reps}</strong><small>reps</small></span>}</div>}
          {has('count:round') && button('count:round', styles.big, 'plus', 'Round')}
          {has('count:rep') && button('count:rep', styles.small, 'plus', 'Rep')}
          {has('undoCount') && button('undoCount', styles.small, 'undo', 'Undo')}
          {has('pause') && button('pause', styles.small, 'pause', 'Pause')}
        </div>
        {note && <p className={styles.note} role="alert">{note}</p>}
        {view.next && <div className={styles.next}><span>UP NEXT</span>{view.next}</div>}
      </>}
    </>}
  </section>;
}
