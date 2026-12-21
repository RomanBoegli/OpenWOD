import type { Page } from '@playwright/test';
import { expect, test, waitsForItsScreen } from './fixtures';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import type { Workout } from '../../packages/domain/src/schema';
import { advance, namedRelease, NEWER_RELEASE, PLAYER, ready, serverFinds, type NamedRelease } from './helpers';

const own = (id: string, title: string, revision = 1): Workout => ({ ...bundledWorkout('fran'), id, revision, title, sharing: undefined });

test.describe('household server', () => {
  test('LIB-06: master data from an older build, without the author fields, still opens the library', async ({ page }) => {
    await page.goto('/'); await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    // The device cache and the server answer as a build before authors were master data left and sends them.
    const strip = (document: Record<string, unknown>) => { const { authorAliases: _aliases, authors: _authors, hiddenAuthors: _hidden, ...older } = document; return older; };
    await expect.poll(() => page.evaluate(() => new Promise<boolean>(resolve => {
      const open = indexedDB.open('openwod');
      open.onsuccess = () => { const read = open.result.transaction('cache').objectStore('cache').get('household'); read.onsuccess = () => { open.result.close(); resolve(Boolean(read.result)); }; read.onerror = () => resolve(false); };
      open.onerror = () => resolve(false);
    }))).toBe(true);
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('openwod');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const store = open.result.transaction('cache', 'readwrite').objectStore('cache');
        const read = store.get('household');
        read.onsuccess = () => {
          const cache = read.result;
          const { authorAliases: _aliases, authors: _authors, hiddenAuthors: _hidden, ...older } = cache.master.document;
          store.put({ ...cache, master: { ...cache.master, document: older } }).onsuccess = () => { open.result.close(); resolve(); };
        };
        read.onerror = () => reject(read.error);
      };
    }));
    await page.route('**/api/v1/master-data', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json() as { revision: number; document: Record<string, unknown> };
      await route.fulfill({ response, json: { ...body, document: strip(body.document) } });
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Pick your next session' })).toBeVisible();
    await expect(page.getByText('OpenWOD hit an error')).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('crosfit');
    await expect(page.getByRole('list', { name: 'Workouts' })).toContainText('Fran');
    await page.goto('/#/settings/authors');
    await expect(page.getByRole('list', { name: 'Authors in the library' }).getByRole('listitem')).toHaveCount(3);
    // A request the route is still forwarding when the test ends would fail it: the routes are taken down first.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('a saved workout reaches the server, shows on a fresh page, and an archive removes it', async ({ page, api }) => {
    await page.goto('/#/new');
    await page.getByLabel('Title', { exact: true }).fill('Household check');
    const lane = page.getByRole('combobox', { name: 'Block 1 movement 1 athlete A', exact: true });
    await lane.fill('Burpees');
    await page.getByRole('combobox', { name: 'Block 1 movement 1 athlete B', exact: true }).fill('Air Squats');
    await page.getByRole('button', { name: 'Save to library' }).click();
    await expect(page).toHaveURL(/#\/wod\/household-check$/);
    const stored = await api.get<{ workouts: { id: string; revision: number }[] }>('/api/v1/workouts');
    expect(stored.workouts.map(item => [item.id, item.revision])).toEqual([['household-check', 1]]);
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').filter({ hasText: 'Household check' })).toBeVisible();
    await page.goto('/#/wod/household-check');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove workout' }).click();
    await expect.poll(async () => (await api.get<{ workouts: unknown[] }>('/api/v1/workouts')).workouts.length).toBe(0);
    expect((await api.get<{ workouts: unknown[] }>('/api/v1/workouts?includeArchived=1')).workouts).toHaveLength(1);
  });

  test('a concurrent edit is caught: the editor offers to overwrite and the next revision lands', async ({ page, api }) => {
    expect((await api.put('/api/v1/workouts/race', { document: own('race', 'Race') })).status).toBe(201);
    await page.goto('/#/wod/race/edit');
    await page.getByLabel('Title', { exact: true }).fill('Race edited here');
    expect((await api.put('/api/v1/workouts/race', { document: own('race', 'Race edited elsewhere', 2) }, 1)).status).toBe(200);
    await page.getByRole('button', { name: 'Save changes' }).click();
    const dialog = page.getByRole('dialog', { name: 'Saved elsewhere since you opened it' });
    await expect(dialog).toContainText('Revision 2');
    await dialog.getByRole('button', { name: 'Overwrite with mine' }).click();
    await expect(page).toHaveURL(/#\/wod\/race$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Race edited here');
    const stored = await api.get<{ revision: number; document: Workout }>('/api/v1/workouts/race');
    expect(stored.revision).toBe(3);
    expect(stored.document.title).toBe('Race edited here');
  });

  test('an edit started before another device saved is a conflict even after this device has read the newer revision', async ({ page, api }) => {
    expect((await api.put('/api/v1/workouts/race', { document: own('race', 'Race') })).status).toBe(201);
    await page.goto('/#/wod/race/edit');
    await page.getByLabel('Title', { exact: true }).fill('Race edited here');
    expect((await api.put('/api/v1/workouts/race', { document: own('race', 'Race edited elsewhere', 2) }, 1)).status).toBe(200);
    // Coming back to the app reads the library again (at most once in five seconds), and with it revision 2.
    await expect(async () => {
      const read = page.waitForResponse(response => /\/api\/v1\/workouts$/.test(response.url()) && response.request().method() === 'GET', { timeout: 1000 });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const body = await (await read).json() as { workouts: { id: string; revision: number }[] };
      expect(body.workouts.find(item => item.id === 'race')?.revision).toBe(2);
    }).toPass({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog', { name: 'Saved elsewhere since you opened it' })).toContainText('Revision 2');
    expect((await api.get<{ revision: number; document: Workout }>('/api/v1/workouts/race')).document.title).toBe('Race edited elsewhere');
  });

  test('an editor nobody typed in leaves no draft behind when the library is read again', async ({ page, api }) => {
    expect((await api.put('/api/v1/workouts/calm', { document: own('calm', 'Calm') })).status).toBe(201);
    await page.goto('/#/wod/calm/edit');
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Calm');
    await expect(async () => {
      const read = page.waitForResponse(response => /\/api\/v1\/master-data$/.test(response.url()) && response.request().method() === 'GET', { timeout: 1000 });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await read;
    }).toPass({ timeout: 20_000 });
    // The autosave waits half a second after a change: a refreshed catalogue must not count as one.
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('openwod.drafts.v2') ?? '[]').length)).toBe(0);
    await expect(page.getByText('Unsaved changes…')).toHaveCount(0);
  });

  test('history lists sessions newest first, repeats one, and corrects a score keeping the earlier value', async ({ page, api }) => {
    await page.goto('/#/wod/cindy/play'); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 10_000.125); // Real browser clocks include fractional milliseconds in event timestamps.
    await page.getByRole('button', { name: 'Round', exact: true }).click();
    await page.getByRole('button', { name: 'Round', exact: true }).click();
    await advance(page, 1_200_000);
    await expect(page.getByRole('status')).toHaveText('Workout complete');
    await expect.poll(async () => (await api.get<{ sessions: { outcome: string }[] }>('/api/v1/sessions')).sessions.length).toBe(1);
    await page.goto('/#/history');
    const row = page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').first();
    await expect(row).toContainText('Cindy');
    await expect(row).toContainText('Capped');
    await expect(row).toContainText('2 rounds');
    await row.getByRole('button', { name: 'Correct score' }).click();
    const dialog = page.getByRole('dialog', { name: /Correct the score/ });
    await dialog.getByLabel('Rounds').fill('3');
    await dialog.getByLabel('Note').fill('Miscounted');
    await dialog.getByRole('button', { name: 'Save correction' }).click();
    await expect(row).toContainText('3 rounds');
    await expect(row).toContainText('Corrected');
    const session = (await api.get<{ sessions: { id: string; revision: number }[] }>('/api/v1/sessions')).sessions[0];
    expect(session.revision).toBe(2);
    const full = await api.get<{ corrections: { previousResults: { counter: { rounds: number } }[]; note: string }[] }>(`/api/v1/sessions/${session.id}`);
    expect(full.corrections[0].previousResults[0].counter.rounds).toBe(2);
    expect(full.corrections[0].note).toBe('Miscounted');
    await row.getByRole('link', { name: 'Repeat' }).click();
    await expect(page).toHaveURL(/#\/wod\/cindy\/play$/);
    await expect(page.getByRole('status')).toHaveText('Get ready'); // Repeat starts the session with that tap.
  });

  test('AT-24: the server going away mid-session changes nothing in the player, and the result uploads afterwards', async ({ page, api }) => {
    await page.goto(PLAYER); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 10_000);
    await page.route('**/api/**', route => route.abort('connectionrefused'));
    await advance(page, 60_000);
    await expect(page.getByRole('status')).toHaveText('Work');
    await expect(page.getByTestId('primary-timer')).toHaveText('00:30');
    await advance(page, 1_140_000);
    await expect(page.getByRole('status')).toHaveText('Workout complete');
    await expect(page.getByText(/change(s)? waiting/)).toBeVisible();
    await page.unroute('**/api/**');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(async () => (await api.get<{ sessions: unknown[] }>('/api/v1/sessions')).sessions.length, { timeout: 20_000 }).toBe(1);
    await expect(page.getByText(/change(s)? waiting/)).toHaveCount(0);
  });

  test('DAT-11: a JSON export restores through Settings → General after a confirmation, replacing the library', async ({ page, api }) => {
    expect((await api.put('/api/v1/workouts/kept', { document: own('kept', 'Kept') })).status).toBe(201);
    const backup = await api.get<{ format: string; workouts: unknown[] }>('/api/v1/export');
    expect(backup.format).toBe('openwod.export');
    expect((await api.put('/api/v1/workouts/later', { document: own('later', 'Added later') })).status).toBe(201);
    await page.goto('/#/settings/general');
    const card = page.getByRole('region', { name: 'Household server' });
    await expect(card.getByText('Connected')).toBeVisible();
    const file = card.getByLabel('Backup file');
    await file.setInputFiles({ name: 'not-a-backup.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await expect(card.getByRole('alert')).toContainText('This file is not an OpenWOD export.');
    await file.setInputFiles({ name: 'openwod-export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    const dialog = page.getByRole('dialog', { name: 'Replace the library with this backup?' });
    await expect(dialog).toContainText('1 saved workout and 0 sessions');
    await expect(dialog).toContainText('for every device');
    await expect(dialog).toContainText('/data/backups');
    await dialog.getByRole('button', { name: 'Replace library' }).click();
    await expect(card.getByRole('status')).toContainText('Restored 1 saved workout and 0 sessions from the backup of');
    const stored = await api.get<{ workouts: { id: string }[] }>('/api/v1/workouts');
    expect(stored.workouts.map(item => item.id)).toEqual(['kept']);
    await page.goto('/');
    const workouts = page.getByRole('list', { name: 'Workouts' });
    await expect(workouts.getByRole('listitem').filter({ hasText: 'Kept' })).toBeVisible();
    await expect(workouts.getByRole('listitem').filter({ hasText: 'Added later' })).toHaveCount(0);
  });

  test('a device that stays open reads the library again when it is looked at, without a reload', async ({ page, api }) => {
    await page.goto('/');
    const workouts = page.getByRole('list', { name: 'Workouts' });
    await expect(workouts.getByRole('listitem').first()).toBeVisible();
    await page.evaluate(() => { (window as unknown as { __stayed?: boolean }).__stayed = true; });
    // Another device saves a workout meanwhile.
    expect((await api.put('/api/v1/workouts/from-elsewhere', { document: own('from-elsewhere', 'Saved elsewhere') })).status).toBe(201);
    // Coming back reads again, at most once in five seconds: the first focus may fall into the pause after the start.
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(workouts.getByRole('listitem').filter({ hasText: 'Saved elsewhere' })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __stayed?: boolean }).__stayed)).toBe(true);
  });

  test('a settings change on one device reaches the other devices of the household', async ({ page, browser, api }) => {
    await page.goto('/#/settings');
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(async () => (await api.get<{ document?: { theme?: string } }>('/api/v1/settings')).document?.theme).toBe('dark');

    const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      await other.addInitScript(value => { window.__openwodScope = value; }, api.scope);
      const phone = waitsForItsScreen(await other.newPage());
      await phone.goto('/#/settings');
      await expect(phone.locator('html')).toHaveAttribute('data-theme', 'dark');
      await phone.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).check();
      await expect.poll(async () => (await api.get<{ document?: { theme?: string } }>('/api/v1/settings')).document?.theme).toBe('light');
    } finally { await other.close(); }

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' })).toBeChecked();
  });
});

