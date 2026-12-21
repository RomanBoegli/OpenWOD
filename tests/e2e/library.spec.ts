import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { BUNDLED, partnerCircuit, bundledCount, ready, communityFile, openFilters, ownFile, fact } from './helpers';
import { serialiseWorkoutFile } from '../../packages/domain/src';
import { bundledWorkouts } from '../../packages/domain/src/bundled';

test.describe('library', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor(); });

  test('lists bundled workouts, filters them and starts the chosen one through the player', async ({ page }) => {
    const list = page.getByRole('list', { name: 'Workouts' });
    await expect(list.getByRole('listitem')).toHaveCount(BUNDLED);
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('friendly competition');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Partner Circuit');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await openFilters(page);
    const chip = (group: string, name: string) => page.getByRole('group', { name: group }).getByRole('button', { name, exact: true });
    await chip('Duration', 'Over 40 min').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ duration: ['long'] }));
    await expect(list).toContainText('Full Body Partner Workout');
    await expect(list).toContainText('HYROX Pace Intervals');
    await chip('Duration', 'Up to 20 min').click(); // Accumulative: both buckets now match.
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ duration: ['long', 'short'] }));
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await chip('Equipment', 'Exercise Mat').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ equipment: ['Exercise Mat'] }));
    await chip('Athletes', 'Solo').click(); // Groups narrow each other: the partner workout drops out.
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ equipment: ['Exercise Mat'], participants: 1 }));
    await expect(list).toContainText('Dumbbell Full Body Crunch');
    await expect(list).not.toContainText('Full Body Partner Workout');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await chip('Difficulty', 'Light').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ difficulty: [1] }));
    await chip('Difficulty', 'Light').click();
    await chip('Athletes', 'Solo').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledWorkouts.filter(workout => workout.participants === 1).length);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('link', { name: 'Start Full Body Partner Workout' }).click();
    await ready(page);
    // Start on the card begins the session at once: no second Start on the player.
    await expect(page).toHaveURL(/#\/wod\/full-body-partner\/play$/);
    await expect(page.getByRole('status')).toHaveText('Get ready');
    await page.evaluate(() => window.__openwodTest!.advance(310_000));
    await expect(page.getByRole('status')).toHaveText('Next block · ready?');
    await page.getByRole('button', { name: 'Start next block' }).click();
    await expect(page.getByTestId('movement-A')).toHaveText('Air Squats');
    await page.evaluate(() => window.__openwodTest!.advance(240_000));
    await expect(page.getByTestId('movement-A')).toHaveText('Dumbbell Thrusters');
    await expect(page.getByTestId('movement-B')).toHaveText('Air Squats');
  });

  test('imports into the editor as an unsaved draft, saves it to a device library that survives reload, then removes it', async ({ page }) => {
    await page.locator('input[type=file]').setInputFiles(communityFile());
    await page.getByRole('dialog', { name: 'Preview your WOD' }).getByRole('button', { name: 'Edit before saving' }).click();
    await expect(page).toHaveURL(/#\/draft\/import-community-circuit$/);
    await expect(page.getByRole('main')).toContainText('Read from community.wod.yaml');
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Community circuit');
    await expect(page.getByRole('status', { name: 'Movements not in your catalogue' })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Drafts' })).toContainText('Imported from community.wod.yaml');
    await page.getByRole('link', { name: 'Continue editing' }).click();
    await page.getByRole('button', { name: 'Save to library' }).click();
    await expect(page).toHaveURL(/#\/wod\/community-circuit$/);
    await page.goto('/');
    const list = page.getByRole('list', { name: 'Workouts' });
    await expect(list.getByRole('listitem')).toHaveCount(BUNDLED + 1);
    await expect(list).toContainText('Community circuit');
    await page.reload();
    await expect(list.getByRole('listitem')).toHaveCount(BUNDLED + 1);
    await page.getByRole('link', { name: 'Start Community circuit' }).click();
    await ready(page);
    await expect(page.getByRole('status')).toHaveText('Get ready');
    await expect(page.getByTestId('movement-A')).toHaveText('Row');
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'End session' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Community circuit');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export WOD' }).click();
    expect((await download).suggestedFilename()).toBe('community-circuit.wod.yaml');
    await page.getByRole('link', { name: 'Back to workout overview' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Community circuit');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Remove workout' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(BUNDLED);
    await page.goto('/#/wod/partner-circuit-2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workout not found');
    await expect(page.getByRole('main')).toContainText('No workout with the ID “partner-circuit-2”');
  });

  test('LIB-06: finds workouts by author, typos included, and filters them with the Author chips', async ({ page }) => {
    const list = page.getByRole('list', { name: 'Workouts' });
    const chip = (group: string, name: string) => page.getByRole('group', { name: group }).getByRole('button', { name, exact: true });
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('crosfit');
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ query: 'crosfit' }));
    await expect(list).toContainText('Fran');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await openFilters(page);
    await chip('Author', 'Coach programming').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ authors: ['Coach programming'] }));
    await chip('Athletes', 'Pair').click();
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ authors: ['Coach programming'], participants: 2 }));
    await chip('Author', 'OpenWOD').click(); // Any of the chosen authors.
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ authors: ['Coach programming', 'OpenWOD'], participants: 2 }));
  });

  test('sorts by date added: the workout that joined last comes first, bundled ones follow by title', async ({ page }) => {
    for (const [title, id] of [['Aaa First', 'aaa-first'], ['Zzz Second', 'zzz-second']] as const) {
      await page.locator('input[type=file]').setInputFiles(ownFile(title, id));
      await page.getByRole('dialog', { name: 'Preview your WOD' }).getByRole('button', { name: 'Save and edit' }).click();
      await expect(page).toHaveURL(/#\/wod\/[^/]+\/edit$/);
      await page.goto('/');
      await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    }
    await openFilters(page);
    await page.getByLabel('Sort').selectOption('newest');
    const titles = page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').getByRole('heading', { level: 2 });
    await expect(titles).toHaveCount(BUNDLED + 2);
    await expect(titles.nth(0)).toHaveText('Zzz Second');
    await expect(titles.nth(1)).toHaveText('Aaa First');
    await expect(titles.nth(2)).toHaveText(bundledWorkouts.map(workout => workout.title).sort((a, b) => a.localeCompare(b, 'en'))[0]);
    await page.reload(); // The sort survives within the browser session.
    await expect(titles.nth(0)).toHaveText('Zzz Second');
  });

  test('a workout’s page splits its time into active and rest, and counts blocks, movements and equipment', async ({ page }) => {
    await page.goto('/#/wod/partner-circuit');
    const facts = page.getByLabel('At a glance');
    await expect(facts.locator('dt')).toHaveText(['Total time', 'Active time', 'Rest time', 'Blocks', 'Movements', 'Equipment']);
    await expect(fact(facts, 'Total time')).toHaveText('19:50');
    await expect(fact(facts, 'Active time')).toHaveText('13:20');
    await expect(fact(facts, 'Rest time')).toHaveText('06:30'); // 2:30 of transitions and 4:00 between rounds.
    await expect(fact(facts, 'Blocks')).toHaveText('1');
    await expect(fact(facts, 'Equipment')).toHaveText(/^\d+$/);
    // A capped workout states its cap as the time, plainly, as its library card does.
    await page.goto('/#/wod/fran');
    await expect(fact(facts, 'Total time')).toHaveText('10:00');
    await expect(fact(facts, 'Active time')).toHaveText('10:00');
    await expect(fact(facts, 'Rest time')).toHaveText('00:00');
  });

  test('an unknown address shows the not-found page with a way back', async ({ page }) => {
    await page.goto('/#/nowhere');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await page.getByRole('main').getByRole('link', { name: 'Back to the library' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pick your next session');
  });

  test('writes a workout with an AI assistant: the guide to copy, a pasted answer to preview and save (SHR-07)', async ({ page }) => {
    await page.getByRole('button', { name: 'Create with AI' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create a WOD with AI' });
    await dialog.getByText('Show the guide').click();
    await expect(dialog.getByLabel('Authoring guide')).toContainText('format: openwod.workout');
    await expect(dialog.getByLabel('Authoring guide')).toContainText('Dumbbell Sumo Squats');
    await dialog.getByRole('button', { name: 'Copy guide' }).click();
    await expect(dialog.getByRole('status')).toHaveText(/Copied|blocked copying/);
    await dialog.getByLabel('Assistant’s answer').fill('```yaml\nformat: openwod.workout\nformatVersion: 3\nworkout: {}\n```');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByRole('dialog', { name: 'Preview your WOD' });
    await expect(preview.getByRole('alert')).toContainText('/workout: must have required property');
    await preview.getByRole('button', { name: 'Back to the answer' }).click();
    const file = serialiseWorkoutFile({ ...partnerCircuit, id: 'assistant-circuit', title: 'Assistant circuit', sharing: undefined });
    await dialog.getByLabel('Assistant’s answer').fill(`Assumed twenty seconds of rest between stations.\n\n\`\`\`yaml\n${file}\`\`\``);
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(preview).toContainText('Assistant circuit');
    await preview.getByRole('button', { name: 'Save and edit' }).click();
    await expect(page).toHaveURL(/#\/wod\/assistant-circuit\/edit$/);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Assistant circuit');
  });

  test('rejects invalid, newer and pre-release files without touching the library', async ({ page }) => {
    await page.locator('input[type=file]').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"openwod.workout","formatVersion":99}') });
    await expect(page.getByRole('alert')).toContainText('newer than this app');
    await page.getByRole('button', { name: 'Close import preview' }).click();
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem')).toHaveCount(BUNDLED);
    await page.locator('input[type=file]').setInputFiles({ name: 'old.wod.yaml', mimeType: 'application/yaml', buffer: Buffer.from(serialiseWorkoutFile(partnerCircuit).replace('formatVersion: 3', 'formatVersion: 2')) });
    await expect(page.getByRole('alert')).toContainText('no longer read');
    await page.getByRole('button', { name: 'Close import preview' }).click();
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem')).toHaveCount(BUNDLED);
  });

  test('follows the system colour scheme and honours an explicit choice across reloads', async ({ page }) => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(theme).toBe('light');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(243, 245, 238)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(theme).toBe('dark');
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).check();
    await expect.poll(theme).toBe('light');
    await page.goto('/');
    await page.reload();
    await expect.poll(theme).toBe('light');
    expect(await page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'))).toBe('#f3f5ee');
  });
});

test.describe('the background (UI-39)', () => {
  const backdrop = (page: Page) => page.getByTestId('backdrop');
  /** The lights' animations, as the browser runs them: their state, and every property a keyframe of theirs sets. */
  const drift = (page: Page) => backdrop(page).evaluate(frame => frame.getAnimations({ subtree: true }).map(animation => ({
    state: animation.playState,
    moves: [...new Set((animation.effect as KeyframeEffect).getKeyframes().flatMap(keyframe => Object.keys(keyframe)).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)))],
  })));
  /** Where the first light stands at this moment. */
  const light = (page: Page) => backdrop(page).evaluate(frame => getComputedStyle(frame, '::before').transform);
  const DRIFTING = [{ state: 'running', moves: ['transform'] }, { state: 'running', moves: ['transform'] }];
  /** A test build holds the background at rest, so that no test pays for it: these tests ask for the drift a production build has. */
  const asksForTheDrift = (page: Page) => page.addInitScript(() => { window.__openwodDrift = true; });

  test('drifts behind every page by a transform alone, and is not there in the training view or on the remote', async ({ page, staticProject }) => {
    await asksForTheDrift(page);
    await page.goto('/');
    await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    await expect(backdrop(page)).toHaveCount(1);
    await expect.poll(() => drift(page)).toEqual(DRIFTING);
    // It moves: the light leaves the place it was first read at.
    const first = await light(page);
    await expect.poll(() => light(page)).not.toBe(first);
    // It takes no tap and no reader, and nothing of it can be scrolled to, on a narrow phone either.
    expect(await backdrop(page).evaluate(frame => [getComputedStyle(frame).pointerEvents, frame.getAttribute('aria-hidden')])).toEqual(['none', 'true']);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      // No wider than its window: Chromium on Linux keeps the scrollbar's 15 px out of the page, so the two are not equal there.
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `at ${width} px`).toBe(true);
    }
    // A page shorter than the screen stays without anything to scroll: the lights reach past the frame and are cut off by it.
    await page.goto('/#/timer');
    await page.getByRole('heading', { level: 1, name: 'Quick timer' }).waitFor();
    await expect.poll(() => drift(page)).toEqual(DRIFTING);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= document.documentElement.clientHeight)).toBe(true);
    // The training view has no lights, before Start and while the clock runs, and gets them back when it is left.
    await page.goto('/#/wod/fran/play'); await ready(page);
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible();
    await expect(backdrop(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await expect(page.locator('[data-performing=true] [data-wash]')).toBeVisible();
    await expect(backdrop(page)).toHaveCount(0);
    // The remote is drawn like the training view. The static shape has none, and says so on that address.
    await page.goto('/#/remote');
    await expect(staticProject ? page.getByRole('status').filter({ hasText: 'keeps everything in this browser' }) : page.getByRole('region', { name: 'Remote', exact: true })).toBeVisible();
    await expect(backdrop(page)).toHaveCount(0);
    await page.goto('/#/settings');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await expect.poll(() => drift(page)).toEqual(DRIFTING);
  });

  test('stands at rest under reduced motion, and in a test build that did not ask for the drift', async ({ page }) => {
    // As every other test loads it: the lights are there, held at their place of rest.
    await page.goto('/');
    await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    await expect(backdrop(page)).toHaveAttribute('data-held');
    expect(await drift(page)).toEqual([]);
    expect(await light(page)).toBe('none');
    // As a production build loads it for somebody who asked the system for less motion.
    await asksForTheDrift(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    await expect(backdrop(page)).not.toHaveAttribute('data-held');
    expect(await drift(page)).toEqual([]);
    expect(await light(page)).toBe('none');
    // The setting is followed while the page is open.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => drift(page)).toEqual(DRIFTING);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => drift(page)).toEqual([]);
  });
});
