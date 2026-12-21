import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Sex } from '../../../../packages/domain/src/prescription';
import { applyToList, ATHLETE_NAME_MAX, sortAthletes, type Athlete, type AthleteLink, type AthleteList, type AthleteOp } from '../../../../packages/household/src/athletes';
import { newId } from '../ids';
import { accountId, authEvents, signedOut } from './auth';
import { backend } from './backend';
import { ApiError, isAway } from './client';
import { idbGet, idbPut } from './idb';

/**
 * The household's athletes as this device shows them (LIB-10, LIB-11). The list itself is read and cached with the
 * rest of the household (use-library-data.ts). A change is one small operation: it shows at once, goes to the
 * household, and waits here when the household cannot be reached or asks for a sign-in first. Operations can be
 * repeated without harm and go up in the order they were made, so nothing a device did offline is lost or doubled.
 *
 * The waiting operations are kept under a key of their own in the `meta` store and not in the outbox: a page loaded
 * before 1.10.0 treats an outbox entry of a kind it does not know as uploaded, and deletes it.
 */
export type { Athlete, AthleteLink, AthleteOp } from '../../../../packages/household/src/athletes';
export const NO_ATHLETES: AthleteList = { athletes: [], links: {} };

/** One operation on its way: `key` tells two of the same apart, `accountId` says whose it is on a shared device. */
export interface QueuedOp { key: string; op: AthleteOp; at: string; accountId?: string }
const QUEUE_KEY = 'athlete-ops';
const RETRY_MS = 15_000;

export interface AthleteData {
  /** Every athlete, removed ones included, with what still waits to go up applied. By name. */
  all: Athlete[];
  /** The ones not removed: what every picker offers. */
  active: Athlete[];
  /** The account each athlete is linked to, on a server with a login. */
  links: Record<string, AthleteLink>;
  byId: (id: string | undefined) => Athlete | undefined;
  /** How many operations wait for the household. */
  waiting: number;
  /** Applies one operation. Resolves true once it is stored or waits safely, false when the household refused it. */
  apply: (op: AthleteOp) => Promise<boolean>;
  /** Adds an athlete under a new id (or the one given, for a form that may be sent twice) and answers that id. */
  create: (name: string, loads?: Sex, id?: string) => Promise<string | undefined>;
}

export const readQueue = async (): Promise<QueuedOp[]> => {
  const row = await idbGet<{ key: string; value?: unknown }>('meta', QUEUE_KEY);
  return Array.isArray(row?.value) ? (row.value as QueuedOp[]).filter(item => item && typeof item.key === 'string' && item.op && typeof item.op.id === 'string') : [];
};
const writeQueue = (queue: QueuedOp[]) => idbPut('meta', { key: QUEUE_KEY, value: queue }).catch(() => undefined);
/** Drops what waits (after a restore replaced the household it was meant for). */
export const clearAthleteQueue = () => writeQueue([]);

/** What a list shows: the household's athletes with the waiting operations applied in their order. */
export const withQueued = (athletes: Athlete[], queue: QueuedOp[]): Athlete[] => queue.reduce((list, item) => applyToList(list, item.op, item.at), athletes);

/**
 * What to do with an operation the household did not take. Away (offline, signed out) and a server error keep it for
 * later, and so does a refusal for want of a permission when somebody else on this device made it. Anything else is
 * refused for good: sending it again would never help.
 */
export function classifyAthleteFailure(error: unknown, item: Pick<QueuedOp, 'accountId'>, current: string | undefined): 'wait' | 'drop' {
  if (isAway(error) || !(error instanceof ApiError) || error.status >= 500) return 'wait';
  if (error.status === 403 && item.accountId !== undefined && item.accountId !== current) return 'wait';
  return 'drop';
}

interface Options {
  /** The household's list as last read (or cached), and the way to set it when an operation was answered. */
  list: AthleteList;
  onList: (change: (current: AthleteList) => AthleteList) => void;
  /** Reads the household again: after a refusal, what this device showed ahead of it has to go. */
  refetch: () => void;
  onNotice: (message: string) => void;
}

