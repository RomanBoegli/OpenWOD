import { Type } from '@sinclair/typebox';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { compileSchema, issuesOf, WorkoutValidationError } from '../../../packages/domain/src/validate';
import { REMOTE_COMMANDS, REMOTE_CONTROLS, type LiveSessionItem, type RemoteCommand, type RemoteHandled, type RemoteReport, type RemoteSession, type RemoteState, type RemoteView, type RemoteWatchers } from '../../../packages/household/src/types';
import type { AccessRoutes } from './access';
import { ApiError, NotFoundError } from './errors';
import type { Store } from './store';

/**
 * The remote (ENG-16): a second device sends Done, Switch, Pause and a few more to the session another device runs.
 * The server only relays. The running device holds one event stream open and hears each command on it at once; it
 * answers with what it did and with its view, which goes on to every open remote. Nothing is stored: a restart of the
 * server loses no session, only the connections, and those come back by themselves.
 */

/** One open event stream. `send` never throws: a connection that is gone is found by its close. */
export interface Sink { send: (event: string, data: unknown) => void; close: () => void }

/** How long a command waits for the running device's answer before its remote is told that none came. */
export const COMMAND_TIMEOUT_MS = 3000;
/** Every stream hears this often that it is alive; a client that hears nothing for a while opens a new one. */
export const PING_MS = 10_000;
const MAX_REMOTES = 24;
const MAX_PENDING = 32;

interface HostEntry { deviceId: string; sink: Sink }
interface ViewEntry { deviceId: string; view: RemoteView; at: number }
interface Pending { sessionId: string; resolve: (accepted: boolean) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
interface RemoteEntry { sink: Sink; label: string }

export class RemoteHub {
  private readonly hosts = new Map<string, HostEntry>();
  private readonly views = new Map<string, ViewEntry>();
  private readonly pending = new Map<string, Pending>();
  private readonly remotes = new Set<RemoteEntry>();
  private ping: ReturnType<typeof setInterval> | undefined;

  /** `live` reads the household's live sessions; `now` is the server's clock in milliseconds. */
  constructor(private readonly live: () => LiveSessionItem[], private readonly now: () => number = Date.now, private readonly timeoutMs: number = COMMAND_TIMEOUT_MS) {}

  private get streams(): number { return this.hosts.size + this.remotes.size; }
  private beat(): void {
    if (this.streams && !this.ping) { this.ping = setInterval(() => { for (const { sink } of this.hosts.values()) sink.send('ping', {}); for (const { sink } of this.remotes) sink.send('ping', {}); }, PING_MS); this.ping.unref?.(); }
    else if (!this.streams && this.ping) { clearInterval(this.ping); this.ping = undefined; }
  }

  watchers(): RemoteWatchers { return { count: this.remotes.size, labels: [...new Set([...this.remotes].map(remote => remote.label).filter(Boolean))].slice(0, 8) }; }

  /** What every remote is shown: the live sessions, whether each one's device listens, and that device's last view. */
  state(): RemoteState {
    const at = this.now();
    // A datastore that was closed under its hub (a test scope that made room for another) has no sessions any more.
    let rows: LiveSessionItem[];
    try { rows = this.live(); } catch { rows = []; }
    // What belonged to a session that is over goes with it, unless its device still holds a stream for it.
    const alive = new Set(rows.map(row => row.id));
    for (const id of this.views.keys()) if (!alive.has(id)) this.views.delete(id);
    return {
      sessions: rows.map((row): RemoteSession => {
        const host = this.hosts.get(row.id);
        const held = this.views.get(row.id);
        const view = held && held.deviceId === row.deviceId ? held : undefined;
        return { id: row.id, workoutId: row.workoutId, title: row.title, status: row.status, deviceId: row.deviceId, deviceLabel: row.deviceLabel, listening: host?.deviceId === row.deviceId, ...(view ? { view: view.view, ageMs: Math.max(0, at - view.at) } : {}) };
      }),
    };
  }

