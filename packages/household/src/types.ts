import type { MasterData } from '../../domain/src/master-data';
import type { PackCollection } from '../../domain/src/pack';
import type { Workout } from '../../domain/src/schema';
import type { EngineSnapshot, Status } from '../../engine/src';
import type { SessionAthletes, SessionCorrection, SessionRecord } from '../../engine/src/records';
import type { Athlete } from './athletes';

/**
 * The household's records as every backend stores and serves them: the server over SQLite, the static shape in
 * the browser. The shapes are the wire format of the household API (apps/server/src/routes.ts), so a client never
 * tells the two apart.
 */
export interface StoredWorkout { id: string; revision: number; origin: 'local' | 'imported'; createdAt: string; updatedAt: string; archivedAt?: string; document: Workout }
export interface SessionListItem extends Omit<SessionRecord, 'events' | 'workout'> { receivedAt: string }
/** One played session as stored: the record with its workout snapshot, the server-managed revision and its score corrections (DAT-05). */
export type StoredSession = SessionRecord & { workout: Workout; revision: number; receivedAt: string; corrections: SessionCorrection[] };
/** The single master-data document. Revision 0 means none was ever written. */
export interface MasterRow { revision: number; document: MasterData; updatedAt?: string }

export interface DeviceImport { deviceId: string; workouts: Workout[]; masterData: MasterData; sessions: SessionRecord[] }
export interface DeviceImportReport { workouts: { created: number; skipped: number; renamed: { from: string; to: string }[] }; sessions: { created: number; skipped: number; orphaned: number }; masterData: 'created' | 'merged' | 'unchanged' }
export type PackDecision = { action: 'copy' } | { action: 'skip' } | { action: 'replace'; id: string; expectedRevision: number };
export interface PackImport { workouts: Workout[]; collections: PackCollection[]; decisions: Record<string, PackDecision> }
export interface PackImportReport { created: { from: string; to: string }[]; replaced: string[]; skipped: number; collections: number; masterRevision: number }

/** The JSON export (GET /api/v1/export): everything in the household, labelled so a restore can recognise it. */
export interface ExportDocument {
  format: 'openwod.export';
  /** The shape of this document. A restore refuses a newer one. */
  formatVersion: number;
  exportedAt: string;
  /** The backend's storage version when it was written (the SQLite schema on the server). Informational only. */
  schemaVersion: number;
  workouts: StoredWorkout[];
  masterData: MasterRow;
  sessions: StoredSession[];
  /** Since format version 2: the household's athletes, archived ones included. A version 1 document has none. */
  athletes?: Athlete[];
}
/** What a backup holds (summariseExport) and what a restore wrote. `workouts` counts the active ones, `archived` the rest, `athletes` the ones not removed. */
export interface ExportSummary { workouts: number; archived: number; sessions: number; corrections: number; athletes: number; masterRevision: number; exportedAt: string }
/** `pruned` counts the oldest sessions beyond a session limit, `deleted` the sessions a tombstone kept out (DAT-14). */
export interface RestoreReport extends ExportSummary { pruned?: number; deleted?: number }
/** Which sessions a list holds: one workout's, one athlete's, or with `none` the ones nobody is assigned to (DAT-16). */
export interface SessionQuery { limit?: number; before?: string; beforeId?: string; workoutId?: string; athleteId?: string }
export const UNASSIGNED = 'none';
/** Who to assign to sessions already logged: an athlete's id per lane, and nobody for a lane left out or null. */
export interface SessionAssignment { A?: string | null; B?: string | null }
/** What an assignment did: `assigned` sessions now name these athletes, `missing` ids were not stored. */
export interface AssignReport { assigned: number; missing: number }
export const ASSIGN_LIMIT = 200;

// ---- Hand-over (ENG-15) ------------------------------------------------------------------------------------
// The wire shapes of `/api/v1/live-sessions`: a running session's device sends its checkpoints and progress records
// to the server, where another device can claim them and continue. Server shape only: none of this is part of the
// household core, an export or a restore, and the static shape has nobody to hand over to.

