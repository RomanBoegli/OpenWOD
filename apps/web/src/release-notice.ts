/**
 * A newer release (UI-40): what the household server found, and what this device answered when it was told.
 * Dismiss holds for that release, Remind me later for three days, and a release after it is told anew.
 * The answers are this device's own (`localStorage`): another device of the household is told for itself.
 */
export interface Release { version: string; url: string }
export interface ReleaseAnswers {
  /** The release nobody wants to hear of again on this device. */
  dismissed?: string;
  /** The release to be told of again, and from when (milliseconds since 1970). */
  later?: { version: string; until: number };
}

export const RELEASE_ANSWERS_KEY = 'openwod.release.v1';
export const REMIND_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/**
 * The release in the server's answer, or nothing. The link is opened from this page, so it is taken only when it leads
 * to GitHub over HTTPS, whatever answered in the server's place.
 */
export function releaseOf(value: unknown): Release | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { version, url } = value as { version?: unknown; url?: unknown };
  return typeof version === 'string' && VERSION.test(version) && typeof url === 'string' && url.startsWith('https://github.com/') ? { version, url } : undefined;
}

export function readReleaseAnswers(): ReleaseAnswers {
  try {
    const stored = JSON.parse(localStorage.getItem(RELEASE_ANSWERS_KEY) ?? 'null') as { dismissed?: unknown; later?: { version?: unknown; until?: unknown } } | null;
    const later = stored?.later;
    return {
      ...(typeof stored?.dismissed === 'string' ? { dismissed: stored.dismissed } : {}),
      ...(later && typeof later.version === 'string' && typeof later.until === 'number' && Number.isFinite(later.until) ? { later: { version: later.version, until: later.until } } : {}),
    };
  } catch { return {}; }
}

function write(answers: ReleaseAnswers): void {
  // A browser that keeps nothing asks again at the next visit: no reason to stand in anybody's way.
  try { localStorage.setItem(RELEASE_ANSWERS_KEY, JSON.stringify(answers)); } catch { /* not kept */ }
}

/** Not again for this release. */
export const dismissRelease = (release: Release): void => write({ dismissed: release.version });
/** Again in three days. An earlier Dismiss of another release is of no use any more and goes. */
export const remindOfRelease = (release: Release, now: number = Date.now()): void => write({ later: { version: release.version, until: now + REMIND_AFTER_MS } });

/** Whether this device is to be told of the release now. */
export function tellsOf(release: Release | undefined, answers: ReleaseAnswers, now: number = Date.now()): release is Release {
  if (!release) return false;
  if (answers.dismissed === release.version) return false;
  return !(answers.later?.version === release.version && now < answers.later.until);
}
