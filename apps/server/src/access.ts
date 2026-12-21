import { Type } from '@sinclair/typebox';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { compileSchema, issuesOf, WorkoutValidationError } from '../../../packages/domain/src/validate';
import { mayDo, normaliseUsername, PASSWORD_MAX, PASSWORD_MIN, PERMISSIONS, UNAUTHENTICATED_MESSAGE, type Access, type Account, type LoginState, type MemberChange, type MemberCreate } from '../../../packages/household/src/types';
import { COOKIE_NAME, hashPassword, hashToken, Limiter, newToken, readCookie, signInCookie, verifyPassword } from './auth';
import { ApiError, NotFoundError } from './errors';
import type { Store, StoredAccount } from './store';

/**
 * Who may call what (NFR-09, API-04). Every route of the API names what it asks of its caller in `config.access`,
 * and one hook, ahead of every handler, holds the caller to it: a sign-in, a permission the admin gave, or being an
 * admin. A server without the admin variables (DEP-20) asks for nothing, as before it had a login.
 */
declare module 'fastify' {
  interface FastifyContextConfig { access?: Access }
  interface FastifyRequest { account?: StoredAccount; /** The hash of the sign-in token this request came with. */ signIn?: string }
}

const MINUTE = 60_000;
/** Wrong credentials: 5 per address and username in 15 minutes, 20 per address whatever the name. */
const ATTEMPTS = { perName: 5, perAddress: 20, windowMs: 15 * MINUTE };
/** Backup, export and restore each read or write every row: 6 a minute per address. */
const HEAVY = { limit: 6, windowMs: MINUTE };

const REFUSALS: Record<Exclude<Access, 'public' | 'member'>, string> = {
  library: 'Your account may not change the library.',
  logbook: 'Your account may not change the logbook.',
  settings: "Your account may not change the household's settings.",
  backup: 'Your account may not download backups.',
  admin: 'Only an admin may do this.',
};

/** What each datastore's login keeps in memory: the test server has a datastore per scope, and each counts for itself. */
interface State { perName: Limiter; perAddress: Limiter; heavy: Limiter; streams: Map<string, Set<() => void>> }

const text = (minLength: number, maxLength: number) => Type.String({ minLength, maxLength });
const PermissionList = Type.Array(Type.Union(PERMISSIONS.map(permission => Type.Literal(permission))), { maxItems: PERMISSIONS.length });
const LoginBody = Type.Object({ username: text(1, 200), password: text(1, PASSWORD_MAX), deviceLabel: Type.Optional(text(0, 60)) }, { additionalProperties: false });
const PasswordBody = Type.Object({ current: text(1, PASSWORD_MAX), password: text(PASSWORD_MIN, PASSWORD_MAX) }, { additionalProperties: false });
/** `athleteId`: the athlete the member trains as (LIB-10), or null for nobody. */
const MemberFields = { name: text(1, 60), username: text(1, 64), password: text(PASSWORD_MIN, PASSWORD_MAX), admin: Type.Boolean(), permissions: PermissionList, athleteId: Type.Union([text(1, 120), Type.Null()]) };
const MemberCreateBody = Type.Object({ ...MemberFields, admin: Type.Optional(MemberFields.admin), permissions: Type.Optional(MemberFields.permissions), athleteId: Type.Optional(MemberFields.athleteId) }, { additionalProperties: false });
const MemberChangeBody = Type.Partial(Type.Object(MemberFields, { additionalProperties: false }));
const validators = {
  login: compileSchema<{ username: string; password: string; deviceLabel?: string }>(LoginBody),
  password: compileSchema<{ current: string; password: string }>(PasswordBody),
  create: compileSchema<MemberCreate>(MemberCreateBody),
  change: compileSchema<MemberChange>(MemberChangeBody),
};
function body<T>(validate: (value: unknown) => value is T, value: unknown, what: string): T {
  if (!validate(value)) throw new WorkoutValidationError([{ path: '/', message: `The ${what} is invalid.` }, ...issuesOf(validate as Parameters<typeof issuesOf>[0], 'Invalid value.')]);
  return value;
}
function username(value: string): string {
  const name = normaliseUsername(value);
  if (!name) throw new ApiError(400, 'VALIDATION_FAILED', 'A username has 1 to 64 characters from a-z, 0-9, dot, underscore, @ and hyphen.', '/username');
  return name;
}
const visible = ({ id, username: name, name: shown, admin, bootstrap, permissions, athleteId }: StoredAccount): Account => ({ id, username: name, name: shown, admin, bootstrap, permissions, ...(athleteId ? { athleteId } : {}) });
const header = (request: FastifyRequest, name: string): string | undefined => { const value = request.headers[name]; return Array.isArray(value) ? value[0] : value; };

