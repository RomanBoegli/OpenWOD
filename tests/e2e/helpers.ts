import type { Locator, Page } from '@playwright/test';
import { bundledWorkout, bundledWorkouts } from '../../packages/domain/src/bundled';
import { serialiseWorkoutFile } from '../../packages/domain/src';
import { matchesFilter, summariseWorkout, type LibraryFilter } from '../../packages/domain/src/library';

export const BUNDLED = bundledWorkouts.length;
export const partnerCircuit = bundledWorkout('partner-circuit');
export const bundledCount = (filter: LibraryFilter) => bundledWorkouts.filter(workout => matchesFilter(summariseWorkout(workout), filter)).length;
export const PLAYER = '/#/wod/partner-circuit/play';
/** The test build exposes an injected clock; wait for it before driving the player. */
/** Opens the library's filter panel unless it is open already; it stays open for the rest of the browser session. */
export const openFilters = async (page: Page) => { const toggle = page.getByRole('button', { name: /^Filters/ }); if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); };
export const ready = (page: Page) => page.waitForFunction(() => Boolean(window.__openwodTest));
export const communityFile = (title = 'Community circuit', id = partnerCircuit.id) => ({ name: 'community.wod.yaml', mimeType: 'application/yaml', buffer: Buffer.from(serialiseWorkoutFile({ ...partnerCircuit, id, title })) });
/** A workout file of one's own: no sharing identity, so the import never takes it for a copy of a bundled workout. */
export const ownFile = (title: string, id: string) => ({ name: `${id}.wod.yaml`, mimeType: 'application/yaml', buffer: Buffer.from(serialiseWorkoutFile({ ...partnerCircuit, id, title, sharing: undefined })) });
export const advance = (page: Page, ms: number) => page.evaluate(ms => window.__openwodTest!.advance(ms), ms);
/** Static shape: every row of one of the browser library's IndexedDB stores. Call it after the app has opened the database. */
export const browserRows = <T = Record<string, unknown>>(page: Page, store: 'workouts' | 'master' | 'sessions') => page.evaluate(name => new Promise<T[]>((resolve, reject) => {
  const open = indexedDB.open('openwod');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const request = open.result.transaction(name).objectStore(name).getAll();
    request.onsuccess = () => { open.result.close(); resolve(request.result as T[]); };
    request.onerror = () => { open.result.close(); reject(request.error); };
  };
}), store);
/** The value beside one term of a Settings card's facts (a dt/dd list). */
export const fact = (card: Locator, term: string) => card.locator('dt').getByText(term, { exact: true }).locator('xpath=following-sibling::dd[1]');

/** A release far ahead of any this build can be, as the household server names one it found (API-06). */
export const NEWER_RELEASE = { version: '99.1.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v99.1.0' } as const;
export interface NamedRelease { version: string; url: string }
/**
 * Lets the household server of this page answer as one that found a newer release, or none: the test server never asks
 * GitHub, so its answer is completed on the way. `found` is asked at every answer and may change its mind.
 */
export const serverFinds = (page: Page, found: () => NamedRelease | undefined) => page.route('**/api/v1/health/ready', async route => {
  const response = await route.fetch();
  const release = found();
  await route.fulfill({ response, json: { ...await response.json() as object, ...(release ? { release } : {}) } });
});
/** The release the page's server has named, whether or not anybody is told of it. */
export const namedRelease = (page: Page, version: string) => page.locator(`[data-newer-release="${version}"]`);
