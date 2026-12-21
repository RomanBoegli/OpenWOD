/**
 * Which browser tests a change needs (docs/development.md, "Checks"). Pure logic: the areas of the suite, the specs
 * each project runs, and `select`, which turns a list of changed files into the specs to run. The import graph it reads
 * comes from scripts/e2e-graph.ts, so nothing here names a source file by hand except the screens the areas start from.
 *
 * The rule of thumb is that doubt runs everything: a file nobody knows, a shared file, a test helper, the configuration.
 * Only a file whose reach is known narrows a run.
 */

export const AREA_NAMES = ['player', 'editor', 'library', 'settings', 'household'] as const;
export type Area = typeof AREA_NAMES[number];

/**
 * An area: the screens it starts from (their import graph says which source files reach it) and the specs that test
 * it, by their path under tests/e2e without the ending. A spec may sit in two areas. The household area has no screen:
 * it is the server and what the server imports.
 */
export const AREAS: Record<Area, { entries: readonly string[]; specs: readonly string[] }> = {
  player: { entries: ['apps/web/src/Player.tsx', 'apps/web/src/Remote.tsx'], specs: ['player', 'recovery', 'tabs', 'handover', 'remote', 'quick-timer', 'athletes', 'static/session-layout'] },
  editor: { entries: ['apps/web/src/Editor.tsx'], specs: ['editor', 'static/time-fields'] },
  library: { entries: ['apps/web/src/Library.tsx', 'apps/web/src/Overview.tsx', 'apps/web/src/History.tsx', 'apps/web/src/ImportPreview.tsx', 'apps/web/src/QuickTimer.tsx', 'apps/web/src/Athletes.tsx', 'apps/web/src/AthletePage.tsx'], specs: ['library', 'packs', 'quick-timer', 'athletes', 'static/library', 'static/cards', 'static/history', 'static/packs'] },
  settings: { entries: ['apps/web/src/Settings.tsx'], specs: ['settings', 'athletes', 'static/settings', 'static/strings', 'static/backup'] },
  household: { entries: [], specs: ['household', 'handover', 'remote', 'migration', 'packs', 'login', 'athletes', 'static/migration', 'static/backup'] },
};
/** Where the whole web app starts, and the server: the two graphs a file is looked up in besides the areas'. */
export const SHELL_ENTRY = 'apps/web/src/main.tsx';
export const SERVER_ENTRY = 'apps/server/src/index.ts';

/** The screenshot pass (`SCREENS=1`) is no test and belongs to no area. */
export const SCREENS_SPEC = 'screens';
/** The specs outside tests/e2e/static that the static projects run too, because they never call the server. */
export const STATIC_SHARED = ['player', 'editor', 'settings', 'tabs', 'library', 'recovery', 'quick-timer', 'athletes'] as const;

export const isStaticProject = (project: string): boolean => project.startsWith('static-');
/** The engine a project needs installed: `static-webkit` runs in WebKit. */
export const engineOf = (project: string): string => project.replace(/^static-/, '');
/** Whether a project runs a spec: the static projects their own folder and the shared ones, the others everything else. */
export const runsIn = (project: string, spec: string): boolean => isStaticProject(project) ? spec.startsWith('static/') || (STATIC_SHARED as readonly string[]).includes(spec) : !spec.startsWith('static/');
export const specPath = (spec: string): string => `tests/e2e/${spec}.spec.ts`;

/** The files each graph reaches, as paths from the repository root. */
export interface Graph {
  areas: Record<Exclude<Area, 'household'>, ReadonlySet<string>>;
  shell: ReadonlySet<string>;
  server: ReadonlySet<string>;
}

export interface Choice { file: string; runs: 'nothing' | 'everything' | string; why: string }
export interface Selection {
  /** Every spec in every project. */
  everything: boolean;
  /** Specs to run in every project that has them. */
  specs: string[];
  /** Specs a server-only change adds: the server shape runs them, the static shape has no server to break. */
  serverSpecs: string[];
  /** One line per changed file: what it brought in and why. */
  choices: Choice[];
}