/**
 * A browser on another site must not write here with this device's sign-in. The cookie already stays home
 * (SameSite=Strict), but that rule knows sites, not ports, so another app on the same host would pass it. Browsers say
 * where a request comes from: `Sec-Fetch-Site` wherever the page is served securely, which covers a server behind a
 * proxy that rewrites the host, and `Origin` on every write. A caller that sends neither is no browser.
 */
export function crossSite(request: FastifyRequest): boolean {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return false;
  const site = header(request, 'sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = header(request, 'origin');
  if (origin === undefined) return false;
  // Both hosts are read the same way, so a default port that one side writes out and the other leaves off is no difference.
  try { const from = new URL(origin); return from.host !== new URL(`${from.protocol}//${request.host}`).host; } catch { return true; }
}

export interface AccessRoutes {
  /** Every route of the API with what it asks of its caller, as registered: the test of the route map reads it. */
  declared: { method: string; url: string; access: Access }[];
  /** Keeps an open event stream with the sign-in it was opened under, so ending that sign-in closes it. */
  holdStream: (request: FastifyRequest, close: () => void) => () => void;
  /** Counts one backup, export or restore for the caller's address, and refuses the one too many. */
  heavy: (request: FastifyRequest) => void;
}

export function registerAccess(app: FastifyInstance, storeOf: (request: FastifyRequest) => Store | undefined): AccessRoutes {
  const states = new WeakMap<Store, State>();
  const stateOf = (store: Store): State => {
    let state = states.get(store);
    if (!state) { state = { perName: new Limiter(ATTEMPTS.perName, ATTEMPTS.windowMs), perAddress: new Limiter(ATTEMPTS.perAddress, ATTEMPTS.windowMs), heavy: new Limiter(HEAVY.limit, HEAVY.windowMs), streams: new Map() }; states.set(store, state); }
    return state;
  };
  const need = (request: FastifyRequest): Store => {
    const store = storeOf(request);
    if (!store) throw new ApiError(503, 'NOT_READY', 'The datastore is not available.');
    return store;
  };
  const withLogin = (request: FastifyRequest): Store => {
    const store = need(request);
    if (!store.loginRequired) throw new ApiError(409, 'LOGIN_OFF', 'This server runs without a login. Set ADMIN_USERNAME and ADMIN_PASSWORD to turn it on.');
    return store;
  };
  const secure = (request: FastifyRequest) => request.protocol === 'https';
  const closeStreams = (store: Store, signIns: string[]) => {
    const { streams } = stateOf(store);
    for (const signIn of signIns) { for (const close of [...streams.get(signIn) ?? []]) close(); streams.delete(signIn); }
  };
  const tooMany = (code: string, message: string, seconds: number, reply?: FastifyReply): ApiError => {
    reply?.header('Retry-After', String(seconds));
    return new ApiError(429, code, message, undefined, { retryAfter: seconds });
  };

  // A route of the API that names no access never starts: no later route is left open, or shut, by an oversight.
  const declared: AccessRoutes['declared'] = [];
  app.addHook('onRoute', route => {
    if (!route.url.startsWith('/api/v1')) return;
    const access = (route.config as { access?: Access } | undefined)?.access;
    if (!access) throw new Error(`The route ${String(route.method)} ${route.url} names no access (config.access).`);
    for (const method of [route.method].flat()) if (method !== 'HEAD') declared.push({ method, url: route.url, access });
  });

  // Registered after the test-scope hook, so the datastore of the request is known here.
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions;
    // A route of the API that names no access is a mistake, and is held to the strictest rule rather than left open.
    const access = route.config.access ?? (route.url?.startsWith('/api/v1') ? 'admin' : undefined);
    if (!access) return;
    const store = storeOf(request);
    // Without a datastore the route answers 503 itself, and without a login nothing is asked of anybody.
    if (!store?.loginRequired) return;
    if (crossSite(request)) throw new ApiError(403, 'CROSS_ORIGIN', 'This request comes from another site.');
    const token = readCookie(header(request, 'cookie'), COOKIE_NAME);
    const signIn = token ? hashToken(token) : undefined;
    const known = signIn ? store.useSignIn(signIn) : undefined;
    if (known && signIn) {
      request.account = known.account;
      request.signIn = signIn;
      // A stream's own headers never carry the cookie (its reply is hijacked): the device's next ordinary request renews it.
      if (known.renewed) reply.header('Set-Cookie', signInCookie(token!, secure(request)));
    }
    if (access === 'public') return;
    if (!request.account) throw new ApiError(401, 'UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
    if (!mayDo(request.account, access)) throw new ApiError(403, 'FORBIDDEN', REFUSALS[access as keyof typeof REFUSALS], undefined, { permission: access });
  });

  /** Whether this server asks for a sign-in, and who this device is signed in as. Open to all: the sign-in screen starts here. */
  app.get('/api/v1/login', { config: { access: 'public' } }, async (request): Promise<LoginState> => {
    const store = need(request);
    return { required: store.loginRequired, ...(request.account ? { account: visible(request.account) } : {}) };
  });

  app.post('/api/v1/login', { config: { access: 'public' }, bodyLimit: 4096 }, async (request, reply) => {
    const store = withLogin(request);
    const sent = body(validators.login, request.body, 'sign-in');
    const { perName, perAddress } = stateOf(store);
    // A name that is no username at all is counted under what was typed, so guessing odd names is limited like any other.
    const name = normaliseUsername(sent.username);
    const pair = `${request.ip}|${name ?? sent.username.slice(0, 64).toLowerCase()}`;
    const wait = Math.max(perName.blocked(pair), perAddress.blocked(request.ip));
    if (wait) throw tooMany('TOO_MANY_ATTEMPTS', `Too many attempts. Try again in ${Math.ceil(wait / 60)} ${Math.ceil(wait / 60) === 1 ? 'minute' : 'minutes'}.`, wait, reply);
    const account = name ? store.accountByUsername(name) : undefined;
    // One answer and one scrypt for a wrong name and a wrong password alike.
    if (!await verifyPassword(sent.password, account?.passwordHash) || !account) {
      perName.hit(pair); perAddress.hit(request.ip);
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong username or password.');
    }
    perName.forget(pair);
    const { token, hash } = newToken();
    store.createSignIn(account.id, hash, (sent.deviceLabel ?? '').trim() || 'A device');
    return reply.header('Set-Cookie', signInCookie(token, secure(request))).send({ required: true, account: visible(account) } satisfies LoginState);
  });

  /** Ends this device's sign-in. Open to all and idempotent: a device whose sign-in is gone already still drops its cookie. */
  app.post('/api/v1/logout', { config: { access: 'public' } }, async (request, reply) => {
    const store = need(request);
    if (request.signIn) { store.endSignIn(request.signIn); closeStreams(store, [request.signIn]); }
    return reply.header('Set-Cookie', signInCookie('', secure(request))).code(204).send();
  });

  app.post('/api/v1/logout/others', { config: { access: 'member' } }, async request => {
    const store = withLogin(request);
    const ended = store.endSignIns(request.account!.id, request.signIn);
    closeStreams(store, ended);
    return { signedOut: ended.length };
  });

  /** A member's own password. The other devices of the account sign in again, this one stays. */
  app.put('/api/v1/login/password', { config: { access: 'member' }, bodyLimit: 4096 }, async (request, reply) => {
    const store = withLogin(request);
    const account = request.account!;
    if (account.bootstrap) throw new ApiError(409, 'SET_BY_STACK', 'This password is set by ADMIN_PASSWORD in the stack. Change it there and redeploy.');
    const sent = body(validators.password, request.body, 'password change');
    const { perName } = stateOf(store);
    const pair = `${request.ip}|${account.username}`;
    const wait = perName.blocked(pair);
    if (wait) throw tooMany('TOO_MANY_ATTEMPTS', `Too many attempts. Try again in ${Math.ceil(wait / 60)} ${Math.ceil(wait / 60) === 1 ? 'minute' : 'minutes'}.`, wait, reply);
    // Not UNAUTHENTICATED: the sign-in is fine, only the password typed is not.
    if (!await verifyPassword(sent.current, account.passwordHash)) { perName.hit(pair); throw new ApiError(401, 'INVALID_CREDENTIALS', 'The current password is not right.', '/current'); }
    store.updateAccount(account.id, { passwordHash: await hashPassword(sent.password) });
    closeStreams(store, store.endSignIns(account.id, request.signIn));
    return reply.code(204).send();
  });

  // ---- Members: the admin's part ------------------------------------------------------------------------------
  const member = (store: Store, id: string): StoredAccount => {
    const account = store.accountById(id);
    if (!account) throw new NotFoundError(`Member "${id}"`);
    return account;
  };
  const listed = (store: Store, id: string) => store.listMembers().find(item => item.id === id)!;

  app.get('/api/v1/accounts', { config: { access: 'admin' } }, async request => ({ members: withLogin(request).listMembers() }));

  app.post('/api/v1/accounts', { config: { access: 'admin' }, bodyLimit: 4096 }, async (request, reply) => {
    const store = withLogin(request);
    const sent = body(validators.create, request.body, 'member');
    const created = store.createAccount({ username: username(sent.username), name: sent.name.trim() || sent.username, passwordHash: await hashPassword(sent.password), admin: sent.admin ?? false, permissions: sent.permissions ?? [...PERMISSIONS], athleteId: sent.athleteId });
    return reply.code(201).send(listed(store, created.id));
  });

  app.patch<{ Params: { id: string } }>('/api/v1/accounts/:id', { config: { access: 'admin' }, bodyLimit: 4096 }, async request => {
    const store = withLogin(request);
    const sent = body(validators.change, request.body, 'member');
    const account = member(store, request.params.id);
    if (account.bootstrap && (sent.username !== undefined || sent.password !== undefined || sent.admin !== undefined || sent.permissions !== undefined)) throw new ApiError(409, 'SET_BY_STACK', 'This admin is set by ADMIN_USERNAME and ADMIN_PASSWORD in the stack. Only its name and its athlete change here.');
    if (account.id === request.account!.id && sent.admin === false) throw new ApiError(409, 'OWN_ACCOUNT', 'You cannot take the admin role from yourself.');
    const passwordHash = sent.password === undefined ? undefined : await hashPassword(sent.password);
    store.updateAccount(account.id, { ...(sent.username !== undefined ? { username: username(sent.username) } : {}), ...(sent.name !== undefined ? { name: sent.name.trim() || account.name } : {}), ...(sent.admin !== undefined ? { admin: sent.admin } : {}), ...(sent.permissions !== undefined ? { permissions: sent.permissions } : {}), ...(sent.athleteId !== undefined ? { athleteId: sent.athleteId } : {}), ...(passwordHash ? { passwordHash } : {}) });
    // A new password ends what the old one signed in, except the device the admin is setting their own from.
    if (passwordHash) closeStreams(store, store.endSignIns(account.id, account.id === request.account!.id ? request.signIn : undefined));
    return listed(store, account.id);
  });

  app.delete<{ Params: { id: string } }>('/api/v1/accounts/:id', { config: { access: 'admin' } }, async (request, reply) => {
    const store = withLogin(request);
    const account = member(store, request.params.id);
    if (account.bootstrap) throw new ApiError(409, 'SET_BY_STACK', 'This admin is set by the stack variables and cannot be removed.');
    if (account.id === request.account!.id) throw new ApiError(409, 'OWN_ACCOUNT', 'You cannot remove yourself.');
    closeStreams(store, store.deleteAccount(account.id));
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/v1/accounts/:id/sign-out', { config: { access: 'admin' } }, async request => {
    const store = withLogin(request);
    const account = member(store, request.params.id);
    const ended = store.endSignIns(account.id, account.id === request.account!.id ? request.signIn : undefined);
    closeStreams(store, ended);
    return { signedOut: ended.length };
  });

  return {
    declared,
    holdStream(request, close) {
      const store = storeOf(request);
      const signIn = request.signIn;
      if (!store || !signIn) return () => undefined;
      const { streams } = stateOf(store);
      const held = streams.get(signIn) ?? new Set();
      streams.set(signIn, held);
      held.add(close);
      return () => { held.delete(close); if (!held.size && streams.get(signIn) === held) streams.delete(signIn); };
    },
    heavy(request) {
      const store = storeOf(request);
      if (!store) return;
      const wait = stateOf(store).heavy.take(request.ip);
      if (wait) throw tooMany('TOO_MANY_REQUESTS', `Too many backups, exports or restores at once. Try again in ${wait} ${wait === 1 ? 'second' : 'seconds'}.`, wait);
    },
  };
}
