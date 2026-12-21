import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';
import { SCREENS_SPEC, STATIC_SHARED } from '../scripts/e2e-areas';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(import.meta.dirname, '../.cache/ms-playwright');

const STATIC_URL = 'http://127.0.0.1:5175';
/** The test API has its own port: one on 8787 is the development server (`npm run dev:full`), with a real library. */
const TEST_API = 'http://127.0.0.1:8797';
/** The screenshot pass is no test: it joins a run, and its listing, with SCREENS=1 only. */
const SCREENS = Boolean(process.env.SCREENS);
const NO_SCREENS = SCREENS ? [] : [`${SCREENS_SPEC}.spec.ts`];
/** The static shape runs its own specs and the shared ones that never call the server (scripts/e2e-areas.ts). */
const STATIC_SPECS = ['static/**/*.spec.ts', ...[...STATIC_SHARED, ...(SCREENS ? [SCREENS_SPEC] : [])].map(spec => `${spec}.spec.ts`)];
/**
 * Pure geometry (@layout): the static shape builds the same components as the server shape and differs in its data
 * layer only, so it does not measure them again. Its own layout check is static/session-layout.spec.ts.
 */
const STATIC = { testMatch: STATIC_SPECS, grepInvert: /@layout/ };
/**
 * WebKit on Linux takes a few hundred milliseconds to draw a changed screen where the other two take a frame, and a click
 * waits for that. Beside two other workers a long test (five whole runs of Fran in AT-51) took up to 40 seconds there,
 * measured in the Playwright image; in Chromium and Firefox the same test takes under ten. The half minute stays the
 * measure for those two, and WebKit gets three times that, so no test is cut off there for the engine's sake.
 */
const WEBKIT = { timeout: 90_000 };

export default defineConfig({
  testDir: './e2e',
  outputDir: '../test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // The retry is there for the trace of a second run, not to pass: a test that needs it fails the run (no flaky tests).
  failOnFlakyTests: Boolean(process.env.CI),
  workers: process.env.CI ? 3 : 2,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5174', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', testIgnore: ['static/**', ...NO_SCREENS], use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: ['static/**', ...NO_SCREENS], use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', ...WEBKIT, testIgnore: ['static/**', ...NO_SCREENS], use: { ...devices['Desktop Safari'] } },
    // The static shape: the library in the browser's IndexedDB, no API. Its own specs plus the shared ones that never call the server.
    { name: 'static-chromium', ...STATIC, use: { ...devices['Desktop Chrome'], baseURL: STATIC_URL } },
    { name: 'static-firefox', ...STATIC, use: { ...devices['Desktop Firefox'], baseURL: STATIC_URL } },
    { name: 'static-webkit', ...STATIC, ...WEBKIT, use: { ...devices['Desktop Safari'], baseURL: STATIC_URL } },
  ],
  // Three processes: the API with one in-memory database per test scope, Vite proxying /api to it, and the static-test build on its own port.
  webServer: [
    { command: 'npx tsx apps/server/src/index.ts', cwd: resolve(import.meta.dirname, '..'), url: `${TEST_API}/api/v1/health/ready`, reuseExistingServer: !process.env.CI, env: { PORT: '8797', HOST: '127.0.0.1', DATABASE_PATH: ':memory:', OPENWOD_TEST_SCOPES: '1', LOG_LEVEL: 'warn' } },
    { command: 'npm run dev -- --mode test --port 5174', url: 'http://127.0.0.1:5174', reuseExistingServer: !process.env.CI, env: { OPENWOD_API: TEST_API } },
    { command: 'npm run dev -- --mode static-test --port 5175', url: STATIC_URL, reuseExistingServer: !process.env.CI },
  ],
});
