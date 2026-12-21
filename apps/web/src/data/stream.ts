/**
 * An event stream from the household server that stays up: the browser's EventSource with the cases it leaves open
 * taken care of. An EventSource reconnects by itself after a dropped connection, but gives up for good after an HTTP
 * error, and a connection that died without a close (a phone back from sleep, a Wi-Fi that changed) can look open for
 * minutes. So the server sends a `ping` every ten seconds, a stream that hears nothing for 25 is opened anew, and so
 * is one found closed when the page comes back into view or the network returns.
 */
import { authEvents, checkLogin, signedOut } from './auth';

/** The part of EventSource this uses, so a test can stand in for it. */
export interface EventSourceLike {
  readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener: (type: string, listener: (event: MessageEvent) => void) => void;
  close: () => void;
}

export interface StreamHandlers {
  /** One event of a name asked for, with its JSON data parsed. */
  onEvent: (event: string, data: unknown) => void;
  /** The stream is open: at first, and again after every reconnect. */
  onOpen?: () => void;
  /** The stream is down and is being opened again. */
  onDown?: () => void;
}
export interface StreamOptions {
  create?: (url: string) => EventSourceLike;
  /**
   * Whether this device is signed out, and a way to find out. An EventSource never tells why it failed, so a stream
   * that fails twice in a row asks, and one whose device is signed out stays down until somebody signs in instead of
   * asking the server every few seconds for a refusal.
   */
  signedOut?: () => boolean;
  askLogin?: () => void;
  staleMs?: number;
  retryMs?: number;
}
export interface Stream { close: () => void }

export const STALE_MS = 25_000;
const RETRY_MS = 1000;
const RETRY_MAX_MS = 5000;
const CLOSED = 2;

/** The address of a stream. A test build names its household in the query, because an EventSource sends no header. */
export function streamUrl(path: string, query: Record<string, string> = {}): string {
  const all: Record<string, string> = { ...query };
  if (__OPENWOD_TEST__ && window.__openwodScope) all.scope = window.__openwodScope;
  const search = new URLSearchParams(all).toString();
  return `/api/v1${path}${search ? `?${search}` : ''}`;
}

export function openStream(url: string, events: readonly string[], handlers: StreamHandlers, { create = address => new EventSource(address) as EventSourceLike, staleMs = STALE_MS, retryMs = RETRY_MS, signedOut: out = signedOut, askLogin = () => { void checkLogin(); } }: StreamOptions = {}): Stream {
  let source: EventSourceLike | undefined;
  let closed = false;
  let up = false;
  let attempts = 0;
  let stale: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const down = () => { if (up) { up = false; handlers.onDown?.(); } };
  const heard = () => {
    if (stale) clearTimeout(stale);
    stale = setTimeout(() => { down(); connect(); }, staleMs);
  };
  const later = () => {
    if (closed || retry) return;
    attempts++;
    retry = setTimeout(() => { retry = undefined; connect(); }, Math.min(RETRY_MAX_MS, retryMs * attempts));
  };
  function connect() {
    if (closed) return;
    if (retry) { clearTimeout(retry); retry = undefined; }
    source?.close();
    // Signed out: nothing is opened, and the sign-in opens it.
    if (out()) { source = undefined; if (stale) clearTimeout(stale); down(); return; }
    const mine = create(url);
    source = mine;
    heard();
    mine.onopen = () => { if (source !== mine || closed) return; attempts = 0; up = true; heard(); handlers.onOpen?.(); };
    mine.onerror = () => {
      if (source !== mine || closed) return;
      down();
      // Still connecting means the browser is trying again itself; closed means it gave up, and this takes over.
      if (mine.readyState === CLOSED) { later(); if (attempts === 2) askLogin(); }
    };
    for (const name of new Set(['ping', ...events])) mine.addEventListener(name, event => {
      if (source !== mine || closed) return;
      heard();
      if (name === 'ping' && !events.includes('ping')) return;
      let data: unknown;
      try { data = JSON.parse(event.data as string); } catch { return; }
      handlers.onEvent(name, data);
    });
  }
  const back = () => { if (!closed && !up && document.visibilityState === 'visible') { attempts = 0; connect(); } };
  const signedIn = () => { if (!closed && !up) { attempts = 0; connect(); } };
  authEvents.addEventListener('signin', signedIn);
  document.addEventListener('visibilitychange', back);
  window.addEventListener('online', back);
  window.addEventListener('pageshow', back);
  connect();
  return {
    close() {
      closed = true;
      if (stale) clearTimeout(stale);
      if (retry) clearTimeout(retry);
      authEvents.removeEventListener('signin', signedIn);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
      window.removeEventListener('pageshow', back);
      source?.close();
    },
  };
}
