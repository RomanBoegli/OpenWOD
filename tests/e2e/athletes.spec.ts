import type { Browser, Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { ADMIN, expect, serverOnly, test, waitsForItsScreen, type Api } from './fixtures';
import { advance, PLAYER, ready } from './helpers';

/**
 * Athletes (LIB-10, LIB-11, ENG-17, UI-36 to UI-38): the people who train, who is on which lane, and what is kept for
 * each of them. The tests that drive the page alone run in both shapes; the ones that need a second device or a login
 * run against the household server.
 */
const ATHLETES = '/#/athletes';
const list = (page: Page) => page.getByRole('list', { name: 'Athletes', exact: true });
/** What the page shows is what the household holds: nothing waits to be stored. */
const stored = (page: Page) => expect(page.locator('[data-athlete-changes]')).toHaveAttribute('data-athlete-changes', '0');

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
    // The page also shows who trains on this device, as every Start does.
    await page.getByRole('button', { name: 'Who trains: Who trains?' }).click();
    await page.getByRole('dialog', { name: 'Who trains' }).getByRole('group', { name: 'Lane B' }).getByRole('button', { name: 'Benjamin' }).click();
    await page.getByRole('dialog', { name: 'Who trains' }).getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('button', { name: 'Who trains: Nobody and Benjamin' })).toBeVisible();
    // The header leads here from every page.
    await page.goto('/');
    await page.getByRole('link', { name: 'Athletes', exact: true }).click();
    await expect(list(page).getByRole('listitem')).toHaveText([/^Anna/, /^Benjamin/]);
  });
});

const OVERVIEW = '/#/wod/partner-circuit';
const LOGBOOK = '/#/settings/logbook';
const flush = (page: Page) => page.evaluate(() => window.__openwodTest!.flushCheckpoints());
/** The lineup control inside `within` (a card, the workout's page, the player), whatever it reads. */
const lineup = (within: Page | Locator) => within.getByRole('button', { name: /^Who trains: / });
const station = (page: Page, role: 'A' | 'B') => page.getByRole('region', { name: `Athlete ${role} station` });
const rows = (page: Page) => page.getByRole('list', { name: 'Sessions' }).getByRole('listitem');

/** Adds the athletes on their page, in the order given. */
async function household(page: Page, ...names: string[]) {
  await page.goto(ATHLETES);
  for (const name of names) await addAthlete(page, name);
}
/** Opens the lineup from the control in `within` and puts the athletes on the lanes: an empty name is nobody. */
async function pick(page: Page, within: Page | Locator, lanes: { A?: string; B?: string }) {
  await lineup(within).click();
  const dialog = page.getByRole('dialog', { name: 'Who trains' });
  for (const role of ['A', 'B'] as const) {
    const name = lanes[role];
    if (name === undefined) continue;
    const choice = dialog.getByRole('group', { name: `Lane ${role}` }).getByRole('button', { name: name || 'Nobody', exact: true });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  }
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
}
/** Plays the partner circuit from its ready screen to the end. */
async function playThrough(page: Page) {
  await page.getByRole('button', { name: 'Start workout', exact: true }).click();
  await advance(page, 25 * 60_000);
  await expect(page.getByRole('status')).toHaveText('Workout complete');
}