  /** The live sessions changed (a checkpoint, a hand-over, an end), or a device came or went: every remote hears the new state. */
  changed(): void {
    if (!this.remotes.size) return;
    const state = this.state();
    for (const { sink } of this.remotes) sink.send('state', state);
  }

  private tellHosts(): void {
    const watchers = this.watchers();
    for (const { sink } of this.hosts.values()) sink.send('remotes', watchers);
  }

  /** A remote page opened its stream. It hears the state at once, and the running devices hear that somebody watches. */
  attachRemote(sink: Sink, label: string): () => void {
    if (this.remotes.size >= MAX_REMOTES) { const [oldest] = this.remotes; oldest.sink.close(); this.remotes.delete(oldest); }
    const entry: RemoteEntry = { sink, label };
    this.remotes.add(entry);
    this.beat();
    sink.send('state', this.state());
    this.tellHosts();
    return () => { if (!this.remotes.delete(entry)) return; this.beat(); this.tellHosts(); };
  }

  /**
   * The device that runs a session opened its stream. One stream per session: a second one (a reconnect that overtook
   * the close of the first, or the device a session was handed to) replaces it.
   */
  attachHost(sessionId: string, deviceId: string, sink: Sink): () => void {
    const previous = this.hosts.get(sessionId);
    const entry: HostEntry = { deviceId, sink };
    this.hosts.set(sessionId, entry);
    previous?.sink.close();
    this.beat();
    sink.send('remotes', this.watchers());
    this.changed();
    return () => { if (this.hosts.get(sessionId) !== entry) return; this.hosts.delete(sessionId); this.beat(); this.changed(); };
  }

  /** The running device's report: its view as of now, and what it did with the commands it was sent. The caller has checked that it controls the session. */
  report(sessionId: string, deviceId: string, view: RemoteView | undefined, handled: RemoteHandled[] = []): void {
    if (view) this.views.set(sessionId, { deviceId, view, at: this.now() });
    for (const { id, accepted } of handled) {
      const waiting = this.pending.get(id);
      if (!waiting || waiting.sessionId !== sessionId) continue;
      clearTimeout(waiting.timer);
      this.pending.delete(id);
      waiting.resolve(accepted);
    }
    if (view) this.changed();
  }

  /**
   * Sends a remote's command to the device that controls the session and resolves with what that device did with it.
   * `controller` is that device's id as the stored session names it. Refused at once when the device holds no stream
   * (CONTROLLER_AWAY), and after a few seconds when it does not answer (CONTROLLER_SILENT).
   */
  command(sessionId: string, controller: { deviceId: string; deviceLabel: string }, command: RemoteCommand): Promise<boolean> {
    const host = this.hosts.get(sessionId);
    if (!host || host.deviceId !== controller.deviceId) return Promise.reject(new ApiError(409, 'CONTROLLER_AWAY', `${controller.deviceLabel} is not listening.`));
    if (this.pending.has(command.id)) return Promise.reject(new ApiError(409, 'COMMAND_REPEATED', 'This command was sent already.'));
    if (this.pending.size >= MAX_PENDING) return Promise.reject(new ApiError(429, 'TOO_MANY_COMMANDS', 'Too many commands are waiting.'));
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(command.id); reject(new ApiError(504, 'CONTROLLER_SILENT', `${controller.deviceLabel} did not answer.`)); }, this.timeoutMs);
      this.pending.set(command.id, { sessionId, resolve, reject, timer });
      host.sink.send('command', command);
    });
  }

  /** Ends every stream and every wait, for a server that is closing. */
  close(): void {
    if (this.ping) { clearInterval(this.ping); this.ping = undefined; }
    for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(new ApiError(503, 'NOT_READY', 'The server is closing.')); }
    this.pending.clear();
    const sinks = [...[...this.hosts.values()].map(host => host.sink), ...[...this.remotes].map(remote => remote.sink)];
    this.hosts.clear(); this.remotes.clear(); this.views.clear();
    for (const sink of sinks) sink.close();
  }
}

// ---- Routes ------------------------------------------------------------------------------------------------

