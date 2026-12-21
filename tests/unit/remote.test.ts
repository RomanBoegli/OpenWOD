import { authEvents } from '../../apps/web/src/data/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import { compileWorkout } from '../../packages/domain/src/compiler';
import { WorkoutEngine } from '../../packages/engine/src';
import type { LiveSessionItem, RemoteCommand, RemoteReport, RemoteState, RemoteView, RemoteWatchers } from '../../packages/household/src/types';
import { createServer } from '../../apps/server/src/app';
import { RemoteHub, type Sink } from '../../apps/server/src/remote';
import { Store } from '../../apps/server/src/store';
import { ApiError, NetworkError } from '../../apps/web/src/data/client';
import { clockNow, commandOf, hostLink, outcomeText, remoteSessions, remoteWash, sendRemoteCommand } from '../../apps/web/src/data/remote-control';
import { openStream, type EventSourceLike } from '../../apps/web/src/data/stream';
import { onlyHere, qrPath, remoteAddress } from '../../apps/web/src/remote-qr';
import { parseRoute, REMOTE_HREF } from '../../apps/web/src/router';

const IPAD = { deviceId: 'device-ipad', deviceLabel: 'iPad · home screen' };
const MAC = { deviceId: 'device-mac', deviceLabel: 'Mac · Safari' };
const viewOf = (change: Partial<RemoteView> = {}): RemoteView => ({
  occurrenceId: 'occ-1', status: 'running', title: 'Fran', block: 'Fran', phase: 'Work · tap Done', tone: 'work', position: 'ROUND 1 / 3', heading: 'YOUR STATION', pair: false, names: { A: 'Athlete A', B: 'Athlete B' },
  lanes: { A: { name: 'Thruster', target: '21 reps', load: '43 (29) kg' } }, next: 'Pull-Up', controls: ['done', 'pause'], doneLabel: 'Done', switchLabel: 'Switch to Athlete A', clock: { ms: 42_000, direction: 'up', running: true, caption: 'ELAPSED · NO CAP' }, ...change,
});
const rowOf = (change: Partial<LiveSessionItem> = {}): LiveSessionItem => ({ id: 's1', workoutId: 'fran', title: 'Fran', status: 'running', activeMs: 0, revision: 1, savedAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', generation: 1, ...IPAD, ...change });
const command = (change: Partial<RemoteCommand> = {}): RemoteCommand => ({ id: 'c1', type: 'done', occurrenceId: 'occ-1', ...change });

/** A stream's end as the hub sees it: everything sent, and whether it was closed. */
function sink() {
  const sent: { event: string; data: unknown }[] = [];
  const state = { closed: false };
  const self: Sink = { send: (event, data) => { sent.push({ event, data: structuredClone(data) }); }, close: () => { state.closed = true; } };
  const of = <T,>(event: string) => sent.filter(item => item.event === event).map(item => item.data as T);
  return { sink: self, sent, of, last: <T,>(event: string) => of<T>(event).at(-1), get closed() { return state.closed; } };
}

describe('remote hub (ENG-16)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function harness() {
    const rows: LiveSessionItem[] = [rowOf()];
    let now = 1_000_000;
    const hub = new RemoteHub(() => rows, () => now, 3000);
    return { hub, rows, tick: (ms: number) => { now += ms; } };
  }

  it('tells a remote the state at once and again when the running device comes, reports or goes', () => {
    const { hub, tick } = harness();
    const phone = sink();
    const off = hub.attachRemote(phone.sink, 'iPhone · Safari');
    expect(phone.last<RemoteState>('state')!.sessions).toEqual([{ id: 's1', workoutId: 'fran', title: 'Fran', status: 'running', ...IPAD, listening: false }]);
    const ipad = sink();
    const gone = hub.attachHost('s1', IPAD.deviceId, ipad.sink);
    expect(ipad.last<RemoteWatchers>('remotes')).toEqual({ count: 1, labels: ['iPhone · Safari'] });
    expect(phone.last<RemoteState>('state')!.sessions[0].listening).toBe(true);
    hub.report('s1', IPAD.deviceId, viewOf());
    tick(250);
    hub.changed();
    expect(phone.last<RemoteState>('state')!.sessions[0]).toMatchObject({ listening: true, view: viewOf(), ageMs: 250 });
    gone();
    expect(phone.last<RemoteState>('state')!.sessions[0].listening).toBe(false);
    off();
    expect(hub.watchers()).toEqual({ count: 0, labels: [] });
  });

  it('tells the running device how many remotes watch, and never counts one twice', () => {
    const { hub } = harness();
    const ipad = sink();
    hub.attachHost('s1', IPAD.deviceId, ipad.sink);
    expect(ipad.last<RemoteWatchers>('remotes')).toEqual({ count: 0, labels: [] });
    const first = hub.attachRemote(sink().sink, 'iPhone · Safari');
    const second = hub.attachRemote(sink().sink, 'iPhone · Safari');
    expect(ipad.last<RemoteWatchers>('remotes')).toEqual({ count: 2, labels: ['iPhone · Safari'] });
    first(); first();
    expect(ipad.last<RemoteWatchers>('remotes')).toEqual({ count: 1, labels: ['iPhone · Safari'] });
    second();
    expect(ipad.last<RemoteWatchers>('remotes')).toEqual({ count: 0, labels: [] });
  });

  it('sends a command to the running device and answers with what that device did', async () => {
    const { hub } = harness();
    const ipad = sink();
    hub.attachHost('s1', IPAD.deviceId, ipad.sink);
    const taken = hub.command('s1', IPAD, command({ id: 'c1' }));
    expect(ipad.of<RemoteCommand>('command')).toEqual([command({ id: 'c1' })]);
    hub.report('s1', IPAD.deviceId, viewOf({ occurrenceId: 'occ-2' }), [{ id: 'c1', accepted: true }]);
    await expect(taken).resolves.toBe(true);
    const refused = hub.command('s1', IPAD, command({ id: 'c2' }));
    hub.report('s1', IPAD.deviceId, undefined, [{ id: 'c2', accepted: false }]);
    await expect(refused).resolves.toBe(false);
  });

  it('refuses a command at once when the controlling device holds no stream, and after three seconds when it does not answer', async () => {
    const { hub, rows } = harness();
    await expect(hub.command('s1', IPAD, command())).rejects.toMatchObject({ status: 409, code: 'CONTROLLER_AWAY' });
    const ipad = sink();
    hub.attachHost('s1', IPAD.deviceId, ipad.sink);
    // The session was handed to the Mac: the iPad's stream is not the controller's any more.
    rows[0] = rowOf(MAC);
    await expect(hub.command('s1', MAC, command())).rejects.toMatchObject({ status: 409, code: 'CONTROLLER_AWAY' });
    expect(ipad.of('command')).toEqual([]);
    rows[0] = rowOf();
    const silent = hub.command('s1', IPAD, command({ id: 'c9' }));
    const outcome = expect(silent).rejects.toMatchObject({ status: 504, code: 'CONTROLLER_SILENT' });
    await expect(hub.command('s1', IPAD, command({ id: 'c9' }))).rejects.toMatchObject({ code: 'COMMAND_REPEATED' });
    vi.advanceTimersByTime(3000);
    await outcome;
    // An answer that comes after the wait is over is nobody's.
    expect(() => hub.report('s1', IPAD.deviceId, undefined, [{ id: 'c9', accepted: true }])).not.toThrow();
  });

  it('shows a view only while the device that sent it controls the session, and forgets it with the session', () => {
    const { hub, rows } = harness();
    const phone = sink();
    hub.attachRemote(phone.sink, 'iPhone · Safari');
    hub.attachHost('s1', IPAD.deviceId, sink().sink);
    hub.report('s1', IPAD.deviceId, viewOf());
    expect(phone.last<RemoteState>('state')!.sessions[0].view).toEqual(viewOf());
    rows[0] = rowOf(MAC);
    hub.changed();
    expect(phone.last<RemoteState>('state')!.sessions[0]).toEqual({ id: 's1', workoutId: 'fran', title: 'Fran', status: 'running', ...MAC, listening: false });
    rows.length = 0;
    hub.changed();
    expect(phone.last<RemoteState>('state')).toEqual({ sessions: [] });
    rows.push(rowOf());
    hub.changed();
    expect(phone.last<RemoteState>('state')!.sessions[0].view).toBeUndefined();
  });

  it('replaces a device\'s stream when it opens another, pings every stream, and ends them all when the server closes', async () => {
    const { hub } = harness();
    const first = sink(), second = sink(), phone = sink();
    const offFirst = hub.attachHost('s1', IPAD.deviceId, first.sink);
    hub.attachHost('s1', IPAD.deviceId, second.sink);
    expect(first.closed).toBe(true);
    // The close of the stream that was replaced must not take the new one down with it.
    offFirst();
    hub.attachRemote(phone.sink, '');
    expect(phone.last<RemoteState>('state')!.sessions[0].listening).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(second.of('ping')).toHaveLength(1);
    expect(phone.of('ping')).toHaveLength(1);
    const waiting = hub.command('s1', IPAD, command());
    const ended = expect(waiting).rejects.toMatchObject({ status: 503 });
    hub.close();
    await ended;
    expect(second.closed).toBe(true);
    expect(phone.closed).toBe(true);
  });
});

