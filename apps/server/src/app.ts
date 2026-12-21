import Fastify, { type FastifyRequest, type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { Access } from '../../../packages/household/src/types';
import { registerAccess } from './access';
import { errorHandler } from './errors';
import type { Release } from './release';
import { registerRoutes } from './routes';
import { Store } from './store';

export interface ServerOptions {
  logger?: boolean | { level: string };
  webRoot?: string;
  trustProxy?: boolean | string;
  /** PEM key and certificate: the server then listens on HTTPS instead of HTTP. */
  https?: { key: string; cert: string };
  /** The household datastore. Without one the API answers 503 and health/ready reports no persistence. */
  store?: Store;
  /** Test builds only: a fresh in-memory store per X-OpenWOD-Scope header, so parallel browser tests never share data. */
  scopes?: boolean;
  version?: string;
  /** The latest release when it is newer than this server (release.ts). Without it the server says nothing of releases. */
  release?: () => Release | undefined;
}

export function appVersion(): string {
  try { return (JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0'; } catch { return '0.0.0'; }
}

/**
 * Hashed build files never change and cue clips change with a voice pack only. Everything else is fetched afresh, so an
 * upgrade shows at once. The rules read the path inside the web root, so a root that itself sits under a folder named
 * `assets` or `cues` never makes index.html immutable.
 */
export function cacheControl(webRoot: string, filePath: string): string {
  const path = relative(webRoot, filePath).split(sep).join('/');
  if (path.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  if (path.startsWith('cues/')) return 'public, max-age=86400';
  // Firefox keeps a favicon for bookmarks and history only from a response it may store, so icons are revalidated rather than never stored.
  if (path === 'favicon.svg' || path.startsWith('icons/')) return 'no-cache';
  return 'no-store';
}

declare module 'fastify' {
  interface FastifyInstance { /** What every route of the API asks of its caller (access.ts). */ routeAccess: { method: string; url: string; access: Access }[] }
}

const SCOPE_LIMIT = 64;
/** Test builds only: the prefix of a scope that has the login on, and the admin every such scope starts with. */
export const LOGIN_SCOPE = 'login-';
export const TEST_ADMIN = { username: 'admin', password: 'test-password' } as const;
const SCOPE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export async function createServer({ logger = false, webRoot = resolve('dist/web'), trustProxy = false, https, store, scopes = false, version = appVersion(), release }: ServerOptions = {}) {
  // One instance type for both protocols: Fastify's overloads would otherwise split the return type by server class, and nothing here depends on it.
  // Ids may have 120 characters (and a percent-encoded one more), so the router must not refuse them at its default of 100.
  const app = Fastify({ logger, bodyLimit: 1_048_576, routerOptions: { maxParamLength: 512 }, trustProxy, ...(https ? { https } : {}) } as FastifyServerOptions);
  app.setErrorHandler(errorHandler);
  const scoped = new Map<string, Store>();
  const storeOf = (request: FastifyRequest): Store | undefined => (request as FastifyRequest & { scopedStore?: Store }).scopedStore ?? store;
  if (scopes) {
    app.addHook('onRequest', async request => {
      // An event stream cannot carry a header (EventSource sends none), so the remote's streams name their scope in the query.
      const header = request.headers['x-openwod-scope'] ?? (request.query as { scope?: string | string[] } | undefined)?.scope;
      const scope = Array.isArray(header) ? header[0] : header;
      if (!scope || !SCOPE_PATTERN.test(scope)) return;
      let scopedStore = scoped.get(scope);
      if (!scopedStore) {
        if (scoped.size >= SCOPE_LIMIT) { const [oldest] = scoped.keys(); scoped.get(oldest)?.close(); scoped.delete(oldest); }
        scopedStore = (await Store.open(':memory:', { appVersion: version })).store;
        // A scope named login-… is a household with the login on and one known admin, beside the ones without (docs/development.md).
        if (scope.startsWith(LOGIN_SCOPE)) await scopedStore.ensureAdmin(TEST_ADMIN.username, TEST_ADMIN.password);
        scoped.set(scope, scopedStore);
      }
      (request as FastifyRequest & { scopedStore?: Store }).scopedStore = scopedStore;
    });
    app.addHook('onClose', async () => { for (const item of scoped.values()) item.close(); scoped.clear(); });
  }
  // After the scope hook: the access hook reads the accounts of the request's own datastore.
  const access = registerAccess(app, storeOf);
  registerRoutes(app, { storeOf, version, access, release });
  app.decorate('routeAccess', access.declared);
  if (existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      setHeaders(response, filePath) {
        response.header('X-Content-Type-Options', 'nosniff');
        response.header('Referrer-Policy', 'same-origin');
        response.header('Cache-Control', cacheControl(webRoot, filePath));
      },
    });
  }
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: `No route for ${request.method} ${request.url.split('?')[0]}.` } }));
  return app;
}
