/**
 * The newest release (UI-40, DEP-21): once a day the server asks GitHub for the project's latest release, and tells its
 * devices when that one is newer than itself (API-06). The devices never ask anybody but their own server.
 *
 * It is the one call this server makes to the outside, and it says nothing of the household: no version, no address
 * of its own, no identifier. RELEASE_CHECK=false leaves it out. A call that fails, is refused or answers with something
 * else than a release changes nothing: what was known stays, and the next day asks again.
 */
export interface Release { version: string; url: string }

/** GitHub's latest release of the project: never a draft and never a pre-release. */
export const LATEST_RELEASE = 'https://api.github.com/repos/RomanBoegli/OpenWOD/releases/latest';
/** Where a release's notes are read. Built here from the version, so nothing an answer carries becomes a link. */
export const releasePage = (version: string): string => `https://github.com/RomanBoegli/OpenWOD/releases/tag/v${version}`;

const DAY = 24 * 60 * 60 * 1000;
const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

/** `1.10.0` or `v1.10.0` as three numbers. Anything else (a pre-release, a name) is no version here. */
export function parseVersion(text: unknown): [number, number, number] | undefined {
  const match = typeof text === 'string' ? VERSION.exec(text.trim()) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** Whether `candidate` is a later version than `than`. Two that cannot both be read are never newer. */
export function isNewer(candidate: string, than: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(than);
  if (!a || !b) return false;
  for (let part = 0; part < 3; part++) if (a[part] !== b[part]) return a[part] > b[part];
  return false;
}

/** The release in GitHub's answer, or nothing when it is no plain release with a version as its tag. */
export function readRelease(body: unknown): Release | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const { tag_name: tag, draft, prerelease } = body as { tag_name?: unknown; draft?: unknown; prerelease?: unknown };
  const parts = parseVersion(tag);
  if (!parts || draft === true || prerelease === true) return undefined;
  const version = parts.join('.');
  return { version, url: releasePage(version) };
}

export interface ReleaseWatch {
  /** The latest release when it is newer than this server, otherwise nothing. */
  newer(): Release | undefined;
  /** Asks once. Never rejects. */
  check(): Promise<void>;
  stop(): void;
}

export interface ReleaseWatchOptions {
  /** The version this server runs. */
  version: string;
  fetch?: typeof globalThis.fetch;
  /** Milliseconds between two questions. */
  every?: number;
  /** Told why a question brought nothing, for the debug log. */
  onMiss?: (reason: string) => void;
}

/** Asks now and then once a day. The timer never keeps the process alive. */
export function watchReleases({ version, fetch = globalThis.fetch, every = DAY, onMiss }: ReleaseWatchOptions): ReleaseWatch {
  let latest: Release | undefined;
  const check = async () => {
    try {
      const response = await fetch(LATEST_RELEASE, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'OpenWOD' }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) { onMiss?.(`GitHub answered ${response.status}.`); return; }
      const release = readRelease(await response.json());
      if (release) latest = release; else onMiss?.('The answer names no release with a version.');
    } catch (error) { onMiss?.(error instanceof Error ? error.message : String(error)); }
  };
  void check();
  const timer = setInterval(() => void check(), every);
  timer.unref();
  return {
    newer: () => latest && isNewer(latest.version, version) ? latest : undefined,
    check,
    stop: () => clearInterval(timer),
  };
}
