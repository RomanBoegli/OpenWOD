import type { Browser, Page } from '@playwright/test';
import { expect, serverOnly, test, type Api, waitsForItsScreen } from './fixtures';
import { advance, ready } from './helpers';

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const flush = (page: Page) => page.evaluate(() => window.__openwodTest!.flushCheckpoints());
const engineStatus = (page: Page) => page.evaluate(() => window.__openwodTest!.snapshot().projection.status);
const remote = (page: Page) => page.getByRole('region', { name: 'Remote', exact: true });
/**
 * The empty state by its own words. Right after a session ends, the phone can still show its last phase beside the
 * "not listening" notice, two statuses at once, so "the status" would be ambiguous for a moment.
 */
const noSession = (page: Page) => remote(page).getByText('No session is running.');
const tap = (page: Page, name: string | RegExp) => remote(page).getByRole('button', { name, exact: typeof name === 'string' });
const away = (page: Page) => page.getByTestId('remote-away');
/** An athlete's station on the running device. The copy that slides out when a step ends is hidden from every reader, so the role finds the live one alone. */
const station = (page: Page, role: 'A' | 'B') => page.getByRole('region', { name: `Athlete ${role} station` });
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Another device of the same household: its own browser context (so its own storage and device id) in the test's scope. */
async function device(browser: Browser, page: Page, api: Api, userAgent: string, viewport?: { width: number; height: number }) {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, userAgent, ...(viewport ? { viewport } : {}) });
  await context.addInitScript(value => { window.__openwodScope = value; }, api.scope);
  return { context, page: waitsForItsScreen(await context.newPage()) };
}
const phoneOf = (browser: Browser, page: Page, api: Api) => device(browser, page, api, IPHONE, { width: 390, height: 844 });

/** Starts a workout on the first device and plays it through its ten seconds of prep. */
async function start(page: Page, id: string) {
  await page.goto(`/#/wod/${id}/play`); await ready(page);
  await page.getByRole('button', { name: 'Start workout', exact: true }).click();
  await advance(page, 10_000);
  await flush(page);
}

// The session runs on an iPad in Safari; the remote is an iPhone.
test.use({ userAgent: IPAD });

