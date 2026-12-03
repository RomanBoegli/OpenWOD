import { parseWorkout, type Workout } from '../../../packages/domain/src';
import { compileWorkout } from '../../../packages/domain/src/compiler';

const KEY = 'openwod.library.v1';
export const SAVED_LIMIT = 100;

/** Workouts saved on this device before 1.0, read once so they can be moved to the household server. Invalid entries are dropped, never approximated. */
export function loadSavedWorkouts(): Workout[] {
  try {
    const raw = localStorage.getItem(KEY);
    const stored: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(stored)) return [];
    const valid: Workout[] = [];
    for (const item of stored.slice(0, SAVED_LIMIT)) {
      try { const workout = parseWorkout(item); compileWorkout(workout); valid.push(workout); } catch { /* Skip entries this version cannot play. */ }
    }
    return valid;
  } catch { return []; }
}

export { freeWorkoutId, slugify } from '../../../packages/domain/src/library';

// ---- Editor drafts -------------------------------------------------------------------------------------------
import type { BuilderDraft } from '../../../packages/domain/src/builder';

export interface StoredDraft {
  id: string; draft: BuilderDraft; updatedAt: string; mode: 'create' | 'replace';
  /** File name when the draft came from an import. */
  importedFrom?: string;
  /**
   * The revision the edit started from (0 for a bundled workout not saved yet). Saving sends it as the expected
   * revision, so a change saved elsewhere meanwhile is a conflict, never overwritten. Drafts from before 1.9 have none.
   */
  baseRevision?: number;
}
/** Version 2 drafts may hold rests and groups, which an older build cannot open, so they live under their own key. */
export const DRAFTS_KEY = 'openwod.drafts.v2';
const DRAFTS_V1_KEY = 'openwod.drafts.v1';
/** The single draft for a brand-new workout; editing an existing workout uses that workout's ID. */
export const NEW_DRAFT_ID = 'new';
/** Duplicate keeps its draft beside the workout's own edits. */
const COPY_PREFIX = 'copy:';
export const copyDraftId = (id: string) => `${COPY_PREFIX}${id}`;
/** The workout a copy draft was made from (earlier builds used the workout's id itself). */
export const copySource = (draftId: string) => draftId.startsWith(COPY_PREFIX) ? draftId.slice(COPY_PREFIX.length) : draftId;

export function loadDrafts(): StoredDraft[] {
  try {
    // Version 1 drafts are version 2 drafts without rests or groups: they move across once.
    const earlier = localStorage.getItem(DRAFTS_V1_KEY);
    if (earlier !== null) {
      if (localStorage.getItem(DRAFTS_KEY) === null) localStorage.setItem(DRAFTS_KEY, earlier);
      localStorage.removeItem(DRAFTS_V1_KEY);
    }
    const stored: unknown = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter((item): item is StoredDraft => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.draft && Array.isArray(item.draft.sections) && typeof item.updatedAt === 'string' && ['create', 'replace'].includes(item.mode))).slice(0, 20).map(item => ({ ...item, ...(typeof item.importedFrom === 'string' ? { importedFrom: item.importedFrom.slice(0, 200) } : { importedFrom: undefined }), ...(Number.isInteger(item.baseRevision) && (item.baseRevision as number) >= 0 ? {} : { baseRevision: undefined }) }));
  } catch { return []; }
}

export function persistDrafts(drafts: StoredDraft[]): string | undefined {
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); return undefined; } catch { return 'This device could not save the draft. Keep this tab open or export when done.'; }
}
