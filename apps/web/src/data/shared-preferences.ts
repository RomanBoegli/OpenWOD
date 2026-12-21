import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { loadPreferences, normalisePreferences, PREFERENCES_KEY, savePreferences, type Preferences } from '../preferences';
import { accountId, authEvents, authState, can } from './auth';
import { ApiError, isSignedOut, request } from './client';
import { DATA_MODE } from './mode';

/**
 * Settings are the household's in the server shape: every device follows one document on the server, and the last
 * change wins, field by field. This browser's copy makes boot instant and covers offline use; a change made offline
 * is marked and sent on the next focus, reconnect or change. The static shape has no server, so its settings stay in
 * this browser, shared by its tabs.
 *
 * A member the admin did not let change the household's settings (DAT-15) still changes them, for this device alone:
 * what they changed is kept here over the household's settings, and nothing of it is sent. The device follows the
 * household in full again once that member may change them, or once somebody else signs in on it.
 */
const SHARED = DATA_MODE === 'server';
const SYNC_KEY = 'openwod.preferences.sync';
const OWN_KEY = 'openwod.preferences.own';
const PUSH_DELAY_MS = 400;

/** The fields a member without the permission changed on this device, and whose they are. */
interface OwnState { accountId: string; keys: string[] }
function loadOwn(): OwnState | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(OWN_KEY) ?? 'null') as Partial<OwnState> | null;
    return stored && typeof stored.accountId === 'string' && Array.isArray(stored.keys) && stored.keys.length ? { accountId: stored.accountId, keys: stored.keys.filter((key): key is string => typeof key === 'string') } : undefined;
  } catch { return undefined; }
}
function saveOwn(state: OwnState | undefined) {
  try { if (state) localStorage.setItem(OWN_KEY, JSON.stringify(state)); else localStorage.removeItem(OWN_KEY); } catch { /* It then lasts for this visit only. */ }
}
/** Whether this device's changes are the household's: always, unless somebody is signed in who may not change its settings. */
const shares = (): boolean => authState().status !== 'signed-in' || can('settings');

/** `base`: the household's document as this device last agreed with it, against which its own changes are told apart. */
interface SyncState { revision: number; dirty: boolean; base?: Record<string, unknown> }
interface ServerSettings { revision: number; document?: unknown }

const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function loadSync(): SyncState {
  try {
    const stored = JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}') as Partial<SyncState>;
    const base = record(stored.base);
    return { revision: Number.isInteger(stored.revision) && stored.revision! >= 0 ? stored.revision! : 0, dirty: stored.dirty === true, ...(base ? { base } : {}) };
  } catch { return { revision: 0, dirty: false }; }
}
function saveSync(state: SyncState) {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(state)); } catch { /* The flag then lasts for this visit only. */ }
}

