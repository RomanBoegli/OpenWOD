import { Type } from '@sinclair/typebox';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { compileWorkout } from '../../../packages/domain/src/compiler';
import { MasterDataSchema, sanitiseMasterData, type MasterData } from '../../../packages/domain/src/master-data';
import type { Workout } from '../../../packages/domain/src/schema';
import { assertBounded, compileSchema, issuesOf, parseWorkout, WorkoutValidationError } from '../../../packages/domain/src/validate';
import { roundSessionTimes, SectionResultSchema, SessionAthletesSchema, SessionRecordSchema, type SessionRecord } from '../../../packages/engine/src/records';
import type { AthleteOp } from '../../../packages/household/src/athletes';
import { MAX_RESTORE_BYTES } from '../../../packages/household/src/export';
import { ASSIGN_LIMIT, type SessionAssignment } from '../../../packages/household/src/types';
import type { AccessRoutes } from './access';
import { ApiError, NotFoundError } from './errors';
import type { Release } from './release';
import { registerRemoteRoutes } from './remote';
import type { LiveSessionClaim, LiveSessionPut, PackDecision, Store } from './store';

/** Session uploads, checkpoints and imports: a record of the largest plan the compiler takes, with its events, fits. */
const LARGE_BODY = 16 * 1_048_576;
const STAMP = Type.String({ minLength: 10, maxLength: 40 });
const SESSION_ID_MAX = 120;

const SETTINGS_BYTES = 64 * 1024;
const SettingsBody = Type.Object({ document: Type.Record(Type.String({ maxLength: 60 }), Type.Unknown()) }, { additionalProperties: false });
const DocumentBody = Type.Object({ document: Type.Unknown() }, { additionalProperties: false });
/** Who to assign (DAT-16): an athlete's id per lane, null or nothing for nobody. */
const LANE = Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 120 }), Type.Null()]));
const AssignBody = Type.Object({ A: LANE, B: LANE }, { additionalProperties: false });
const AssignManyBody = Type.Object({ ids: Type.Array(Type.String({ minLength: 1, maxLength: SESSION_ID_MAX }), { minItems: 1, maxItems: ASSIGN_LIMIT }), A: LANE, B: LANE }, { additionalProperties: false });
const CorrectionBody = Type.Object({ results: Type.Array(SectionResultSchema, { maxItems: 100 }), note: Type.Optional(Type.String({ maxLength: 500 })) }, { additionalProperties: false });
/**
 * Pre-1.0 device records: no events, flags or snapshot. The server fills them in. Those builds wrote their times with
 * the clock's fractions of a millisecond, so times are any number here and rounded on the way in; events, when a record
 * has them, are checked like an upload's, so the export never carries a log its own restore would refuse.
 */
