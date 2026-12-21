import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src/schema';
import { mayDo, normaliseUsername, UNAUTHENTICATED_MESSAGE, type Member } from '../../packages/household/src/types';
import { createServer, TEST_ADMIN } from '../../apps/server/src/app';
import { COOKIE_NAME, hashPassword, hashToken, Limiter, newToken, readCookie, signInCookie, SIGN_IN_SECONDS, verifyPassword } from '../../apps/server/src/auth';
import { Store } from '../../apps/server/src/store';
import { playedSession } from './helpers/session';

const scratch = mkdtempSync(join(tmpdir(), 'openwod-login-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const ADMIN = { username: 'admin', password: 'correct-horse' };
const own = (id: string): Workout => ({ ...bundledWorkout('fran'), id, revision: 1, title: `Own ${id}`, sharing: undefined });
const DAY = 24 * 60 * 60 * 1000;

describe('login building blocks (NFR-09)', () => {
  it('hashes a password with a salt of its own and tells the right one from every other', async () => {
    const first = await hashPassword('correct-horse');
    const second = await hashPassword('correct-horse');
    expect(first).toMatch(/^scrypt\$32768\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(second).not.toBe(first);
    expect(await verifyPassword('correct-horse', first)).toBe(true);
    expect(await verifyPassword('correct-horsf', first)).toBe(false);
    // No hash at all (no such account, or one whose hash a member's backup left out) is never right.
    for (const stored of [undefined, '', 'plain', 'scrypt$1$1$1$$', 'scrypt$9999999999$8$1$c2FsdA$a2V5']) expect(await verifyPassword('correct-horse', stored)).toBe(false);
  });

  it('keeps a sign-in as the hash of a random token', () => {
    const one = newToken();
    const two = newToken();
    expect(one.token).toMatch(/^[\w-]{43}$/);
    expect(one.token).not.toBe(two.token);
    expect(one.hash).toBe(hashToken(one.token));
    expect(one.hash).not.toContain(one.token);
  });

  it('writes a cookie scripts and other sites cannot use, secure where the request was', () => {
    expect(signInCookie('abc', false)).toBe(`${COOKIE_NAME}=abc; Path=/api/v1; Max-Age=${SIGN_IN_SECONDS}; HttpOnly; SameSite=Strict`);
    expect(signInCookie('abc', true)).toBe(`${COOKIE_NAME}=abc; Path=/api/v1; Max-Age=${SIGN_IN_SECONDS}; HttpOnly; SameSite=Strict; Secure`);
    expect(signInCookie('', false)).toContain('Max-Age=0');
    expect(SIGN_IN_SECONDS).toBe(400 * 24 * 60 * 60);
    expect(readCookie(`theme=dark; ${COOKIE_NAME}=abc; other=1`, COOKIE_NAME)).toBe('abc');
    expect(readCookie('theme=dark', COOKIE_NAME)).toBeUndefined();
    expect(readCookie(undefined, COOKIE_NAME)).toBeUndefined();
  });

  it('limits what a key does within a sliding window', () => {
    let now = 0;
    const limiter = new Limiter(3, 60_000, () => now);
    for (let i = 0; i < 3; i++) { expect(limiter.blocked('a')).toBe(0); limiter.hit('a'); now += 1000; }
    // Three hits at 0, 1 and 2 s: the first leaves the window at 60 s, 57 s from now.
    expect(limiter.blocked('a')).toBe(57);
    expect(limiter.take('a')).toBe(57);
    expect(limiter.blocked('b')).toBe(0);
    now = 60_001;
    expect(limiter.take('a')).toBe(0);
    expect(limiter.blocked('a')).toBeGreaterThan(0);
    limiter.forget('a');
    expect(limiter.blocked('a')).toBe(0);
  });

  it('keeps usernames in lower case and names what an account may do', () => {
    expect(normaliseUsername('  Anna.B@Home ')).toBe('anna.b@home');
    expect(normaliseUsername('ｋｉｍ')).toBe('kim');
    for (const text of ['', 'a b', 'ümit', 'x'.repeat(65), 'a/b']) expect(normaliseUsername(text)).toBeUndefined();
    const member = { admin: false, permissions: ['logbook' as const] };
    expect([mayDo(member, 'public'), mayDo(member, 'member'), mayDo(member, 'logbook'), mayDo(member, 'library'), mayDo(member, 'admin')]).toEqual([true, true, true, false, false]);
    expect([mayDo({ admin: true, permissions: [] }, 'library'), mayDo({ admin: true, permissions: [] }, 'admin')]).toEqual([true, true]);
  });
});

describe('the admin from the stack variables (DEP-20)', () => {
  it('creates the admin, leaves it alone on a restart, follows a new name and signs it out on a new password', async () => {
    const { store } = await Store.open(':memory:');
    try {
      expect(store.loginRequired).toBe(false);
      expect(await store.ensureAdmin('admin', 'correct-horse')).toBe('created');
      expect(store.loginRequired).toBe(true);
      const admin = store.accountByUsername('admin')!;
      expect(admin).toMatchObject({ admin: true, bootstrap: true, name: 'admin', permissions: ['library', 'logbook', 'settings', 'backup'] });
      store.createSignIn(admin.id, 'token-1', 'iPad');
      // A restart with the same variables: the same hash, and nobody signs in again.
      expect(await store.ensureAdmin('admin', 'correct-horse')).toBe('unchanged');
      expect(store.accountById(admin.id)!.passwordHash).toBe(admin.passwordHash);
      expect(store.useSignIn('token-1')?.account.id).toBe(admin.id);
      // A new name renames the same account.
      expect(await store.ensureAdmin('boss', 'correct-horse')).toBe('updated');
      expect(store.accountByUsername('admin')).toBeUndefined();
      expect(store.accountByUsername('boss')!.id).toBe(admin.id);
      expect(store.useSignIn('token-1')).toBeDefined();
      // A new password is the reset: every device of the admin signs in again.
      expect(await store.ensureAdmin('boss', 'another-horse')).toBe('updated');
      expect(store.useSignIn('token-1')).toBeUndefined();
      expect(await verifyPassword('another-horse', store.accountById(admin.id)!.passwordHash)).toBe(true);
      expect(store.listMembers()).toHaveLength(1);
    } finally { store.close(); }
  });

  it('refuses a name a member already has, with the variable named', async () => {
    const { store } = await Store.open(':memory:');
    try {
      await store.ensureAdmin('admin', 'correct-horse');
      store.createAccount({ username: 'kim', name: 'Kim', passwordHash: await hashPassword('kims-password') });
      await expect(store.ensureAdmin('kim', 'correct-horse')).rejects.toThrow(/ADMIN_USERNAME names "kim"/);
      expect(store.accountByUsername('admin')!.bootstrap).toBe(true);
    } finally { store.close(); }
  });

  it('ends a sign-in that was not used for 400 days and says once a day that the cookie is due', async () => {
    const clock = { now: Date.parse('2026-12-21T08:00:00.000Z') };
    const { store } = await Store.open(':memory:', { now: () => new Date(clock.now) });
    try {
      await store.ensureAdmin('admin', 'correct-horse');
      store.createSignIn(store.accountByUsername('admin')!.id, 'token-1', 'iPad');
      expect(store.useSignIn('token-1')).toMatchObject({ renewed: false });
      clock.now += DAY + 1000;
      expect(store.useSignIn('token-1')).toMatchObject({ renewed: true });
      expect(store.useSignIn('token-1')).toMatchObject({ renewed: false });
      clock.now += 399 * DAY;
      expect(store.useSignIn('token-1')).toMatchObject({ renewed: true });
      clock.now += 400 * DAY + 1000;
      expect(store.useSignIn('token-1')).toBeUndefined();
      expect(store.listMembers()[0].signIns).toBe(0);
    } finally { store.close(); }
  });
});

/** A household with the login on, its server, and callers that keep a cookie like a browser. */
async function household({ trustProxy = false, webRoot = '/does-not-exist' }: { trustProxy?: boolean; webRoot?: string } = {}) {
  const { store } = await Store.open(':memory:');
  await store.ensureAdmin(ADMIN.username, ADMIN.password);
  const server = await createServer({ webRoot, store, trustProxy });
  const caller = (cookie = '') => {
    const device = {
      cookie,
      async call(method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = {}) {
        const response = await server.inject({ method, url: `/api/v1${path}`, ...(payload ? { payload } : {}), headers: { ...(device.cookie ? { cookie: device.cookie } : {}), ...headers } });
        const set = response.headers['set-cookie'];
        const sent = (Array.isArray(set) ? set[0] : set)?.split(';')[0];
        if (sent !== undefined) device.cookie = sent.endsWith('=') ? '' : sent;
        return response;
      },
      signIn: (username: string, password: string, headers: Record<string, string> = {}) => device.call('POST', '/login', { username, password, deviceLabel: 'Test device' }, headers),
    };
    return device;
  };
  const admin = caller();
  expect((await admin.signIn(ADMIN.username, ADMIN.password)).statusCode).toBe(200);
  /** Creates a member through the admin and signs a new device in as them. */
  const member = async (username: string, permissions: string[], password = `${username}-password`) => {
    const created = await admin.call('POST', '/accounts', { name: username[0].toUpperCase() + username.slice(1), username, password, permissions });
    expect(created.statusCode).toBe(201);
    const device = caller();
    expect((await device.signIn(username, password)).statusCode).toBe(200);
    return { device, id: (created.json() as Member).id, password };
  };
  return { store, server, caller, admin, member, close: async () => { await server.close(); store.close(); } };
}

describe('a server without the admin variables', () => {
  it('asks for nothing, as before it had a login, and has no members to manage', async () => {
    const { store } = await Store.open(':memory:');
    const server = await createServer({ webRoot: '/does-not-exist', store });
    try {
      expect((await server.inject('/api/v1/login')).json()).toEqual({ required: false });
      expect((await server.inject('/api/v1/workouts')).statusCode).toBe(200);
      expect((await server.inject({ method: 'PUT', url: '/api/v1/settings', payload: { document: { theme: 'dark' } }, headers: { origin: 'http://elsewhere.example', 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(200);
      for (const [method, url] of [['POST', '/api/v1/login'], ['GET', '/api/v1/accounts'], ['POST', '/api/v1/logout/others']] as const) {
        const answer = await server.inject({ method, url, payload: { username: 'admin', password: 'correct-horse' } });
        expect([url, answer.statusCode, answer.json().error.code]).toEqual([url, 409, 'LOGIN_OFF']);
      }
      expect((await server.inject({ method: 'POST', url: '/api/v1/logout' })).statusCode).toBe(204);
    } finally { await server.close(); store.close(); }
  });
});

describe('who may call what (API-04)', () => {
  it('names an access for every route of the API', async () => {
    const { server, close } = await household();
    try {
      const map = Object.fromEntries(server.routeAccess.map(route => [`${route.method} ${route.url.replace('/api/v1', '')}`, route.access]));
      expect(map).toEqual({
        'GET /health/live': 'public', 'GET /health/ready': 'public', 'GET /login': 'public', 'POST /login': 'public', 'POST /logout': 'public',
        'POST /logout/others': 'member', 'PUT /login/password': 'member',
        'GET /workouts': 'member', 'GET /workouts/:id': 'member', 'GET /master-data': 'member', 'GET /settings': 'member', 'GET /sessions': 'member', 'GET /sessions/:id': 'member', 'PUT /sessions/:id': 'member',
        'GET /athletes': 'member', 'PUT /athletes/:id': 'member', 'PUT /athletes/:id/loads': 'member', 'PUT /athletes/:id/levels/:key': 'member', 'DELETE /athletes/:id/levels/:key': 'member', 'POST /athletes/:id/maxes': 'member', 'DELETE /athletes/:id/maxes/:maxId': 'member',
        'GET /live-sessions': 'member', 'GET /live-sessions/:id': 'member', 'PUT /live-sessions/:id': 'member', 'POST /live-sessions/:id/claim': 'member', 'DELETE /live-sessions/:id': 'member',
        'GET /remote/stream': 'member', 'GET /live-sessions/:id/remote/host': 'member', 'PUT /live-sessions/:id/remote/view': 'member', 'POST /live-sessions/:id/remote/commands': 'member',
        'PUT /workouts/:id': 'library', 'DELETE /workouts/:id': 'library', 'PUT /master-data': 'library', 'POST /import/pack': 'library',
        'DELETE /sessions/:id': 'logbook', 'PATCH /sessions/:id/results': 'logbook', 'PUT /sessions/:id/athletes': 'logbook', 'POST /sessions/athletes': 'logbook',
        'PUT /settings': 'settings',
        'GET /export': 'backup', 'GET /backup': 'backup',
        'POST /import/restore': 'admin', 'POST /import/device': 'admin',
        'GET /accounts': 'admin', 'POST /accounts': 'admin', 'PATCH /accounts/:id': 'admin', 'DELETE /accounts/:id': 'admin', 'POST /accounts/:id/sign-out': 'admin',
        'POST /athletes': 'admin', 'DELETE /athletes/:id': 'admin', 'POST /athletes/:id/restore': 'admin',
      });
    } finally { await close(); }
  });

  it('refuses to start a route of the API that names no access', async () => {
    const { store } = await Store.open(':memory:');
    const server = await createServer({ webRoot: '/does-not-exist', store });
    try {
      expect(() => server.get('/api/v1/forgotten', async () => ({}))).toThrow(/GET \/api\/v1\/forgotten names no access/);
      expect(() => server.get('/elsewhere', async () => ({}))).not.toThrow();
    } finally { await server.close(); store.close(); }
  });

  it('answers 401 with its one message on every route but the open ones, and keeps health and the page open', async () => {
    const webRoot = join(scratch, 'web');
    mkdirSync(join(webRoot, 'cues'), { recursive: true });
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>OpenWOD</title>');
    writeFileSync(join(webRoot, 'cues', 'go.mp3'), 'clip');
    const { server, close } = await household({ webRoot });
    try {
      for (const route of server.routeAccess) {
        const answer = await server.inject({ method: route.method as 'GET', url: route.url.replace(':id', 'x'), ...(route.method === 'GET' || route.method === 'DELETE' ? {} : { payload: {} }) });
        if (route.access === 'public') { expect([route.url, answer.statusCode === 401]).toEqual([route.url, false]); continue; }
        expect([route.method, route.url, answer.statusCode]).toEqual([route.method, route.url, 401]);
        expect(answer.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: UNAUTHENTICATED_MESSAGE } });
      }
      // The text an earlier page's outbox stored with a refused upload: it is how the app finds those uploads again.
      expect(UNAUTHENTICATED_MESSAGE).toBe('Sign in to the household server.');
      expect((await server.inject('/api/v1/health/ready')).json()).toMatchObject({ status: 'ok' });
      expect((await server.inject('/api/v1/login')).json()).toEqual({ required: true });
      expect((await server.inject('/')).statusCode).toBe(200);
      expect((await server.inject('/cues/go.mp3')).statusCode).toBe(200);
      expect((await server.inject('/api/v1/nowhere')).statusCode).toBe(404);
    } finally { await close(); }
  });

  it('signs a device in with a cookie, says who it is, and signs it out', async () => {
    const { caller, close } = await household();
    try {
      const device = caller();
      const wrong = await device.signIn('admin', 'wrong-password');
      const nobody = await device.signIn('nobody', 'wrong-password');
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json()).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Wrong username or password.' } });
      // A name that does not exist is answered like a wrong password.
      expect([nobody.statusCode, nobody.json()]).toEqual([401, wrong.json()]);
      expect(wrong.headers['set-cookie']).toBeUndefined();

      const answer = await device.signIn(' Admin ', ADMIN.password);
      expect(answer.statusCode).toBe(200);
      expect(answer.json()).toEqual({ required: true, account: { id: expect.any(String), username: 'admin', name: 'admin', admin: true, bootstrap: true, permissions: ['library', 'logbook', 'settings', 'backup'] } });
      expect(answer.headers['set-cookie']).toMatch(new RegExp(`^${COOKIE_NAME}=[\\w-]{43}; Path=/api/v1; Max-Age=${SIGN_IN_SECONDS}; HttpOnly; SameSite=Strict$`));
      expect((await device.call('GET', '/workouts')).statusCode).toBe(200);
      expect((await device.call('GET', '/login')).json()).toMatchObject({ required: true, account: { username: 'admin' } });

      const out = await device.call('POST', '/logout');
      expect(out.statusCode).toBe(204);
      expect(out.headers['set-cookie']).toContain('Max-Age=0');
      expect((await device.call('GET', '/workouts')).statusCode).toBe(401);
      // The token is of no use any more, whoever kept a copy.
      expect((await caller(String(answer.headers['set-cookie']).split(';')[0]).call('GET', '/workouts')).statusCode).toBe(401);
      expect((await device.call('POST', '/logout')).statusCode).toBe(204);
    } finally { await close(); }
  });

  it('marks the cookie secure when the request came over HTTPS through a trusted proxy', async () => {
    const { caller, close } = await household({ trustProxy: true });
    try {
      const secure = await caller().signIn(ADMIN.username, ADMIN.password, { 'x-forwarded-proto': 'https' });
      expect(secure.headers['set-cookie']).toMatch(/; Secure$/);
      expect((await caller().signIn(ADMIN.username, ADMIN.password)).headers['set-cookie']).not.toContain('Secure');
    } finally { await close(); }
  });

  it('sends the cookie again after a day of use', async () => {
    const clock = { now: Date.parse('2026-12-21T08:00:00.000Z') };
    const { store } = await Store.open(':memory:', { now: () => new Date(clock.now) });
    await store.ensureAdmin(ADMIN.username, ADMIN.password);
    const server = await createServer({ webRoot: '/does-not-exist', store });
    try {
      const signedIn = await server.inject({ method: 'POST', url: '/api/v1/login', payload: ADMIN });
      const cookie = String(signedIn.headers['set-cookie']).split(';')[0];
      expect((await server.inject({ url: '/api/v1/workouts', headers: { cookie } })).headers['set-cookie']).toBeUndefined();
      clock.now += DAY + 1000;
      expect(String((await server.inject({ url: '/api/v1/workouts', headers: { cookie } })).headers['set-cookie'])).toBe(String(signedIn.headers['set-cookie']));
      expect((await server.inject({ url: '/api/v1/workouts', headers: { cookie } })).headers['set-cookie']).toBeUndefined();
    } finally { await server.close(); store.close(); }
  });

  it('limits wrong credentials by address and name, and the right password waits too', async () => {
    const { caller, close } = await household();
    try {
      const device = caller();
      for (let i = 0; i < 5; i++) expect((await device.signIn('admin', `wrong-${i}`)).statusCode).toBe(401);
      const sixth = await device.signIn('admin', ADMIN.password);
      expect(sixth.statusCode).toBe(429);
      expect(sixth.json()).toMatchObject({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts. Try again in 15 minutes.', retryAfter: expect.any(Number) } });
      expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(890);
      // Another name from the same address still gets its own five, until the address has had twenty.
      expect((await device.signIn('kim', 'wrong')).statusCode).toBe(401);
      for (let i = 0; i < 14; i++) await device.signIn(`name-${i}`, 'wrong');
      expect((await device.signIn('never-tried', 'wrong')).statusCode).toBe(429);
    } finally { await close(); }
  });

  it('forgets a name\'s wrong attempts once it signs in', async () => {
    const { caller, close } = await household();
    try {
      const device = caller();
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 4; i++) expect((await device.signIn('admin', 'wrong')).statusCode).toBe(401);
        expect((await device.signIn('admin', ADMIN.password)).statusCode).toBe(200);
      }
    } finally { await close(); }
  });

  it('holds each member to the permissions the admin switched on', async () => {
    const { admin, member, close } = await household();
    try {
      const { device: kim } = await member('kim', ['logbook']);
      const session = playedSession('s1', own('mine'));
      const refused = async (answer: Awaited<ReturnType<typeof kim.call>>, permission: string) => {
        expect(answer.statusCode).toBe(403);
        expect(answer.json()).toMatchObject({ error: { code: 'FORBIDDEN', permission } });
      };
      // Everybody trains, logs a session and reads.
      expect((await kim.call('PUT', '/sessions/s1', session)).statusCode).toBe(201);
      expect((await kim.call('GET', '/sessions')).json().sessions).toHaveLength(1);
      expect((await kim.call('GET', '/live-sessions')).statusCode).toBe(200);
      expect((await kim.call('GET', '/settings')).statusCode).toBe(200);
      // The library, the settings and the backups are not Kim's.
      await refused(await kim.call('PUT', '/workouts/mine', { document: own('mine') }), 'library');
      await refused(await kim.call('DELETE', '/workouts/mine'), 'library');
      await refused(await kim.call('PUT', '/master-data', { document: {} }), 'library');
      await refused(await kim.call('POST', '/import/pack', {}), 'library');
      await refused(await kim.call('PUT', '/settings', { document: { theme: 'dark' } }), 'settings');
      await refused(await kim.call('GET', '/export'), 'backup');
      await refused(await kim.call('GET', '/backup'), 'backup');
      // An admin's alone, whatever is switched on.
      await refused(await kim.call('POST', '/import/restore', {}), 'admin');
      await refused(await kim.call('POST', '/import/device', {}), 'admin');
      await refused(await kim.call('GET', '/accounts'), 'admin');
      // The logbook is.
      expect((await kim.call('DELETE', '/sessions/s1')).statusCode).toBe(204);
      // The admin may all of it.
      expect((await admin.call('PUT', '/workouts/mine', { document: own('mine') })).statusCode).toBe(201);
      expect((await admin.call('PUT', '/settings', { document: { theme: 'dark' } })).statusCode).toBe(200);
      expect((await admin.call('GET', '/export')).statusCode).toBe(200);
    } finally { await close(); }
  });

  it('refuses a write that comes from another site, whatever cookie it carries', async () => {
    const { admin, caller, close } = await household();
    try {
      const put = (headers: Record<string, string>) => admin.call('PUT', '/settings', { document: { theme: 'dark' } }, headers);
      for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'http://elsewhere.example' }, { origin: 'http://localhost:9999' }, { origin: 'null' }] as Record<string, string>[]) {
        const answer = await put(headers);
        expect([headers, answer.statusCode, answer.json().error.code]).toEqual([headers, 403, 'CROSS_ORIGIN']);
      }
      // The page itself, a tab opened by hand, a proxy that rewrote the host under HTTPS, and a script with no browser behind it.
      for (const headers of [{ 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }, { origin: 'http://localhost:80' }, { 'sec-fetch-site': 'same-origin', origin: 'https://wod.example' }, {}] as Record<string, string>[]) expect([headers, (await put(headers)).statusCode]).toEqual([headers, 200]);
      // Reading is never refused for its origin, and a sign-in from another site is.
      expect((await admin.call('GET', '/workouts', undefined, { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(200);
      expect((await caller().signIn(ADMIN.username, ADMIN.password, { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    } finally { await close(); }
  });

  it('counts backups, exports and restores together and refuses the seventh in a minute', async () => {
    const { admin, close } = await household();
    try {
      for (let i = 0; i < 6; i++) expect((await admin.call('GET', '/export')).statusCode).toBe(200);
      const seventh = await admin.call('GET', '/backup');
      expect(seventh.statusCode).toBe(429);
      expect(seventh.json()).toMatchObject({ error: { code: 'TOO_MANY_REQUESTS' } });
      expect((await admin.call('POST', '/import/restore', {})).statusCode).toBe(429);
      expect((await admin.call('GET', '/workouts')).statusCode).toBe(200);
    } finally { await close(); }
  });
});

describe('members (API-04)', () => {
  it('lets the admin add, change and remove members, each with a username of their own', async () => {
    const { admin, caller, close } = await household();
    try {
      const created = await admin.call('POST', '/accounts', { name: ' Kim ', username: 'Kim', password: 'kims-password' });
      expect(created.statusCode).toBe(201);
      const kim = created.json() as Member;
      // A new member starts with every switch on.
      expect(kim).toMatchObject({ name: 'Kim', username: 'kim', admin: false, bootstrap: false, permissions: ['library', 'logbook', 'settings', 'backup'], signIns: 0 });
      expect(JSON.stringify(kim)).not.toMatch(/password|scrypt/i);
      expect((await admin.call('POST', '/accounts', { name: 'Other', username: 'KIM', password: 'other-password' })).json()).toMatchObject({ error: { code: 'USERNAME_TAKEN' } });
      expect((await admin.call('POST', '/accounts', { name: 'Short', username: 'short', password: 'seven77' })).statusCode).toBe(400);
      expect((await admin.call('POST', '/accounts', { name: 'Odd', username: 'not a name', password: 'long-enough' })).statusCode).toBe(400);

      const device = caller();
      expect((await device.signIn('kim', 'kims-password')).statusCode).toBe(200);
      const list = (await admin.call('GET', '/accounts')).json().members as Member[];
      expect(list.map(item => [item.username, item.signIns, item.bootstrap])).toEqual([['admin', 1, true], ['kim', 1, false]]);
      expect(list[1].lastUsedAt).toMatch(/^\d{4}-/);

      // Switching a permission off takes effect with the member's next request, without signing in again.
      expect((await admin.call('PATCH', `/accounts/${kim.id}`, { permissions: ['logbook'], name: 'Kim R.' })).json()).toMatchObject({ name: 'Kim R.', permissions: ['logbook'] });
      expect((await device.call('PUT', '/settings', { document: {} })).statusCode).toBe(403);
      expect((await admin.call('PATCH', `/accounts/${kim.id}`, { admin: true })).json()).toMatchObject({ admin: true });
      expect((await device.call('GET', '/accounts')).statusCode).toBe(200);
      expect((await admin.call('PATCH', `/accounts/${kim.id}`, { admin: false, username: 'admin' })).json()).toMatchObject({ error: { code: 'USERNAME_TAKEN' } });
      expect((await admin.call('PATCH', `/accounts/${kim.id}`, { admin: false })).statusCode).toBe(200);

      // A password the admin sets signs the member out everywhere.
      expect((await admin.call('PATCH', `/accounts/${kim.id}`, { password: 'a-new-password' })).statusCode).toBe(200);
      expect((await device.call('GET', '/workouts')).statusCode).toBe(401);
      expect((await device.signIn('kim', 'kims-password')).statusCode).toBe(401);
      expect((await device.signIn('kim', 'a-new-password')).statusCode).toBe(200);
      expect((await admin.call('POST', `/accounts/${kim.id}/sign-out`)).json()).toEqual({ signedOut: 1 });
      expect((await device.call('GET', '/workouts')).statusCode).toBe(401);

      expect((await device.signIn('kim', 'a-new-password')).statusCode).toBe(200);
      expect((await admin.call('DELETE', `/accounts/${kim.id}`)).statusCode).toBe(204);
      expect((await device.call('GET', '/workouts')).statusCode).toBe(401);
      expect((await device.signIn('kim', 'a-new-password')).statusCode).toBe(401);
      expect((await admin.call('DELETE', `/accounts/${kim.id}`)).statusCode).toBe(404);
    } finally { await close(); }
  });

  it('keeps the admin of the stack variables as the stack set it, and nobody removes themselves', async () => {
    const { admin, member, close } = await household();
    try {
      const boss = ((await admin.call('GET', '/accounts')).json().members as Member[])[0];
      for (const change of [{ username: 'other' }, { password: 'other-password' }, { admin: false }, { permissions: [] }]) expect((await admin.call('PATCH', `/accounts/${boss.id}`, change)).json()).toMatchObject({ error: { code: 'SET_BY_STACK' } });
      expect((await admin.call('PATCH', `/accounts/${boss.id}`, { name: 'Roman' })).json()).toMatchObject({ name: 'Roman', username: 'admin' });
      expect((await admin.call('DELETE', `/accounts/${boss.id}`)).json()).toMatchObject({ error: { code: 'SET_BY_STACK' } });
      expect((await admin.call('PUT', '/login/password', { current: ADMIN.password, password: 'other-password' })).json()).toMatchObject({ error: { code: 'SET_BY_STACK' } });

      const second = await member('sam', []);
      expect((await admin.call('PATCH', `/accounts/${second.id}`, { admin: true })).statusCode).toBe(200);
      expect((await second.device.call('PATCH', `/accounts/${second.id}`, { admin: false })).json()).toMatchObject({ error: { code: 'OWN_ACCOUNT' } });
      expect((await second.device.call('DELETE', `/accounts/${second.id}`)).json()).toMatchObject({ error: { code: 'OWN_ACCOUNT' } });
      // Another admin does not change the admin of the stack either.
      expect((await second.device.call('DELETE', `/accounts/${boss.id}`)).json()).toMatchObject({ error: { code: 'SET_BY_STACK' } });
    } finally { await close(); }
  });

  it('lets a member change their own password, which signs their other devices out', async () => {
    const { caller, member, close } = await household();
    try {
      const { device: phone, password } = await member('kim', []);
      const tablet = caller();
      await tablet.signIn('kim', password);
      const wrong = await phone.call('PUT', '/login/password', { current: 'not-it', password: 'a-new-password' });
      // The sign-in is fine and only the password typed is not: never the code a lost sign-in has.
      expect([wrong.statusCode, wrong.json().error.code]).toEqual([401, 'INVALID_CREDENTIALS']);
      expect((await phone.call('PUT', '/login/password', { current: password, password: 'short' })).statusCode).toBe(400);
      expect((await phone.call('PUT', '/login/password', { current: password, password: 'a-new-password' })).statusCode).toBe(204);
      expect((await phone.call('GET', '/workouts')).statusCode).toBe(200);
      expect((await tablet.call('GET', '/workouts')).statusCode).toBe(401);
      expect((await tablet.signIn('kim', 'a-new-password')).statusCode).toBe(200);
      expect((await phone.call('POST', '/logout/others')).json()).toEqual({ signedOut: 1 });
      expect((await tablet.call('GET', '/workouts')).statusCode).toBe(401);
      expect((await phone.call('GET', '/workouts')).statusCode).toBe(200);
    } finally { await close(); }
  });
});

describe('athletes under a login (LIB-10, API-05)', () => {
  it('lets every member read athletes and set anyone\'s loads, levels and maxes, and leaves adding and removing to an admin', async () => {
    const { admin, member, caller, close } = await household();
    try {
      const { device: kim } = await member('kim', []);
      const refused = (answer: Awaited<ReturnType<typeof kim.call>>) => { expect(answer.statusCode).toBe(403); expect(answer.json()).toMatchObject({ error: { code: 'FORBIDDEN', permission: 'admin' } }); };
      refused(await kim.call('POST', '/athletes', { id: 'a1', name: 'Anna' }));
      const created = await admin.call('POST', '/athletes', { id: 'a1', name: 'Anna', loads: 'women' });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ id: 'a1', name: 'Anna', loads: 'women' });
      // The same creation again is the same athlete, not a second one.
      expect((await admin.call('POST', '/athletes', { id: 'a1', name: 'Anna' })).statusCode).toBe(200);
      expect((await admin.call('POST', '/athletes', { name: 'No Id' })).statusCode).toBe(400);
      // One signed-in tablet trains two people: Kim sets what Anna lifts.
      expect((await kim.call('PUT', '/athletes/a1/loads', { loads: 'men' })).json()).toMatchObject({ loads: 'men' });
      expect((await kim.call('PUT', '/athletes/a1/levels/thruster', { movement: 'thruster', name: 'Thrusters', level: 'heavy' })).json().levels).toEqual({ thruster: { movement: 'thruster', name: 'Thrusters', level: 'heavy' } });
      expect((await kim.call('POST', '/athletes/a1/maxes', { id: 'm1', name: 'Back Squats', kg: 80, date: '2026-12-01' })).json().maxes).toEqual([{ id: 'm1', name: 'Back Squats', kg: 80, date: '2026-12-01' }]);
      expect((await kim.call('DELETE', '/athletes/a1/maxes/m1')).json().maxes).toEqual([]);
      expect((await kim.call('DELETE', '/athletes/a1/levels/thruster')).json().levels).toEqual({});
      expect((await kim.call('PUT', '/athletes/a1/levels/thruster', { name: 'Thrusters', level: 'huge' })).statusCode).toBe(400);
      expect((await kim.call('PUT', '/athletes/nobody/loads', { loads: 'men' })).statusCode).toBe(404);
      expect((await kim.call('GET', '/athletes')).json()).toMatchObject({ athletes: [{ id: 'a1', name: 'Anna' }], links: {} });
      refused(await kim.call('DELETE', '/athletes/a1'));
      refused(await kim.call('POST', '/athletes/a1/restore'));
      expect((await admin.call('DELETE', '/athletes/a1')).json().archivedAt).toMatch(/^\d{4}-/);
      expect((await admin.call('POST', '/athletes/a1/restore')).json()).not.toHaveProperty('archivedAt');
      expect((await caller().call('GET', '/athletes')).statusCode).toBe(401);
    } finally { await close(); }
  });

  it('links an account to the athlete it trains as, and lets that account rename its own athlete only', async () => {
    const { admin, member, close } = await household();
    try {
      await admin.call('POST', '/athletes', { id: 'a1', name: 'Anna' });
      await admin.call('POST', '/athletes', { id: 'b1', name: 'Ben' });
      const { device: kim, id: account } = await member('kim', []);
      expect((await kim.call('PUT', '/athletes/a1', { name: 'Kim' })).statusCode).toBe(403);
      expect((await admin.call('PATCH', `/accounts/${account}`, { athleteId: 'nobody' })).json()).toMatchObject({ error: { code: 'UNKNOWN_ATHLETE', path: '/athleteId' } });
      expect((await admin.call('PATCH', `/accounts/${account}`, { athleteId: 'a1' })).json()).toMatchObject({ athleteId: 'a1' });
      // The device learns who it trains as with its sign-in, and the list says who is linked to whom.
      expect((await kim.call('GET', '/login')).json().account).toMatchObject({ athleteId: 'a1' });
      expect((await kim.call('GET', '/athletes')).json().links).toEqual({ a1: { accountId: account, name: 'Kim' } });
      expect((await kim.call('PUT', '/athletes/a1', { name: 'Kim' })).json()).toMatchObject({ name: 'Kim' });
      expect((await kim.call('PUT', '/athletes/b1', { name: 'Mine Too' })).statusCode).toBe(403);
      expect((await admin.call('PUT', '/athletes/b1', { name: 'Benjamin' })).json()).toMatchObject({ name: 'Benjamin' });
      // An athlete is one account's at most, the admin of the stack variables links like anybody, and null links to nobody.
      const self = ((await admin.call('GET', '/login')).json().account as Member).id;
      expect((await admin.call('PATCH', `/accounts/${self}`, { athleteId: 'a1' })).json()).toMatchObject({ error: { code: 'ATHLETE_LINKED' } });
      expect((await admin.call('PATCH', `/accounts/${self}`, { athleteId: 'b1' })).json()).toMatchObject({ athleteId: 'b1', bootstrap: true });
      expect((await admin.call('PATCH', `/accounts/${account}`, { athleteId: null })).json()).not.toHaveProperty('athleteId');
      expect((await kim.call('PUT', '/athletes/a1', { name: 'Again' })).statusCode).toBe(403);
      const lee = await admin.call('POST', '/accounts', { name: 'Lee', username: 'lee', password: 'lee-password', athleteId: 'a1' });
      expect(lee.json()).toMatchObject({ athleteId: 'a1' });
    } finally { await close(); }
  });

  it('leaves assigning athletes to logged sessions to accounts that may fix the logbook', async () => {
    const { admin, member, close } = await household();
    try {
      await admin.call('POST', '/athletes', { id: 'a1', name: 'Anna' });
      const { device: kim } = await member('kim', []);
      const { device: lee } = await member('lee', ['logbook']);
      // Everybody logs a session with who trained, and reads one athlete's sessions.
      expect((await kim.call('PUT', '/sessions/s1', playedSession('s1', own('mine')))).statusCode).toBe(201);
      expect((await kim.call('PUT', '/sessions/s2', { ...playedSession('s2', own('mine')), athletes: { A: { id: 'a1', name: 'Anna' } } })).statusCode).toBe(201);
      expect((await kim.call('GET', '/sessions?athleteId=a1')).json().sessions.map((item: { id: string }) => item.id)).toEqual(['s2']);
      expect((await kim.call('GET', '/sessions?athleteId=none')).json().sessions.map((item: { id: string }) => item.id)).toEqual(['s1']);
      for (const answer of [await kim.call('PUT', '/sessions/s1/athletes', { A: 'a1' }), await kim.call('POST', '/sessions/athletes', { ids: ['s1'], A: 'a1' })]) {
        expect(answer.statusCode).toBe(403);
        expect(answer.json()).toMatchObject({ error: { code: 'FORBIDDEN', permission: 'logbook' } });
      }
      expect((await lee.call('PUT', '/sessions/s1/athletes', { A: 'a1' })).json()).toEqual({ assigned: 1, missing: 0 });
      expect((await lee.call('PUT', '/sessions/gone/athletes', { A: 'a1' })).statusCode).toBe(404);
      expect((await lee.call('PUT', '/sessions/s1/athletes', { A: 'a1', C: 'x' })).statusCode).toBe(400);
      expect((await lee.call('POST', '/sessions/athletes', { ids: ['s1', 's2', 'gone'], A: null })).json()).toEqual({ assigned: 2, missing: 1 });
      expect((await lee.call('POST', '/sessions/athletes', { ids: [], A: 'a1' })).statusCode).toBe(400);
      expect((await lee.call('POST', '/sessions/athletes', { ids: ['s1'], A: 'nobody' })).json()).toMatchObject({ error: { code: 'UNKNOWN_ATHLETE' } });
      const listed = (await kim.call('GET', '/sessions?athleteId=none')).json().sessions as { id: string; revision: number }[];
      expect(listed.map(item => [item.id, item.revision]).sort()).toEqual([['s1', 1], ['s2', 1]]);
    } finally { await close(); }
  });

  it('clears the link of an account whose athlete a restore did not bring back', async () => {
    const { admin, member, close } = await household();
    try {
      await admin.call('POST', '/athletes', { id: 'a1', name: 'Anna' });
      const exported = (await admin.call('GET', '/export')).json();
      await admin.call('POST', '/athletes', { id: 'b1', name: 'Ben' });
      const { id: kim } = await member('kim', []);
      const { id: lee } = await member('lee', []);
      await admin.call('PATCH', `/accounts/${kim}`, { athleteId: 'a1' });
      await admin.call('PATCH', `/accounts/${lee}`, { athleteId: 'b1' });
      expect((await admin.call('POST', '/import/restore', exported)).statusCode).toBe(200);
      const members = (await admin.call('GET', '/accounts')).json().members as Member[];
      expect(members.map(item => [item.username, item.athleteId])).toEqual([['admin', undefined], ['kim', 'a1'], ['lee', undefined]]);
      expect((await admin.call('GET', '/athletes')).json()).toMatchObject({ athletes: [{ id: 'a1' }], links: { a1: { name: 'Kim' } } });
    } finally { await close(); }
  });

  it('asks nobody for anything on a server without a login', async () => {
    const { store } = await Store.open(':memory:');
    const server = await createServer({ webRoot: '/does-not-exist', store });
    try {
      const call = (method: 'POST' | 'PUT' | 'DELETE' | 'GET', path: string, payload?: object) => server.inject({ method, url: `/api/v1${path}`, ...(payload ? { payload } : {}) });
      expect((await call('POST', '/athletes', { id: 'a1', name: 'Anna' })).statusCode).toBe(201);
      expect((await call('PUT', '/athletes/a1', { name: 'Anne' })).json()).toMatchObject({ name: 'Anne' });
      expect((await call('DELETE', '/athletes/a1')).statusCode).toBe(200);
      expect((await call('GET', '/athletes')).json()).toMatchObject({ athletes: [{ id: 'a1', name: 'Anne' }], links: {} });
    } finally { await server.close(); store.close(); }
  });
});

describe('accounts in backups and restores (DAT-15)', () => {
  it('leaves the sign-ins out of every backup, and the password hashes out of a member\'s', async () => {
    const { admin, member, close } = await household();
    try {
      const { device: kim } = await member('kim', ['backup']);
      const read = async (device: typeof admin, name: string) => {
        const answer = await device.call('GET', '/backup');
        expect(answer.statusCode).toBe(200);
        const file = join(scratch, name);
        writeFileSync(file, answer.rawPayload);
        const copy = new DatabaseSync(file);
        try {
          return {
            signIns: (copy.prepare('SELECT COUNT(*) AS n FROM sign_ins').get() as { n: number }).n,
            hashes: (copy.prepare('SELECT username, password_hash FROM accounts ORDER BY username').all() as { username: string; password_hash: string }[]).map(row => [row.username, row.password_hash.startsWith('scrypt$')]),
            schema: (copy.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number }).version,
          };
        } finally { copy.close(); }
      };
      // An admin's copy restores a stack with its members: the hashes are in it, the sign-ins never.
      expect(await read(admin, 'admin.sqlite')).toEqual({ signIns: 0, hashes: [['admin', true], ['kim', true]], schema: 6 });
      expect(await read(kim, 'kim.sqlite')).toEqual({ signIns: 0, hashes: [['admin', false], ['kim', false]], schema: 6 });
      // The server's own database is untouched by either.
      expect((await kim.call('GET', '/workouts')).statusCode).toBe(200);
      expect((await admin.call('GET', '/accounts')).json().members.map((item: Member) => item.signIns)).toEqual([1, 1]);
    } finally { await close(); }
  });

  it('keeps accounts and sign-ins through a restore, and no export carries them', async () => {
    const { admin, member, close } = await household();
    try {
      const { device: kim } = await member('kim', []);
      expect((await admin.call('PUT', '/workouts/mine', { document: own('mine') })).statusCode).toBe(201);
      const exported = await admin.call('GET', '/export');
      expect(exported.payload).not.toMatch(/scrypt|password|sign_ins|"accounts"|kim/);
      expect((await admin.call('DELETE', '/workouts/mine')).statusCode).toBe(204);
      expect((await admin.call('POST', '/import/restore', exported.json())).statusCode).toBe(200);
      expect((await kim.call('GET', '/workouts')).json().workouts.map((item: { id: string }) => item.id)).toEqual(['mine']);
      expect((await admin.call('GET', '/accounts')).json().members.map((item: Member) => item.username)).toEqual(['admin', 'kim']);
    } finally { await close(); }
  });
});

describe('event streams under a login (ENG-16)', () => {
  it('opens a stream for a signed-in device only, and closes it when that sign-in ends', async () => {
    const { server, admin, caller, close } = await household();
    try {
      const origin = await server.listen({ host: '127.0.0.1', port: 0 });
      for (const path of ['/remote/stream', '/live-sessions/s1/remote/host?deviceId=device-ipad']) {
        const refused = await fetch(`${origin}/api/v1${path}`);
        expect([path, refused.status, (await refused.json() as { error: { code: string } }).error.code]).toEqual([path, 401, 'UNAUTHENTICATED']);
      }
      const phone = caller();
      await phone.signIn(ADMIN.username, ADMIN.password);
      const stream = await fetch(`${origin}/api/v1/remote/stream`, { headers: { cookie: phone.cookie } });
      expect(stream.status).toBe(200);
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
      const reader = stream.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('retry:');
      // The admin's other device ends the phone's sign-in: the stream it holds ends with it.
      expect((await admin.call('POST', '/logout/others')).json()).toEqual({ signedOut: 1 });
      let ended = false;
      for (let i = 0; i < 20 && !ended; i++) ended = (await reader.read()).done;
      expect(ended).toBe(true);
      expect((await fetch(`${origin}/api/v1/remote/stream`, { headers: { cookie: phone.cookie } })).status).toBe(401);
    } finally { await close(); }
  });
});

describe('test scopes with a login', () => {
  it('turns the login on for a scope named login-…, with the test admin, beside scopes without one', async () => {
    const server = await createServer({ webRoot: '/does-not-exist', scopes: true });
    try {
      const scoped = (scope: string, cookie = '') => ({ 'x-openwod-scope': scope, ...(cookie ? { cookie } : {}) });
      expect((await server.inject({ url: '/api/v1/workouts', headers: scoped('plain') })).statusCode).toBe(200);
      expect((await server.inject({ url: '/api/v1/workouts', headers: scoped('login-a') })).statusCode).toBe(401);
      expect((await server.inject({ url: '/api/v1/login', headers: scoped('login-a') })).json()).toEqual({ required: true });
      const signedIn = await server.inject({ method: 'POST', url: '/api/v1/login', payload: TEST_ADMIN, headers: scoped('login-a') });
      expect(signedIn.statusCode).toBe(200);
      const cookie = String(signedIn.headers['set-cookie']).split(';')[0];
      expect((await server.inject({ url: '/api/v1/workouts', headers: scoped('login-a', cookie) })).statusCode).toBe(200);
      // A sign-in of one household is none in another, and an event stream names its scope in the query.
      expect((await server.inject({ url: '/api/v1/workouts', headers: scoped('login-b', cookie) })).statusCode).toBe(401);
      expect((await server.inject({ url: '/api/v1/live-sessions?scope=login-a' })).statusCode).toBe(401);
      expect((await server.inject({ url: '/api/v1/live-sessions?scope=login-a', headers: { cookie } })).statusCode).toBe(200);
    } finally { await server.close(); }
  });
});