/** Reads the events of an event stream as they arrive. */
function events(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const queue: { event: string; data: unknown }[] = [];
  const next = async (name: string): Promise<unknown> => {
    for (;;) {
      const at = queue.findIndex(item => item.event === name);
      if (at >= 0) { const [found] = queue.splice(0, at + 1).slice(-1); return found.data; }
      const { done, value } = await reader.read();
      if (done) throw new Error(`The stream ended before a "${name}" event.`);
      buffer += decoder.decode(value, { stream: true });
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) queue.push({ event, data: JSON.parse(data) });
      }
    }
  };
  return { next, ended: async () => { for (;;) { const { done } = await reader.read(); if (done) return true; } } };
}

describe('remote routes (ENG-16)', () => {
  async function household(scopes = false) {
    const { store } = await Store.open(':memory:');
    const server = await createServer({ webRoot: '/does-not-exist', store, scopes });
    const origin = await server.listen({ host: '127.0.0.1', port: 0 });
    const call = async (method: 'GET' | 'PUT' | 'POST', path: string, payload?: object) => {
      const response = await fetch(`${origin}/api/v1${path}`, { method, ...(payload ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) } : {}) });
      const text = await response.text();
      return { status: response.status, body: (text ? JSON.parse(text) : undefined) as Record<string, unknown> & { error?: { code: string; controller?: unknown } } };
    };
    const open = async (path: string) => { const response = await fetch(`${origin}/api/v1${path}`); expect(response.headers.get('content-type')).toContain('text/event-stream'); return events(response); };
    /** A live session of Fran, twelve seconds in, on the iPad. */
    const start = async (id = 's1') => {
      const fran = bundledWorkout('fran');
      let now = 0;
      const engine = new WorkoutEngine(compileWorkout(fran), () => now, id);
      engine.command({ type: 'play', id: `${id}:1`, occurrenceId: engine.occurrenceId });
      now = 12_000; engine.tick();
      const checkpoint = { sessionId: id, workoutId: fran.id, workoutRevision: fran.revision, workout: fran, snapshot: engine.toJSON(), revision: engine.revision, status: engine.project().status, savedAt: '2026-12-20T10:00:12.000Z', startedAt: '2026-12-20T10:00:00.000Z' };
      expect((await call('PUT', `/live-sessions/${id}`, { ...IPAD, checkpoint })).status).toBe(201);
    };
    return { server, store, origin, call, open, start };
  }

  it('carries a tap from the remote to the running device and that device\'s answer and view back', async () => {
    const { server, call, open, start } = await household();
    try {
      await start();
      const phone = await open('/remote/stream?deviceLabel=iPhone');
      expect(await phone.next('state')).toMatchObject({ sessions: [{ id: 's1', title: 'Fran', ...IPAD, listening: false }] });
      // Nobody listens yet: the tap is refused at once and says who is away.
      const away = await call('POST', '/live-sessions/s1/remote/commands', command());
      expect(away.status).toBe(409);
      expect(away.body.error).toMatchObject({ code: 'CONTROLLER_AWAY' });

      const ipad = await open(`/live-sessions/s1/remote/host?deviceId=${IPAD.deviceId}`);
      expect(await ipad.next('remotes')).toEqual({ count: 1, labels: ['iPhone'] });
      expect(await phone.next('state')).toMatchObject({ sessions: [{ listening: true }] });
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: viewOf() } satisfies RemoteReport)).status).toBe(204);
      expect(await phone.next('state')).toMatchObject({ sessions: [{ listening: true, view: viewOf() }] });

      // Since 1.10.0 the view says what its colours follow, and a view without it, from a page loaded before, is taken as before.
      const timed = viewOf({ clock: { ...viewOf().clock, span: { remainingMs: 10_000, durationMs: 40_000 } } });
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: timed })).status).toBe(204);
      expect(await phone.next('state')).toMatchObject({ sessions: [{ view: { clock: { span: { remainingMs: 10_000, durationMs: 40_000 } } } }] });
      for (const span of [{ remainingMs: -1, durationMs: 40_000 }, { remainingMs: 10_000, durationMs: 0 }, { remainingMs: 10_000 }, { remainingMs: 10_000, durationMs: 40_000, extra: 1 }]) {
        expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: { ...viewOf(), clock: { ...viewOf().clock, span } } })).status).toBe(400);
      }

      const tap = call('POST', '/live-sessions/s1/remote/commands', command({ id: 'tap-1', from: 'iPhone' }));
      expect(await ipad.next('command')).toEqual(command({ id: 'tap-1', from: 'iPhone' }));
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: viewOf({ occurrenceId: 'occ-2' }), handled: [{ id: 'tap-1', accepted: true }] })).status).toBe(204);
      expect(await tap).toEqual({ status: 200, body: { accepted: true } });
      expect(await phone.next('state')).toMatchObject({ sessions: [{ view: { occurrenceId: 'occ-2' } }] });
    } finally { await server.close(); }
  });

  it('takes a report from the controlling device alone and only the commands a remote has', async () => {
    const { server, call, start } = await household();
    try {
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: viewOf() })).status).toBe(404);
      expect((await call('POST', '/live-sessions/s1/remote/commands', command())).status).toBe(404);
      await start();
      const other = await call('PUT', '/live-sessions/s1/remote/view', { deviceId: MAC.deviceId, view: viewOf() });
      expect(other.status).toBe(409);
      expect(other.body.error).toMatchObject({ code: 'SESSION_TAKEN_OVER', controller: { ...IPAD, generation: 1 } });
      // Ending a session, skipping and nudging stay with the device that runs it.
      for (const type of ['stop', 'next', 'nudge', 'play', 'finish']) expect((await call('POST', '/live-sessions/s1/remote/commands', { ...command(), type })).status).toBe(400);
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: { ...viewOf(), controls: ['stop'] } })).status).toBe(400);
      expect((await call('PUT', '/live-sessions/s1/remote/view', { deviceId: IPAD.deviceId, view: { ...viewOf(), title: 'x'.repeat(161) } })).status).toBe(400);
    } finally { await server.close(); }
  });

  it('tells the remotes when a session is handed over or ends, and closes with streams still open', async () => {
    const { server, call, open, start } = await household();
    await start();
    const phone = await open('/remote/stream');
    await phone.next('state');
    expect((await call('POST', '/live-sessions/s1/claim', MAC)).status).toBe(200);
    expect(await phone.next('state')).toMatchObject({ sessions: [{ id: 's1', ...MAC, listening: false }] });
    const gone = await fetch(`${server.listeningOrigin}/api/v1/live-sessions/s1`, { method: 'DELETE' });
    expect(gone.status).toBe(204);
    expect(await phone.next('state')).toEqual({ sessions: [] });
    await server.close();
    expect(await phone.ended()).toBe(true);
  });

  it('keeps the households of a test server apart on its streams too, by the scope in the query', async () => {
    const { server, origin, open } = await household(true);
    try {
      const fran = bundledWorkout('fran');
      const engine = new WorkoutEngine(compileWorkout(fran), () => 0, 's1');
      engine.command({ type: 'play', id: 's1:1', occurrenceId: engine.occurrenceId });
      const checkpoint = { sessionId: 's1', workoutId: fran.id, workoutRevision: fran.revision, workout: fran, snapshot: engine.toJSON(), revision: engine.revision, status: engine.project().status, savedAt: '2026-12-20T10:00:12.000Z' };
      const put = await fetch(`${origin}/api/v1/live-sessions/s1`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-openwod-scope': 'one' }, body: JSON.stringify({ ...IPAD, checkpoint }) });
      expect(put.status).toBe(201);
      expect(await (await open('/remote/stream?scope=one')).next('state')).toMatchObject({ sessions: [{ id: 's1' }] });
      expect(await (await open('/remote/stream?scope=two')).next('state')).toEqual({ sessions: [] });
    } finally { await server.close(); }
  });
});