test.describe('a newer release (UI-40)', () => {
  const ANSWERS = 'openwod.release.v1';
  const answers = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}') as { dismissed?: string; later?: { version: string; until: number } }, ANSWERS);
  /** Three days on: the reminder of this device is due. */
  const threeDaysOn = (page: Page) => page.evaluate(key => {
    const stored = JSON.parse(localStorage.getItem(key)!) as { later: { version: string; until: number } };
    localStorage.setItem(key, JSON.stringify({ later: { ...stored.later, until: Date.now() - 1 } }));
  }, ANSWERS);
  const LIBRARY = { level: 1, name: 'Pick your next session' } as const;

  test('AT-53: a newer release is told on the library with the way to its notes, Remind me later and Dismiss hold, and the release after it is told anew', async ({ page }) => {
    let found: NamedRelease = NEWER_RELEASE;
    await serverFinds(page, () => found);
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: 'OpenWOD 99.1.0 is out' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(/^From version \d+\.\d+\.\d+ to 99\.1\.0$/)).toBeVisible();
    // The notes open beside the app, and a key pressed too soon lands on them and answers nothing.
    const notes = dialog.getByRole('link', { name: 'See what changed' });
    await expect(notes).toHaveAttribute('href', NEWER_RELEASE.url);
    await expect(notes).toHaveAttribute('target', '_blank');
    await expect(notes).toHaveAttribute('rel', 'noreferrer');
    await expect(notes).toBeFocused();

    // Remind me later: not again today, on neither page, also after a reload.
    await dialog.getByRole('button', { name: 'Remind me later' }).click();
    await expect(dialog).toBeHidden();
    expect((await answers(page)).later?.version).toBe('99.1.0');
    await page.reload();
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();
    await expect(namedRelease(page, '99.1.0')).toHaveCount(1);
    await expect(dialog).toBeHidden();
    // The settings name it for as long as the server is behind.
    await page.goto('/#/settings');
    await expect(page.getByRole('link', { name: 'OpenWOD 99.1.0', exact: true })).toHaveAttribute('href', NEWER_RELEASE.url);
    await expect(dialog).toBeHidden();

    // Three days on it is told again. Closing it with the keyboard is Remind me later too.
    await threeDaysOn(page);
    await page.goto('/');
    await expect(dialog).toBeVisible();
    const before = Date.now();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(async () => ((await answers(page)).later?.until ?? 0) > before + 2 * 86_400_000).toBe(true);

    // Told on the settings as well, and Dismiss holds for this release.
    await threeDaysOn(page);
    await page.goto('/#/settings');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Dismiss' }).click();
    await expect(dialog).toBeHidden();
    expect(await answers(page)).toEqual({ dismissed: '99.1.0' });
    await page.reload();
    await expect(page.getByRole('link', { name: 'OpenWOD 99.1.0', exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();

    // The release after it is another matter.
    found = { version: '99.2.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v99.2.0' };
    await page.goto('/');
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'OpenWOD 99.2.0 is out' })).toBeVisible();
  });

  test('a newer release is never told in the training view, nor under a hand that types', async ({ page }) => {
    let found: NamedRelease | undefined;
    await serverFinds(page, () => found);
    await page.goto('/');
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();
    const search = page.getByRole('searchbox', { name: 'Search workouts' });
    await search.fill('fran');
    await expect(search).toBeFocused();
    // The server finds the release while somebody types: the field keeps its focus and what was typed.
    found = NEWER_RELEASE;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(namedRelease(page, '99.1.0')).toHaveCount(1);
    const dialog = page.getByRole('dialog', { name: 'OpenWOD 99.1.0 is out' });
    await expect(dialog).toBeHidden();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('fran');
    await search.pressSequentially('k');
    await expect(search).toHaveValue('frank');

    // The training view: before Start and while the clock runs.
    await page.goto(PLAYER); await ready(page);
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible();
    await expect(namedRelease(page, '99.1.0')).toHaveCount(1);
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 12_000);
    await expect(page.locator('[data-performing=true] [data-wash]')).toBeVisible();
    await expect(dialog).toBeHidden();
    // A workout's page is not the place either. The library is.
    await page.goto('/#/wod/fran');
    await expect(page.getByRole('heading', { level: 1, name: 'Fran' })).toBeVisible();
    await expect(namedRelease(page, '99.1.0')).toHaveCount(1);
    await expect(dialog).toBeHidden();
    await page.goto('/');
    await expect(dialog).toBeVisible();
  });
});
