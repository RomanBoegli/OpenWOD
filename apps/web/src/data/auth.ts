import { useSyncExternalStore } from 'react';
import { mayDo, type Access, type Account, type LoginState, type Member, type MemberChange, type MemberCreate, type Permission } from '../../../../packages/household/src/types';
import { ApiError, NetworkError, onSignInLost, request } from './client';
import { deviceLabel } from './device';
import { idbDelete } from './idb';
import { DATA_MODE } from './mode';

/**
 * Who this device is signed in as (NFR-09, UI-35). The household server may ask for a sign-in. The static shape has no
 * server and never does. The state is kept in memory for the page and the account in `localStorage`, so a start
 * without a connection knows who it was and trains on (DAT-02): only the server's own word signs a device out.
 *
 * `unknown` is a server that has not answered yet on a device that never heard from it, `open` a server without a
 * login, where everything is everyone's, as before there was one.
 */
export type AuthStatus = 'unknown' | 'open' | 'signed-in' | 'signed-out';
export interface AuthState { status: AuthStatus; account?: Account }
export type { Account, Member, MemberChange, MemberCreate, Permission };

const SERVER = DATA_MODE === 'server';
const ACCOUNT_KEY = 'openwod.account.v1';

/** What this device last knew, so a start shows the right thing at once and a start without a connection still knows who it was. */
function remembered(): AuthState | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as { status?: unknown; account?: Partial<Account> } | null;
    if (stored?.status === 'open' || stored?.status === 'signed-out') return { status: stored.status };
    const account = stored?.status === 'signed-in' ? stored.account : undefined;
    return account && typeof account.id === 'string' && typeof account.username === 'string' && typeof account.name === 'string' && Array.isArray(account.permissions)
      ? { status: 'signed-in', account: { id: account.id, username: account.username, name: account.name, admin: account.admin === true, bootstrap: account.bootstrap === true, permissions: account.permissions as Permission[], ...(typeof account.athleteId === 'string' && account.athleteId ? { athleteId: account.athleteId } : {}) } } : undefined;
  } catch { return undefined; }
}
function remember(next: AuthState): void {
  try { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(next)); } catch { /* the page then knows it for this visit only */ }
}

const initial = (): AuthState => SERVER ? remembered() ?? { status: 'unknown' } : { status: 'open' };
let state: AuthState = initial();
const listeners = new Set<() => void>();
/** `signin`: a device that was signed out, or had not heard yet, is signed in. What waited for it goes up now. */
export const authEvents = new EventTarget();

function set(next: AuthState): void {
  const same = next.status === state.status && JSON.stringify(next.account) === JSON.stringify(state.account);
  const arrived = next.status === 'signed-in' && state.status !== 'signed-in';
  if (same) return;
  state = next;
  if (SERVER) remember(next);
  for (const listener of listeners) listener();
  if (arrived) authEvents.dispatchEvent(new Event('signin'));
}
const apply = (login: LoginState): void => set(!login.required ? { status: 'open' } : login.account ? { status: 'signed-in', account: login.account } : { status: 'signed-out' });

export const authState = (): AuthState => state;
/** True where uploads would only be answered with "sign in first": they wait instead. */
export const signedOut = (): boolean => state.status === 'signed-out';
export const accountId = (): string | undefined => state.status === 'signed-in' ? state.account?.id : undefined;
/**
 * Whether the person at this device may do it. Without a login everybody may, and so before the server has answered:
 * the server holds every rule itself, and this only decides what is offered.
 */
export function can(access: Permission | 'admin', from: AuthState = state): boolean {
  if (from.status === 'signed-in') return Boolean(from.account && mayDo(from.account, access as Access));
  return from.status !== 'signed-out';
}

if (SERVER) onSignInLost(() => set({ status: 'signed-out' }));

/** Asks the server who this device is. A server that cannot be reached changes nothing: the device goes on as it was. */
export async function checkLogin(): Promise<void> {
  if (!SERVER) return;
  try { apply(await request<LoginState>('GET', '/login')); } catch (error) {
    // A server from before the login has no such route, and no login.
    if (error instanceof ApiError && error.status === 404) set({ status: 'open' });
  }
}

/** Signs this device in. Rejects with the server's own words: a wrong name or password, or too many attempts. */
export async function signIn(username: string, password: string): Promise<void> {
  apply(await request<LoginState>('POST', '/login', { body: { username, password, deviceLabel: deviceLabel().slice(0, 60) } }));
}

/**
 * Signs this device out and forgets the household's library it kept for a quick start. What still waits to go up
 * stays, and so does an interrupted session: they go up after the next sign-in. A server that cannot be reached leaves
 * the device signed in, since its cookie would still open the door.
 */
export async function signOut(): Promise<void> {
  try { await request('POST', '/logout'); } catch (error) {
    if (error instanceof NetworkError) throw new Error('The household server cannot be reached, so this device is still signed in. Try again when it is back.');
    if (!(error instanceof ApiError) || error.status >= 500) throw error;
  }
  try { await idbDelete('cache', 'household'); } catch { /* no storage: nothing was kept */ }
  set({ status: 'signed-out' });
}

export const signOutOthers = (): Promise<{ signedOut: number }> => request('POST', '/logout/others');
export const changePassword = (current: string, password: string): Promise<void> => request('PUT', '/login/password', { body: { current, password } });

export const members = {
  list: (): Promise<Member[]> => request<{ members: Member[] }>('GET', '/accounts').then(answer => answer.members),
  create: (member: MemberCreate): Promise<Member> => request('POST', '/accounts', { body: member }),
  change: (id: string, change: MemberChange): Promise<Member> => request('PATCH', `/accounts/${encodeURIComponent(id)}`, { body: change }),
  remove: (id: string): Promise<void> => request('DELETE', `/accounts/${encodeURIComponent(id)}`),
  signOut: (id: string): Promise<{ signedOut: number }> => request('POST', `/accounts/${encodeURIComponent(id)}/sign-out`),
};

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export interface Auth extends AuthState { can: (access: Permission | 'admin') => boolean; /** The server has a login and this device is signed in to it. */ loginOn: boolean }
/** The sign-in as a component sees it, and what its account may do. */
export function useAuth(): Auth {
  const current = useSyncExternalStore(subscribe, authState, authState);
  return { ...current, can: access => can(access, current), loginOn: current.status === 'signed-in' };
}

/** For tests: the state, set as a test needs it. */
export function setAuthForTest(next: AuthState): void { set(next); }
