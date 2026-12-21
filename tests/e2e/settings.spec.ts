import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { advance, BUNDLED, partnerCircuit, bundledCount, PLAYER, ready, openFilters } from './helpers';
import { serialiseWorkoutFile } from '../../packages/domain/src';

test.describe('settings and log', () => {
  test('logs a completed session and shows it on the card and the overview, sorted by longest ago', async ({ page }) => {
    await page.goto('/#/wod/karen/play'); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await page.evaluate(() => window.__openwodTest!.advance(10_000));
    await page.evaluate(() => window.__openwodTest!.advance(200_000));
    await page.getByTestId('done').click();
    await expect(page.getByRole('status')).toHaveText('Workout complete');
    await page.goto('/#/wod/karen');
    // A completed session needs no outcome chip; only Capped, Ended early and the like are shown.
    await expect(page.getByRole('region', { name: 'Past sessions' })).not.toContainText('Completed');
    await expect(page.getByRole('region', { name: 'Past sessions' })).toContainText('03:20 active');
    await expect(page.getByRole('main')).toContainText('Done once · today');
    await page.goto('/');
    await openFilters(page);
    await page.getByRole('combobox', { name: 'Sort' }).selectOption('longestAgo');
    const titles = page.getByRole('list', { name: 'Workouts' }).getByRole('heading', { level: 2 });
    await expect(titles.last()).toHaveText('Karen');
  });

  test('LIB-06: authors are master data: rename, merge, undo, delete and restore change what the library shows', async ({ page }) => {
    await page.goto('/#/settings/authors'); await page.getByRole('heading', { level: 1, name: 'Make it yours' }).waitFor();
    const list = page.getByRole('list', { name: 'Authors in the library' });
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await page.getByRole('button', { name: 'Rename CrossFit' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename CrossFit' });
    await rename.getByRole('textbox', { name: 'Name' }).fill('CrossFit HQ');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await expect(page.getByRole('list', { name: 'Merged author names' })).toContainText('crossfit → CrossFit HQ');
    await page.getByRole('checkbox', { name: 'Select Coach programming' }).check();
    await page.getByRole('checkbox', { name: 'Select OpenWOD' }).check();
    await page.getByRole('combobox', { name: 'Keep as' }).fill('Coaches');
    await page.getByRole('button', { name: 'Merge 2' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').filter({ hasText: 'Coaches' })).toContainText(String(bundledCount({ authors: ['Coach programming', 'OpenWOD'] })));
    await page.getByRole('list', { name: 'Merged author names' }).getByRole('listitem').filter({ hasText: 'openwod →' }).getByRole('button', { name: 'Undo' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await page.goto('/#/wod/fran');
    await expect(page.getByRole('main')).toContainText('By CrossFit HQ');
    await page.goto('/#/settings/authors');
    await page.getByRole('button', { name: 'Delete CrossFit HQ' }).click();
    await page.getByRole('dialog', { name: 'Delete CrossFit HQ?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('list', { name: 'Deleted authors' })).toContainText(`CrossFit HQ · ${bundledCount({ authors: ['CrossFit'] })} workouts without an author`);
    await page.goto('/#/wod/fran');
    await expect(page.getByRole('main')).not.toContainText('By CrossFit');
    await page.goto('/#/settings/authors');
    await page.getByRole('button', { name: 'Restore CrossFit HQ' }).click();
    await expect(list).toContainText('CrossFit HQ');
  });

  test('merges equipment names and creates, edits and removes a collection through the settings dialogs', async ({ page }) => {
    await page.goto('/#/settings/equipment'); await page.getByRole('heading', { level: 1, name: 'Make it yours' }).waitFor();
    await page.getByRole('checkbox', { name: 'Select Medicine Ball' }).check();
    await page.getByRole('checkbox', { name: 'Select Slam Ball' }).check();
    await page.getByRole('combobox', { name: 'Keep as' }).fill('Wall ball');
    await page.getByRole('button', { name: /^Merge/ }).click();
    // Typed in sentence case, kept in Title Case like every equipment name.
    await expect(page.getByRole('list', { name: 'Merged names' })).toContainText('Wall Ball');
    await page.getByRole('button', { name: 'Rename Wall Ball' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename Wall Ball' });
    await rename.getByRole('textbox', { name: 'Name' }).fill('Wallball');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await expect(page.getByRole('list', { name: 'Equipment in the library' })).toContainText('Wallball');
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Collections' }).click();
    await page.getByRole('button', { name: 'New collection' }).click();
    const dialog = page.getByRole('dialog', { name: 'New collection' });
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Short and sharp');
    await dialog.getByRole('group', { name: 'Workouts in this collection' }).getByRole('button', { name: 'Karen', exact: true }).click();
    await dialog.getByRole('group', { name: 'Workouts in this collection' }).getByRole('button', { name: 'Fran', exact: true }).click();
    await dialog.getByRole('button', { name: 'Create collection' }).click();
    await expect(page.getByRole('list', { name: 'Collections' })).toContainText('Short and sharp');
    await page.getByRole('button', { name: 'Edit collection Short and sharp' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Short and sharp' });
    await edit.getByRole('textbox', { name: 'Description' }).fill('Under ten minutes');
    await edit.getByRole('button', { name: 'Save collection' }).click();
    await expect(page.getByRole('list', { name: 'Collections' })).toContainText('Under ten minutes');
    await page.goto('/'); await page.getByRole('heading', { level: 1, name: 'Pick your next session' }).waitFor();
    await openFilters(page);
    await page.getByRole('group', { name: 'Collection' }).getByRole('button', { name: 'Short and sharp' }).click();
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.getByRole('list', { name: 'Workouts' })).toContainText('Wallball');
    await expect(page.getByRole('list', { name: 'Workouts' })).not.toContainText('Medicine Ball');
    await page.goto('/#/wod/karen');
    await expect(page.getByRole('region', { name: 'Equipment' })).toContainText('Wallball');
    await page.goto('/#/settings/collections');
    await page.getByRole('button', { name: 'Remove collection Short and sharp' }).click();
    await page.getByRole('dialog', { name: 'Remove Short and sharp?' }).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('list', { name: 'Collections' })).not.toContainText('Short and sharp');
  });
});

test.describe('movements and search', () => {
  test('the editor picks movements from the catalogue, derives their equipment, and adds unknown movements', async ({ page }) => {
    await page.goto('/#/new');
    await page.getByLabel('Title', { exact: true }).fill('Picker check');
    const lane = page.getByRole('combobox', { name: 'Block 1 movement 1 athlete A', exact: true });
    await lane.pressSequentially('thru');
    const options = page.getByRole('listbox', { name: 'Movements matching thru' });
    await expect(options.getByRole('option').first()).toContainText('Thrusters');
    await lane.press('Enter');
    await expect(lane).toHaveValue('Thrusters');
    await expect(page.getByRole('main')).toContainText('Thrusters · Barbell');
    await expect(page.getByRole('group', { name: 'Equipment needed' })).toContainText('Barbell');
    const partner = page.getByRole('combobox', { name: 'Block 1 movement 1 athlete B', exact: true });
    await partner.pressSequentially('Pogo hops');
    await partner.press('Escape');
    const unknown = page.getByRole('status', { name: 'Movements not in your catalogue' });
    await expect(unknown).toContainText('Pogo hops');
    await page.getByRole('button', { name: 'Add Pogo hops to the catalogue' }).click();
    await expect(unknown).toHaveCount(0);
    await page.goto('/#/settings/movements');
    const list = page.getByRole('list', { name: 'Movements' });
    await page.getByRole('searchbox', { name: 'Find movements' }).fill('pogo');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    // The record takes Title Case, as every movement name does; the workout keeps the name as it was typed.
    await expect(list).toContainText('Pogo Hops');
  });

  test('an imported file with an unknown movement opens highlighted, and housekeeping merges it later', async ({ page }) => {
    const file = { name: 'odd.wod.yaml', mimeType: 'application/yaml', buffer: Buffer.from(serialiseWorkoutFile({ ...partnerCircuit, id: 'odd-circuit', title: 'Odd circuit', sections: partnerCircuit.sections.map((section, index) => index === 0 ? JSON.parse(JSON.stringify(section).replace('"name":"Row"', '"name":"Pogo hops"')) : section) })) };
    await page.goto('/');
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('dialog', { name: 'Preview your WOD' }).getByRole('button', { name: 'Edit before saving' }).click();
    await expect(page).toHaveURL(/#\/draft\/import-odd-circuit$/);
    const unknown = page.getByRole('status', { name: 'Movements not in your catalogue' });
    await expect(unknown).toContainText('Pogo hops');
    await unknown.getByRole('button', { name: 'Add' }).click();
    await expect(unknown).toHaveCount(0);
    await page.getByRole('button', { name: 'Save to library' }).click();
    await expect(page).toHaveURL(/#\/wod\/odd-circuit$/);
    await page.goto('/#/settings/movements');
    await page.getByRole('searchbox', { name: 'Find movements' }).fill('pogo');
    await page.getByRole('checkbox', { name: 'Select Pogo hops' }).check();
    await page.getByRole('searchbox', { name: 'Find movements' }).fill('box jumps');
    await page.getByRole('checkbox', { name: 'Select Box Jumps', exact: true }).check();
    await page.getByRole('combobox', { name: 'Keep as' }).selectOption({ label: 'Box Jumps' });
    await page.getByRole('button', { name: 'Merge 2' }).click();
    await expect(page.getByRole('list', { name: 'Merged movement names' })).toContainText('Pogo Hops → Box Jumps');
    await page.getByRole('searchbox', { name: 'Find movements' }).fill('pogo');
    await expect(page.getByRole('checkbox', { name: 'Select Pogo hops' })).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Find movements' }).fill('hang power');
    const list = page.getByRole('list', { name: 'Movements' });
    await expect(list.getByRole('listitem').first()).toContainText('Cleans');
    // The variant by its own row: Dumbbell Hang Power Cleans matches the search as well and sorts before it.
    const variant = list.getByRole('listitem').filter({ hasText: /^Hang Power Cleans/ });
    await expect(variant).toHaveCount(1);
    await page.getByRole('button', { name: 'Edit Hang Power Cleans' }).click();
    const form = page.getByRole('dialog', { name: 'Edit Hang Power Cleans' });
    const equipment = form.getByRole('combobox', { name: 'Equipment' });
    await equipment.pressSequentially('row');
    await expect(form.getByRole('listbox', { name: 'Equipment suggestions' }).getByRole('option').first()).toHaveText('Rowing Machine');
    await equipment.press('Enter');
    await equipment.pressSequentially('Sandbox');
    await expect(form.getByRole('option', { name: 'Add “Sandbox”' })).toBeVisible();
    await equipment.press('Enter');
    await expect(form.getByRole('group', { name: 'Equipment', exact: true })).toContainText('Barbell');
    await expect(form.getByRole('group', { name: 'Equipment', exact: true })).toContainText('Rowing Machine');
    await expect(form.getByRole('group', { name: 'Equipment', exact: true })).toContainText('Sandbox');
    await form.getByRole('button', { name: 'Remove Barbell' }).click();
    await form.getByRole('button', { name: 'Save movement' }).click();
    await expect(variant).toContainText('Sandbox');
    await expect(variant).not.toContainText('Barbell');
    await page.getByRole('button', { name: 'Remove Hang Power Cleans' }).click();
    await expect(page.getByRole('dialog', { name: 'Remove Hang Power Cleans?' })).toContainText('bundled record');
    await page.getByRole('dialog', { name: 'Remove Hang Power Cleans?' }).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('checkbox', { name: 'Select Hang Power Cleans' })).toHaveCount(0);
    await page.goto('/#/wod/odd-circuit');
    await expect(page.getByRole('region', { name: 'Equipment' })).toContainText('Plyo Box');
  });

  test('the library search forgives typos and filters survive navigation within the session', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('thrustre');
    const list = page.getByRole('list', { name: 'Workouts' });
    await expect(list.getByRole('listitem')).toHaveCount(bundledCount({ query: 'thrustre' }));
    await expect(list).toContainText('Fran');
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('fran');
    await expect(list.getByRole('heading', { level: 2 }).first()).toHaveText('Fran');
    await page.getByRole('searchbox', { name: 'Search workouts' }).fill('');
    await openFilters(page);
    await page.getByRole('group', { name: 'Block format' }).getByRole('button', { name: 'AMRAP' }).click();
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem')).toHaveCount(bundledCount({ format: ['amrap'] }));
    await page.goto('/#/wod/cindy');
    await page.getByRole('link', { name: 'Back to library' }).click();
    await expect(page.getByRole('group', { name: 'Block format' }).getByRole('button', { name: 'AMRAP' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem')).toHaveCount(BUNDLED);
  });
});

/** What the platform's picker returns for a ready-made choice: the value of its entry in the list the picker offers. */
const offered = (well: Locator, name: string) => well.evaluate((input, label) => [...document.getElementById(input.getAttribute('list')!)!.querySelectorAll('option')].find(option => option.label === label)!.value, name);
/** The well a colour picker lies over: the part that shows the colour. */
const shown = (well: Locator) => well.locator('xpath=..');
const back = (page: Page, name: string) => page.getByRole('button', { name: `${name} back to the built-in colour` });
const rootToken = (page: Page, name: string) => page.evaluate(token => getComputedStyle(document.documentElement).getPropertyValue(token).trim(), name);
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
const settingsAt = async (page: Page, path: string) => { await page.goto(path); await page.getByRole('heading', { level: 1, name: 'Make it yours' }).waitFor(); };

test.describe('workout view settings', () => {
  test('the difficulty calibration re-rates the reference workouts, the library and the editor', async ({ page }) => {
    await page.goto('/#/settings');
    const fran = page.getByRole('list', { name: 'Reference workouts' }).getByRole('listitem').filter({ hasText: 'Fran' });
    await expect(fran).toContainText('Hard');
    await expect(page.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled();
    await page.getByRole('slider', { name: 'Brutal from' }).fill('40');
    await expect(fran).toContainText('Brutal');
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Workouts' }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Fran', exact: true }) })).toContainText('Brutal');
    await page.goto('/#/wod/fran/edit');
    // The editor's own chip: until the library leaves, every card's chip carries the same label.
    await expect(page.getByRole('complementary', { name: 'Summary' }).getByLabel('Projected difficulty: Brutal')).toBeVisible();
    await page.goto('/#/settings');
    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    await expect(fran).toContainText('Hard');
  });

  test('ring width, pulse intensity and colour marks reach the player', async ({ page }) => {
    await settingsAt(page, '/#/settings/player');
    await page.getByRole('slider', { name: /Timer ring width/ }).fill('20');
    await page.getByRole('slider', { name: /Skip buttons/ }).fill('15');
    await page.getByRole('checkbox', { name: 'Percentage beside the clock' }).check();
    await page.getByRole('slider', { name: /Pulse intensity/ }).fill('60');
    await page.getByRole('slider', { name: 'First milestone marker' }).fill('20');
    // Every phase colour is chosen per theme: the theme this browser is in gets the colours looked for below, the other theme others.
    const theme = await page.evaluate(() => document.documentElement.dataset.theme!), other = theme === 'dark' ? 'light' : 'dark';
    for (const [name, mine, theirs] of [['First milestone', '#ff00ff', '#00aa00'], ['Second milestone', '#00c2ff', '#aa5500'], ['Paused', '#8844ff', '#445566']]) {
      await page.getByLabel(`${name} colour in the ${theme} theme`, { exact: true }).fill(mine);
      await page.getByLabel(`${name} colour in the ${other} theme`, { exact: true }).fill(theirs);
    }
    // A ready-made choice comes back from the picker as the shade it is offered in: Pink for the dark theme, any colour for the light.
    const restDark = page.getByLabel('Rest colour in the dark theme', { exact: true });
    await restDark.fill(await offered(restDark, 'Pink'));
    await page.getByLabel('Rest colour in the light theme', { exact: true }).fill('#ff2299');
    await page.getByRole('radio', { name: 'Pounds' }).check();
    const preview = page.locator('[data-view]');
    await expect(preview).toHaveAttribute('data-view', 'focus');
    // The miniature makes room for the 20 px ring as the player does: its top row and its lanes stay inside the ring's inner edge.
    const frame = (await preview.boundingBox())!;
    for (const part of ['[class*="_top_"]', '[class*="_lanes_"]']) {
      const inner = (await preview.locator(part).first().boundingBox())!;
      expect(inner.y, part).toBeGreaterThanOrEqual(frame.y + 20);
      expect(inner.y + inner.height, part).toBeLessThanOrEqual(frame.y + frame.height - 20);
      expect(inner.x, part).toBeGreaterThanOrEqual(frame.x + 20);
      expect(inner.x + inner.width, part).toBeLessThanOrEqual(frame.x + frame.width - 20);
    }
    const view = page.getByRole('radiogroup', { name: 'Default view' });
    await expect(view.getByRole('radio', { name: 'Focus' })).toBeChecked();
    await view.getByRole('radio', { name: 'Context' }).check();
    await expect(preview).toHaveAttribute('data-view', 'context');
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(preview).toHaveAttribute('data-warning', 'amber', { timeout: 10_000 });
    await expect(preview).toHaveAttribute('data-warning', 'red', { timeout: 10_000 });
    await expect(preview).toHaveAttribute('data-phase', 'complete', { timeout: 10_000 });
    await view.getByRole('radio', { name: 'Focus' }).check();
    await page.goto('/#/wod/fran/play'); await ready(page);
    await expect(page.locator('svg[data-perimeter] path').first()).toHaveCSS('stroke-width', '20px');
    await expect(page.locator('[data-wash]').locator('.overallTrack, [class*=overallTrack]').first()).toHaveCSS('height', '12px'); // As thick as the ring, up to 12 px.
    await expect(page.getByRole('button', { name: 'Back 15 seconds' })).toBeVisible();
    await expect(page.getByLabel('Progress beside the clock')).toHaveText(/^\d+ %$/);
    const player = page.locator('[data-wash]');
    expect(await player.evaluate(element => element.style.getPropertyValue('--wash-gain'))).toBe('0.6');
    // The milestone and paused colours of this theme are on the player alone: elsewhere those tokens colour warnings.
    for (const [token, mine] of [['--phase-amber', '#ff00ff'], ['--phase-red', '#00c2ff'], ['--phase-paused', '#8844ff']]) {
      expect(await player.evaluate((element, name) => element.style.getPropertyValue(name), token)).toBe(mine);
      expect(await page.evaluate(name => document.documentElement.style.getPropertyValue(name), token)).toBe('');
    }
    // The rest colour is a root token tinted per theme: whichever theme the browser picked, its pink choice reads as pink.
    const rest = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--phase-rest').trim());
    expect(rest).toMatch(/^#[0-9a-f]{6}$/);
    expect(['#a3cbf0', '#1d5fa8']).not.toContain(rest);
    expect(parseInt(rest.slice(1, 3), 16)).toBeGreaterThan(parseInt(rest.slice(3, 5), 16));
    await expect(page.getByRole('region', { name: 'Station' })).toContainText('95 (65) lb');
    // The pulse deepens as a timed slot drains: half-way through the first 40 s slot of the partner circuit.
    await page.goto(PLAYER); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await page.evaluate(() => window.__openwodTest!.advance(30_000));
    await expect.poll(async () => Number(await page.locator('[data-wash]').evaluate(element => element.style.getPropertyValue('--drained')))).toBeGreaterThan(0.3);
    const overall = page.getByTestId('overall-progress');
    await expect(overall.locator('[data-segment]')).toHaveCount(1); // The bar has one segment per block.
    await expect(overall.locator('[data-segment] span')).toHaveAttribute('style', /width/);
    // A paused session takes the paused colour chosen for this theme.
    await page.getByRole('button', { name: 'Pause workout', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Workout paused');
    expect(await page.locator('[data-wash]').evaluate(element => element.style.getPropertyValue('--phase-paused'))).toBe('#8844ff');
  });

  test('the overall progress is put together from four parts, each on its own in the player', async ({ page }) => {
    const names = { bar: 'Overall bar', barPercent: 'Percentage under the bar', clockPercent: 'Percentage beside the clock', donut: 'Round donut' } as const;
    const parts = Object.keys(names) as (keyof typeof names)[];
    const boxes = page.getByRole('group', { name: 'Overall progress' });
    /** Ticks exactly these boxes in the settings, then looks at the player: each part is there when its box is ticked and gone when it is not. */
    const expectParts = async (on: Record<keyof typeof names, boolean>) => {
      await settingsAt(page, '/#/settings/player');
      for (const part of parts) await boxes.getByRole('checkbox', { name: names[part] }).setChecked(on[part]);
      await page.goto(PLAYER); await ready(page);
      const found = { bar: page.getByTestId('overall-progress'), barPercent: page.getByText(/^\d+ % DONE$/), clockPercent: page.getByLabel('Progress beside the clock'), donut: page.getByTestId('round-donut') };
      for (const part of parts) { if (on[part]) await expect(found[part], names[part]).toBeVisible(); else await expect(found[part], names[part]).toHaveCount(0); }
    };
    await settingsAt(page, '/#/settings/player');
    await expect(boxes.getByRole('checkbox')).toHaveCount(4);
    // The look of a fresh install: the bar with its percentage, and the donut.
    for (const part of parts) await expect(boxes.getByRole('checkbox', { name: names[part] })).toBeChecked({ checked: part !== 'clockPercent' });
    const none = { bar: false, barPercent: false, clockPercent: false, donut: false };
    await expectParts({ bar: true, barPercent: true, clockPercent: true, donut: true });
    // Every part alone, the percentage under the bar without its bar included: no part needs another.
    for (const part of parts) await expectParts({ ...none, [part]: true });
    await expectParts(none);
  });

  test('the fun buttons can be tried where they are switched on: the horn and the clip load at the tap, and Silent mode keeps both still (UI-31, UI-32)', async ({ page, browserName }) => {
    const media: string[] = [];
    page.on('request', request => { const hit = /(dj-airhorn|just-do-it)[^/?]*\.(m4a|webm|mov)$/.exec(request.url()); if (hit) media.push(`${hit[1]}.${hit[2]}`); });
    await settingsAt(page, '/#/settings/player');
    const tryOut = page.getByRole('group', { name: 'Try the fun buttons' });
    await expect(tryOut.getByRole('button', { name: 'Party horn' })).toBeEnabled();
    await expect(tryOut.getByRole('button', { name: 'Just do it' })).toBeEnabled();
    expect(media).toEqual([]);
    await tryOut.getByRole('button', { name: 'Party horn' }).click();
    await expect.poll(() => media).toEqual(['dj-airhorn.m4a']);
    await tryOut.getByRole('button', { name: 'Just do it' }).click();
    // The file this engine shows transparent, and never the other. An engine may ask for it in more than one piece.
    const clip = `just-do-it.${browserName === 'webkit' ? 'mov' : 'webm'}`;
    await expect.poll(() => [...new Set(media)]).toEqual(['dj-airhorn.m4a', clip]);
    // Both are sound: Silent mode leaves the buttons there and takes their effect.
    await page.getByRole('radiogroup', { name: 'Sound', exact: true }).getByRole('radio', { name: 'Silent' }).check();
    await expect(tryOut.getByRole('button', { name: 'Party horn' })).toBeDisabled();
    await expect(tryOut.getByRole('button', { name: 'Just do it' })).toBeDisabled();
    // Switched off, the try-out leaves with them.
    await page.getByRole('switch', { name: 'Fun buttons' }).uncheck();
    await expect(tryOut).toHaveCount(0);
  });

  test('the voice says the next movement unless that is switched off, and the choice is kept (AUD-03)', async ({ page }) => {
    await settingsAt(page, '/#/settings/player');
    const say = page.getByRole('region', { name: 'Sound and voice' }).getByRole('switch', { name: /^Say the next movement/ });
    const kept = () => page.evaluate(() => (JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as { announceNext?: boolean }).announceNext);
    await expect(say).toBeChecked();
    await say.uncheck();
    await expect.poll(kept).toBe(false);
    await page.reload(); await page.getByRole('heading', { level: 1, name: 'Make it yours' }).waitFor();
    await expect(say).not.toBeChecked();
  });

  test('AT-38, AT-39: the fun buttons are there unless switched off, load the horn and the clip at their first use, by tap or by key, and never touch the clock', async ({ page, browserName }) => {
    const horn = page.getByRole('button', { name: 'Party horn' }), speech = page.getByRole('button', { name: 'Just do it' });
    const timer = page.getByTestId('primary-timer');
    const media: string[] = [];
    // The files themselves: the dev server also serves each as a module that only names its address.
    page.on('request', request => { const hit = /(dj-airhorn|just-do-it)[^/?]*\.(m4a|webm|mov)$/.exec(request.url()); if (hit) media.push(`${hit[1]}.${hit[2]}`); });
    // Switched off, a running session shows neither. (Another workout than the one played below, so no interrupted session waits there.)
    await settingsAt(page, '/#/settings/player');
    await expect(page.getByRole('switch', { name: 'Fun buttons' })).toBeChecked();
    await page.getByRole('switch', { name: 'Fun buttons' }).uncheck();
    await page.goto('/#/wod/karen/play'); await ready(page);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 12_000);
    await expect(page.getByRole('button', { name: 'Pause workout', exact: true })).toBeVisible();
    await expect(horn).toHaveCount(0);
    await expect(speech).toHaveCount(0);
    await settingsAt(page, '/#/settings/player');
    await page.getByRole('switch', { name: 'Fun buttons' }).check();
    await page.goto('/#/wod/partner-circuit/play'); await ready(page);
    // Not before the session starts, and nothing of either is loaded with the page.
    await expect(horn).toHaveCount(0);
    await page.getByRole('button', { name: 'Start workout', exact: true }).click();
    await advance(page, 12_000);
    await expect(horn).toBeVisible();
    await expect(speech).toBeVisible();
    expect(media).toEqual([]);
    // H fires the horn: its recording is asked for once, however often it sounds.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('h');
    await expect.poll(() => media).toEqual(['dj-airhorn.m4a']);
    await horn.click();
    await horn.click();
    // The clip comes at its first tap, the file this engine shows transparent, and the other is never asked for.
    const clip = `just-do-it.${browserName === 'webkit' ? 'mov' : 'webm'}`;
    await speech.click();
    await expect.poll(() => media).toContain(clip);
    expect(media.filter(name => name.startsWith('just-do-it') && name !== clip)).toEqual([]);
    expect(media.filter(name => name === 'dj-airhorn.m4a')).toHaveLength(1);
    // He stands over the frame and takes no tap: the button under him still works, and the clock went on as it was.
    await expect(timer).toHaveText('00:38');
    expect(await page.locator('[data-wash] video').evaluate(video => getComputedStyle(video.parentElement!).pointerEvents)).toBe('none');
    // Nor does he add anything the frame or the page could scroll.
    await expect.poll(() => page.locator('[data-wash]').evaluate(frame => [frame.scrollHeight - frame.clientHeight, frame.scrollWidth - frame.clientWidth, document.documentElement.scrollHeight - document.documentElement.clientHeight].map(extra => Math.max(0, extra - 1)))).toEqual([0, 0, 0]);
    await advance(page, 8_000);
    await expect(timer).toHaveText('00:30');
    await page.getByRole('button', { name: 'Pause workout', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume workout', exact: true })).toBeVisible();
    // With reduced motion the clip stays away and the horn stays. Silent mode has neither.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.__openwodTest!.flushCheckpoints());
    await page.reload(); await ready(page);
    await expect(page.getByRole('button', { name: 'Resume workout', exact: true })).toBeVisible();
    await expect(horn).toBeVisible();
    await expect(speech).toHaveCount(0);
    await expect(page.locator('[data-wash] video')).toHaveCount(0);
    await settingsAt(page, '/#/settings/player');
    await page.getByRole('radiogroup', { name: 'Sound', exact: true }).getByRole('radio', { name: 'Silent' }).check();
    await page.goto('/#/wod/partner-circuit/play'); await ready(page);
    await expect(page.getByRole('button', { name: 'Resume workout', exact: true })).toBeVisible();
    await expect(horn).toHaveCount(0);
  });

  test('sound is a toggle of three modes, and the voice is a list of every recorded voice and the device’s own, played when chosen', async ({ page }) => {
    // The recorded voices are rendered into the image, so a checkout may have none: the list is given here.
    const packs = ['British male (Alan)', 'American female (Amy)', 'Scottish female (Alba)', 'Northern English male', 'American male (Ryan)'].map((label, index) => ({ id: `voice-${index + 1}`, label }));
    await page.route('**/cues/packs.json', route => route.fulfill({ json: packs }));
    const stored = () => page.evaluate(() => { const { soundMode, cueSource, cuePack } = JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as Record<string, unknown>; return { soundMode, cueSource, cuePack }; });
    await settingsAt(page, '/#/settings/player');
    const sound = page.getByRole('radiogroup', { name: 'Sound', exact: true }), voice = page.getByRole('combobox', { name: 'Voice', exact: true });
    // Three tests: the voice, the beeps, and both as a session plays them. Each follows the Sound choice.
    const [testVoice, testBeeps, testBoth] = ['Test voice', 'Test beeps', 'Test both'].map(name => page.getByRole('region', { name: 'Sound and voice' }).getByRole('button', { name, exact: true }));
    await expect(sound.getByRole('radio')).toHaveCount(3);
    await expect(sound.getByRole('radio', { name: 'Voice + beeps' })).toBeChecked();
    for (const button of [testVoice, testBeeps, testBoth]) await expect(button).toBeEnabled();
    // Every installed voice and the device's own, too many for a toggle; the first pack speaks until one is chosen.
    await expect(voice.locator('option')).toHaveText([...packs.map(pack => pack.label), 'Device voice only']);
    await expect(voice).toHaveValue(packs[0].id);
    // Choosing a voice plays it: once a click has unlocked the sound, the chosen pack's clips are fetched for the sample.
    await testVoice.click();
    const [clip] = await Promise.all([page.waitForRequest(request => request.url().includes(`/cues/${packs[3].id}/`)), voice.selectOption({ label: packs[3].label })]);
    expect(clip.url()).toMatch(/\.mp3$/);
    await expect.poll(stored).toMatchObject({ cueSource: 'clips', cuePack: packs[3].id });
    await expect(voice).toHaveValue(packs[3].id);
    await voice.selectOption('device');
    await expect.poll(stored).toMatchObject({ cueSource: 'device' });
    await sound.getByRole('radio', { name: 'Beeps only' }).check();
    await expect.poll(stored).toMatchObject({ soundMode: 'beeps' });
    await expect(testBeeps).toBeEnabled();
    for (const button of [testVoice, testBoth]) await expect(button).toBeDisabled();
    await sound.getByRole('radio', { name: 'Silent' }).check();
    await expect.poll(stored).toMatchObject({ soundMode: 'silent' });
    for (const button of [testVoice, testBeeps, testBoth]) await expect(button).toBeDisabled();
  });

  test('the beep tone is one list, the two recorded horns in it like any other tone, and choosing a horn fetches its own recording', async ({ page }) => {
    const stored = () => page.evaluate(() => (JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as Record<string, unknown>).beepTone);
    await settingsAt(page, '/#/settings/player');
    const tone = page.getByRole('combobox', { name: 'Beep tone', exact: true });
    await expect(tone.locator('option')).toHaveText(['Classic', 'Soft', 'Sharp', 'Gym timer', 'Alarm', 'Truck horn', 'Ship horn']);
    await expect(tone).toHaveValue('classic');
    // Choosing a tone plays it: once a click has unlocked the sound, a horn's recording is fetched for the countdown.
    await page.getByRole('region', { name: 'Sound and voice' }).getByRole('button', { name: 'Test beeps', exact: true }).click();
    // The truck horn is stored as 'horn', as it was before there was a second one.
    for (const [label, value, file] of [['Ship horn', 'ship', 'ship-horn'], ['Truck horn', 'horn', 'truck-horn']]) {
      const [recording] = await Promise.all([page.waitForRequest(request => request.url().includes(file)), tone.selectOption({ label })]);
      expect(recording.url()).toMatch(/\.m4a/);
      await expect.poll(stored).toBe(value);
      await expect(tone).toHaveValue(value);
    }
    await tone.selectOption({ label: 'Soft' });
    await expect.poll(stored).toBe('soft');
  });

  test('without recorded voices the Voice list says so in an entry that cannot be chosen', async ({ page }) => {
    await page.route('**/cues/packs.json', route => route.fulfill({ json: [] }));
    await settingsAt(page, '/#/settings/player');
    const voice = page.getByRole('combobox', { name: 'Voice', exact: true });
    await expect(voice.locator('option')).toHaveText(['Recorded voices (not installed in this build)', 'Device voice only']);
    await expect(voice.locator('option').first()).toHaveAttribute('disabled', '');
    await expect(voice).toHaveValue('');
    await voice.selectOption('device');
    await expect(voice).toHaveValue('device');
    await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as { cueSource?: string }).cueSource)).toBe('device');
  });

  test('each theme keeps its own colour across a reload, and its well shows the shade that theme uses', async ({ page }) => {
    const stored = () => page.evaluate(() => (JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as { accent?: unknown }).accent);
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const dark = page.getByLabel('Accent in the dark theme', { exact: true }), light = page.getByLabel('Accent in the light theme', { exact: true });
    await page.emulateMedia({ colorScheme: 'dark' });
    await settingsAt(page, '/#/settings');
    // Each theme has one row with its accent well and its background; the ready-made colours are inside the picker, not on the page.
    for (const name of ['dark', 'light']) {
      const row = page.getByRole('group', { name: `${name} theme` });
      await expect(row.locator('input[type=color]')).toHaveCount(1);
      await expect(row.getByRole('radiogroup', { name: `Background in the ${name} theme` }).getByRole('radio')).toHaveCount(3);
    }
    await expect(page.getByRole('button', { name: 'Blue', exact: true })).toHaveCount(0);
    // A ready-made choice comes back from the picker as the shade it is offered in, and is kept as its own value.
    const blue = await offered(dark, 'Blue');
    await dark.fill(blue);
    await light.fill('#ff6600');
    await expect.poll(stored).toEqual({ dark: '#3b82f6', light: '#ff6600' });
    await page.reload(); await page.getByRole('heading', { level: 1, name: 'Make it yours' }).waitFor();
    await expect.poll(stored).toEqual({ dark: '#3b82f6', light: '#ff6600' });
    // The dark theme shows its blue, in the very shade the picker offered and the well shows.
    await expect.poll(() => rootToken(page, '--accent')).toBe(blue);
    await expect(shown(dark)).toHaveCSS('background-color', rgb(blue));
    // The light theme shows its orange, deepened for the light page: the well has that shade, not the colour as picked.
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(theme).toBe('light');
    const fill = await rootToken(page, '--accent-fill');
    const [red, green, blueChannel] = [1, 3, 5].map(at => parseInt(fill.slice(at, at + 2), 16));
    expect(red).toBeGreaterThan(green); expect(green).toBeGreaterThan(blueChannel);
    expect(fill).not.toBe('#ff6600');
    await expect(shown(light)).toHaveCSS('background-color', rgb(fill));
    await expect(shown(dark)).toHaveCSS('background-color', rgb(blue));
  });

  test('a chosen colour goes back to the built-in one with its reset button, which then leaves', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await settingsAt(page, '/#/settings');
    const builtIn = await rootToken(page, '--accent');
    const accent = page.getByLabel('Accent in the dark theme', { exact: true });
    await expect(shown(accent)).toHaveCSS('background-color', rgb(builtIn));
    await expect(back(page, 'Accent in the dark theme')).toHaveCount(0);
    await accent.fill('#ff2299');
    await expect.poll(() => rootToken(page, '--accent')).not.toBe(builtIn);
    await expect(back(page, 'Accent in the light theme')).toHaveCount(0); // Only the theme that has a choice.
    await back(page, 'Accent in the dark theme').click();
    await expect(back(page, 'Accent in the dark theme')).toHaveCount(0);
    await expect.poll(() => rootToken(page, '--accent')).toBe(builtIn);
    await expect(shown(accent)).toHaveCSS('background-color', rgb(builtIn));
    await expect(accent).toBeFocused(); // The button left, the focus stays on the control.
    // The built-in colour picked from the picker's own list is no choice either.
    await accent.fill('#ff2299');
    await expect(back(page, 'Accent in the dark theme')).toBeVisible();
    await accent.fill(await offered(accent, 'Green'));
    await expect(back(page, 'Accent in the dark theme')).toHaveCount(0);
    await expect.poll(() => rootToken(page, '--accent')).toBe(builtIn);
    // The same control for every phase colour of either theme: a well shows that theme's own colour until one is chosen, and again after the reset.
    await settingsAt(page, '/#/settings/player');
    const phases = [['Rest colour', '--phase-rest'], ['Paused colour', '--phase-paused'], ['First milestone colour', '--phase-amber'], ['Second milestone colour', '--phase-red']] as const;
    await expect(page.getByRole('group', { name: 'Phase colours' }).locator('input[type=color]')).toHaveCount(8);
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      for (const [phase, token] of phases) {
        const name = `${phase} in the ${theme} theme`, well = page.getByLabel(name, { exact: true }), own = await rootToken(page, token);
        await expect(shown(well)).toHaveCSS('background-color', rgb(own));
        await expect(back(page, name)).toHaveCount(0);
        await well.fill('#ff00ff');
        await expect(shown(well)).not.toHaveCSS('background-color', rgb(own));
        await back(page, name).click();
        await expect(back(page, name)).toHaveCount(0);
        await expect(shown(well)).toHaveCSS('background-color', rgb(own));
      }
    }
    const none = { dark: '', light: '' };
    await expect.poll(() => page.evaluate(() => { const { restColor, markColors, pauseColor } = JSON.parse(localStorage.getItem('openwod.preferences.v1') ?? '{}') as Record<string, unknown>; return { restColor, markColors, pauseColor }; })).toEqual({ restColor: none, markColors: { first: none, second: none }, pauseColor: none });
  });
});

test.describe('the settings page', () => {
  for (const width of [390, 820, 1180]) test(`keeps the line under its title to one line, so nothing below moves from one section to the next, at ${width} px @layout`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const tops: number[] = [], heights: number[] = [];
    for (const section of ['', '/player', '/equipment', '/movements', '/authors', '/collections', '/logbook']) {
      await page.goto(`/#/settings${section}`);
      const lead = page.getByRole('heading', { level: 1, name: 'Make it yours' }).locator('xpath=following-sibling::p[1]');
      await expect(lead).toBeVisible();
      const line = await lead.evaluate(node => ({ height: node.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(node).lineHeight), cut: node.scrollWidth > node.clientWidth, title: node.getAttribute('title'), text: node.textContent }));
      // One line of text, whatever the section says, and all of it where the screen is wide enough for it.
      expect(line.height).toBeLessThan(line.lineHeight * 1.5);
      if (width >= 820) expect(line.cut, line.text ?? '').toBe(false);
      // Where a phone cuts it, the whole line is still the paragraph's title.
      expect(line.title).toBe(line.text);
      heights.push(line.height);
      tops.push((await page.getByRole('navigation', { name: 'Settings sections' }).boundingBox())!.y);
    }
    expect(new Set(heights.map(value => Math.round(value))).size).toBe(1);
    expect(new Set(tops.map(value => Math.round(value))).size).toBe(1);
  });
});