export function useSharedPreferences(): [Preferences, Dispatch<SetStateAction<Preferences>>] {
  const [preferences, setLocal] = useState(loadPreferences);
  const latest = useRef(preferences);
  latest.current = preferences;
  const sync = useRef<SyncState>(SHARED ? loadSync() : { revision: 0, dirty: false });
  const own = useRef<OwnState | undefined>(SHARED ? loadOwn() : undefined);
  /** Counts local changes, so a change made while a push is under way keeps the device marked. */
  const edits = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => savePreferences(preferences), [preferences]);

  const mark = useCallback((state: SyncState) => { sync.current = state; saveSync(state); }, []);

  /**
   * Sends this device's changes. Only the fields it changed since it last agreed with the household go over the
   * household's copy: a change made offline never undoes what another device changed meanwhile, and the fields a newer
   * build added (this tab may be older than the server) stay as they are. Pushes run one after another.
   */
  const push = useCallback(() => {
    queue.current = queue.current.then(async () => {
      // Not this account's to send: the mark of an earlier account's change goes, and the server is not asked for a refusal.
      if (!shares()) { mark({ ...sync.current, dirty: false }); return; }
      const edit = edits.current;
      const mine = latest.current as unknown as Record<string, unknown>;
      try {
        const current = record((await request<ServerSettings>('GET', '/settings')).document);
        const base = sync.current.base;
        const changed = Object.fromEntries(Object.entries(mine).filter(([key, value]) => !current || !base || JSON.stringify(value) !== JSON.stringify(base[key])));
        const document = { ...current, ...changed };
        const result = await request<{ revision: number }>('PUT', '/settings', { body: { document } });
        mark({ revision: result.revision, dirty: edits.current !== edit, base: document });
        // What the other devices changed shows here too, unless this device changed something more meanwhile.
        if (edits.current === edit && current) setLocal(normalisePreferences(document));
      } catch (error) {
        // Signed out is no refusal: the change stays marked and goes after the next sign-in.
        if (isSignedOut(error)) return;
        // Refused for good (too large, invalid): sending it again would never help, and the device would stop following the household.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) mark({ ...sync.current, dirty: false });
        /* Otherwise still marked: the next focus, reconnect or change sends it again. */
      }
    });
    return queue.current;
  }, [mark]);

  /** Follows the household: a marked device sends its change first, an empty server takes this device's settings unless they are the defaults. */
  const pull = useCallback(async () => {
    const sharing = shares();
    // What a member kept for this device alone ends when they may change the household's settings, or when another
    // account is signed in: the device then takes the household's settings whole, whatever revision it last saw.
    const dropped = Boolean(own.current) && (sharing || own.current!.accountId !== accountId());
    if (dropped) { own.current = undefined; saveOwn(undefined); }
    if (sync.current.dirty) { if (sharing) return push(); mark({ ...sync.current, dirty: false }); }
    const edit = edits.current;
    let server: ServerSettings;
    try { server = await request<ServerSettings>('GET', '/settings'); } catch { return; }
    // A change made while the answer was on its way is newer than it: it is sent, never undone by an older copy.
    if (sync.current.dirty || edits.current !== edit) return;
    if (!server.document) {
      // An empty server is given its first settings only by somebody who may change them.
      if (!sharing || JSON.stringify(latest.current) === JSON.stringify(normalisePreferences({}))) return;
      mark({ ...sync.current, dirty: true });
      return push();
    }
    const base = record(server.document);
    if (server.revision === sync.current.revision && !dropped) { if (!sync.current.base && base) mark({ ...sync.current, base }); return; }
    mark({ revision: server.revision, dirty: false, ...(base ? { base } : {}) });
    const mine = latest.current as unknown as Record<string, unknown>;
    const kept = own.current ? Object.fromEntries(own.current.keys.filter(key => key in mine).map(key => [key, mine[key]])) : {};
    setLocal(normalisePreferences({ ...base, ...kept }));
  }, [mark, push]);

  // The static shape: another tab of this browser changed the settings, and this one takes them rather than writing its
  // own older copy over them with its next change.
  useEffect(() => {
    if (SHARED) return;
    const changed = (event: StorageEvent) => { if (event.key === PREFERENCES_KEY && event.newValue) { try { setLocal(normalisePreferences(JSON.parse(event.newValue))); } catch { /* not ours to read */ } } };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useEffect(() => {
    if (!SHARED) return;
    void pull();
    const visible = () => { if (document.visibilityState === 'visible') void pull(); };
    const again = () => { void pull(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    authEvents.addEventListener('signin', again);
    return () => { document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', again); window.removeEventListener('online', again); authEvents.removeEventListener('signin', again); clearTimeout(timer.current); };
  }, [pull]);

  const update = useCallback<Dispatch<SetStateAction<Preferences>>>(action => {
    setLocal(action);
    if (!SHARED) return;
    if (!shares()) {
      // The change stays here: the fields it touched are this device's from now on, and nothing is sent.
      const before = latest.current as unknown as Record<string, unknown>;
      const after = (typeof action === 'function' ? action(latest.current) : action) as unknown as Record<string, unknown>;
      const changed = Object.keys(after).filter(key => JSON.stringify(after[key]) !== JSON.stringify(before[key]));
      const held = own.current && own.current.accountId === accountId() ? own.current.keys : [];
      if (changed.length) { own.current = { accountId: accountId() ?? '', keys: [...new Set([...held, ...changed])] }; saveOwn(own.current); }
      return;
    }
    edits.current++;
    mark({ ...sync.current, dirty: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void push(); }, PUSH_DELAY_MS);
  }, [mark, push]);

  return [preferences, update];
}