/** A session checkpoint as the player writes it on its device (apps/web/src/data/checkpoints.ts); the server never looks into the snapshot. */
export interface LiveCheckpoint { sessionId: string; workoutId: string; workoutRevision: number; workout: Workout; snapshot: EngineSnapshot; revision: number; status: Status; savedAt: string; startedAt?: string; /** Who trains (ENG-17): fixed when the session started, and handed over with it. Absent from a page loaded before 1.10.0. */ athletes?: SessionAthletes }
/** The clock offsets since a checkpoint, valid only on top of the checkpoint revision they name. */
export interface LiveProgress { sessionId: string; checkpointRevision: number; phaseMs: number; activeMs: number; sectionMs: number; savedAt: string }
/** The device that controls a live session. `generation` counts the hand-overs, starting at 1. */
export interface LiveController { deviceId: string; deviceLabel: string; generation: number }
/**
 * A live session without its bodies. `revision` and `savedAt` are those of the stored checkpoint (the device's
 * clock); `updatedAt` is when the server last heard from the controlling device (the server's clock).
 */
export interface LiveSessionItem extends LiveController { id: string; workoutId: string; title: string; status: Status; activeMs: number; revision: number; savedAt: string; updatedAt: string }
export interface LiveSession extends LiveSessionItem { checkpoint: LiveCheckpoint; progress?: LiveProgress }
/** `now` is the server's clock, so a device can tell the age of `updatedAt` without trusting its own. */
export interface LiveSessionList { now: string; sessions: LiveSessionItem[] }
/** PUT body: who sends, and what is new. The first checkpoint creates the row with the sender as its controller. */
export interface LiveSessionPut { deviceId: string; deviceLabel: string; checkpoint?: LiveCheckpoint; progress?: LiveProgress }
export interface LiveSessionClaim { deviceId: string; deviceLabel: string }
/** What the server holds after a PUT: the stored checkpoint's revision and time, which stay behind when a stale one was ignored. */
export interface LiveSessionAck { id: string; generation: number; revision: number; savedAt: string }

// ---- Remote (ENG-16) ---------------------------------------------------------------------------------------
// The wire shapes of the remote: a second device sends a few commands to the session another device runs, without
// taking it over. Server shape only, and nothing of it is stored: the server relays between open connections.

/** What a remote may send. Starting, ending and moving about in a session stay with the device that runs it. */
export const REMOTE_COMMANDS = ['done', 'switch', 'pause', 'resume', 'ready', 'count', 'undoCount'] as const;
export type RemoteCommandType = typeof REMOTE_COMMANDS[number];
/** The buttons a remote can show, named like the engine's controls. */
export const REMOTE_CONTROLS = ['done', 'done:A', 'done:B', 'switch', 'pause', 'resume', 'ready', 'count:round', 'count:rep', 'undoCount'] as const;
export type RemoteControl = typeof REMOTE_CONTROLS[number];
/** One athlete's station as the running device shows it: the movement, its target and load as text, and the lane's state ("DONE · WAITING"). */
export interface RemoteLane { name: string; target?: string; load?: string; note?: string; state?: string; resting?: boolean }
/**
 * `ms` is the big clock when the view was sent. `down` and `up` move on while `running`; `still` stands.
 * `span` is the stretch of time the colours of the training view follow (the slot, the interval, the turn or the cap):
 * what was left of it when the view was sent, and how long it is. A remote counts it on like the clock and draws the
 * same pulse, colour marks and ring from it. Absent where the clock has no end, and from a page loaded before 1.10.0.
 */
export interface RemoteClock { ms: number; direction: 'down' | 'up' | 'still'; running: boolean; caption: string; span?: { remainingMs: number; durationMs: number } }
/**
 * The session as its device shows it, reduced to what a remote draws. The running device writes it from what is on its
 * own screen, so the two never disagree about a label; the server only bounds it.
 */
