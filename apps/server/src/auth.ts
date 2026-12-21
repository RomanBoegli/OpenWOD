import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * The login's building blocks (NFR-09), none of which knows about HTTP routes or the datastore: password hashes,
 * sign-in tokens, the cookie, and the limiter of repeated attempts. Nothing here is a dependency of its own: scrypt,
 * SHA-256 and the random bytes are Node's.
 */

// ---- Passwords ----------------------------------------------------------------------------------------------
// scrypt with a salt per password. The cost parameters travel in the stored text, so they can rise later without
// invalidating what is stored. N = 2^15 with r = 8 takes about 32 MB and well under a second on a small home server.
const COST = { N: 32768, r: 8, p: 1 };
const KEY_BYTES = 32;

function derive(password: string, salt: Buffer, cost: { N: number; r: number; p: number }, bytes: number): Promise<Buffer> {
  // Never the synchronous variant: it would hold the event streams and every other request for its whole run.
  return new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, bytes, { ...cost, maxmem: 256 * cost.N * cost.r }, (error, key) => error ? reject(error) : resolve(key)));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST, KEY_BYTES);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

let dummy: Promise<string> | undefined;
/**
 * Whether the password is the one the stored text was made from. A stored text that is no hash (an account whose
 * hash a member's backup left out, or no account at all) still costs one scrypt, so the time an answer takes tells
 * nobody whether a username exists.
 */
export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const parts = (stored ?? '').split('$');
  const [kind, N, r, p, salt, key] = parts;
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  const valid = parts.length === 6 && kind === 'scrypt' && Number.isInteger(cost.N) && cost.N >= 2 && cost.N <= 2 ** 20 && Number.isInteger(cost.r) && cost.r >= 1 && cost.r <= 32 && Number.isInteger(cost.p) && cost.p >= 1 && cost.p <= 16 && Boolean(salt) && Boolean(key);
  if (!valid) {
    dummy ??= hashPassword(randomBytes(16).toString('hex'));
    await verifyPassword(password, await dummy);
    return false;
  }
  const expected = Buffer.from(key, 'base64url');
  let actual: Buffer;
  try { actual = await derive(password, Buffer.from(salt, 'base64url'), cost, expected.length || KEY_BYTES); } catch { return false; }
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---- Sign-in tokens -----------------------------------------------------------------------------------------
/** A sign-in is a random token in the device's cookie. The datastore keeps only its SHA-256, so a copy of the database signs nobody in. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('base64url');
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

// ---- The cookie ---------------------------------------------------------------------------------------------
export const COOKIE_NAME = 'openwod_sid';
/** 400 days: the longest a browser keeps a cookie. Each use renews it, so a tablet in the garage never signs out by itself. */
export const SIGN_IN_SECONDS = 400 * 24 * 60 * 60;
/** The cookie is written again at most this often, and the sign-in's last use at most once a minute: the running device writes every few seconds. */
export const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;
export const TOUCH_AFTER_MS = 60 * 1000;

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at !== -1 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/**
 * The sign-in cookie. Scripts cannot read it (HttpOnly), no other site's request carries it (SameSite=Strict), and it
 * goes to the API only. `Secure` where the request came over HTTPS, so a plain-HTTP household still signs in.
 * An empty token ends it.
 */
export function signInCookie(token: string, secure: boolean): string {
  return [`${COOKIE_NAME}=${token}`, 'Path=/api/v1', `Max-Age=${token ? SIGN_IN_SECONDS : 0}`, 'HttpOnly', 'SameSite=Strict', ...(secure ? ['Secure'] : [])].join('; ');
}

// ---- Repeated attempts --------------------------------------------------------------------------------------
/**
 * Counts what a key did within a sliding window, in memory: a restart forgets it, which costs an attacker a restart
 * they cannot cause. `blocked` says for how many seconds a key is over its limit, `hit` counts one more.
 */
export class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(readonly limit: number, readonly windowMs: number, private readonly now: () => number = Date.now) {}

  private recent(key: string): number[] {
    const since = this.now() - this.windowMs;
    const kept = (this.hits.get(key) ?? []).filter(at => at > since);
    if (kept.length) this.hits.set(key, kept); else this.hits.delete(key);
    return kept;
  }
  /** 0 while the key may go on, otherwise the seconds until its oldest counted hit leaves the window. */
  blocked(key: string): number {
    const kept = this.recent(key);
    return kept.length < this.limit ? 0 : Math.max(1, Math.ceil((kept[kept.length - this.limit] + this.windowMs - this.now()) / 1000));
  }
  hit(key: string): void {
    // A flood of made-up keys must not grow the map without bound: the keys whose hits have aged out go first.
    if (this.hits.size >= 10_000) for (const known of [...this.hits.keys()]) this.recent(known);
    if (this.hits.size >= 10_000) this.hits.clear();
    this.hits.set(key, [...this.recent(key), this.now()]);
  }
  /** Counts the hit unless the key is over its limit; answers like `blocked`. */
  take(key: string): number {
    const wait = this.blocked(key);
    if (!wait) this.hit(key);
    return wait;
  }
  forget(key: string): void { this.hits.delete(key); }
}
