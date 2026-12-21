import type { Browser, BrowserContext, Page } from '@playwright/test';
import { ADMIN, expect, serverOnly, test, waitsForItsScreen, type Api } from './fixtures';
import { advance, fact, namedRelease, NEWER_RELEASE, PLAYER, ready, serverFinds } from './helpers';

/**
 * The household server with its login on (NFR-09, API-04, UI-35). Each test's household starts with one admin, the one
 * the stack variables would name. Every other spec runs against a household without a login, as before there was one.
 */
serverOnly();
test.use({ login: true });

const LIBRARY = { level: 1, name: 'Pick your next session' } as const;
const SIGN_IN = { level: 1, name: 'Sign in' } as const;
interface MemberRow { id: string; username: string; signIns: number }

/** Fills the sign-in screen and sends it. What follows is the caller's to wait for. */
async function signIn(page: Page, username: string, password: string) {
  await expect(page.getByRole('heading', SIGN_IN)).toBeVisible();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
/** Another device of the same household: its own cookies, the same scope. */
async function device(browser: Browser, page: Page, api: Api): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  await context.addInitScript(value => { window.__openwodScope = value; }, api.scope);
  return { context, page: waitsForItsScreen(await context.newPage()) };
}
const members = async (api: Api) => (await api.get<{ members: MemberRow[] }>('/api/v1/accounts')).members;