const LegacySectionResultSchema = Type.Object({ ...SectionResultSchema.properties, sectionMs: Type.Number({ minimum: 0 }) }, { additionalProperties: false });
const LegacySessionSchema = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 120 }), workoutId: Type.String({ minLength: 1, maxLength: 120 }), title: Type.String({ minLength: 1, maxLength: 160 }),
  startedAt: STAMP, finishedAt: STAMP, outcome: Type.Union([Type.Literal('completed'), Type.Literal('capped'), Type.Literal('aborted')]),
  completion: Type.Number({ minimum: 0, maximum: 1 }), activeMs: Type.Number({ minimum: 0 }), results: Type.Array(LegacySectionResultSchema, { maxItems: 100 }),
  events: Type.Optional(SessionRecordSchema.properties.events),
  workoutRevision: Type.Optional(Type.Integer({ minimum: 1 })), interrupted: Type.Optional(Type.Boolean()), modified: Type.Optional(Type.Boolean()), deviceId: Type.Optional(Type.String({ maxLength: 80 })),
}, { additionalProperties: true });
const DeviceImportBody = Type.Object({ deviceId: Type.String({ minLength: 1, maxLength: 80 }), workouts: Type.Array(Type.Unknown(), { maxItems: 200 }), masterData: Type.Unknown(), sessions: Type.Array(LegacySessionSchema, { maxItems: 1000 }) }, { additionalProperties: false });
const PackDecisionSchema = Type.Union([
  Type.Object({ action: Type.Literal('copy') }, { additionalProperties: false }),
  Type.Object({ action: Type.Literal('skip') }, { additionalProperties: false }),
  Type.Object({ action: Type.Literal('replace'), id: Type.String({ minLength: 1, maxLength: 120 }), expectedRevision: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
]);
const PackImportBody = Type.Object({
  workouts: Type.Array(Type.Unknown(), { minItems: 1, maxItems: 200 }),
  collections: Type.Array(Type.Object({ title: Type.String({ minLength: 1, maxLength: 120 }), description: Type.Optional(Type.String({ maxLength: 500 })), workoutIds: Type.Array(Type.String({ maxLength: 120 }), { maxItems: 500 }) }, { additionalProperties: false }), { maxItems: 50 }),
  decisions: Type.Record(Type.String({ maxLength: 120 }), PackDecisionSchema),
}, { additionalProperties: false });
/**
 * Hand-over (ENG-15). A checkpoint is the player's own record: its workout is validated like a session upload's, its
 * engine snapshot is opaque here and only has to be an object. Only a session still under way has a live row.
 */
const LIVE_ID = Type.String({ minLength: 1, maxLength: SESSION_ID_MAX });
const LiveDevice = { deviceId: Type.String({ minLength: 1, maxLength: 80 }), deviceLabel: Type.String({ minLength: 1, maxLength: 60 }) };
const LiveCheckpointSchema = Type.Object({
  sessionId: LIVE_ID, workoutId: Type.String({ minLength: 1, maxLength: 120 }), workoutRevision: Type.Integer({ minimum: 1 }), workout: Type.Unknown(), snapshot: Type.Object({}, { additionalProperties: true }),
  revision: Type.Integer({ minimum: 0 }), status: Type.Union([Type.Literal('preparing'), Type.Literal('running'), Type.Literal('paused'), Type.Literal('awaitingReady')]), savedAt: STAMP, startedAt: Type.Optional(STAMP),
  // Who trains (ENG-17), since 1.10.0. Named here because the schema refuses what it does not know: a field left out would break every hand-over.
  athletes: Type.Optional(SessionAthletesSchema),
}, { additionalProperties: false });
const LiveProgressSchema = Type.Object({ sessionId: LIVE_ID, checkpointRevision: Type.Integer({ minimum: 0 }), phaseMs: Type.Number({ minimum: 0 }), activeMs: Type.Number({ minimum: 0 }), sectionMs: Type.Number({ minimum: 0 }), savedAt: STAMP }, { additionalProperties: false });
const LiveSessionBody = Type.Object({ ...LiveDevice, checkpoint: Type.Optional(LiveCheckpointSchema), progress: Type.Optional(LiveProgressSchema) }, { additionalProperties: false });
const LiveClaimBody = Type.Object(LiveDevice, { additionalProperties: false });

const validators = {
  document: compileSchema<{ document: unknown }>(DocumentBody),
  masterData: compileSchema<MasterData>(MasterDataSchema),
  settings: compileSchema<{ document: Record<string, unknown> }>(SettingsBody),
  session: compileSchema<SessionRecord>(SessionRecordSchema),
  correction: compileSchema<{ results: SessionRecord['results']; note?: string }>(CorrectionBody),
  deviceImport: compileSchema<{ deviceId: string; workouts: unknown[]; masterData: unknown; sessions: (Partial<SessionRecord> & { id: string; workoutId: string; title: string; startedAt: string; finishedAt: string; outcome: SessionRecord['outcome']; completion: number; activeMs: number; results: SessionRecord['results'] })[] }>(DeviceImportBody),
  packImport: compileSchema<{ workouts: unknown[]; collections: { title: string; description?: string; workoutIds: string[] }[]; decisions: Record<string, PackDecision> }>(PackImportBody),
  assign: compileSchema<SessionAssignment>(AssignBody),
  assignMany: compileSchema<SessionAssignment & { ids: string[] }>(AssignManyBody),
  liveSession: compileSchema<LiveSessionPut>(LiveSessionBody),
  liveClaim: compileSchema<LiveSessionClaim>(LiveClaimBody),
};

function body<T>(validate: (value: unknown) => value is T, value: unknown, what: string): T {
  if (!validate(value)) throw new WorkoutValidationError([{ path: '/', message: `The ${what} body is invalid.` }, ...issuesOf(validate as Parameters<typeof issuesOf>[0], 'Invalid value.')]);
  return value;
}

/** Parses and compiles a workout document; invalid content never reaches the database. */
function workoutDocument(value: unknown): Workout {
  const workout = parseWorkout(value);
  compileWorkout(workout);
  return workout;
}

/** One query value: a repeated key (`?limit=5&limit=6`) arrives as an array, of which the first counts. */
function queryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `If-Match: "3"` → 3; absent → undefined (create-only for documents). */
function expectedRevision(request: FastifyRequest): number | undefined {
  const header = request.headers['if-match'];
  if (header === undefined) return undefined;
  const raw = String(Array.isArray(header) ? header[0] : header).trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new ApiError(400, 'BAD_IF_MATCH', 'If-Match must carry the expected revision as an integer.');
  return value;
}

export interface RouteContext { storeOf: (request: FastifyRequest) => Store | undefined; version: string; access: AccessRoutes; release?: () => Release | undefined }

/** What each route asks of its caller (API-04, access.ts): a sign-in, a permission, or an admin. Health is open to the container's own check. */
const open = { config: { access: 'public' } } as const;
const member = { config: { access: 'member' } } as const;
const library = { config: { access: 'library' } } as const;
const logbook = { config: { access: 'logbook' } } as const;
const settings = { config: { access: 'settings' } } as const;
const backup = { config: { access: 'backup' } } as const;
const admin = { config: { access: 'admin' } } as const;

export function registerRoutes(app: FastifyInstance, { storeOf, version, access, release }: RouteContext) {
  const need = (request: FastifyRequest): Store => {
    const store = storeOf(request);
    if (!store) throw new ApiError(503, 'NOT_READY', 'The datastore is not available.');
    return store;
  };
  // The remote (ENG-16) relays between open connections; it hears of every change to the live sessions from here.
  const remote = registerRemoteRoutes(app, need, access);

  app.get('/api/v1/health/live', open, async () => ({ status: 'ok', version }));
  app.get('/api/v1/health/ready', open, async (request, reply) => {
    const store = storeOf(request);
    if (!store) return reply.code(503).send({ status: 'starting', capabilities: ['timed-player'], persistence: false });
    // A release newer than this server, once the daily question has found one (API-06): what GitHub shows to anybody.
    const newer = release?.();
    return { status: 'ok', capabilities: ['timed-player', 'persistence'], persistence: true, schemaVersion: store.schemaVersion, version, ...(newer ? { release: newer } : {}) };
  });

  app.get<{ Querystring: { includeArchived?: string } }>('/api/v1/workouts', member, async request => ({ workouts: need(request).listWorkouts(request.query.includeArchived === '1') }));
  app.get<{ Params: { id: string } }>('/api/v1/workouts/:id', member, async request => {
    const workout = need(request).getWorkout(request.params.id);
    if (!workout) throw new NotFoundError(`Workout "${request.params.id}"`);
    return workout;
  });
  app.put<{ Params: { id: string } }>('/api/v1/workouts/:id', library, async (request, reply) => {
    const { document } = body(validators.document, request.body, 'workout');
    const workout = workoutDocument(document);
    if (workout.id !== request.params.id) throw new ApiError(400, 'ID_MISMATCH', 'The document id must match the path.', '/document/id');
    const result = need(request).putWorkout(workout, expectedRevision(request));
    return reply.code(result.created ? 201 : 200).send({ id: workout.id, revision: result.revision, updatedAt: result.updatedAt });
  });
  app.delete<{ Params: { id: string } }>('/api/v1/workouts/:id', library, async (request, reply) => {
    need(request).archiveWorkout(request.params.id, expectedRevision(request));
    return reply.code(204).send();
  });

  app.get('/api/v1/master-data', member, async request => need(request).getMasterData());
  app.put('/api/v1/master-data', library, async request => {
    const { document } = body(validators.document, request.body, 'master data');
    const data = body(validators.masterData, document, 'master data');
    return need(request).putMasterData(sanitiseMasterData(data), expectedRevision(request));
  });

  /** The household's settings. Each device validates them field by field on read, so the server only bounds their size. */
  app.get('/api/v1/settings', member, async request => need(request).getSettings());
  app.put('/api/v1/settings', settings, async request => {
    const { document } = body(validators.settings, request.body, 'settings');
    if (JSON.stringify(document).length > SETTINGS_BYTES) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'The settings are larger than 64 KB.');
    return need(request).putSettings(document);
  });

  /**
   * Athletes (LIB-10, LIB-11, API-05): the people who train. Each write is one small operation that can be repeated
   * (packages/household/src/athletes.ts checks it), and answers the athlete after it. Every member reads them and sets
   * anyone's loads, levels and maxes, since one signed-in tablet trains two people. Adding, removing and restoring are
   * an admin's, and so is renaming, except that an account also renames the athlete it trains as.
   */
  const SMALL_BODY = 4096;
  const fields = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  /** What the route's address and body say, as an operation. The household checks every field of it. */
  const athleteOp = (request: FastifyRequest, operation: Record<string, unknown>) => need(request).athleteOp(operation as AthleteOp);
  type OfAthlete = { Params: { id: string } };
  app.get('/api/v1/athletes', member, async request => need(request).listAthletes());
  app.post('/api/v1/athletes', { ...admin, bodyLimit: SMALL_BODY }, async (request, reply) => {
    const { id, name, loads } = fields(request.body);
    const created = typeof id !== 'string' || !need(request).getAthlete(id);
    return reply.code(created ? 201 : 200).send(athleteOp(request, { type: 'create', id, name, loads }));
  });
  app.put<OfAthlete>('/api/v1/athletes/:id', { ...member, bodyLimit: SMALL_BODY }, async request => {
    // Without a login nobody is anybody, and everybody may.
    const account = request.account;
    if (account && !account.admin && account.athleteId !== request.params.id) throw new ApiError(403, 'FORBIDDEN', 'Only an admin, or the account that trains as this athlete, may rename them.', undefined, { permission: 'admin' });
    return athleteOp(request, { type: 'rename', id: request.params.id, name: fields(request.body).name });
  });
  app.delete<OfAthlete>('/api/v1/athletes/:id', admin, async request => athleteOp(request, { type: 'archive', id: request.params.id }));
  app.post<OfAthlete>('/api/v1/athletes/:id/restore', admin, async request => athleteOp(request, { type: 'restore', id: request.params.id }));
  app.put<OfAthlete>('/api/v1/athletes/:id/loads', { ...member, bodyLimit: SMALL_BODY }, async request => athleteOp(request, { type: 'loads', id: request.params.id, loads: fields(request.body).loads }));
  app.put<{ Params: { id: string; key: string } }>('/api/v1/athletes/:id/levels/:key', { ...member, bodyLimit: SMALL_BODY }, async request => {
    const { movement, name, level } = fields(request.body);
    return athleteOp(request, { type: 'setLevel', id: request.params.id, key: request.params.key, movement, name, level });
  });
  app.delete<{ Params: { id: string; key: string } }>('/api/v1/athletes/:id/levels/:key', member, async request => athleteOp(request, { type: 'clearLevel', id: request.params.id, key: request.params.key }));
  app.post<OfAthlete>('/api/v1/athletes/:id/maxes', { ...member, bodyLimit: SMALL_BODY }, async request => {
    const { id, movement, name, kg, date } = fields(request.body);
    return athleteOp(request, { type: 'addMax', id: request.params.id, max: { id, movement, name, kg, date } });
  });
  app.delete<{ Params: { id: string; maxId: string } }>('/api/v1/athletes/:id/maxes/:maxId', member, async request => athleteOp(request, { type: 'removeMax', id: request.params.id, maxId: request.params.maxId }));

  /** `athleteId` keeps the sessions one athlete trained in, on either lane, and `none` the ones nobody is assigned to (DAT-16). */
  app.get<{ Querystring: { limit?: string | string[]; before?: string | string[]; beforeId?: string | string[]; workoutId?: string | string[]; athleteId?: string | string[] } }>('/api/v1/sessions', member, async request => {
    const limit = Number(queryValue(request.query.limit));
    return { sessions: need(request).listSessions({ limit: Number.isFinite(limit) && limit > 0 ? limit : undefined, before: queryValue(request.query.before), beforeId: queryValue(request.query.beforeId), workoutId: queryValue(request.query.workoutId), athleteId: queryValue(request.query.athleteId) }) };
  });
  /**
   * Says who trained in sessions already logged (DAT-16), one or up to 200 by id. The last assignment stands: there is
   * no expected revision and no history, and the session does not read as corrected. Registered ahead of `sessions/:id`
   * in spirit only: `athletes` is no session id a device ever makes, and the method differs.
   */
  app.post('/api/v1/sessions/athletes', { ...logbook, bodyLimit: 64 * 1024 }, async request => {
    const { ids, ...assignment } = body(validators.assignMany, request.body, 'assignment');
    return need(request).assignSessions(ids, assignment);
  });
  app.put<{ Params: { id: string } }>('/api/v1/sessions/:id/athletes', { ...logbook, bodyLimit: 4096 }, async request => {
    const report = need(request).assignSessions([request.params.id], body(validators.assign, request.body, 'assignment'));
    if (report.missing) throw new NotFoundError(`Session "${request.params.id}"`);
    return report;
  });
  app.get<{ Params: { id: string } }>('/api/v1/sessions/:id', member, async request => {
    const session = need(request).getSession(request.params.id);
    if (!session) throw new NotFoundError(`Session "${request.params.id}"`);
    return session;
  });
  app.put<{ Params: { id: string } }>('/api/v1/sessions/:id', { ...member, bodyLimit: LARGE_BODY }, async (request, reply) => {
    // The record schema holds the recursive workout schema, so the snapshot is bounded before Ajv walks it.
    assertBounded((request.body as { workout?: unknown } | null)?.workout);
    const record = body(validators.session, request.body, 'session');
    if (record.id !== request.params.id) throw new ApiError(400, 'ID_MISMATCH', 'The session id must match the path.', '/id');
    if (!record.workout) throw new ApiError(400, 'VALIDATION_FAILED', 'A session upload must carry the workout as played.', '/workout');
    const workout = workoutDocument(record.workout);
    const stored = need(request).putSession({ ...record, workout });
    remote.changed(request);
    return reply.code(stored === 'created' ? 201 : 200).send({ id: record.id, stored });
  });
  /** Deletes a session and its score corrections for good (DAT-14). Idempotent: a repeat, or an id not stored yet, also answers 204. */
  app.delete<{ Params: { id: string } }>('/api/v1/sessions/:id', logbook, async (request, reply) => {
    const { id } = request.params;
    if (!id || id.length > SESSION_ID_MAX) throw new ApiError(400, 'VALIDATION_FAILED', `A session id has 1 to ${SESSION_ID_MAX} characters.`, '/id');
    need(request).deleteSession(id);
    remote.changed(request);
    return reply.code(204).send();
  });
  app.patch<{ Params: { id: string } }>('/api/v1/sessions/:id/results', logbook, async request => {
    const { results, note } = body(validators.correction, request.body, 'correction');
    return need(request).correctSession(request.params.id, results, note, expectedRevision(request));
  });

  /**
   * Hand-over between devices (ENG-15): the device running a session keeps its last checkpoint and progress record
   * here, and another device claims them to continue. The list carries no bodies and the server's clock; a write from
   * a device that no longer controls the session answers 409 SESSION_TAKEN_OVER with the controller, one for a
   * session already uploaded or deleted 409 SESSION_FINISHED.
   */
  const liveId = (id: string): string => {
    if (!id || id.length > SESSION_ID_MAX) throw new ApiError(400, 'VALIDATION_FAILED', `A session id has 1 to ${SESSION_ID_MAX} characters.`, '/id');
    return id;
  };
  app.get('/api/v1/live-sessions', member, async request => need(request).listLiveSessions());
  app.get<{ Params: { id: string } }>('/api/v1/live-sessions/:id', member, async request => {
    const session = need(request).getLiveSession(liveId(request.params.id));
    if (!session) throw new NotFoundError(`Live session "${request.params.id}"`);
    return session;
  });
  app.put<{ Params: { id: string } }>('/api/v1/live-sessions/:id', { ...member, bodyLimit: LARGE_BODY }, async (request, reply) => {
    const id = liveId(request.params.id);
    const { deviceId, deviceLabel, checkpoint, progress } = body(validators.liveSession, request.body, 'live session');
    if (checkpoint && checkpoint.sessionId !== id) throw new ApiError(400, 'ID_MISMATCH', 'The checkpoint must be of the session in the path.', '/checkpoint/sessionId');
    if (progress && progress.sessionId !== id) throw new ApiError(400, 'ID_MISMATCH', 'The progress record must be of the session in the path.', '/progress/sessionId');
    const { created, ...stored } = need(request).putLiveSession(id, { deviceId, deviceLabel, ...(checkpoint ? { checkpoint: { ...checkpoint, workout: workoutDocument(checkpoint.workout) } } : {}), ...(progress ? { progress } : {}) });
    // A progress record alone changes nothing a remote shows.
    if (checkpoint) remote.changed(request);
    return reply.code(created ? 201 : 200).send(stored);
  });
  app.post<{ Params: { id: string } }>('/api/v1/live-sessions/:id/claim', member, async request => {
    const claimed = need(request).claimLiveSession(liveId(request.params.id), body(validators.liveClaim, request.body, 'claim'));
    remote.changed(request);
    return claimed;
  });
  /**
   * Discards a live session. Idempotent: a repeat, or an id that has no live row, also answers 204. With `?deviceId=`
   * the row goes only while that device controls it, which is how a device ends its own session without a record.
   */
  app.delete<{ Params: { id: string }; Querystring: { deviceId?: string | string[] } }>('/api/v1/live-sessions/:id', member, async (request, reply) => {
    const deviceId = queryValue(request.query.deviceId);
    if (deviceId !== undefined && (!deviceId || deviceId.length > 80)) throw new ApiError(400, 'VALIDATION_FAILED', 'A device id has 1 to 80 characters.', '/deviceId');
    need(request).deleteLiveSession(liveId(request.params.id), deviceId);
    remote.changed(request);
    return reply.code(204).send();
  });

  app.post('/api/v1/import/device', { ...admin, bodyLimit: LARGE_BODY }, async request => {
    const payload = body(validators.deviceImport, request.body, 'device import');
    const workouts = payload.workouts.map(workoutDocument);
    const masterData = sanitiseMasterData(payload.masterData);
    const sessions: SessionRecord[] = payload.sessions.map(session => roundSessionTimes({
      id: session.id, workoutId: session.workoutId, workoutRevision: session.workoutRevision ?? 1, title: session.title, startedAt: session.startedAt, finishedAt: session.finishedAt,
      outcome: session.outcome, interrupted: session.interrupted ?? false, modified: session.modified ?? false, completion: session.completion, activeMs: session.activeMs,
      results: session.results, events: session.events ?? [], deviceId: session.deviceId || payload.deviceId, ...(session.workout ? { workout: workoutDocument(session.workout) } : {}),
    }));
    return need(request).importDevice({ deviceId: payload.deviceId, workouts, masterData, sessions });
  });
  app.post('/api/v1/import/pack', { ...library, bodyLimit: LARGE_BODY }, async request => {
    const payload = body(validators.packImport, request.body, 'pack import');
    const workouts = payload.workouts.map(workoutDocument);
    return need(request).importPack({ workouts, collections: payload.collections, decisions: payload.decisions });
  });

  /** Replaces the household with a JSON export (DAT-11); the store validates it and keeps a pre-restore copy of the database first. */
  app.post('/api/v1/import/restore', { ...admin, bodyLimit: MAX_RESTORE_BYTES }, async request => {
    access.heavy(request);
    const { backup, ...report } = await need(request).restore(request.body);
    remote.changed(request);
    return { ...report, ...(backup ? { backup: basename(backup) } : {}) };
  });

  app.get('/api/v1/export', backup, async (request, reply) => {
    access.heavy(request);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    // Compact: a household's years of sessions stay well inside what the restore accepts.
    return reply.header('Content-Disposition', `attachment; filename="openwod-export-${stamp}.json"`).type('application/json').send(JSON.stringify(need(request).exportAll()));
  });
  app.get('/api/v1/backup', backup, async (request, reply) => {
    const store = need(request);
    access.heavy(request);
    const dir = await mkdtemp(join(tmpdir(), 'openwod-backup-'));
    const file = join(dir, 'openwod.sqlite');
    // Without a login every caller is nobody in particular, and nobody in particular gets no hashes.
    try { await store.downloadCopy(file, { withPasswords: request.account?.admin === true }); } catch (error) { await rm(dir, { recursive: true, force: true }); throw error; }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const stream = createReadStream(file);
    stream.once('close', () => { void rm(dir, { recursive: true, force: true }); });
    return reply.header('Content-Disposition', `attachment; filename="openwod-${stamp}.sqlite"`).type('application/vnd.sqlite3').send(stream);
  });
}