const text = (maxLength: number) => Type.String({ maxLength });
const DEVICE_ID = Type.String({ minLength: 1, maxLength: 80 });
const ID = Type.String({ minLength: 1, maxLength: 120 });
const LaneSchema = Type.Object({ name: text(120), target: Type.Optional(text(40)), load: Type.Optional(text(80)), note: Type.Optional(text(300)), state: Type.Optional(text(40)), resting: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
const STATUSES = ['ready', 'preparing', 'running', 'paused', 'awaitingReady', 'completed', 'aborted'] as const;
const ViewSchema = Type.Object({
  occurrenceId: ID,
  status: Type.Union(STATUSES.map(status => Type.Literal(status))),
  title: text(160), block: text(160), phase: text(80), position: text(80), heading: text(80),
  tone: Type.Union((['work', 'rest', 'prep', 'paused', 'ready', 'complete'] as const).map(tone => Type.Literal(tone))),
  pair: Type.Boolean(),
  names: Type.Object({ A: text(60), B: text(60) }, { additionalProperties: false }),
  lanes: Type.Optional(Type.Object({ A: Type.Optional(LaneSchema), B: Type.Optional(LaneSchema) }, { additionalProperties: false })),
  tasks: Type.Optional(Type.Array(Type.Object({ A: text(200), B: Type.Optional(text(200)) }, { additionalProperties: false }), { maxItems: 60 })),
  next: Type.Optional(text(300)),
  controls: Type.Array(Type.Union(REMOTE_CONTROLS.map(control => Type.Literal(control))), { maxItems: REMOTE_CONTROLS.length }),
  doneLabel: text(40), switchLabel: text(80),
  counter: Type.Optional(Type.Object({ rounds: Type.Integer({ minimum: 0 }), reps: Type.Integer({ minimum: 0 }) }, { additionalProperties: false })),
  clock: Type.Object({
    ms: Type.Number({ minimum: 0 }), direction: Type.Union([Type.Literal('down'), Type.Literal('up'), Type.Literal('still')]), running: Type.Boolean(), caption: text(60),
    // What the colours of the training view follow, since 1.10.0: named here because the schema refuses what it does not know.
    span: Type.Optional(Type.Object({ remainingMs: Type.Number({ minimum: 0 }), durationMs: Type.Number({ exclusiveMinimum: 0 }) }, { additionalProperties: false })),
  }, { additionalProperties: false }),
}, { additionalProperties: false });
const ReportBody = Type.Object({ deviceId: DEVICE_ID, view: Type.Optional(ViewSchema), handled: Type.Optional(Type.Array(Type.Object({ id: ID, accepted: Type.Boolean() }, { additionalProperties: false }), { maxItems: MAX_PENDING })) }, { additionalProperties: false });
const CommandBody = Type.Object({
  id: ID, type: Type.Union(REMOTE_COMMANDS.map(type => Type.Literal(type))), occurrenceId: ID,
  athlete: Type.Optional(Type.Union([Type.Literal('A'), Type.Literal('B')])), unit: Type.Optional(Type.Union([Type.Literal('round'), Type.Literal('rep')])), from: Type.Optional(text(60)),
}, { additionalProperties: false });

const validators = { report: compileSchema<RemoteReport>(ReportBody), command: compileSchema<RemoteCommand>(CommandBody) };
function body<T>(validate: (value: unknown) => value is T, value: unknown, what: string): T {
  if (!validate(value)) throw new WorkoutValidationError([{ path: '/', message: `The ${what} body is invalid.` }, ...issuesOf(validate as Parameters<typeof issuesOf>[0], 'Invalid value.')]);
  return value;
}

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

/** Answers with an event stream and hands back its sink. From here on the reply is the stream's alone. */
function openStream(request: FastifyRequest, reply: FastifyReply): Sink & { onClose: (done: () => void) => void } {
  reply.hijack();
  const raw = reply.raw;
  // No proxy may hold a stream back to fill a buffer, and nothing may keep a copy of it.
  raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
  raw.write('retry: 2000\n\n');
  return {
    send(event, data) { if (!raw.writableEnded && !raw.destroyed) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    close() { if (!raw.writableEnded) raw.end(); },
    onClose(done) { request.raw.once('close', done); raw.once('close', done); },
  };
}

export interface RemoteRoutes {
  /** Call after anything that changes the household's live sessions, so the remotes hear of it. */
  changed: (request: FastifyRequest) => void;
}

export function registerRemoteRoutes(app: FastifyInstance, need: (request: FastifyRequest) => Store, access: AccessRoutes): RemoteRoutes {
  // Every route of the remote is a member's (API-04). A stream is held with its sign-in, so ending the sign-in closes it.
  const member = { config: { access: 'member' } } as const;
  const held = (request: FastifyRequest, stream: ReturnType<typeof openStream>) => stream.onClose(access.holdStream(request, () => stream.close()));
  // One hub per datastore: the test server keeps a datastore per scope, and a household's remotes are its own.
  const hubs = new Map<Store, RemoteHub>();
  const hubOf = (store: Store): RemoteHub => {
    let hub = hubs.get(store);
    if (!hub) { hub = new RemoteHub(() => store.listLiveSessions().sessions); hubs.set(store, hub); }
    return hub;
  };
  app.addHook('preClose', async () => { for (const hub of hubs.values()) hub.close(); hubs.clear(); });

  const sessionId = (id: string): string => {
    if (!id || id.length > 120) throw new ApiError(400, 'VALIDATION_FAILED', 'A session id has 1 to 120 characters.', '/id');
    return id;
  };
  const controllerOf = (store: Store, id: string) => {
    const row = store.listLiveSessions().sessions.find(item => item.id === id);
    if (!row) throw new NotFoundError(`Live session "${id}"`);
    return row;
  };

  /** Every remote page holds this stream: the live sessions with their devices' views, again whenever anything changes. */
  app.get<{ Querystring: { deviceLabel?: string | string[] } }>('/api/v1/remote/stream', member, (request, reply) => {
    const hub = hubOf(need(request));
    const stream = openStream(request, reply);
    held(request, stream);
    stream.onClose(hub.attachRemote(stream, first(request.query.deviceLabel).slice(0, 60)));
  });

  /** The device that runs a session holds this stream: it hears each remote's command on it, and how many remotes watch. */
  app.get<{ Params: { id: string }; Querystring: { deviceId?: string | string[] } }>('/api/v1/live-sessions/:id/remote/host', member, (request, reply) => {
    const id = sessionId(request.params.id);
    const deviceId = first(request.query.deviceId);
    if (!deviceId || deviceId.length > 80) throw new ApiError(400, 'VALIDATION_FAILED', 'A device id has 1 to 80 characters.', '/deviceId');
    const hub = hubOf(need(request));
    const stream = openStream(request, reply);
    held(request, stream);
    stream.onClose(hub.attachHost(id, deviceId, stream));
  });

  /** The running device's report. Only the device that controls the session may send one: any other hears who does. */
  app.put<{ Params: { id: string } }>('/api/v1/live-sessions/:id/remote/view', member, async (request, reply) => {
    const id = sessionId(request.params.id);
    const { deviceId, view, handled } = body(validators.report, request.body, 'remote report');
    const store = need(request);
    const row = controllerOf(store, id);
    if (row.deviceId !== deviceId) throw new ApiError(409, 'SESSION_TAKEN_OVER', `This session continues on ${row.deviceLabel}.`, undefined, { controller: { deviceId: row.deviceId, deviceLabel: row.deviceLabel, generation: row.generation } });
    hubOf(store).report(id, deviceId, view, handled);
    return reply.code(204).send();
  });

  /** A remote's tap. The answer waits for the running device and says whether it took the command. */
  app.post<{ Params: { id: string } }>('/api/v1/live-sessions/:id/remote/commands', member, async request => {
    const id = sessionId(request.params.id);
    const command = body(validators.command, request.body, 'remote command');
    const store = need(request);
    const row = controllerOf(store, id);
    return { accepted: await hubOf(store).command(id, row, command) };
  });

  return { changed: request => { const store = need(request); hubs.get(store)?.changed(); } };
}