test.describe('a phone as a remote (ENG-16)', () => {
  serverOnly();

  test('the remote is drawn like the training view: the pulse deepens with the slot, the marks turn it, pause and rest take their colours, and the ring runs down', async ({ page, browser, api }) => {
    await page.goto('/');
    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      await phone.goto('/#/remote');
      await start(page, 'partner-circuit');
      const frame = phone.getByTestId('remote-frame');
      /** The frame as it is drawn now: its phase and warning, how deep the pulse is, how far it has turned red, and the ring. */
      const look = () => frame.evaluate(node => ({
        phase: node.dataset.phase, warning: node.dataset.warning, wash: node.dataset.wash,
        drained: Number(node.style.getPropertyValue('--drained')), red: Number(node.style.getPropertyValue('--to-red')),
        ring: parseFloat(node.querySelector<SVGPathElement>('[data-perimeter] path:last-child')!.style.strokeDashoffset),
      }));
      // Four seconds into a slot of forty: work, in its own colour, the pulse still faint and counted on by the phone itself.
      await advance(page, 4000);
      await expect.poll(async () => { const now = await look(); return now.phase === 'work' && now.warning === 'normal' && now.wash === 'true' && now.drained >= .1 && now.drained < .6 && now.red === 0; }).toBe(true);

      // Paused ten seconds before the end, at the first mark: everything stands, so the numbers are the running device's own.
      await advance(page, 26_000);
      await page.getByRole('button', { name: 'Pause workout', exact: true }).click();
      await expect(phone.getByTestId('remote-phase')).toHaveText('Workout paused');
      await expect.poll(look).toEqual({ phase: 'paused', warning: 'amber', wash: 'true', drained: .75, red: 0, ring: -.75 });
      await expect(phone.getByTestId('remote-clock')).toHaveText('00:10');

      // Two seconds before the end: the second mark, and nearly the whole depth.
      await page.getByRole('button', { name: 'Resume workout', exact: true }).click();
      await advance(page, 8000);
      await expect.poll(async () => { const now = await look(); return now.phase === 'work' && now.warning === 'red' && now.drained >= .95 && now.red > 0 && now.ring <= -.95; }).toBe(true);

      // The transition that follows has the rest's colour, and a ring that starts full again.
      await advance(page, 2500);
      await expect(phone.getByTestId('remote-phase')).toHaveText('Transition');
      await expect.poll(async () => { const now = await look(); return now.phase === 'rest' && now.ring > -.9; }).toBe(true);
      // The frame takes no more room than the phone has.
      expect(await noSideways(phone)).toBe(true);
    } finally { await context.close(); }
  });

  test('AT-42: a phone shows the running session, its Done, Pause and Resume act on the device that runs it, and that device keeps the session', async ({ page, browser, api }) => {
    await page.goto('/');
    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      // Opened before anything runs, the remote waits and finds the session by itself.
      await phone.goto('/#/remote');
      await expect(noSession(phone)).toBeVisible();
      await start(page, 'fran');
      await advance(page, 5_000);
      await expect(page.getByTestId('movement-A')).toHaveText('Thrusters');

      await expect(remote(phone).getByText('REMOTE · iPad · Safari')).toBeVisible();
      await expect(phone.getByTestId('remote-phase')).toHaveText('Work · tap Done');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('Thrusters');
      await expect(remote(phone).locator('article')).toContainText('21 reps');
      await expect(remote(phone).locator('article')).toContainText('43 (29) kg');
      await expect(away(phone)).toHaveCount(0);
      expect(await noSideways(phone)).toBe(true);
      // The running device says that a remote is open.
      await expect(page.getByRole('button', { name: 'Remote · connected' })).toBeVisible();

      // Done on the phone is a Done on the iPad.
      await tap(phone, 'Done').click();
      await expect(page.getByTestId('movement-A')).toHaveText('Pull-Ups');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('Pull-Ups');
      // And a Done on the iPad shows on the phone.
      await advance(page, 1_000);
      await page.getByTestId('done').click();
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('Thrusters');
      await expect(remote(phone).locator('article')).toContainText('15 reps');

      // Pause and Resume. A clock that stands reads the same on both.
      await advance(page, 4_000);
      await tap(phone, 'Pause').click();
      await expect(page.getByRole('status')).toHaveText('Workout paused');
      await expect(phone.getByTestId('remote-phase')).toHaveText('Workout paused');
      await expect(phone.getByTestId('remote-clock')).toHaveText(await page.getByTestId('primary-timer').innerText());
      await expect(tap(phone, 'Done')).toHaveCount(0);
      await tap(phone, 'Resume').click();
      await expect(page.getByRole('status')).toHaveText('Work · tap Done');
      await expect(phone.getByTestId('remote-phase')).toHaveText('Work · tap Done');
      expect(await engineStatus(page)).toBe('running');

      // The session never left the iPad: one live session, the iPad its controller, the phone not a device of it.
      const live = (await api.get<{ sessions: { deviceLabel: string; generation: number }[] }>('/api/v1/live-sessions')).sessions;
      expect(live).toEqual([expect.objectContaining({ deviceLabel: 'iPad · Safari', generation: 1 })]);

      // Finished from the phone, the session is over there too.
      await advance(page, 1_000);
      for (const next of ['Pull-Ups', 'Thrusters', 'Pull-Ups']) { await tap(phone, 'Done').click(); await expect(phone.getByTestId('remote-movement-A')).toHaveText(next); await advance(page, 1_000); }
      await tap(phone, 'Done').click();
      await expect(page.getByRole('status')).toHaveText('Workout complete');
      await expect(noSession(phone)).toBeVisible();
    } finally { await context.close(); }
  });

  test('each athlete of a pair reports in from the phone, and a tap for a step that has passed is not taken', async ({ page, browser, api }) => {
    await start(page, 'synchro-snatch-chipper');
    await advance(page, 2_000);
    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      await phone.goto('/#/remote');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('DB Overhead Lunges');
      await expect(phone.getByTestId('remote-movement-B')).toHaveText('DB Overhead Lunges');
      expect(await noSideways(phone)).toBe(true);
      await tap(phone, 'Athlete A done').click();
      await expect(station(page, 'A')).toContainText('DONE · WAITING');
      await expect(remote(phone).locator('article[data-athlete=A]')).toContainText('DONE · WAITING');
      await expect(tap(phone, 'Athlete A done')).toHaveCount(0);

      // The iPad moves on while the phone's tap is on its way: the phone's command names the step it saw, and the engine refuses it.
      const stale = await phone.evaluate(async () => {
        const state = await new Promise<{ sessions: { id: string; view: { occurrenceId: string } }[] }>(resolve => { const source = new EventSource(`/api/v1/remote/stream?scope=${window.__openwodScope}`); source.addEventListener('state', event => { source.close(); resolve(JSON.parse((event as MessageEvent).data as string)); }); });
        return { id: state.sessions[0].id, occurrenceId: state.sessions[0].view.occurrenceId };
      });
      await station(page, 'B').getByRole('button', { name: 'Athlete B done' }).click();
      await expect(phone.getByTestId('remote-movement-A')).not.toHaveText('DB Overhead Lunges');
      await advance(page, 1_000);
      const late = await api.post<{ accepted: boolean }>(`/api/v1/live-sessions/${stale.id}/remote/commands`, { id: 'late-tap', type: 'done', athlete: 'B', occurrenceId: stale.occurrenceId });
      expect(late).toEqual({ status: 200, body: { accepted: false } });
      await expect(station(page, 'B')).not.toContainText('DONE · WAITING');
    } finally { await context.close(); }
  });

  test('Switch, the round counter and Start next block work from the phone', async ({ page, browser, api }) => {
    await start(page, 'you-go-i-go-sprints');
    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      await phone.goto('/#/remote');
      await expect(phone.getByTestId('remote-phase')).toHaveText('Athlete A works');
      await tap(phone, 'Switch to Athlete B').click();
      await expect(page.getByRole('status')).toHaveText('Athlete B works');
      await expect(page.getByText('TEAM ROUND 1 · TURN 2')).toBeVisible();
      await expect(phone.getByTestId('remote-phase')).toHaveText('Athlete B works');
      await expect(tap(phone, 'Switch to Athlete A')).toBeVisible();

      // The iPad ends that session and starts another: the phone follows without a reload.
      await page.getByRole('button', { name: 'End session', exact: true }).first().click();
      await page.getByRole('dialog').getByRole('button', { name: 'End session', exact: true }).click();
      await expect(noSession(phone)).toBeVisible();
      await start(page, 'double-amrap-10');
      await expect(phone.getByTestId('remote-phase')).toHaveText('AMRAP');
      await expect(remote(phone).locator('ol li')).not.toHaveCount(0);
      await tap(phone, 'Round').click();
      await tap(phone, 'Round').click();
      await tap(phone, 'Rep').click();
      await expect(page.getByTestId('rounds')).toHaveText('2');
      await expect(page.getByTestId('reps')).toHaveText('1');
      await expect(phone.getByTestId('remote-rounds')).toHaveText('2');
      await expect(phone.getByTestId('remote-reps')).toHaveText('1');
      await tap(phone, 'Undo').click();
      await expect(page.getByTestId('reps')).toHaveText('0');
      expect(await noSideways(phone)).toBe(true);

      // The first block runs to its cap and waits for Ready, which the phone gives.
      await advance(page, 600_000);
      await expect(page.getByRole('status')).toHaveText('Next block · ready?');
      await tap(phone, 'Start next block').click();
      await expect(page.getByRole('status')).toHaveText('AMRAP');
      expect(await engineStatus(page)).toBe('running');
    } finally { await context.close(); }
  });

  test('the remote keeps the movement under way while the running device brings the next one in early (UI-34)', async ({ page, browser, api }) => {
    await page.goto('/');
    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      await start(page, 'partner-band-weight-upper-body');
      await phone.goto('/#/remote');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('High Knees');
      // Ten seconds before the end the iPad's stage shows Arm Circles, marked as next.
      await advance(page, 51_000);
      await expect(page.getByTestId('movement-A')).toHaveText('Arm Circles');
      await expect(page.getByTestId('now-line')).toHaveText('High Knees');
      // A pause from the phone comes back as a new view: it still names the movement under way and what is up next.
      await tap(phone, 'Pause').click();
      await expect(phone.getByTestId('remote-phase')).toHaveText('Workout paused');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('High Knees');
      await expect(remote(phone)).toContainText('Arm Circles');
      await expect(remote(phone).getByText('YOUR STATIONS')).toBeVisible();
    } finally { await context.close(); }
  });

  test('a phone says when the running device is not listening, and follows the session to the device it is handed to', async ({ page, browser, api }) => {
    await start(page, 'fran');
    await advance(page, 5_000);
    const { context, page: phone } = await phoneOf(browser, page, api);
    const { context: other, page: mac } = await device(browser, page, api, MAC);
    try {
      await phone.goto('/#/remote');
      await expect(tap(phone, 'Done')).toBeEnabled();
      // The iPad leaves the player: the session is paused and saved, and nobody holds its stream.
      await page.goto('/#/');
      await expect(page.getByRole('status', { name: 'Interrupted session' })).toBeVisible();
      await expect(away(phone)).toHaveText('iPad · Safari is not listening. Wake it, or open the session there.');
      // What the phone last saw stays, with its buttons out of reach.
      await expect(tap(phone, 'Done')).toBeDisabled();
      await expect(tap(phone, 'Pause')).toBeDisabled();

      // The Mac continues the session. The phone is its remote now, and Resume and Done land there.
      await mac.goto('/');
      await mac.getByRole('status', { name: 'Session on another device' }).getByRole('button', { name: 'Continue here' }).click();
      await ready(mac);
      await expect(mac.getByRole('dialog', { name: 'Continued session' })).toBeVisible();
      await expect(remote(phone).getByText('REMOTE · Mac · Chrome')).toBeVisible();
      await expect(away(phone)).toHaveCount(0);
      await tap(phone, 'Resume').click();
      await expect(mac.getByRole('status').first()).toHaveText('Work · tap Done');
      await advance(mac, 1_000);
      await tap(phone, 'Done').click();
      await expect(mac.getByTestId('movement-A')).toHaveText('Pull-Ups');
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('Pull-Ups');
    } finally { await context.close(); await other.close(); }
  });

  test('the running device shows the code and the address of the remote, and the library of another device leads there', async ({ page, browser, api }) => {
    await start(page, 'fran');
    await page.getByRole('button', { name: 'Remote', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Use a phone as a remote' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('remote-address')).toHaveText(`${new URL(page.url()).origin}/#/remote`);
    const code = dialog.getByRole('img', { name: 'QR code of the remote’s address' });
    await expect(code).toBeVisible();
    // A code is square and dense: more than a hundred dark modules, each a unit square of one path.
    expect((await code.locator('path').getAttribute('d'))!.split('M').length).toBeGreaterThan(100);
    // The test server is this machine's own address, which no phone reaches.
    await expect(dialog.getByRole('status')).toContainText('This address only works on this device.');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    expect(await engineStatus(page)).toBe('running');

    const { context, page: phone } = await phoneOf(browser, page, api);
    try {
      await phone.goto('/');
      await phone.getByRole('status', { name: 'Session on another device' }).getByRole('link', { name: 'Remote' }).click();
      await expect(phone).toHaveURL(/#\/remote$/);
      await expect(phone.getByTestId('remote-movement-A')).toHaveText('Thrusters');
      await page.getByRole('button', { name: 'Remote · connected' }).click();
      await expect(dialog.getByText('Connected: iPhone · Safari')).toBeVisible();
    } finally { await context.close(); }
  });
});