export function useAthleteData({ list, onList, refetch, onNotice }: Options): AthleteData {
  const [queue, setQueue] = useState<QueuedOp[]>([]);
  const held = useRef<QueuedOp[]>([]);
  const settled = useRef(new Map<string, (stored: boolean) => void>());
  const busy = useRef(false);
  const loaded = useRef<Promise<void>>(undefined);
  const keep = useCallback((next: QueuedOp[]) => { held.current = next; setQueue(next); void writeQueue(next); }, []);

  /** Sends what waits, oldest first, and stops at the first operation that has to wait longer. One run at a time. */
  const flush = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await loaded.current;
      while (held.current.length && !signedOut()) {
        const item = held.current[0];
        let stored = true;
        try {
          const athlete = await backend.athleteOp(item.op);
          onList(current => ({ ...current, athletes: sortAthletes(current.athletes.some(known => known.id === athlete.id) ? current.athletes.map(known => known.id === athlete.id ? athlete : known) : [...current.athletes, athlete]) }));
        } catch (error) {
          if (classifyAthleteFailure(error, item, accountId()) === 'wait') break;
          stored = false;
          // An athlete that is gone needs no word; any other refusal says why the change did not stay.
          if (!(error instanceof ApiError && error.status === 404)) onNotice(`That change to an athlete was not saved: ${error instanceof Error ? error.message : String(error)}`);
          refetch();
        }
        keep(held.current.filter(waiting => waiting.key !== item.key));
        settled.current.get(item.key)?.(stored);
        settled.current.delete(item.key);
      }
    } finally { busy.current = false; }
    // What waits on is as safe as it gets: whoever asked hears that it is kept.
    for (const [key, resolve] of settled.current) { if (held.current.some(item => item.key === key)) resolve(true); settled.current.delete(key); }
  }, [keep, onList, onNotice, refetch]);

  // What waited when the page was last open goes first.
  useEffect(() => {
    loaded.current = readQueue().then(stored => { if (stored.length) keep([...stored, ...held.current.filter(item => !stored.some(known => known.key === item.key))]); }, () => undefined);
    void loaded.current.then(flush);
  }, [keep, flush]);
  useEffect(() => {
    const again = () => { void flush(); };
    const visible = () => { if (document.visibilityState === 'visible') void flush(); };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', visible);
    authEvents.addEventListener('signin', again);
    return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', visible); authEvents.removeEventListener('signin', again); };
  }, [flush]);
  useEffect(() => {
    if (!queue.length) return;
    const timer = setInterval(() => { void flush(); }, RETRY_MS);
    return () => clearInterval(timer);
  }, [queue.length, flush]);

  const apply = useCallback((op: AthleteOp): Promise<boolean> => {
    const author = accountId();
    const item: QueuedOp = { key: newId(), op, at: new Date().toISOString(), ...(author ? { accountId: author } : {}) };
    const done = new Promise<boolean>(resolve => { settled.current.set(item.key, resolve); });
    keep([...held.current, item]);
    void flush();
    return done;
  }, [keep, flush]);
  const create = useCallback(async (name: string, loads: Sex = 'men', id: string = newId()) => (await apply({ type: 'create', id, name: name.trim().slice(0, ATHLETE_NAME_MAX), loads })) ? id : undefined, [apply]);

  const all = useMemo(() => withQueued(list.athletes, queue), [list.athletes, queue]);
  const active = useMemo(() => all.filter(athlete => !athlete.archivedAt), [all]);
  const byId = useCallback((id: string | undefined) => id === undefined ? undefined : all.find(athlete => athlete.id === id), [all]);
  return useMemo(() => ({ all, active, links: list.links, byId, waiting: queue.length, apply, create }), [all, active, list.links, byId, queue.length, apply, create]);
}
