/**
 * The household API client: JSON over fetch with a timeout, structured errors, and the If-Match revision header.
 * Nothing here touches the timing path; the player never waits on a request.
 */
declare global { interface Window { __openwodScope?: string } }

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly path?: string, readonly payload?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
  }
}
/** The server could not be reached at all (offline, down, or a proxy without a backend). */
export class NetworkError extends Error {
  constructor(message = 'The household server is not reachable.') { super(message); this.name = 'NetworkError'; }
}

/**
 * The server asks for a sign-in and this device has none (any more): 401 UNAUTHENTICATED. Nothing that waits to go up
 * is lost over it. It is held like an upload the network kept back, and goes after the next sign-in. Wrong credentials
 * typed into a form are another code and never this.
 */
export const isSignedOut = (error: unknown): boolean => error instanceof ApiError && error.status === 401 && error.code === 'UNAUTHENTICATED';
/** Away for now, either way: the server cannot be reached, or it asks for a sign-in first. What was meant for it waits. */
export const isAway = (error: unknown): boolean => error instanceof NetworkError || isSignedOut(error);
const signInLost = new Set<() => void>();
/** Hears every answer that says this device is signed out (data/auth.ts keeps the state). */
export function onSignInLost(listener: () => void): () => void { signInLost.add(listener); return () => { signInLost.delete(listener); }; }

export interface RequestOptions {
  body?: unknown; ifMatch?: number; timeoutMs?: number; signal?: AbortSignal;
  /** Lets the browser finish the request after the page is hidden or closed (a last save on the way out). Browsers cap such bodies at about 64 KB in all. */
  keepalive?: boolean;
}

export async function request<T>(method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', path: string, { body, ifMatch, timeoutMs = 10_000, signal, keepalive = false }: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (ifMatch !== undefined) headers['if-match'] = `"${ifMatch}"`;
  if (__OPENWOD_TEST__ && window.__openwodScope) headers['x-openwod-scope'] = window.__openwodScope;
  let response: Response;
  let text: string;
  // The timeout covers the body too: a server that sends its headers and then stalls must not hold the caller (the
  // outbox runs one flush at a time) for ever.
  try {
    response = await fetch(`/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: controller.signal, cache: 'no-store', ...(keepalive ? { keepalive } : {}) });
    text = await response.text();
  } catch (error) {
    throw new NetworkError(error instanceof DOMException && error.name === 'AbortError' ? 'The household server did not answer in time.' : undefined);
  } finally { clearTimeout(timer); }
  let parsed: unknown = undefined;
  if (text) { try { parsed = JSON.parse(text); } catch { parsed = undefined; } }
  if (!response.ok) {
    const error = (parsed as { error?: { code?: string; message?: string; path?: string } } | undefined)?.error;
    if (response.status >= 500 && !error) throw new NetworkError(`The household server answered ${response.status}.`);
    const failure = new ApiError(response.status, error?.code ?? 'HTTP_ERROR', error?.message ?? `The server answered ${response.status}.`, error?.path, (error ?? parsed ?? {}) as Record<string, unknown>);
    if (isSignedOut(failure)) for (const listener of signInLost) listener();
    throw failure;
  }
  return parsed as T;
}

/** Downloads a server file through the browser: the API streams it, the page saves it. */
export function downloadUrl(path: string): string {
  // A link carries the sign-in cookie by itself, but no header: a test build names its household in the query, as a stream does.
  return `/api/v1${path}${__OPENWOD_TEST__ && window.__openwodScope ? `?scope=${encodeURIComponent(window.__openwodScope)}` : ''}`;
}
