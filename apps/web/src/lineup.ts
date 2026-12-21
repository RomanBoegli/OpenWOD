import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { SessionAthletes } from '../../../packages/engine/src/records';
import type { Athlete } from '../../../packages/household/src/athletes';
import { useAuth } from './data/auth';
import type { AthleteData } from './data/use-athletes';
import type { Sex } from '../../../packages/domain/src/prescription';

/**
 * Who trains on this device (UI-36): an athlete for lane A and one for lane B, remembered in this browser and shown
 * beside Start. It is the device's, not the household's: the tablet in the garage and a phone each keep their own.
 * The note of who stored it (the pattern of the device's own settings, shared-preferences.ts) lets a device several
 * people sign in on start each of them on lane A.
 */
export type Role = 'A' | 'B';
/** The device's lineup as stored: athlete ids, and the account that was signed in when it was set. */
export interface StoredLineup { accountId?: string; A?: string; B?: string }
/** The lineup with its athletes looked up: a lane nobody is picked for has none. */
export type Lineup = Partial<Record<Role, Athlete>>;

const KEY = 'openwod.lineup.v1';
const text = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;

export function readLineup(raw: string | null): StoredLineup | undefined {
  try {
    const stored = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    if (!stored || typeof stored !== 'object') return undefined;
    const A = text(stored.A), B = text(stored.B), accountId = text(stored.accountId);
    return { ...(accountId ? { accountId } : {}), ...(A ? { A } : {}), ...(B && B !== A ? { B } : {}) };
  } catch { return undefined; }
}

/**
 * The lineup a device shows, from what it stored and who is signed in.
 * - Unset, or stored while another account was signed in: lane A is the signed-in account's athlete. The athlete who
 *   was on lane A moves to lane B when that lane is free or held by the newcomer, so two people sharing a tablet find
 *   each other on it whoever signs in.
 * - `known` is the list of athletes once the household has answered: an athlete removed since drops out. Before that
 *   the ids stand as stored, so a start without a connection keeps its lineup.
 */
export function resolveLineup(stored: StoredLineup | undefined, who: { accountId?: string; athleteId?: string }, known?: readonly Pick<Athlete, 'id' | 'archivedAt'>[]): StoredLineup {
  let { A, B } = stored ?? {};
  if ((!stored || stored.accountId !== who.accountId) && who.athleteId && A !== who.athleteId) {
    if (!B || B === who.athleteId) B = A;
    A = who.athleteId;
  }
  const here = (id: string | undefined) => id !== undefined && (!known || known.some(athlete => athlete.id === id && !athlete.archivedAt)) ? id : undefined;
  A = here(A); B = here(B);
  if (B === A) B = undefined;
  return { ...(who.accountId ? { accountId: who.accountId } : {}), ...(A ? { A } : {}), ...(B ? { B } : {}) };
}

/** Puts an athlete on a lane, or nobody. An athlete who is on the other lane changes places with whoever was on this one. */
export function withLane(lineup: StoredLineup, role: Role, athleteId: string | undefined): StoredLineup {
  const other: Role = role === 'A' ? 'B' : 'A';
  const next = { ...lineup, [role]: athleteId, ...(athleteId !== undefined && lineup[other] === athleteId ? { [other]: lineup[role] } : {}) };
  return { ...(next.accountId ? { accountId: next.accountId } : {}), ...(next.A ? { A: next.A } : {}), ...(next.B ? { B: next.B } : {}) };
}

/** Who a session names (ENG-17): the lineup as it stands at Start, lane A alone for a solo workout, and nothing when nobody is picked. */
export function sessionLineup(lineup: Lineup, participants: number): SessionAthletes | undefined {
  const lane = (athlete?: Athlete) => athlete ? { id: athlete.id, name: athlete.name } : undefined;
  const A = lane(lineup.A), B = participants === 2 ? lane(lineup.B) : undefined;
  return A || B ? { ...(A ? { A } : {}), ...(B ? { B } : {}) } : undefined;
}

/**
 * How the lanes read for whoever trains: each lane by its athlete's name and with that athlete's loads, and a lane
 * nobody is picked for by the name and loads of the settings, as before there were athletes. An athlete this device
 * does not know any more (removed, or the cache went with a sign-out) keeps the name the session gave them.
 */
export function laneLook(who: SessionAthletes | undefined, byId: AthleteData['byId'], fallback: { names: Record<Role, string>; loadsFor: Record<Role, Sex> }): { names: Record<Role, string>; loadsFor: Record<Role, Sex> } {
  const lane = (role: Role) => ({ name: who?.[role]?.name ?? fallback.names[role], loads: byId(who?.[role]?.id)?.loads ?? fallback.loadsFor[role] });
  const A = lane('A'), B = lane('B');
  return { names: { A: A.name, B: B.name }, loadsFor: { A: A.loads, B: B.loads } };
}

// One copy per page, shared by every control that shows it, and followed across the tabs of this browser.
const listeners = new Set<() => void>();
let raw: string | null | undefined;
const load = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const snapshot = (): string | null => raw === undefined ? (raw = load()) : raw;
function store(next: StoredLineup): void {
  raw = JSON.stringify(next);
  try { localStorage.setItem(KEY, raw); } catch { /* It then lasts for this visit only. */ }
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) { raw = load(); listener(); } };
  listeners.add(listener);
  window.addEventListener('storage', changed);
  return () => { listeners.delete(listener); window.removeEventListener('storage', changed); };
}

export interface DeviceLineup {
  lineup: Lineup;
  /** The athletes to pick from. With none, no lineup shows and the app is as it was before athletes. */
  athletes: Athlete[];
  set: (role: Role, athleteId: string | undefined) => void;
}

/** The device's lineup for a screen. `known` says the household's athletes are known (from the cache or the server). */
export function useLineup(data: AthleteData, known: boolean): DeviceLineup {
  const { account } = useAuth();
  const stored = useSyncExternalStore(subscribe, snapshot, snapshot);
  const who = useMemo(() => ({ accountId: account?.id, athleteId: account?.athleteId }), [account?.id, account?.athleteId]);
  const resolved = useMemo(() => resolveLineup(readLineup(stored), who, known ? data.all : undefined), [stored, who, known, data.all]);
  const lineup = useMemo<Lineup>(() => { const A = data.byId(resolved.A), B = data.byId(resolved.B); return { ...(A ? { A } : {}), ...(B ? { B } : {}) }; }, [resolved, data]);
  const set = useCallback((role: Role, athleteId: string | undefined) => store(withLane(resolved, role, athleteId)), [resolved]);
  return useMemo(() => ({ lineup, athletes: data.active, set }), [lineup, data.active, set]);
}

/** For tests: forgets the copy this page holds, so the next read is the storage's. */
export function resetLineupForTest(): void { raw = undefined; }
