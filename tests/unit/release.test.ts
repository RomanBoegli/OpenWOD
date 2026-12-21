import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../apps/server/src/app';
import { readConfig } from '../../apps/server/src/config';
import { isNewer, LATEST_RELEASE, parseVersion, readRelease, releasePage, watchReleases } from '../../apps/server/src/release';
import { Store } from '../../apps/server/src/store';
import { dismissRelease, readReleaseAnswers, RELEASE_ANSWERS_KEY, releaseOf, REMIND_AFTER_MS, remindOfRelease, tellsOf } from '../../apps/web/src/release-notice';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } } });
afterEach(() => store.clear());

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const github = (tag: string, more: Record<string, unknown> = {}) => ({ tag_name: tag, html_url: 'https://example.org/elsewhere', draft: false, prerelease: false, ...more });

describe('the newest release, on the server (DEP-21, API-06)', () => {
  it('reads a version with or without its v, and nothing else', () => {
    expect(parseVersion('1.10.0')).toEqual([1, 10, 0]);
    expect(parseVersion(' v2.0.13 ')).toEqual([2, 0, 13]);
    for (const not of ['1.10', '1.10.0-rc.1', 'v1.10.0+build', 'latest', '', '1.x.0', 7, null, undefined]) expect(parseVersion(not), String(not)).toBeUndefined();
  });

  it('compares versions by their numbers, not as text', () => {
    expect(isNewer('1.10.0', '1.9.1')).toBe(true);
    expect(isNewer('v2.0.0', '1.99.99')).toBe(true);
    expect(isNewer('1.9.2', '1.9.1')).toBe(true);
    expect(isNewer('1.9.1', '1.9.1')).toBe(false);
    expect(isNewer('1.9.0', '1.9.1')).toBe(false);
    expect(isNewer('1.9.1', '1.10.0')).toBe(false);
    // What cannot be read is never newer.
    expect(isNewer('2.0.0-rc.1', '1.9.1')).toBe(false);
    expect(isNewer('2.0.0', '0.0.0-dev')).toBe(false);
  });

  it('takes a plain release from GitHub’s answer and builds the link to its notes itself', () => {
    expect(readRelease(github('v1.10.0'))).toEqual({ version: '1.10.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v1.10.0' });
    expect(releasePage('1.10.0')).toBe('https://github.com/RomanBoegli/OpenWOD/releases/tag/v1.10.0');
    expect(readRelease(github('v1.10.0', { draft: true }))).toBeUndefined();
    expect(readRelease(github('v1.10.0', { prerelease: true }))).toBeUndefined();
    expect(readRelease(github('nightly'))).toBeUndefined();
    for (const not of [null, 'v1.10.0', [], {}, { message: 'API rate limit exceeded' }]) expect(readRelease(not)).toBeUndefined();
  });

  it('asks GitHub alone, says nothing of the household, and tells only of a release newer than the server', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let latest = 'v1.9.1';
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), headers: init?.headers as Record<string, string> }); return answer(github(latest)); }) as typeof globalThis.fetch;
    const watch = watchReleases({ version: '1.9.1', fetch, every: 3_600_000 });
    try {
      await watch.check();
      expect(watch.newer()).toBeUndefined();
      latest = 'v1.10.0';
      await watch.check();
      expect(watch.newer()).toEqual({ version: '1.10.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v1.10.0' });
      // An older one than the server runs (a release taken back) is nothing to tell of.
      latest = 'v1.9.0';
      await watch.check();
      expect(watch.newer()).toBeUndefined();
      expect(new Set(calls.map(call => call.url))).toEqual(new Set([LATEST_RELEASE]));
      expect(calls.length).toBeGreaterThanOrEqual(3);
      for (const call of calls) {
        expect(call.headers).toEqual({ accept: 'application/vnd.github+json', 'user-agent': 'OpenWOD' });
        expect(JSON.stringify(call)).not.toContain('1.9.1');
      }
    } finally { watch.stop(); }
  });

  it('keeps what it knew when a question fails, and never throws', async () => {
    const misses: string[] = [];
    let next: () => Promise<Response> = async () => answer(github('v1.10.0'));
    const watch = watchReleases({ version: '1.9.1', fetch: (() => next()) as typeof globalThis.fetch, every: 3_600_000, onMiss: reason => misses.push(reason) });
    try {
      await watch.check();
      expect(watch.newer()?.version).toBe('1.10.0');
      next = async () => { throw new TypeError('fetch failed'); };
      await expect(watch.check()).resolves.toBeUndefined();
      next = async () => answer({ message: 'API rate limit exceeded' }, 403);
      await watch.check();
      next = async () => new Response('<html>not json</html>', { status: 200 });
      await watch.check();
      next = async () => answer(github('nightly'));
      await watch.check();
      expect(watch.newer()?.version).toBe('1.10.0');
      expect(misses).toHaveLength(4);
      expect(misses[0]).toBe('fetch failed');
      expect(misses[1]).toBe('GitHub answered 403.');
    } finally { watch.stop(); }
  });

  it('names a newer release in the readiness answer, and nothing when there is none or nobody asks', async () => {
    let newer: { version: string; url: string } | undefined;
    const { store: data } = await Store.open(':memory:', { appVersion: '1.9.1' });
    const asking = await createServer({ webRoot: '/does-not-exist', version: '1.9.1', store: data, release: () => newer });
    const silent = await createServer({ webRoot: '/does-not-exist', version: '1.9.1', store: data });
    try {
      expect((await asking.inject('/api/v1/health/ready')).json()).not.toHaveProperty('release');
      newer = { version: '1.10.0', url: releasePage('1.10.0') };
      expect((await asking.inject('/api/v1/health/ready')).json()).toMatchObject({ status: 'ok', version: '1.9.1', release: { version: '1.10.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v1.10.0' } });
      expect((await silent.inject('/api/v1/health/ready')).json()).not.toHaveProperty('release');
      // The container's own check stays as small as it was.
      expect((await asking.inject('/api/v1/health/live')).json()).toEqual({ status: 'ok', version: '1.9.1' });
    } finally { await asking.close(); await silent.close(); data.close(); }
  });

  it('is on unless RELEASE_CHECK says false, and a value that is neither is named', () => {
    expect(readConfig({}).releaseCheck).toBe(true);
    expect(readConfig({ RELEASE_CHECK: '' }).releaseCheck).toBe(true);
    expect(readConfig({ RELEASE_CHECK: ' TRUE ' }).releaseCheck).toBe(true);
    expect(readConfig({ RELEASE_CHECK: 'false' }).releaseCheck).toBe(false);
    expect(() => readConfig({ RELEASE_CHECK: 'weekly' })).toThrow(/^RELEASE_CHECK must be true or false/);
  });
});

