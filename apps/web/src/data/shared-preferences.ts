import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { loadPreferences, normalisePreferences, PREFERENCES_KEY, savePreferences, type Preferences } from '../preferences';
import { ApiError, request } from './client';
import { DATA_MODE } from './mode';

/**
 * Settings are the household's in the server shape: every device follows one document on the server, and the last
 * change wins, field by field. This browser's copy makes boot instant and covers offline use; a change made offline
 * is marked and sent on the next focus, reconnect or change. The static shape has no server, so its settings stay in
 * this browser, shared by its tabs.
 */
const SHARED = DATA_MODE === 'server';
const SYNC_KEY = 'openwod.preferences.sync';
const PUSH_DELAY_MS = 400;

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
        // Refused for good (too large, invalid): sending it again would never help, and the device would stop following the household.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) mark({ ...sync.current, dirty: false });
        /* Otherwise still marked: the next focus, reconnect or change sends it again. */
      }
    });
    return queue.current;
  }, [mark]);

  /** Follows the household: a marked device sends its change first, an empty server takes this device's settings unless they are the defaults. */
  const pull = useCallback(async () => {
    if (sync.current.dirty) return push();
    const edit = edits.current;
    let server: ServerSettings;
    try { server = await request<ServerSettings>('GET', '/settings'); } catch { return; }
    // A change made while the answer was on its way is newer than it: it is sent, never undone by an older copy.
    if (sync.current.dirty || edits.current !== edit) return;
    if (!server.document) {
      if (JSON.stringify(latest.current) === JSON.stringify(normalisePreferences({}))) return;
      mark({ ...sync.current, dirty: true });
      return push();
    }
    const base = record(server.document);
    if (server.revision === sync.current.revision) { if (!sync.current.base && base) mark({ ...sync.current, base }); return; }
    mark({ revision: server.revision, dirty: false, ...(base ? { base } : {}) });
    setLocal(normalisePreferences(server.document));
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
    return () => { document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', again); window.removeEventListener('online', again); clearTimeout(timer.current); };
  }, [pull]);

  const update = useCallback<Dispatch<SetStateAction<Preferences>>>(action => {
    setLocal(action);
    if (!SHARED) return;
    edits.current++;
    mark({ ...sync.current, dirty: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void push(); }, PUSH_DELAY_MS);
  }, [mark, push]);

  return [preferences, update];
}
