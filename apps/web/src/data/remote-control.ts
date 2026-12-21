import { REMOTE_COMMANDS, type RemoteCommand, type RemoteCommandType, type RemoteControl, type RemoteHandled, type RemoteReport, type RemoteSession, type RemoteState, type RemoteView, type RemoteWatchers } from '../../../../packages/household/src/types';
import { warningLevel, washDrain, washMorph, type WarningMarks } from '../../../../packages/engine/src';
import { ApiError, isSignedOut, NetworkError, request } from './client';
import { deviceId, deviceLabel } from './device';
import { HANDOVER } from './live-sessions';
import { openStream, streamUrl, type Stream, type StreamOptions } from './stream';

/**
 * The remote (ENG-16): a second device sends Done, Switch, Pause and a few more to the session this household runs
 * on another device, without taking it over. The device that runs the session holds one event stream open (hostLink),
 * hears each command on it and applies it like a tap of its own; its view goes to every open remote through the
 * server. Like the hand-over it builds on, this needs the household server: the static shape has no remote, and there
 * nothing here opens a connection.
 */
export type { RemoteCommand, RemoteControl, RemoteSession, RemoteState, RemoteView, RemoteWatchers } from '../../../../packages/household/src/types';

export const REMOTE = HANDOVER;

const path = (id: string) => `/live-sessions/${encodeURIComponent(id)}/remote`;

/** Typed calls for the remote's routes (apps/server/src/remote.ts). */
export const remoteApi = {
  /** The running device's report: its view and what it did with the commands it heard. */
  report: (id: string, body: RemoteReport) => request<void>('PUT', `${path(id)}/view`, { body, timeoutMs: 5000 }),
  /** A remote's tap. Answers once the running device has dealt with it; the server gives up after three seconds. */
  command: (id: string, command: RemoteCommand) => request<{ accepted: boolean }>('POST', `${path(id)}/commands`, { body: command, timeoutMs: 6000 }),
};

/** The view as the player hands it over: everything but the clock's reading, which is taken when the view is sent. */
/** `timed` says the screen's colours follow a stretch of time (a slot, an interval, a turn, a cap), which the sender then reads off the engine with the clock. */
export type RemoteViewDraft = Omit<RemoteView, 'clock'> & { clock: { direction: 'down' | 'up'; caption: string; timed: boolean } | { direction: 'still'; ms: number; caption: string } };

// ---- The device that runs the session ----------------------------------------------------------------------

export interface HostLinkOptions {
  sessionId: string;
  /** Applies a remote's command like a tap on this device and says whether the session took it. */
  onCommand: (command: RemoteCommand) => boolean;
  /** How many remote pages are open in the household, and on which devices. */
  onWatchers: (watchers: RemoteWatchers) => void;
  /** The view as of this moment, read right before each send so its clock is fresh; none while the screen is behind the session. */
  view: () => RemoteView | undefined;
  /** Resolves once the session's last checkpoint has gone to the server, so a view never arrives before its session. */
  settled: () => Promise<void>;
  report?: (sessionId: string, body: RemoteReport) => Promise<unknown>;
  stream?: StreamOptions;
  device?: () => string;
  wait?: (ms: number) => Promise<void>;
}
export interface HostLink {
  /** The view changed: it is sent when a remote is watching, and not at all when none is. */
  publish: () => void;
  /** Resolves when nothing is waiting to be sent any more. */
  idle: () => Promise<void>;
  close: () => void;
}

const REMEMBERED = 64;
const isCommand = (value: unknown): value is RemoteCommand => {
  const command = value as Partial<RemoteCommand> | null;
  return Boolean(command) && typeof command!.id === 'string' && typeof command!.occurrenceId === 'string' && (REMOTE_COMMANDS as readonly string[]).includes(command!.type as string);
};

/**
 * The running device's side. Its stream is open for as long as the link is; views are only sent while a remote
 * watches, so a household that never opens one pays one idle connection and nothing else. A command heard twice (the
 * server sends again after a reconnect) is answered from memory and applied once.
 */