/** An EventSource a test drives by hand. */
class FakeSource implements EventSourceLike {
  static all: FakeSource[] = [];
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  constructor(readonly url: string) { FakeSource.all.push(this); }
  addEventListener(type: string, listener: (event: MessageEvent) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  close() { this.closed = true; this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.({} as Event); }
  emit(type: string, data: unknown) { for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) } as MessageEvent); }
  fail(readyState: 0 | 2) { this.readyState = readyState; this.onerror?.({} as Event); }
  static get last(): FakeSource { return FakeSource.all.at(-1)!; }
}

/** The page's events a stream listens to, so a test can bring the page back into view. */
function page() {
  const listeners = new Map<string, Set<() => void>>();
  const target = { addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); }, removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); } };
  vi.stubGlobal('document', { ...target, visibilityState: 'visible' });
  vi.stubGlobal('window', target);
  return { fire: (type: string) => { for (const listener of listeners.get(type) ?? []) listener(); }, count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0) };
}

describe('event stream', () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSource.all = []; });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const create = (url: string) => new FakeSource(url);

  it('hands on the events asked for and says when it is up', () => {
    page();
    const heard: [string, unknown][] = [];
    const states: string[] = [];
    const stream = openStream('/api/v1/x', ['state'], { onEvent: (event, data) => heard.push([event, data]), onOpen: () => states.push('open'), onDown: () => states.push('down') }, { create });
    FakeSource.last.open();
    FakeSource.last.emit('state', { sessions: [] });
    FakeSource.last.emit('ping', {});
    expect(heard).toEqual([['state', { sessions: [] }]]);
    expect(states).toEqual(['open']);
    stream.close();
    expect(FakeSource.last.closed).toBe(true);
  });

  it('opens a new connection when the browser gave up, when nothing was heard for 25 seconds, and when the page comes back', () => {
    const tab = page();
    const states: string[] = [];
    const stream = openStream('/api/v1/x', ['state'], { onEvent: () => undefined, onOpen: () => states.push('open'), onDown: () => states.push('down') }, { create });
    FakeSource.last.open();
    // A dropped connection the browser retries itself: nothing to do but say so.
    FakeSource.last.fail(0);
    expect(FakeSource.all).toHaveLength(1);
    FakeSource.last.open();
    // An HTTP error closes an EventSource for good.
    FakeSource.last.fail(2);
    vi.advanceTimersByTime(1000);
    expect(FakeSource.all).toHaveLength(2);
    FakeSource.last.open();
    // Pings keep it; silence does not.
    vi.advanceTimersByTime(20_000);
    FakeSource.last.emit('ping', {});
    vi.advanceTimersByTime(20_000);
    expect(FakeSource.all).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    expect(FakeSource.all).toHaveLength(3);
    expect(FakeSource.all[1].closed).toBe(true);
    // Down and back in view: at once, without waiting for a timer.
    tab.fire('visibilitychange');
    expect(FakeSource.all).toHaveLength(4);
    FakeSource.last.open();
    tab.fire('visibilitychange');
    expect(FakeSource.all).toHaveLength(4);
    expect(states).toEqual(['open', 'down', 'open', 'down', 'open', 'down', 'open']);
    stream.close();
    expect(tab.count()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(FakeSource.all).toHaveLength(4);
  });

  it('stays down while the device is signed out, asks who it is after two failures in a row, and opens with the sign-in', () => {
    page();
    let out = false;
    let asked = 0;
    const states: string[] = [];
    const stream = openStream('/api/v1/x', ['state'], { onEvent: () => undefined, onOpen: () => states.push('open'), onDown: () => states.push('down') }, { create, signedOut: () => out, askLogin: () => { asked++; } });
    FakeSource.last.open();
    // An EventSource never says why it failed: the first failure may be anything, the second in a row asks the server.
    FakeSource.last.fail(2);
    expect(asked).toBe(0);
    vi.advanceTimersByTime(1000);
    FakeSource.last.fail(2);
    expect(asked).toBe(1);
    // The answer: signed out. The next try opens nothing, and no later one does either.
    out = true;
    vi.advanceTimersByTime(5000);
    expect(FakeSource.all).toHaveLength(2);
    vi.advanceTimersByTime(120_000);
    expect(FakeSource.all).toHaveLength(2);
    // Somebody signs in: the stream opens at once.
    out = false;
    authEvents.dispatchEvent(new Event('signin'));
    expect(FakeSource.all).toHaveLength(3);
    FakeSource.last.open();
    expect(states).toEqual(['open', 'down', 'open']);
    stream.close();
    authEvents.dispatchEvent(new Event('signin'));
    expect(FakeSource.all).toHaveLength(3);
  });
});