const NOTHING: [RegExp, string][] = [
  [/^docs\//, 'documentation'],
  [/^assets\//, 'pictures of the repository'],
  [/\.md$/, 'documentation'],
  [/^\.github\/(?!workflows\/check\.yml$)/, 'a workflow or repository setting the suite does not run through'],
  [/^tests\/unit\//, 'a unit test, which the repository check runs'],
  [/^tests\/production\/|^tests\/playwright\.production\.config\.ts$/, 'the production smoke, which the release runs'],
  [/^tests\/vitest\.config\.ts$/, 'the unit test configuration'],
  [/^(Dockerfile|compose[^/]*\.ya?ml|\.dockerignore|\.gitignore|\.env\.example|CITATION\.cff|LICENSE|\.nvmrc)$/, 'packaging or metadata'],
  [/^deploy\//, 'deployment files'],
  [/^schemas\//, 'the published schemas, which the repository check compares'],
  [/^scripts\/(?!e2e|install-browsers)/, 'a script the browser suite does not use'],
];

/** Shared by every test or by the run itself: named here for the reason they give, since doubt would run everything for them anyway. */
const EVERYTHING: [RegExp, string][] = [
  [/^\.github\/workflows\/check\.yml$/, 'the workflow that runs the suite'],
  [/^(package\.json|package-lock\.json|\.npmrc)$/, 'a dependency or a script'],
  [/^(vite\.config\.ts|tsconfig\.json)$/, 'the build of every screen'],
  [/^tests\/playwright\.config\.ts$|^tests\/e2e\/(?!.*\.spec\.ts$)/, 'the configuration and helpers every browser test uses'],
  [/^scripts\/(e2e|install-browsers)/, 'the selection and the browser install themselves'],
  [/^apps\/web\/(index\.html|public\/)/, 'the page every screen loads in'],
];

const specOf = (file: string): string | undefined => /^tests\/e2e\/((?:static\/)?[^/]+)\.spec\.ts$/.exec(file)?.[1];

/**
 * Chooses the specs for a set of changed files. `versionOnly` names the files (package.json, package-lock.json) whose
 * change is the release's version number alone, which no test reads.
 */
export function select(changed: readonly string[], graph: Graph, versionOnly: ReadonlySet<string> = new Set()): Selection {
  const specs = new Set<string>(), serverSpecs = new Set<string>();
  const choices: Choice[] = [];
  let everything = false;
  const all = (file: string, why: string) => { everything = true; choices.push({ file, runs: 'everything', why }); };
  const areas = (file: string, found: Area[], why: string, into: Set<string> = specs) => { for (const area of found) for (const spec of AREAS[area].specs) into.add(spec); choices.push({ file, runs: found.join(', '), why }); };
  for (const raw of changed) {
    const file = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!file) continue;
    if (versionOnly.has(file)) { choices.push({ file, runs: 'nothing', why: 'only the version number changed' }); continue; }
    const quiet = NOTHING.find(([pattern]) => pattern.test(file));
    if (quiet) { choices.push({ file, runs: 'nothing', why: quiet[1] }); continue; }
    const spec = specOf(file);
    if (spec === SCREENS_SPEC) { choices.push({ file, runs: 'nothing', why: 'the screenshot pass, which runs with SCREENS=1 only' }); continue; }
    if (spec) { specs.add(spec); choices.push({ file, runs: spec, why: 'the spec itself' }); continue; }
    const shared = EVERYTHING.find(([pattern]) => pattern.test(file));
    if (shared) { all(file, shared[1]); continue; }
    if (file.startsWith('apps/server/')) { areas(file, ['household'], 'the server: the server shape only', serverSpecs); continue; }
    // A bundled workout reaches the app through the generated bundle.
    const source = /^workouts\/.+\.ya?ml$/.test(file) ? 'packages/domain/src/generated/bundled.ts' : file;
    const reached = (Object.keys(graph.areas) as Exclude<Area, 'household'>[]).filter(area => graph.areas[area].has(source));
    const bundled = source === file ? '' : 'a bundled workout, part of the generated bundle: ';
    // Reached by the app shell alone (the router, the global styles), or by every screen: all of the app stands on it.
    if (graph.shell.has(source) && !reached.length) { all(file, `${bundled}the app shell, which every screen stands on`); continue; }
    if (reached.length === Object.keys(graph.areas).length) { all(file, `${bundled}every screen imports it`); continue; }
    // The household area is the server and the device's data layer, which the household's own specs test through the app.
    const household = graph.server.has(source) || source.startsWith('apps/web/src/data/');
    const found: Area[] = [...reached, ...(household ? ['household' as const] : [])];
    if (found.length) { areas(file, found, `${bundled}imported by these areas`); continue; }
    all(file, 'not known to the import graph');
  }
  return { everything, specs: [...specs].sort(), serverSpecs: [...serverSpecs].sort(), choices };
}

/** What one project runs of a selection: undefined for its whole suite, an empty list for nothing. */
export function projectSpecs(project: string, selection: Selection): string[] | undefined {
  if (selection.everything) return undefined;
  const wanted = isStaticProject(project) ? selection.specs : [...new Set([...selection.specs, ...selection.serverSpecs])].sort();
  return wanted.filter(spec => runsIn(project, spec));
}

export interface MatrixEntry { project: string; engine: string; specs: string }
/** The jobs of a run: one per project that has something to do, with its specs as Playwright arguments (none for the whole project). */
export function matrixOf(projects: readonly string[], selection: Selection): MatrixEntry[] {
  return projects.flatMap(project => {
    const chosen = projectSpecs(project, selection);
    if (chosen && !chosen.length) return [];
    return [{ project, engine: engineOf(project), specs: (chosen ?? []).map(specPath).join(' ') }];
  });
}

/** Whether a diff of package.json or package-lock.json (unified, no context) changes version lines only: one in the manifest, the two of the root package in the lockfile. */
export function versionOnlyDiff(file: string, diff: string): boolean {
  const lines = diff.split('\n').filter(line => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));
  const limit = file === 'package.json' ? 2 : file === 'package-lock.json' ? 4 : 0;
  return lines.length > 0 && lines.length <= limit && lines.length % 2 === 0 && lines.every(line => /^[+-]\s*"version": "\d+\.\d+\.\d+[^"]*",?\s*$/.test(line));
}