test.describe('who trains', () => {
  test('AT-48: two athletes on the lanes, Start in one tap, their names on the stations and in the logbook, also after a reload', async ({ page }) => {
    await household(page, 'Anna', 'Ben');
    await page.goto('/');
    const card = page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Partner Circuit', exact: true }) });
    // Nobody is picked yet, and the control says so.
    await expect(lineup(card)).toHaveText('Who trains?');
    await pick(page, card, { A: 'Anna', B: 'Ben' });
    await expect(lineup(card)).toHaveText('Anna · Ben');
    // An athlete picked for the other lane changes places with whoever was there.
    await pick(page, card, { B: 'Anna' });
    await expect(lineup(card)).toHaveText('Ben · Anna');
    await pick(page, card, { A: 'Anna' });
    await expect(lineup(card)).toHaveText('Anna · Ben');
    // The lineup is the device's: every card shows it, a solo one its lane A alone.
    const solo = page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Fran', exact: true }) });
    await expect(lineup(solo)).toHaveText('Anna');

    // One tap on Start: the session begins, and the lanes carry the names.
    await card.getByRole('link', { name: 'Start Partner Circuit' }).click();
    await ready(page);
    await expect(page.getByRole('status')).toHaveText('Get ready');
    await advance(page, 10_000);
    await expect(station(page, 'A')).toContainText('Anna');
    await expect(station(page, 'B')).toContainText('Ben');
    await expect(lineup(page)).toHaveCount(0);

    // The session keeps who trains through a reload, whatever the device's lineup has become meanwhile.
    await advance(page, 5000);
    await flush(page);
    await page.evaluate(() => localStorage.removeItem('openwod.lineup.v1'));
    await page.reload();
    await ready(page);
    const prompt = page.getByRole('dialog', { name: 'Interrupted session' });
    await expect(prompt).toBeVisible();
    await expect(station(page, 'A')).toContainText('Anna');
    await expect(station(page, 'B')).toContainText('Ben');
    await prompt.getByRole('button', { name: 'Resume' }).click();
    await advance(page, 25 * 60_000);
    await expect(page.getByRole('status')).toHaveText('Workout complete');

    await page.goto(LOGBOOK);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).getByTestId('trained')).toHaveText('Anna · Ben');
    // The device itself has no lineup any more: a new session would name nobody.
    await page.goto(OVERVIEW);
    await expect(lineup(page)).toHaveText('Who trains?');
  });

  test('a household without athletes is as it was: no lineup control, the lanes of the settings, a session that names nobody', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Pick your next session' })).toBeVisible();
    await expect(lineup(page)).toHaveCount(0);
    await page.goto(PLAYER); await ready(page);
    await expect(lineup(page)).toHaveCount(0);
    await expect(station(page, 'A')).toContainText('Athlete A');
    await playThrough(page);
    await page.goto(LOGBOOK);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).getByTestId('trained')).toHaveCount(0);
    await expect(page.getByLabel('Trained by')).toHaveCount(0);
    // The names of the lanes are set in Settings for as long as there is no athlete.
    await page.goto('/#/settings');
    await expect(page.getByLabel('Athlete A')).toBeVisible();
    await household(page, 'Anna');
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible();
    await expect(page.getByLabel('Athlete A')).toHaveCount(0);
  });

  test('AT-50: athletes are assigned to one logged session and to every unassigned one, none reads Corrected, and the filter finds them', async ({ page }) => {
    // Three sessions from before anybody was an athlete.
    await page.goto(PLAYER); await ready(page);
    await playThrough(page);
    for (let again = 0; again < 2; again++) {
      await page.getByRole('button', { name: 'Train again' }).click();
      await expect(page.getByRole('status')).toHaveText('Ready when you are');
      await playThrough(page);
    }
    await household(page, 'Anna', 'Ben');
    await page.goto(LOGBOOK);
    await expect(rows(page)).toHaveCount(3);
    // Only what the household holds can be assigned: each row has reached it.
    await expect(page.getByText('Not yet uploaded')).toHaveCount(0);
    await expect(rows(page).getByTestId('trained')).toHaveCount(0);

    await rows(page).first().getByRole('button', { name: 'Assign athletes' }).click();
    const one = page.getByRole('dialog', { name: 'Who trained in “Partner Circuit”?' });
    await one.getByLabel('Lane A').selectOption({ label: 'Anna' });
    await one.getByLabel('Lane B').selectOption({ label: 'Ben' });
    await one.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(one).toBeHidden();
    await expect(rows(page).first().getByTestId('trained')).toHaveText('Anna · Ben');

    await page.getByLabel('Trained by').selectOption({ label: 'Nobody assigned' });
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Assign these 2 sessions' }).click();
    const all = page.getByRole('dialog', { name: 'Who trained in these 2 sessions?' });
    await all.getByLabel('Lane A').selectOption({ label: 'Ben' });
    await all.getByRole('button', { name: 'Assign 2 sessions' }).click();
    await expect(all).toBeHidden();
    await expect(page.getByText('Every session names who trained.')).toBeVisible();

    await page.getByLabel('Trained by').selectOption({ label: 'Anna' });
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).getByTestId('trained')).toHaveText('Anna · Ben');
    await page.getByLabel('Trained by').selectOption({ label: 'Ben' });
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).getByTestId('trained')).toHaveText(['Anna · Ben', 'Ben', 'Ben']);
    await page.getByLabel('Trained by').selectOption({ label: 'Everybody' });
    await expect(rows(page)).toHaveCount(3);
    // Saying who trained is no score correction.
    await expect(page.getByText('Corrected')).toHaveCount(0);
    // It holds after a reload: the household keeps it.
    await page.reload();
    await expect(rows(page).getByTestId('trained')).toHaveText(['Anna · Ben', 'Ben', 'Ben']);
  });
});

