import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { AREA_NAMES, AREAS, matrixOf, projectSpecs, runsIn, SCREENS_SPEC, select, SERVER_ENTRY, SHELL_ENTRY, specPath, STATIC_SHARED, versionOnlyDiff, type Graph } from '../../scripts/e2e-areas';
import { buildGraph } from '../../scripts/e2e-graph';

// Reads tests/e2e, apps and packages only: the image build runs this test, and docs, assets and .github are not in its context.
const ROOT = resolve(import.meta.dirname, '../..');
const CI = ['chromium', 'firefox', 'webkit', 'static-chromium'];
const onDisk = (folder: string, prefix = ''): string[] => readdirSync(resolve(ROOT, folder), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? onDisk(`${folder}/${entry.name}`, `${prefix}${entry.name}/`) : entry.name.endsWith('.spec.ts') ? [`${prefix}${entry.name.replace(/\.spec\.ts$/, '')}`] : []);

describe('browser suite by what changed', () => {
  let graph: Graph;
  beforeAll(async () => { graph = await buildGraph(ROOT); });
  const runs = (...files: string[]) => select(files, graph);
  const specsOf = (...files: string[]) => { const selection = runs(...files); return selection.everything ? 'everything' : [...new Set([...selection.specs, ...selection.serverSpecs])].sort(); };

  it('puts every spec on disk in an area, and names no spec or screen that does not exist', () => {
    const listed = new Set(AREA_NAMES.flatMap(area => AREAS[area].specs));
    expect(onDisk('tests/e2e').filter(spec => spec !== SCREENS_SPEC && !listed.has(spec))).toEqual([]);
    for (const spec of [...listed, ...STATIC_SHARED]) expect(existsSync(resolve(ROOT, specPath(spec))), spec).toBe(true);
    for (const entry of [SHELL_ENTRY, SERVER_ENTRY, ...AREA_NAMES.flatMap(area => AREAS[area].entries)]) expect(existsSync(resolve(ROOT, entry)), entry).toBe(true);
  });

  it('reads the reach of a source file from the import graph', () => {
    // Every screen is part of the app, and each area reaches its own screen.
    for (const area of ['player', 'editor', 'library', 'settings'] as const) for (const entry of AREAS[area].entries) { expect(graph.shell.has(entry), entry).toBe(true); expect(graph.areas[area].has(entry), entry).toBe(true); }
    expect(graph.areas.settings.has('apps/web/src/settings/TrainingSettings.tsx')).toBe(true);
    expect(graph.areas.editor.has('apps/web/src/settings/TrainingSettings.tsx')).toBe(false);
    expect(graph.areas.editor.has('apps/web/src/Editor.module.css')).toBe(true);
    expect(graph.server.has('apps/server/src/store.ts')).toBe(true);
    expect(graph.server.has('packages/domain/src/compiler.ts')).toBe(true);
    expect(graph.shell.has('apps/server/src/store.ts')).toBe(false);
  });

  it('runs nothing for what no browser loads', () => {
    const selection = runs('docs/deploy.md', 'README.md', 'AGENT.md', 'docs/releases/v1.9.0.md', 'assets/logo.svg', '.github/workflows/release.yml', '.github/dependabot.yml', 'tests/unit/engine.test.ts', 'tests/production/smoke.spec.ts', 'Dockerfile', 'compose.yaml', 'CITATION.cff', '.env.example', 'scripts/generate-cues.ts', 'schemas/workout.schema.json', 'tests/e2e/screens.spec.ts');
    expect(selection).toMatchObject({ everything: false, specs: [], serverSpecs: [] });
    expect(selection.choices.every(choice => choice.runs === 'nothing')).toBe(true);
    expect(matrixOf(CI, selection)).toEqual([]);
  });

  it('runs a changed spec itself, in the projects that have it', () => {
    const selection = runs('tests/e2e/remote.spec.ts', 'tests/e2e/static/cards.spec.ts', 'tests/e2e/editor.spec.ts');
    expect(selection.specs).toEqual(['editor', 'remote', 'static/cards']);
    expect(matrixOf(CI, selection)).toEqual([
      ...['chromium', 'firefox', 'webkit'].map(project => ({ project, engine: project, specs: 'tests/e2e/editor.spec.ts tests/e2e/remote.spec.ts' })),
      { project: 'static-chromium', engine: 'chromium', specs: 'tests/e2e/editor.spec.ts tests/e2e/static/cards.spec.ts' },
    ]);
  });

  it('narrows a leaf file to the areas that reach it', () => {
    expect(specsOf('apps/web/src/settings/TrainingSettings.tsx')).toEqual([...AREAS.settings.specs].sort());
    expect(specsOf('apps/web/src/Editor.tsx', 'apps/web/src/Editor.module.css')).toEqual([...AREAS.editor.specs].sort());
    // The remote page is the player's area alone.
    expect(specsOf('apps/web/src/Remote.tsx')).toEqual([...AREAS.player.specs].sort());
  });

  it('keeps a server change to the household area in the server shape', () => {
    const selection = runs('apps/server/src/store.ts', 'apps/server/src/remote.ts');
    expect(selection).toMatchObject({ everything: false, specs: [], serverSpecs: [...AREAS.household.specs].sort() });
    expect(projectSpecs('static-chromium', selection)).toEqual([]);
    expect(projectSpecs('webkit', selection)).toEqual(['athletes', 'handover', 'household', 'login', 'migration', 'packs', 'remote']);
    expect(matrixOf(CI, selection).map(entry => entry.project)).toEqual(['chromium', 'firefox', 'webkit']);
  });

  it('runs everything when in doubt: the app shell, the test helpers, the configuration, a dependency, an unknown file', () => {
    for (const file of ['apps/web/src/App.tsx', 'apps/web/src/main.tsx', 'apps/web/src/global.css', 'apps/web/src/data/client.ts', 'apps/web/index.html', 'apps/web/public/manifest.webmanifest', 'tests/e2e/helpers.ts', 'tests/e2e/fixtures.ts', 'tests/playwright.config.ts', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'scripts/e2e-areas.ts', 'scripts/install-browsers.mjs', '.github/workflows/check.yml', 'apps/web/src/gone-since.ts', 'somewhere/new.txt']) {
      expect(specsOf(file), file).toBe('everything');
    }
    const selection = runs('docs/deploy.md', 'apps/web/src/App.tsx');
    expect(matrixOf(CI, selection)).toEqual(CI.map(project => ({ project, engine: project.replace('static-', ''), specs: '' })));
  });

  it('follows the session hook to the player, and runs everything for what every screen imports', () => {
    const hook = runs('apps/web/src/use-workout.ts');
    expect(hook.everything).toBe(false);
    expect(hook.specs).toEqual(expect.arrayContaining(['player', 'remote', 'recovery', 'handover']));
    expect(hook.specs).not.toContain('editor');
    expect(runs('packages/engine/src/index.ts')).toMatchObject({ everything: true, choices: [{ why: 'every screen imports it' }] });
    expect(runs('workouts/benchmarks/fran.wod.yaml')).toMatchObject({ everything: true, choices: [{ why: 'a bundled workout, part of the generated bundle: every screen imports it' }] });
    // The device's data layer is the household's too: its specs come along with the screens that use the file.
    const uplink = runs('apps/web/src/data/remote-control.ts');
    expect(uplink.everything).toBe(false);
    expect(uplink.specs).toEqual(expect.arrayContaining(['household', 'migration', 'remote', 'player']));
  });

  it('takes a release\'s version bump for nothing, and a dependency for everything', () => {
    const version = (from: string, to: string) => `--- a/package.json\n+++ b/package.json\n@@ -3 +3 @@\n-  "version": "${from}",\n+  "version": "${to}",\n`;
    expect(versionOnlyDiff('package.json', version('1.8.2', '1.9.0'))).toBe(true);
    const lock = '--- a/package-lock.json\n+++ b/package-lock.json\n@@ -3 +3 @@\n-  "version": "1.8.2",\n+  "version": "1.9.0",\n@@ -9 +9 @@\n-      "version": "1.8.2",\n+      "version": "1.9.0",\n';
    expect(versionOnlyDiff('package-lock.json', lock)).toBe(true);
    expect(versionOnlyDiff('package.json', `${version('1.8.2', '1.9.0')}@@ -40 +40 @@\n-    "vite": "8.3.5",\n+    "vite": "8.4.4",\n`)).toBe(false);
    expect(versionOnlyDiff('package.json', '@@ -40 +40 @@\n-    "vite": "8.3.5",\n+    "vite": "8.4.4",\n')).toBe(false);
    // A dependency's own entry in the lockfile changes its version too, and more lines with it.
    expect(versionOnlyDiff('package-lock.json', `${lock}@@ -2900 +2900 @@\n-      "version": "0.1.2",\n+      "version": "0.1.3",\n`)).toBe(false);
    expect(versionOnlyDiff('package.json', '')).toBe(false);
    expect(versionOnlyDiff('vite.config.ts', version('1', '2'))).toBe(false);
    const selection = select(['package.json', 'package-lock.json', 'docs/releases/v1.9.0.md', 'CITATION.cff', 'Dockerfile', '.env.example', 'README.md'], graph, new Set(['package.json', 'package-lock.json']));
    expect(matrixOf(CI, selection)).toEqual([]);
  });

  it('gives each project the specs its shape runs', () => {
    expect(runsIn('webkit', 'player')).toBe(true);
    expect(runsIn('webkit', 'static/cards')).toBe(false);
    expect(runsIn('static-webkit', 'player')).toBe(true);
    expect(runsIn('static-webkit', 'static/cards')).toBe(true);
    expect(runsIn('static-webkit', 'handover')).toBe(false);
  });
});
