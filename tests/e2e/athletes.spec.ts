import type { Page } from '@playwright/test';
import { ADMIN, expect, serverOnly, test, type Api } from './fixtures';

/**
 * Athletes (LIB-10, LIB-11, ENG-17, UI-36 to UI-38): the people who train, who is on which lane, and what is kept for
 * each of them. The tests that drive the page alone run in both shapes; the ones that need a second device or a login
 * run against the household server.
 */
const ATHLETES = '/#/athletes';
const list = (page: Page) => page.getByRole('list', { name: 'Athletes', exact: true });
/** What the page shows is what the household holds: nothing waits to be stored. */
const stored = (page: Page) => expect(page.locator('[data-waiting]')).toHaveAttribute('data-waiting', '0');

/** Adds an athlete through the page. The dialog closes once the household holds them. */
async function addAthlete(page: Page, name: string, loads: 'Men' | 'Women' = 'Men') {
  await page.getByRole('button', { name: 'New athlete' }).click();
  const dialog = page.getByRole('dialog', { name: 'New athlete' });
  await dialog.getByLabel('Name').fill(name);
  if (loads === 'Women') await dialog.getByText('Women', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Add athlete' }).click();
  await expect(dialog).toBeHidden();
  await expect(list(page).getByText(name, { exact: true })).toBeVisible();
  await stored(page);
}

test.describe('the athletes of a household', () => {
  test('adds athletes, sets whose loads they are shown, renames, removes and restores them, and keeps it all over a reload', async ({ page }) => {
    await page.goto(ATHLETES);
    await expect(page.getByRole('heading', { level: 1, name: 'Who trains here' })).toBeVisible();
    await expect(list(page)).toContainText('Nobody yet.');
    await addAthlete(page, 'Ben');
    await addAthlete(page, 'Anna', 'Women');
    // By name, whatever the order they were added in.
    await expect(list(page).getByRole('listitem')).toHaveText([/^Anna/, /^Ben/]);
    await expect(page.getByRole('radiogroup', { name: 'Loads shown for Anna' }).getByRole('radio', { name: 'Women' })).toBeChecked();
    await page.getByRole('radiogroup', { name: 'Loads shown for Ben' }).getByText('Women', { exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: 'Loads shown for Ben' }).getByRole('radio', { name: 'Women' })).toBeChecked();

    await page.getByRole('button', { name: 'Rename Ben' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename Ben' });
    await expect(rename.getByLabel('Name')).toHaveValue('Ben');
    await rename.getByLabel('Name').fill('Benjamin');
    await rename.getByRole('button', { name: 'Save name' }).click();
    await expect(rename).toBeHidden();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Anna/, /^Benjamin/]);

    await page.getByRole('button', { name: 'Remove Anna' }).click();
    await page.getByRole('dialog', { name: 'Remove Anna?' }).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Benjamin/]);
    const removed = page.getByRole('list', { name: 'Removed athletes' });
    await expect(removed.getByRole('listitem')).toHaveText([/^Anna/]);
    await stored(page);

    await page.reload();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Benjamin/]);
    await expect(page.getByRole('radiogroup', { name: 'Loads shown for Benjamin' }).getByRole('radio', { name: 'Women' })).toBeChecked();
    await page.getByRole('button', { name: 'Restore Anna' }).click();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Anna/, /^Benjamin/]);
    await expect(page.getByRole('list', { name: 'Removed athletes' })).toHaveCount(0);
    await stored(page);
    // The header leads here from every page.
    await page.goto('/');
    await page.getByRole('link', { name: 'Athletes', exact: true }).click();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Anna/, /^Benjamin/]);
  });
});