describe('the newest release, on a device (UI-40)', () => {
  const release = { version: '1.10.0', url: 'https://github.com/RomanBoegli/OpenWOD/releases/tag/v1.10.0' };
  const NOW = Date.UTC(2026, 11, 21, 12);

  it('takes a release from its server only with a plain version and a link to GitHub', () => {
    expect(releaseOf(release)).toEqual(release);
    expect(releaseOf({ ...release, more: 1 })).toEqual(release);
    for (const not of [undefined, null, 'v1.10.0', { version: '1.10.0' }, { ...release, version: 'v1.10.0' }, { ...release, version: '<b>1</b>' }, { ...release, url: 'javascript:alert(1)' }, { ...release, url: 'http://github.com/x' }, { ...release, url: 'https://github.com.example.org/x' }]) expect(releaseOf(not), JSON.stringify(not)).toBeUndefined();
  });

  it('tells of a release until it is dismissed, and again of the one after it', () => {
    expect(tellsOf(undefined, {}, NOW)).toBe(false);
    expect(tellsOf(release, readReleaseAnswers(), NOW)).toBe(true);
    dismissRelease(release);
    expect(readReleaseAnswers()).toEqual({ dismissed: '1.10.0' });
    expect(tellsOf(release, readReleaseAnswers(), NOW + 365 * 86_400_000)).toBe(false);
    expect(tellsOf({ ...release, version: '1.10.1' }, readReleaseAnswers(), NOW)).toBe(true);
  });

  it('waits three days after Remind me later, for that release alone', () => {
    remindOfRelease(release, NOW);
    expect(readReleaseAnswers()).toEqual({ later: { version: '1.10.0', until: NOW + REMIND_AFTER_MS } });
    expect(REMIND_AFTER_MS).toBe(3 * 86_400_000);
    expect(tellsOf(release, readReleaseAnswers(), NOW + 1)).toBe(false);
    expect(tellsOf(release, readReleaseAnswers(), NOW + REMIND_AFTER_MS - 1)).toBe(false);
    expect(tellsOf(release, readReleaseAnswers(), NOW + REMIND_AFTER_MS)).toBe(true);
    expect(tellsOf({ ...release, version: '1.11.0' }, readReleaseAnswers(), NOW + 1)).toBe(true);
  });

  it('reads answers that are not what it wrote as none, and tells without a place to keep them', () => {
    for (const stored of ['not json', '[]', '"dismissed"', JSON.stringify({ dismissed: 7, later: { version: '1.10.0', until: 'soon' } }), JSON.stringify({ later: { version: '1.10.0', until: null } })]) {
      store.set(RELEASE_ANSWERS_KEY, stored);
      expect(readReleaseAnswers(), stored).toEqual({});
    }
    const broken = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } } });
    try {
      expect(readReleaseAnswers()).toEqual({});
      expect(() => dismissRelease(release)).not.toThrow();
      expect(tellsOf(release, readReleaseAnswers(), NOW)).toBe(true);
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: broken }); }
  });
});