describe('the running device\'s link (ENG-16)', () => {
  beforeEach(() => { FakeSource.all = []; page(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  function harness(answer: (command: RemoteCommand) => boolean = () => true) {
    const reports: RemoteReport[] = [];
    const failures: unknown[] = [];
    const applied: RemoteCommand[] = [];
    const watchers: RemoteWatchers[] = [];
    let view: RemoteView | undefined = viewOf();
    const link = hostLink({
      sessionId: 's1', device: () => IPAD.deviceId, settled: async () => undefined, wait: async () => undefined, stream: { create: url => new FakeSource(url) },
      onCommand: received => { applied.push(received); return answer(received); }, onWatchers: value => watchers.push(value), view: () => view,
      report: async (_id, body) => { reports.push(structuredClone(body)); const failure = failures.shift(); if (failure) throw failure; },
    });
    const source = FakeSource.last;
    source.open();
    return { link, source, reports, failures, applied, watchers, setView: (next: RemoteView | undefined) => { view = next; } };
  }

  it('opens its stream for the session and sends a view only while a remote watches', async () => {
    const { link, source, reports, watchers, setView } = harness();
    expect(source.url).toBe('/api/v1/live-sessions/s1/remote/host?deviceId=device-ipad');
    link.publish();
    await link.idle();
    expect(reports).toEqual([]);
    source.emit('remotes', { count: 1, labels: ['iPhone · Safari'] });
    await link.idle();
    expect(watchers).toEqual([{ count: 1, labels: ['iPhone · Safari'] }]);
    expect(reports).toEqual([{ deviceId: IPAD.deviceId, view: viewOf() }]);
    setView(viewOf({ occurrenceId: 'occ-2' }));
    link.publish();
    await link.idle();
    expect(reports.at(-1)).toEqual({ deviceId: IPAD.deviceId, view: viewOf({ occurrenceId: 'occ-2' }) });
    // The screen is behind the engine for a moment: nothing is sent rather than a view of a step that has passed.
    setView(undefined);
    link.publish();
    await link.idle();
    expect(reports).toHaveLength(2);
    source.emit('remotes', { count: 0, labels: [] });
    setView(viewOf());
    link.publish();
    await link.idle();
    expect(reports).toHaveLength(2);
    link.close();
    expect(source.closed).toBe(true);
  });

  it('applies a command once, answers it, and answers a repeat from memory', async () => {
    const { link, source, reports, applied } = harness(received => received.id !== 'late');
    source.emit('command', command({ id: 'tap-1' }));
    source.emit('command', command({ id: 'tap-1' }));
    source.emit('command', command({ id: 'late' }));
    // Not a command a remote has, and not a command at all.
    source.emit('command', { id: 'x', type: 'stop', occurrenceId: 'occ-1' });
    source.emit('command', { nonsense: true });
    await link.idle();
    expect(applied.map(item => item.id)).toEqual(['tap-1', 'late']);
    expect(reports.flatMap(report => report.handled ?? [])).toEqual([{ id: 'tap-1', accepted: true }, { id: 'tap-1', accepted: true }, { id: 'late', accepted: false }]);
    // No remote watches by this link's account, so the answers travel without a view.
    expect(reports.every(report => report.view === undefined)).toBe(true);
  });

  it('sends an answer again after a failed send and gives up on a refusal', async () => {
    const { link, source, reports, failures } = harness();
    failures.push(new NetworkError());
    source.emit('command', command({ id: 'tap-1' }));
    await link.idle();
    expect(reports.map(report => report.handled)).toEqual([[{ id: 'tap-1', accepted: true }], [{ id: 'tap-1', accepted: true }]]);
    failures.push(new ApiError(409, 'SESSION_TAKEN_OVER', 'This session continues on Mac · Safari.'));
    source.emit('command', command({ id: 'tap-2' }));
    await link.idle();
    expect(reports).toHaveLength(3);
  });

  it('counts no remote while its stream is down', () => {
    const { source, watchers } = harness();
    source.emit('remotes', { count: 2, labels: ['iPhone · Safari'] });
    source.fail(0);
    expect(watchers.at(-1)).toEqual({ count: 0, labels: [] });
  });
});

describe('remote helpers (ENG-16)', () => {
  it('turns a control into its command', () => {
    expect(commandOf('done')).toEqual({ type: 'done' });
    expect(commandOf('done:B')).toEqual({ type: 'done', athlete: 'B' });
    expect(commandOf('count:rep')).toEqual({ type: 'count', unit: 'rep' });
    expect(commandOf('undoCount')).toEqual({ type: 'undoCount' });
    expect(commandOf('ready')).toEqual({ type: 'ready' });
  });

  it('draws the training view\'s colours from the span a view carries: the pulse, the marks and the ring, counted on like the clock', () => {
    const marks = { amberMs: 10_000, redMs: 3000 };
    const clock = (remainingMs: number, running = true) => ({ ms: remainingMs, direction: 'down' as const, running, caption: '', span: { remainingMs, durationMs: 40_000 } });
    // Without a span there is nothing to follow: no pulse, no mark, a full ring.
    expect(remoteWash({ ms: 30_000, direction: 'up', running: true, caption: '' }, 5000, marks)).toEqual({ drained: 0, amber: 0, red: 0, warning: 'normal', fraction: 1 });
    expect(remoteWash(clock(30_000), 0, marks)).toEqual({ drained: .25, amber: 0, red: 0, warning: 'normal', fraction: .75 });
    // Counted on by the time since the view was read, exactly as the running device's own clock would have it.
    expect(remoteWash(clock(30_000), 10_000, marks)).toMatchObject({ drained: .5, warning: 'normal', fraction: .5 });
    const marked = remoteWash(clock(30_000), 21_500, marks);
    expect(marked).toMatchObject({ warning: 'amber', amber: 1, red: 0 });
    expect(marked.drained).toBeCloseTo(.7875);
    expect(remoteWash(clock(30_000), 28_500, marks)).toMatchObject({ warning: 'red', amber: 1, red: 1 });
    // Never past the end, and a paused view stands where it was read.
    expect(remoteWash(clock(30_000), 90_000, marks)).toMatchObject({ drained: 1, fraction: 0, warning: 'red' });
    expect(remoteWash(clock(10_000, false), 60_000, marks)).toEqual({ drained: .75, amber: 0, red: 0, warning: 'amber', fraction: .25 });
    // The household's own marks move the turn: eight seconds before the end is past a mark at ten and before one at five.
    expect(remoteWash(clock(30_000), 22_000, marks).warning).toBe('amber');
    expect(remoteWash(clock(30_000), 22_000, { amberMs: 5000, redMs: 3000 }).warning).toBe('normal');
  });

  it('counts a view\'s clock on from when it was read, and leaves a standing one alone', () => {
    expect(clockNow({ ms: 30_000, direction: 'down', running: true, caption: '' }, 1200)).toBe(28_800);
    expect(clockNow({ ms: 500, direction: 'down', running: true, caption: '' }, 1200)).toBe(0);
    expect(clockNow({ ms: 30_000, direction: 'up', running: true, caption: '' }, 1200)).toBe(31_200);
    expect(clockNow({ ms: 30_000, direction: 'down', running: false, caption: '' }, 1200)).toBe(30_000);
    expect(clockNow({ ms: 30_000, direction: 'still', running: true, caption: '' }, 1200)).toBe(30_000);
  });

  it('says what became of a tap', async () => {
    const outcome = (result: (() => Promise<{ accepted: boolean }>)) => sendRemoteCommand('s1', command(), result);
    expect(await outcome(async () => ({ accepted: true }))).toBe('taken');
    expect(await outcome(async () => ({ accepted: false }))).toBe('refused');
    expect(await outcome(async () => { throw new ApiError(409, 'CONTROLLER_AWAY', 'x'); })).toBe('away');
    expect(await outcome(async () => { throw new ApiError(504, 'CONTROLLER_SILENT', 'x'); })).toBe('silent');
    expect(await outcome(async () => { throw new ApiError(404, 'NOT_FOUND', 'x'); })).toBe('gone');
    expect(await outcome(async () => { throw new NetworkError(); })).toBe('offline');
    // A server that asks for a sign-in refused nothing: the remote says so instead of "the session had moved on".
    expect(await outcome(async () => { throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to the household server.'); })).toBe('signedOut');
    expect(outcomeText('signedOut', 'iPad')).toBe('This device is signed out. Sign in to go on.');
    expect(outcomeText('taken', 'iPad')).toBe('');
    expect(outcomeText('away', 'iPad · home screen')).toBe('iPad · home screen is not listening. Wake it, or open the session there.');
  });

  it('offers the sessions other devices run and never this device\'s own', () => {
    const state: RemoteState = { sessions: [{ id: 's1', workoutId: 'fran', title: 'Fran', status: 'running', ...IPAD, listening: true }, { id: 's2', workoutId: 'fran', title: 'Fran', status: 'paused', ...MAC, listening: false }] };
    expect(remoteSessions(state, MAC.deviceId).map(session => session.id)).toEqual(['s1']);
    expect(remoteSessions(undefined, MAC.deviceId)).toEqual([]);
  });

  it('has one address for every session, and knows an address no other device can reach', () => {
    expect(parseRoute(REMOTE_HREF)).toEqual({ name: 'remote' });
    expect(parseRoute('#/remote/')).toEqual({ name: 'remote' });
    expect(remoteAddress({ origin: 'https://10.10.10.11:8321', pathname: '/' })).toBe('https://10.10.10.11:8321/#/remote');
    expect(onlyHere('localhost')).toBe(true);
    expect(onlyHere('127.0.0.1')).toBe(true);
    expect(onlyHere('10.10.10.11')).toBe(false);
    expect(onlyHere('openwod.example.org')).toBe(false);
  });

  it('draws a QR code with its quiet zone and its three finder patterns', () => {
    const { size, d } = qrPath('https://10.10.10.11:8321/#/remote');
    // Version 3 holds this address at the medium correction level: 29 modules and four of quiet zone on each side.
    expect(size).toBe(37);
    const dark = new Set([...d.matchAll(/M(\d+),(\d+)h1v1h-1z/g)].map(match => `${match[1]},${match[2]}`));
    expect(d.replace(/M\d+,\d+h1v1h-1z/g, '')).toBe('');
    // A finder pattern: a dark 7 by 7 ring, a light ring inside it, a dark 3 by 3 core.
    const finder = (left: number, top: number) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3)); expect(dark.has(`${left + x},${top + y}`), `${left + x},${top + y}`).toBe(ring !== 2); } };
    finder(4, 4); finder(size - 11, 4); finder(4, size - 11);
    for (const key of dark) { const [x, y] = key.split(',').map(Number); expect(x >= 4 && x < size - 4 && y >= 4 && y < size - 4).toBe(true); }
  });
});