test.describe('the header with its four actions', () => {
  for (const width of [320, 390]) test(`keeps the wordmark and the actions apart at ${width} px @layout`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    // An inner page has the most in the row: the way back stands between the wordmark and the actions.
    await page.goto(ATHLETES);
    await expect(page.getByRole('link', { name: 'Athletes', exact: true })).toBeVisible();
    const row = await page.locator('header').evaluate(node => {
      const shown = [...node.children].map(child => child.getBoundingClientRect()).filter(box => box.width > 0);
      return { slack: shown.at(-1)!.left - shown.at(-2)!.right, end: shown.at(-1)!.right, limit: node.getBoundingClientRect().right - parseFloat(getComputedStyle(node).paddingRight) };
    });
    // Room to spare, since the fonts of another system run wider than this one's.
    expect(row.slack).toBeGreaterThanOrEqual(12);
    expect(row.end).toBeLessThanOrEqual(row.limit + .5);
  });
});

test.describe('athletes under a login', () => {
  serverOnly();
  test.use({ login: true });

  async function signIn(page: Page, username: string, password: string) {
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toHaveCount(0);
  }
  const athletes = async (api: Api) => (await api.get<{ athletes: { id: string; name: string }[]; links: Record<string, { name: string }> }>('/api/v1/athletes'));

  test('a new member trains as a new athlete of their name, an admin links them to another, and a member renames only their own', async ({ page, api }) => {
    await page.goto('/#/settings/members');
    await signIn(page, ADMIN.username, ADMIN.password);
    await page.getByRole('button', { name: 'New member' }).click();
    const form = page.getByRole('dialog', { name: 'New member' });
    await form.getByLabel('Name', { exact: true }).fill('Kim');
    await form.getByLabel('Username').fill('kim');
    await form.getByLabel('Password').fill('kim-password');
    // The default: Kim trains as a new athlete called Kim.
    await expect(form.getByLabel('Trains as')).toHaveValue('new');
    await expect(form.getByLabel('Trains as').locator('option:checked')).toHaveText('A new athlete named Kim');
    await form.getByRole('button', { name: 'Add member' }).click();
    await expect(form).toBeHidden();
    const members = page.getByRole('list', { name: 'Members' });
    await expect(members.getByRole('listitem').filter({ hasText: 'kim' })).toContainText('trains as Kim');
    const first = await athletes(api);
    expect(first.athletes.map(item => item.name)).toEqual(['Kim']);
    expect(Object.values(first.links).map(link => link.name)).toEqual(['Kim']);

    // The admin of the stack variables trains too, as an athlete that is added here.
    await page.goto(ATHLETES);
    await addAthlete(page, 'Roman');
    await expect(list(page).getByRole('listitem').filter({ hasText: 'Kim' })).toContainText('Signs in as Kim');
    await page.goto('/#/settings/members');
    await page.getByRole('button', { name: 'Edit admin' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit admin' });
    // Kim's athlete is Kim's: it is not offered to somebody else.
    await expect(edit.getByLabel('Trains as').locator('option')).toHaveText(['A new athlete named admin', 'Roman', 'Nobody']);
    await expect(edit.getByLabel('Trains as')).toHaveValue('none');
    await edit.getByLabel('Trains as').selectOption({ label: 'Roman' });
    await edit.getByRole('button', { name: 'Save member' }).click();
    await expect(edit).toBeHidden();
    await expect(members.getByRole('listitem').filter({ hasText: 'set by the stack variables' })).toContainText('trains as Roman');
    await page.goto(ATHLETES);
    await expect(list(page).getByRole('listitem').filter({ hasText: 'Roman' })).toContainText('you');

    // Kim, a member: reads the athletes, sets anyone's loads, renames their own athlete and nobody else's, adds and removes nobody.
    const kim = api.as('kim', 'kim-password');
    const roman = first.athletes.length ? (await athletes(api)).athletes.find(item => item.name === 'Roman')! : undefined;
    expect((await kim.put(`/api/v1/athletes/${roman!.id}/loads`, { loads: 'women' })).status).toBe(200);
    expect((await kim.put(`/api/v1/athletes/${roman!.id}`, { name: 'Not Mine' })).status).toBe(403);
    expect((await kim.put(`/api/v1/athletes/${first.athletes[0].id}`, { name: 'Kimberly' })).status).toBe(200);
    expect((await kim.post('/api/v1/athletes', { id: 'x1', name: 'Extra' })).status).toBe(403);
  });
});