export function hostLink({ sessionId, onCommand, onWatchers, view, settled, report = remoteApi.report, stream: streamOptions, device = deviceId, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: HostLinkOptions): HostLink {
  let closed = false;
  let watching = 0;
  let dirty = false;
  let handled: RemoteHandled[] = [];
  let pumping: Promise<void> | undefined;
  const answers = new Map<string, boolean>();

  const pump = async () => {
    let failures = 0;
    while (!closed && (dirty || handled.length)) {
      dirty = false;
      await settled().catch(() => undefined);
      if (closed) break;
      const batch = handled;
      handled = [];
      const now = watching ? view() : undefined;
      if (!now && !batch.length) continue;
      try {
        await report(sessionId, { deviceId: device(), ...(now ? { view: now } : {}), ...(batch.length ? { handled: batch } : {}) });
        failures = 0;
      } catch (error) {
        // The server's own refusal (the session is another device's now, or over) is final; the uplink hears the same and the player steps aside.
        // One that only asks for a sign-in is no refusal: like a server that is away, the answers are owed a little longer.
        if (error instanceof ApiError && !isSignedOut(error)) continue;
        // Offline or a server that is away: the answers are owed for a few seconds only, after which their remote has stopped waiting.
        if (++failures > 3) { dirty = false; break; }
        handled = [...batch, ...handled];
        dirty = true;
        await wait(400 * failures);
      }
    }
  };
  const kick = () => { pumping ??= pump().finally(() => { pumping = undefined; if (!closed && (dirty || handled.length)) kick(); }); };

  const stream: Stream = openStream(streamUrl(`${path(sessionId)}/host`, { deviceId: device() }), ['remotes', 'command'], {
    onEvent(event, data) {
      if (closed) return;
      if (event === 'remotes') {
        const { count, labels } = (data ?? {}) as Partial<RemoteWatchers>;
        watching = typeof count === 'number' && count > 0 ? count : 0;
        onWatchers({ count: watching, labels: Array.isArray(labels) ? labels.filter((label): label is string => typeof label === 'string') : [] });
        // A remote that has just opened, or a server back from a restart, has no view yet.
        if (watching) { dirty = true; kick(); }
        return;
      }
      if (!isCommand(data)) return;
      let accepted = answers.get(data.id);
      if (accepted === undefined) {
        try { accepted = onCommand(data); } catch { accepted = false; }
        answers.set(data.id, accepted);
        if (answers.size > REMEMBERED) answers.delete(answers.keys().next().value!);
      }
      handled.push({ id: data.id, accepted });
      kick();
    },
    onDown() { if (!closed && watching) { watching = 0; onWatchers({ count: 0, labels: [] }); } },
  }, streamOptions);

  return {
    publish() { if (closed || !watching) return; dirty = true; kick(); },
    idle: async () => { while (pumping) await pumping; },
    close() { if (closed) return; closed = true; stream.close(); },
  };
}

// ---- The remote ---------------------------------------------------------------------------------------------

/** What became of a tap on a remote. */
export type RemoteOutcome = 'taken' | 'refused' | 'away' | 'silent' | 'gone' | 'offline' | 'signedOut';

/** What a control sends. `done:A` is a Done with its athlete, `count:rep` a count with its unit. */
export function commandOf(control: RemoteControl): Pick<RemoteCommand, 'type' | 'athlete' | 'unit'> {
  const [type, detail] = control.split(':') as [RemoteCommandType, string | undefined];
  if (type === 'done' && (detail === 'A' || detail === 'B')) return { type, athlete: detail };
  if (type === 'count' && (detail === 'round' || detail === 'rep')) return { type, unit: detail };
  return { type };
}

/** Sends one tap and says what became of it. Never rejects. */
export async function sendRemoteCommand(sessionId: string, command: RemoteCommand, send: typeof remoteApi.command = remoteApi.command): Promise<RemoteOutcome> {
  try {
    return (await send(sessionId, command)).accepted ? 'taken' : 'refused';
  } catch (error) {
    if (error instanceof NetworkError) return 'offline';
    if (!(error instanceof ApiError)) return 'offline';
    if (isSignedOut(error)) return 'signedOut';
    if (error.code === 'CONTROLLER_AWAY') return 'away';
    if (error.code === 'CONTROLLER_SILENT') return 'silent';
    return error.status === 404 ? 'gone' : 'refused';
  }
}

/** What a remote says under its buttons when a tap did not go through. */
export function outcomeText(outcome: RemoteOutcome, device: string): string {
  switch (outcome) {
    case 'taken': return '';
    case 'refused': return 'Not taken: the session had moved on.';
    case 'away': return `${device} is not listening. Wake it, or open the session there.`;
    case 'silent': return `${device} did not answer.`;
    case 'gone': return 'That session is over.';
    case 'offline': return 'The household server is not reachable.';
    case 'signedOut': return 'This device is signed out. Sign in to go on.';
  }
}

/** The clock of a view, moved on by the time since the running device read it. */
export function clockNow(clock: RemoteView['clock'], elapsedMs: number): number {
  if (!clock.running || clock.direction === 'still') return clock.ms;
  return clock.direction === 'down' ? Math.max(0, clock.ms - elapsedMs) : clock.ms + elapsedMs;
}

/** How the training view's colours stand: the depth of the pulse, how far it has turned to each mark's colour, the warning level, and the share of the ring that is left. */
export interface RemoteWash { drained: number; amber: number; red: number; warning: 'normal' | 'amber' | 'red'; fraction: number }
/**
 * The colours of the training view for a remote (ENG-16), from the view it was sent and the time since: the same
 * numbers the running device writes from its own clock (UI-13, UI-15). The span is counted on like the clock while it
 * runs and stands while it is paused. Without a span (no end to count to, a block that waits for Ready) there is no
 * pulse, no mark and a full ring.
 */
export function remoteWash(clock: RemoteView['clock'], elapsedMs: number, marks: WarningMarks): RemoteWash {
  const span = clock.span;
  if (!span || !(span.durationMs > 0)) return { drained: 0, amber: 0, red: 0, warning: 'normal', fraction: 1 };
  const remaining = Math.max(0, Math.min(span.durationMs, clock.running ? span.remainingMs - Math.max(0, elapsedMs) : span.remainingMs));
  const warning = warningLevel(remaining, span.durationMs, marks);
  const morph = warning === 'normal' ? { amber: 0, red: 0 } : washMorph(remaining, span.durationMs, marks);
  return { drained: washDrain(remaining, span.durationMs), ...morph, warning, fraction: remaining / span.durationMs };
}

/** The sessions this device can be a remote for: the ones another device runs, as a hand-over offers them. */
export const remoteSessions = (state: RemoteState | undefined, self: string = deviceId()): RemoteSession[] => (state?.sessions ?? []).filter(session => session.deviceId !== self);

/** This device's name on the running device ("iPhone · Safari"). */
export const remoteName = (): string => deviceLabel();

export interface RemoteFeedOptions {
  /** The sessions other devices run, again whenever anything about them changes. */
  onSessions: (sessions: RemoteSession[]) => void;
  /** Whether the stream to the household server is up. */
  onLink: (link: 'open' | 'down') => void;
  stream?: StreamOptions;
  self?: string;
}
export interface RemoteFeed { close: () => void }

/** The remote's side: one stream that carries every live session with its device's view. Each event replaces what came before, so nothing has to be pieced together. */
export function openRemoteFeed({ onSessions, onLink, stream: streamOptions, self = deviceId() }: RemoteFeedOptions): RemoteFeed {
  return openStream(streamUrl('/remote/stream', { deviceLabel: deviceLabel() }), ['state'], {
    onEvent(_event, data) { onSessions(remoteSessions(data as RemoteState, self)); },
    onOpen() { onLink('open'); },
    onDown() { onLink('down'); },
  }, streamOptions);
}