export interface RemoteView {
  /** The step on screen. A command names it, and the engine refuses one for a step that has passed. */
  occurrenceId: string;
  status: Status;
  title: string;
  block: string;
  phase: string;
  /** What the phase label's colour stands for on the running device. */
  tone: 'work' | 'rest' | 'prep' | 'paused' | 'ready' | 'complete';
  position: string;
  heading: string;
  pair: boolean;
  names: { A: string; B: string };
  lanes?: { A?: RemoteLane; B?: RemoteLane };
  /** A block's whole list (AMRAP, you-go-I-go), one line per movement and athlete. */
  tasks?: { A: string; B?: string }[];
  next?: string;
  controls: RemoteControl[];
  doneLabel: string;
  switchLabel: string;
  counter?: { rounds: number; reps: number };
  clock: RemoteClock;
}
/** A tap on a remote. `id` makes a repeat harmless, `from` names the remote on the running device. */
export interface RemoteCommand { id: string; type: RemoteCommandType; occurrenceId: string; athlete?: 'A' | 'B'; unit?: 'round' | 'rep'; from?: string }
/** What the running device did with a command. */
export interface RemoteHandled { id: string; accepted: boolean }
/** PUT body of the running device: its view, and the commands it has dealt with since its last report. */
export interface RemoteReport { deviceId: string; view?: RemoteView; handled?: RemoteHandled[] }
/** What the running device hears about its remotes: how many pages are open, and the devices' names. */
export interface RemoteWatchers { count: number; labels: string[] }
/**
 * One live session as a remote sees it. `listening` says whether the device that runs it holds its connection, so a
 * command can reach it; `view` is that device's last report and `ageMs` how long ago the server received it.
 */
export interface RemoteSession { id: string; workoutId: string; title: string; status: Status; deviceId: string; deviceLabel: string; listening: boolean; view?: RemoteView; ageMs?: number }
export interface RemoteState { sessions: RemoteSession[] }

// ---- Login and members (NFR-09, API-04) -------------------------------------------------------------------------
// Server shape only: the static shape has no server, no accounts and no login. The shapes are shared so the app and
// the server name the same permissions.

/** What the admin switches per member. Training, logging a session, the remote and reading are every member's. */
export const PERMISSIONS = ['library', 'logbook', 'settings', 'backup'] as const;
export type Permission = typeof PERMISSIONS[number];
/** What a route asks of its caller: nothing, a sign-in, one permission, or an admin. */
export type Access = 'public' | 'member' | Permission | 'admin';
/** The signed-in account as the app knows it. An admin holds every permission, whatever the list says. */
export interface Account { id: string; username: string; name: string; admin: boolean; /** Set by the stack variables: its username and password change there, not in the app. */ bootstrap: boolean; permissions: Permission[]; /** The athlete this account trains as (LIB-10): lane A on a device it signs in on. */ athleteId?: string }
/** A member as the Members section lists it. */
export interface Member extends Account { createdAt: string; /** Devices signed in as this member. */ signIns: number; lastUsedAt?: string }
/** GET /api/v1/login: whether this server asks for a sign-in, and who this device is signed in as. */
export interface LoginState { required: boolean; account?: Account }
/** `athleteId` links the account to an athlete, and `null` to nobody. */
export interface MemberCreate { name: string; username: string; password: string; admin?: boolean; permissions?: Permission[]; athleteId?: string | null }
export type MemberChange = Partial<MemberCreate>;
/**
 * The message of every 401 UNAUTHENTICATED. It never changes: a page loaded before the login existed marks an upload
 * answered with it as refused for good, and the app that follows finds those uploads by this text and sends them again.
 */
export const UNAUTHENTICATED_MESSAGE = 'Sign in to the household server.';
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
/** A username as stored: lower case, 1 to 64 of a–z, 0–9, dot, underscore, at and hyphen. Undefined when the text is no username. */
export function normaliseUsername(text: string): string | undefined {
  const name = text.normalize('NFKC').trim().toLowerCase();
  return /^[a-z0-9._@-]{1,64}$/.test(name) ? name : undefined;
}
export const mayDo = (account: Pick<Account, 'admin' | 'permissions'>, access: Access): boolean =>
  access === 'public' || access === 'member' || account.admin || (access !== 'admin' && account.permissions.includes(access));
