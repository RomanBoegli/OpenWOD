import { expect, test } from '../fixtures';

// The static site has no server and uploads nothing; its pages must not talk as if it did.
const SERVER_WORDING = /household server|\bservers?\b|upload/i;

test.describe('static wording', () => {
  for (const [name, path, heading] of [['library', '/', /./], ['Settings → General', '/#/settings/general', /./], ['Logbook', '/#/settings/logbook', 'Make it yours']] as const) {
    test(`${name} never mentions a server or an upload`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      if (path === '/#/settings/general') await expect(page.getByRole('region', { name: 'This browser' })).toBeVisible();
      if (path === '/') await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').first()).toBeVisible();
      expect(await page.locator('body').innerText()).not.toMatch(SERVER_WORDING);
    });
  }

  // The remote (ENG-16) reaches a session through the household server, which the static site does not have.
  test('the remote says that it has nothing to reach, and a session offers none', async ({ page }) => {
    await page.goto('/#/remote');
    await expect(page.getByRole('region', { name: 'Remote' })).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText('keeps everything in this browser');
    expect(await page.locator('body').innerText()).not.toMatch(SERVER_WORDING);
    await page.goto('/#/wod/fran/play');
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Remote/ })).toHaveCount(0);
  });
});