test.describe('signing in', () => {
  test('AT-45: a device signs in once, stays signed in, and is signed out from here or from another device', async ({ page, api, browser }) => {
    await page.goto('/');
    // Nothing of the household shows before the sign-in, and the fields are named as a password manager expects them.
    await expect(page.getByRole('heading', SIGN_IN)).toBeVisible();
    await expect(page.getByRole('heading', LIBRARY)).toHaveCount(0);
    await expect(page.getByLabel('Username')).toHaveAttribute('autocomplete', 'username');
    await expect(page.getByLabel('Username')).toHaveAttribute('autocapitalize', 'none');
    await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password');
    await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password');

    await signIn(page, ADMIN.username, 'not-the-password');
    await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');
    await expect(page.getByLabel('Username')).toHaveValue(ADMIN.username);
    await signIn(page, ADMIN.username, ADMIN.password);
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();

    // A reload asks nothing: the cookie is the device's.
    await page.reload();
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();
    await expect(page.getByRole('heading', SIGN_IN)).toHaveCount(0);

    await page.goto('/#/settings');
    const account = page.getByRole('region', { name: 'Your account' });
    await expect(fact(account, 'Signed in as')).toHaveText('admin');
    await expect(fact(account, 'Role')).toHaveText('Admin');
    // The admin of the stack variables changes its password there, not here.
    await expect(account.getByRole('button', { name: 'Change password' })).toHaveCount(0);

    // A second device of the same account, signed out from the first.
    const other = await device(browser, page, api);
    try {
      await other.page.goto('/');
      await signIn(other.page, ADMIN.username, ADMIN.password);
      await expect(other.page.getByRole('heading', LIBRARY)).toBeVisible();
      await account.getByRole('button', { name: 'Sign out other devices' }).click();
      await expect(account.getByRole('status')).toHaveText('Signed out on 1 other device.');
      await other.page.reload();
      await expect(other.page.getByRole('heading', SIGN_IN)).toBeVisible();
      await expect(other.page.getByRole('heading', LIBRARY)).toHaveCount(0);
    } finally { await other.context.close(); }

    // This device stayed signed in, and signs itself out.
    await page.reload();
    await expect(fact(page.getByRole('region', { name: 'Your account' }), 'Signed in as')).toHaveText('admin');
    await page.getByRole('region', { name: 'Your account' }).getByRole('button', { name: 'Sign out', exact: true }).click();
    // Signing out starts the page over, so nothing of the household stays in its memory: that load is waited for.
    const startedOver = page.waitForEvent('load');
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
    await startedOver;
    await expect(page.getByRole('heading', SIGN_IN)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', SIGN_IN)).toBeVisible();
    // The household's library it kept for a quick start is gone from the device with the sign-in.
    expect(await page.evaluate(() => new Promise<boolean>(resolve => {
      const open = indexedDB.open('openwod');
      open.onerror = () => resolve(false);
      open.onsuccess = () => { const read = open.result.transaction('cache').objectStore('cache').get('household'); read.onsuccess = () => { open.result.close(); resolve(Boolean(read.result)); }; read.onerror = () => resolve(false); };
    }))).toBe(false);
  });

  test('AT-46: a member does what the admin switched on, and the rest is neither offered nor taken', async ({ page, api, browser }) => {
    await page.goto('/');
    await signIn(page, ADMIN.username, ADMIN.password);
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();

    // The admin adds Kim, who may fix the logbook and nothing else.
    await page.goto('/#/settings/members');
    await page.getByRole('button', { name: 'New member' }).click();
    const form = page.getByRole('dialog', { name: 'New member' });
    await form.getByLabel('Name', { exact: true }).fill('Kim');
    await form.getByLabel('Username').fill('Kim');
    await form.getByLabel('Password').fill('kims-password');
    // A new member starts with every switch on.
    for (const name of ['Edit the library', 'Fix the logbook', 'Household settings', 'Download backups']) await expect(form.getByRole('switch', { name })).toBeChecked();
    for (const name of ['Edit the library', 'Household settings', 'Download backups']) await form.getByRole('switch', { name }).uncheck();
    await form.getByRole('button', { name: 'Add member' }).click();
    const list = page.getByRole('list', { name: 'Members' });
    await expect(list.getByRole('listitem').filter({ hasText: 'Kim' })).toContainText('Fix the logbook');
    await expect(list.getByRole('listitem').filter({ hasText: 'set by the stack variables' })).toContainText('Admin');
    expect((await members(api)).map(member => member.username)).toEqual(['admin', 'kim']);

    const kim = await device(browser, page, api);
    try {
      const mine = kim.page;
      await mine.goto('/');
      await signIn(mine, 'kim', 'kims-password');
      await expect(mine.getByRole('heading', LIBRARY)).toBeVisible();
      // Training is everyone's. Writing the library is not Kim's.
      await expect(mine.getByRole('link', { name: 'Quick timer' })).toBeVisible();
      for (const name of ['New workout', 'Create with AI', 'Import WOD']) await expect(mine.getByText(name, { exact: true })).toHaveCount(0);
      await mine.goto('/#/wod/fran');
      await expect(mine.getByRole('heading', { level: 1, name: 'Fran' })).toBeVisible();
      await expect(mine.getByRole('link', { name: 'Start workout' })).toBeVisible();
      await expect(mine.getByRole('button', { name: 'Export' })).toBeVisible();
      for (const name of ['Edit', 'Duplicate', 'Remove']) await expect(mine.getByRole('main').getByText(name, { exact: true })).toHaveCount(0);
      // The editor's own addresses lead to the workout's page and to the library.
      await mine.goto('/#/wod/fran/edit');
      await expect(mine.getByRole('link', { name: 'Start workout' })).toBeVisible();
      await mine.goto('/#/new');
      await expect(mine.getByRole('heading', LIBRARY)).toBeVisible();

      // Settings: no Members, no backups, no restore, and the lists of the library are read.
      await mine.goto('/#/settings');
      const sections = mine.getByRole('navigation', { name: 'Settings sections' });
      await expect(sections.getByRole('link', { name: 'General' })).toBeVisible();
      await expect(sections.getByRole('link', { name: 'Members' })).toHaveCount(0);
      const server = mine.getByRole('region', { name: 'Household server' });
      await expect(fact(server, 'Connection')).toHaveText('Connected');
      for (const name of ['Download backup', 'Export all data', 'Restore from backup']) await expect(server.getByText(name, { exact: true })).toHaveCount(0);
      await expect(fact(mine.getByRole('region', { name: 'Your account' }), 'Role')).toHaveText('Member');
      await mine.goto('/#/settings/members');
      await expect(mine.getByRole('region', { name: 'Household server' })).toBeVisible();
      await mine.goto('/#/settings/authors');
      await expect(mine.getByRole('heading', { level: 2, name: 'Authors' })).toBeVisible();
      await expect(mine.getByRole('button', { name: 'New author' })).toHaveCount(0);

      // The server holds every rule itself, whatever the page offers.
      const forced = await mine.evaluate(async () => {
        const headers = { 'content-type': 'application/json', 'x-openwod-scope': window.__openwodScope! };
        const answer = async (method: string, path: string, body?: unknown) => { const response = await fetch(`/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return [response.status, ((await response.json().catch(() => ({}))) as { error?: { code?: string; permission?: string } }).error?.permission]; };
        return [await answer('PUT', '/settings', { document: { theme: 'light' } }), await answer('DELETE', '/workouts/fran'), await answer('GET', '/export'), await answer('GET', '/accounts'), await answer('GET', '/workouts')];
      });
      expect(forced).toEqual([[403, 'settings'], [403, 'library'], [403, 'backup'], [403, 'admin'], [200, undefined]]);

      // A setting Kim changes is this device's alone, and stays through a reload.
      await mine.goto('/#/settings');
      await expect(mine.getByText('Your account changes these for this device only.')).toBeVisible();
      await mine.getByRole('radiogroup', { name: 'Theme' }).getByText('Light', { exact: true }).click();
      await expect(mine.locator('html')).toHaveAttribute('data-theme', 'light');
      await mine.reload();
      await expect(mine.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' })).toBeChecked();
      expect((await api.get<{ document?: { theme?: string } }>('/api/v1/settings')).document?.theme).not.toBe('light');
    } finally { await kim.context.close(); }

    // The admin's device kept its own settings and still has everything.
    await page.goto('/#/settings');
    await expect(page.getByText('Shared by every device of the household.')).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' })).not.toBeChecked();
    await expect(page.getByRole('region', { name: 'Household server' }).getByRole('link', { name: 'Download backup' })).toBeVisible();
  });

  test('AT-47: a session keeps running when its sign-in ends, and its result goes up after the next one', async ({ page, api }) => {
    expect((await api.post('/api/v1/accounts', { name: 'Kim', username: 'kim', password: 'kims-password', permissions: [] })).status).toBe(201);
    const kim = (await members(api)).find(member => member.username === 'kim')!;
    await page.goto('/');
    await signIn(page, 'kim', 'kims-password');
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();

    await page.goto(PLAYER);
    await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 10_000);
    await advance(page, 60_000);
    const pause = page.getByRole('button', { name: 'Pause workout', exact: true });
    await expect(pause).toBeVisible();

    // The admin signs Kim out everywhere, in the middle of the workout.
    expect((await api.post<{ signedOut: number }>(`/api/v1/accounts/${kim.id}/sign-out`, {})).body).toEqual({ signedOut: 1 });
    // The device learns of it from its next call, and nothing on the training view changes: no sign-in screen, the clock runs on.
    await advance(page, 30_000);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('openwod.account.v1') ?? '{}').status)).toBe('signed-out');
    await expect(page.getByRole('heading', SIGN_IN)).toHaveCount(0);
    await expect(pause).toBeVisible();

    // The workout plays to its end. The result has nowhere to go yet and waits on the device.
    await advance(page, 1_140_000);
    await expect(page.getByRole('status')).toHaveText('Workout complete');
    await expect(page.getByRole('heading', SIGN_IN)).toHaveCount(0);
    expect((await api.get<{ sessions: unknown[] }>('/api/v1/sessions')).sessions).toEqual([]);

    // Leaving the training view brings the sign-in screen, which says what waits.
    await page.goto('/');
    await expect(page.getByRole('heading', SIGN_IN)).toBeVisible();
    await expect(page.getByText('1 change waits on this device and goes up after you sign in.')).toBeVisible();
    await signIn(page, 'kim', 'kims-password');
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();
    await expect.poll(async () => (await api.get<{ sessions: { outcome: string }[] }>('/api/v1/sessions')).sessions.map(session => session.outcome), { timeout: 20_000 }).toEqual(['completed']);
    await expect(page.getByText(/could not be uploaded/)).toHaveCount(0);
  });
});

test.describe('a newer release under a login (UI-40)', () => {
  test('is told to an admin, who can have the server updated, and not to a member', async ({ page, api, browser }) => {
    expect((await api.post('/api/v1/accounts', { name: 'Kim', username: 'kim', password: 'kims-password', permissions: [] })).status).toBe(201);
    await serverFinds(page, () => NEWER_RELEASE);
    await page.goto('/');
    // Nobody is told before anybody has signed in.
    const dialog = page.getByRole('dialog', { name: 'OpenWOD 99.1.0 is out' });
    await signIn(page, 'kim', 'kims-password');
    await expect(page.getByRole('heading', LIBRARY)).toBeVisible();
    await expect(namedRelease(page, '99.1.0')).toHaveCount(1);
    await expect(dialog).toBeHidden();
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(dialog).toBeHidden();

    const other = await device(browser, page, api);
    try {
      await serverFinds(other.page, () => NEWER_RELEASE);
      await other.page.goto('/');
      await signIn(other.page, ADMIN.username, ADMIN.password);
      await expect(other.page.getByRole('dialog', { name: 'OpenWOD 99.1.0 is out' })).toBeVisible();
    } finally { await other.context.close(); }
  });
});
