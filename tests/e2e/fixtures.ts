import { test as base, expect, type Page, type TestInfo } from '@playwright/test';

/**
 * Every browser test gets its own household: the test build sends an X-OpenWOD-Scope header with each API call and
 * the test server keeps one in-memory database per scope, so parallel workers never see each other's data and a
 * reload within a test keeps its own. The `api` helper talks to the same scope for seeding and assertions. The static
 * projects need none of this: every test gets a fresh browser context, so its own IndexedDB library.
 */
/** The test API of the Playwright config, on its own port so a running development server is never written to. */
const API = 'http://127.0.0.1:8797';

export interface Api {
  scope: string;
  get: <T = unknown>(path: string) => Promise<T>;
  put: <T = unknown>(path: string, body: unknown, ifMatch?: number) => Promise<{ status: number; body: T }>;
  post: <T = unknown>(path: string, body: unknown) => Promise<{ status: number; body: T }>;
}

const scopeOf = (testInfo: TestInfo) => `w${testInfo.workerIndex}-${testInfo.testId.replace(/[^A-Za-z0-9_-]/g, '')}-r${testInfo.retry}`.slice(0, 64);

/** The static projects run the static-test build: the library lives in the browser and there is no API to call. */
export const isStaticProject = (testInfo: TestInfo = base.info()) => testInfo.project.name.startsWith('static-');

/** A client for this test's household on the test server. Static projects have none, and asking for one says so. */
export function apiFor(testInfo: TestInfo = base.info()): Api {
  if (isStaticProject(testInfo)) throw new Error(`The api fixture talks to the household server, which static project "${testInfo.project.name}" does not run. Mark the test serverOnly() or assert through the page.`);
  const scope = scopeOf(testInfo);
  const headers = { 'content-type': 'application/json', 'x-openwod-scope': scope };
  const call = async <T,>(method: string, path: string, body?: unknown, ifMatch?: number) => {
    const response = await fetch(`${API}${path}`, { method, headers: { ...headers, ...(ifMatch === undefined ? {} : { 'if-match': `"${ifMatch}"` }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
  };
  return {
    scope,
    get: async path => (await call('GET', path)).body as never,
    put: (path, body, ifMatch) => call('PUT', path, body, ifMatch),
    post: (path, body) => call('POST', path, body),
  };
}

/**
 * Makes every `goto` of a page wait until the app has drawn the screen of the address it went to. A change of the part
 * after the # is finished for the browser at once, before the app has replaced the screen, so an assertion that follows it
 * directly could be answered by the screen that is leaving: several matches where one was meant, or the right words in the
 * wrong place. The test build marks the address its screen was drawn for (useRoute), and that mark is waited for here.
 * A page that never draws (a crash a test provokes) goes on after five seconds with a line in the output, and the test's
 * own assertions speak.
 * Pages of a context a test opens itself are wrapped by calling this on them.
 */
export function waitsForItsScreen<T extends Page>(page: T): T {
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    const response = await goto(url, options);
    // An empty page a test visits to get a fresh document has no app to wait for.
    if (/^(about|data|blob):/.test(url)) return response;
    await page.waitForFunction(() => document.documentElement.dataset.route === window.location.hash, undefined, { timeout: 5000 }).catch(() => console.warn(`The app did not draw the screen of ${url} within five seconds of the navigation.`));
    return response;
  };
  return page;
}

export const test = base.extend<{ api: Api; staticProject: boolean }>({
  context: async ({ context }, use, testInfo) => {
    if (!isStaticProject(testInfo)) await context.addInitScript(value => { window.__openwodScope = value; }, scopeOf(testInfo));
    await use(context);
  },
  page: async ({ page }, use) => { await use(waitsForItsScreen(page)); },
  api: async ({}, use, testInfo) => { await use(apiFor(testInfo)); },
  staticProject: async ({}, use, testInfo) => { await use(isStaticProject(testInfo)); },
});

/**
 * Skips the tests of the surrounding describe block (or file) in the static projects: call it at describe or file
 * level, before tests that need the household server, so the skip happens before the api fixture is set up.
 */
export const serverOnly = () => test.skip(({ staticProject }) => staticProject, 'Needs the household server.');

export { expect };