test.describe('what is kept for an athlete', () => {
  test('AT-51: a workout’s page shows an athlete’s best, last results and trend; an ended run does not count, and an edited block starts anew', async ({ page }) => {
    const FRAN = '/#/wod/fran';
    /** Plays Fran from its ready screen: each of its six sets takes `seconds`, and the clock stops with the last Done. */
    const playFran = async (seconds: number) => {
      await page.getByRole('button', { name: 'Start workout', exact: true }).click();
      await advance(page, 10_000);
      for (let set = 0; set < 6; set++) { await advance(page, seconds * 1000); await page.getByTestId('done').click(); }
      await expect(page.getByRole('status')).toHaveText('Workout complete');
    };
    const bests = page.getByRole('group', { name: 'Bests of Anna' });
    const last = bests.getByRole('list', { name: 'Last results' }).getByRole('listitem');

    await household(page, 'Anna');
    await page.goto(FRAN);
    await pick(page, page, { A: 'Anna' });
    // Nothing done yet: the page says so, and has no best to show.
    await expect(bests).toContainText('Not done yet');
    await expect(bests).toContainText('None yet');
    await page.goto('/#/wod/fran/play'); await ready(page);
    await playFran(40);
    for (const seconds of [35, 45]) {
      await page.getByRole('button', { name: 'Train again' }).click();
      await expect(page.getByRole('status')).toHaveText('Ready when you are');
      await playFran(seconds);
    }
    // A fourth run, ended with Finish block after twenty seconds: quicker than any, and no best.
    await page.getByRole('button', { name: 'Train again' }).click();
    await expect(page.getByRole('status')).toHaveText('Ready when you are');
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 10_000);
    await advance(page, 20_000);
    await page.getByTestId('finish').click();
    await expect(page.getByRole('status')).toHaveText('Workout complete');

    await page.goto(FRAN);
    await expect(bests).toContainText('Done 4×');
    await expect(bests.getByTestId('best')).toHaveText('03:30');
    await expect(last).toHaveText([/^00:20.*ended early$/, /^04:30/, /^03:30/, /^04:00/]);
    await expect(bests.getByRole('img', { name: /^Trend of 21-15-9: 3 results, from 04:00 on .* to 04:30 on / })).toBeVisible();

    // The block is edited (another cap): what was scored before is history, and the best starts anew.
    await page.goto('/#/wod/fran/edit');
    await page.getByLabel('Time cap').fill('9:00');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Fran' })).toBeVisible();
    await expect(bests).toContainText('None yet');
    await expect(bests.getByTestId('best')).toHaveCount(0);
    await expect(bests.getByRole('img')).toHaveCount(0);
    await expect(last).toHaveText([/earlier version$/, /earlier version$/, /earlier version$/, /earlier version$/]);
    await page.goto('/#/wod/fran/play'); await ready(page);
    await playFran(50);
    await page.goto(FRAN);
    await expect(bests.getByTestId('best')).toHaveText('05:00');
    await expect(last.first()).toHaveText(/^05:00/);
    await expect(bests).toContainText('Done 5×');
  });

  test('AT-52: a level picked in the training view shows alone from then on, a max turns a percentage into a weight, and the CSV has a row per session with both athletes', async ({ page }) => {
    await household(page, 'Anna', 'Ben');
    await page.goto(OVERVIEW);
    await pick(page, page, { A: 'Anna', B: 'Ben' });
    await page.goto(PLAYER); await ready(page);
    // Kettlebell swings are written with three levels: nobody has chosen one, so Ben's station shows them all.
    const levels = station(page, 'B').getByRole('group', { name: 'Load level' });
    await expect(levels.getByRole('button')).toHaveText(['L12', 'M16', 'H24']);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 12_000);
    await levels.getByRole('button', { name: 'Heavy, 24 kg' }).click();
    const chosen = station(page, 'B').getByRole('button', { name: 'Heavy, 24 kg. Change level' });
    await expect(chosen).toHaveText('H24 kg');
    await stored(page);
    await expect(levels).toHaveCount(0);
    // The choice is Ben's: when the lanes change and the swings are Anna's, every level shows again.
    await advance(page, 60_000);
    await expect(station(page, 'A').getByTestId('movement-A')).toHaveText('Kettlebell Swings');
    await expect(station(page, 'A').getByRole('group', { name: 'Load level' }).getByRole('button')).toHaveText(['L12', 'M16', 'H24']);
    await advance(page, 25 * 60_000);
    await expect(page.getByRole('status')).toHaveText('Workout complete');

    // The session reaches the household before the page is loaded anew: a reload in the middle of its upload would
    // leave it waiting for the outbox's next try, and the logbook is read further down.
    await page.goto(LOGBOOK);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText('Not yet uploaded')).toHaveCount(0);
    // The next session, after a reload: the household kept the level.
    await page.goto(PLAYER); await ready(page);
    await page.reload(); await ready(page);
    await expect(page.getByRole('status')).toHaveText('Ready when you are');
    await expect(station(page, 'B').getByRole('button', { name: 'Heavy, 24 kg. Change level' })).toBeVisible();
    // A tap on it brings the other levels back, and another one is remembered instead.
    await station(page, 'B').getByRole('button', { name: 'Heavy, 24 kg. Change level' }).click();
    await expect(levels.getByRole('button', { name: 'Heavy, 24 kg' })).toHaveAttribute('aria-pressed', 'true');
    await levels.getByRole('button', { name: 'Light, 12 kg' }).click();
    await expect(station(page, 'B').getByRole('button', { name: 'Light, 12 kg. Change level' })).toHaveText('L12 kg');
    await stored(page);
    // The workout's page reads the same, lane by lane.
    await page.goto(OVERVIEW);
    await expect(page.getByRole('button', { name: 'Light, 12 kg. Change level' }).first()).toBeVisible();

    // A one-rep max: the pause front squat is written as 60, 65 and 70 % of it, and Anna has none yet.
    const SQUAT = '/#/wod/pause-front-squat-6x3';
    await page.goto(SQUAT);
    await expect(page.getByRole('heading', { level: 1, name: 'Pause Front Squat 6 × 3' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Blocks' })).toContainText('% 1RM');
    await page.goto(ATHLETES);
    await list(page).getByRole('link', { name: 'Anna', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Anna' })).toBeVisible();
    // The page lists the movement as one the library asks a percentage of.
    await page.getByRole('group', { name: 'Movements without a max' }).getByRole('button', { name: 'Pause Front Squat' }).click();
    const max = page.getByRole('dialog', { name: 'One-rep max of Pause Front Squat' });
    await max.getByLabel('Weight in kg').fill('100');
    await max.getByRole('button', { name: 'Add max' }).click();
    await expect(max).toBeHidden();
    await expect(page.getByRole('list', { name: 'One-rep maxes' }).getByTestId('max')).toHaveText('100 kg');
    await expect(page.getByRole('group', { name: 'Movements without a max' }).getByRole('button', { name: 'Pause Front Squat' })).toHaveCount(0);
    await stored(page);
    // Now every level reads as the weight it comes to, with its percentage, on the page and in the training view.
    await page.goto(SQUAT);
    await expect(page.getByRole('button', { name: 'Heavy, 70 kg, 70 %' }).first()).toBeVisible();
    await expect(page.getByRole('list', { name: 'Blocks' })).not.toContainText('% 1RM');
    await page.goto(`${SQUAT}/play`); await ready(page);
    await expect(page.getByRole('region', { name: 'Station' }).getByRole('group', { name: 'Load level' }).getByRole('button')).toHaveText(['L60 kg60 %', 'M65 kg65 %', 'H70 kg70 %']);

    // The logbook as a CSV file: the one session played, with both athletes.
    await page.goto(LOGBOOK);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText('Not yet uploaded')).toHaveCount(0);
    await page.goto('/#/settings');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Logbook as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^openwod-logbook-\d{4}-\d\d-\d\d\.csv$/);
    const lines = (await readFile(await file.path(), 'utf8')).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    expect(lines[0]).toBe('"Date","Workout","Athlete A","Athlete B","Outcome","Active time","Score"');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^"\d{4}-\d\d-\d\d \d\d:\d\d","Partner Circuit","Anna","Ben","Completed","0:\d\d:\d\d",""$/);
  });

  test('an athlete’s page holds what is kept for them: totals, bests, one-rep maxes with their history, load levels, and their own CSV', async ({ page }) => {
    await household(page, 'Anna');
    await page.goto('/#/wod/fran');
    await pick(page, page, { A: 'Anna' });
    // A level for the thrusters, picked on the workout's page: Anna is shown the men's amounts until that is changed.
    await page.getByRole('button', { name: 'Heavy, 43 kg' }).first().click();
    await expect(page.getByRole('button', { name: 'Heavy, 43 kg. Change level' }).first()).toBeVisible();
    await stored(page);
    await page.goto('/#/wod/fran/play'); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 10_000);
    for (let set = 0; set < 6; set++) { await advance(page, 40_000); await page.getByTestId('done').click(); }
    await expect(page.getByRole('status')).toHaveText('Workout complete');

    await page.goto(ATHLETES);
    await list(page).getByRole('link', { name: 'Anna', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Anna' })).toBeVisible();
    await expect(page).toHaveURL(/#\/athletes\/[^/]+$/);
    const totals = page.getByRole('definition');
    await expect(totals).toHaveText(['1', '04:00', 'today']);
    const done = page.getByRole('list', { name: 'Workouts done' }).getByRole('listitem').filter({ hasText: 'Fran' });
    await expect(done).toContainText('Done once');
    await expect(done.getByTestId('best')).toHaveText('04:00');
    await expect(page.getByRole('list', { name: 'Recent sessions' }).getByRole('listitem')).toHaveText([/Fran.*04:00/]);

    // Whose loads she is shown, changed here: the workout's page follows.
    await page.getByRole('radiogroup', { name: 'Loads shown for Anna' }).getByText('Women', { exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: 'Loads shown for Anna' }).getByRole('radio', { name: 'Women' })).toBeChecked();

    // The level picked for the thrusters is listed, changes here, and is cleared here.
    const levels = page.getByRole('list', { name: 'Load levels' });
    await expect(levels.getByRole('listitem')).toHaveText([/^Thrusters/]);
    await expect(page.getByRole('radiogroup', { name: 'Level for Thrusters' }).getByRole('radio', { name: 'Heavy' })).toBeChecked();
    await page.getByRole('radiogroup', { name: 'Level for Thrusters' }).getByText('Light', { exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: 'Level for Thrusters' }).getByRole('radio', { name: 'Light' })).toBeChecked();
    await stored(page);
    await page.goto('/#/wod/fran');
    await expect(page.getByRole('button', { name: 'Light, 15 kg. Change level' }).first()).toBeVisible();
    // The solo station reads the same: her amount at her level, alone, where it read every level with the women's in brackets.
    await page.goto('/#/wod/fran/play'); await ready(page);
    await expect(page.getByRole('region', { name: 'Station' }).getByRole('button', { name: 'Light, 15 kg. Change level' })).toHaveText('L15 kg');
    await page.goto(ATHLETES);
    await list(page).getByRole('link', { name: 'Anna', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Anna' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear the level for Thrusters' }).click();
    await expect(page.getByText('No level picked yet.')).toBeVisible();

    // One-rep maxes: a movement found in the catalogue, a newer max that becomes the current one, and the earlier one kept.
    await page.getByRole('button', { name: 'Add max', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add a one-rep max' });
    await add.getByRole('combobox', { name: 'Movement' }).fill('back squ');
    await add.getByRole('option', { name: /^Back Squat/ }).first().click();
    await expect(add.getByRole('combobox', { name: 'Movement' })).toHaveValue('Back Squat');
    await add.getByLabel('Weight in kg').fill('80');
    await add.getByLabel('Lifted on').fill('2026-11-01');
    await add.getByRole('button', { name: 'Add max' }).click();
    await expect(add).toBeHidden();
    const maxes = page.getByRole('list', { name: 'One-rep maxes' });
    await expect(maxes.getByTestId('max')).toHaveText('80 kg');
    await page.getByRole('button', { name: 'Add a max for Back Squat' }).click();
    const newer = page.getByRole('dialog', { name: 'One-rep max of Back Squat' });
    await newer.getByLabel('Weight in kg').fill('85');
    await newer.getByRole('button', { name: 'Add max' }).click();
    await expect(newer).toBeHidden();
    await expect(maxes.getByTestId('max')).toHaveText('85 kg');
    await expect(maxes.getByRole('img', { name: /^One-rep max of Back Squat: 2 results, from 80 kg on / })).toBeVisible();
    await maxes.getByText('2 entries').click();
    await maxes.getByRole('button', { name: /^Remove the max of / }).first().click();
    await page.getByRole('dialog', { name: 'Remove this max?' }).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(maxes.getByTestId('max')).toHaveText('80 kg');
    await stored(page);

    // Her own logbook as CSV, and a new name.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Logbook as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^openwod-logbook-anna-\d{4}-\d\d-\d\d\.csv$/);
    expect((await readFile(await file.path(), 'utf8')).trimEnd().split('\r\n')).toHaveLength(2);
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByRole('dialog', { name: 'Rename Anna' }).getByLabel('Name').fill('Annabel');
    await page.getByRole('dialog', { name: 'Rename Anna' }).getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Annabel' })).toBeVisible();
    await stored(page);
    // It all holds after a reload, and an address of nobody says so.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Annabel' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'One-rep maxes' }).getByTestId('max')).toHaveText('80 kg');
    await page.goto('/#/athletes/nobody-here');
    await expect(page.getByText('That athlete is not in this household.')).toBeVisible();
  });
});

test.describe('who trains, across devices', () => {
  serverOnly();
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
  async function secondDevice(browser: Browser, page: Page, api: Api) {
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin, userAgent: MAC });
    await context.addInitScript(value => { window.__openwodScope = value; }, api.scope);
    return { context, mac: waitsForItsScreen(await context.newPage()) };
  }

  test('AT-49: a session handed to another device keeps its lineup, and that device keeps its own', async ({ page, browser, api }) => {
    await household(page, 'Anna', 'Ben');
    const { context, mac } = await secondDevice(browser, page, api);
    try {
      // The second device has a lineup of its own: Ben alone.
      await mac.goto(OVERVIEW);
      await pick(mac, mac, { A: 'Ben' });
      await expect(lineup(mac)).toHaveText('Ben · nobody');
      await mac.goto('/');
      await expect(mac.getByRole('heading', { level: 1, name: 'Pick your next session' })).toBeVisible();

      await page.goto(OVERVIEW);
      await pick(page, page, { A: 'Anna', B: 'Ben' });
      await page.getByRole('link', { name: 'Start workout' }).click();
      await ready(page);
      await advance(page, 10_000);
      await advance(page, 65_000);
      await flush(page);

      await mac.evaluate(() => window.dispatchEvent(new Event('focus')));
      const offer = mac.getByRole('status', { name: 'Session on another device' });
      await offer.getByRole('button', { name: 'Continue here' }).click();
      await ready(mac);
      const arrival = mac.getByRole('dialog', { name: 'Continued session' });
      await expect(arrival).toBeVisible();
      // The lanes are the session's, not this device's.
      await expect(station(mac, 'A')).toContainText('Anna');
      await expect(station(mac, 'B')).toContainText('Ben');
      await arrival.getByRole('button', { name: 'Resume' }).click();
      await advance(mac, 25 * 60_000);
      await expect(mac.getByRole('status')).toHaveText('Workout complete');
      await expect.poll(async () => (await api.get<{ sessions: { athletes?: { A?: { name: string }; B?: { name: string } } }[] }>('/api/v1/sessions')).sessions.map(session => [session.athletes?.A?.name, session.athletes?.B?.name])).toEqual([['Anna', 'Ben']]);
      // What this device remembers for its own sessions is as it was.
      await mac.goto(OVERVIEW);
      await expect(lineup(mac)).toHaveText('Ben · nobody');
    } finally { await context.close(); }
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
