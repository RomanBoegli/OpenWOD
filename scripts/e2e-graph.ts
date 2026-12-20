import { build } from 'esbuild';
import { resolve } from 'node:path';
import { AREAS, SERVER_ENTRY, SHELL_ENTRY, type Area, type Graph } from './e2e-areas';

/**
 * The import graph the selection reads (scripts/e2e-areas.ts), from esbuild's own resolver: which source files each
 * area's screens reach, which the whole web app reaches, and which the server does. Nothing is written and no package
 * is bundled; a file that fails to resolve fails the graph, and its caller then runs everything.
 */
const ASSETS = ['.webp', '.png', '.jpg', '.svg', '.mov', '.webm', '.mp4', '.m4a', '.mp3', '.wav', '.woff', '.woff2', '.md', '.yaml', '.json'];

async function reach(root: string, entries: readonly string[], platform: 'browser' | 'node'): Promise<Set<string>> {
  if (!entries.length) return new Set();
  const result = await build({
    absWorkingDir: root, entryPoints: [...entries], bundle: true, write: false, metafile: true, outdir: 'graph', platform, format: 'esm', packages: 'external', logLevel: 'silent', jsx: 'automatic',
    loader: Object.fromEntries(ASSETS.filter(extension => extension !== '.json').map(extension => [extension, 'file' as const])),
  });
  return new Set(Object.keys(result.metafile.inputs).map(file => file.replace(/\\/g, '/')));
}

export async function buildGraph(root: string = resolve(import.meta.dirname, '..')): Promise<Graph> {
  const screens = (Object.keys(AREAS) as Area[]).filter((area): area is Exclude<Area, 'household'> => area !== 'household');
  const [shell, server, ...areas] = await Promise.all([reach(root, [SHELL_ENTRY], 'browser'), reach(root, [SERVER_ENTRY], 'node'), ...screens.map(area => reach(root, AREAS[area].entries, 'browser'))]);
  return { shell, server, areas: Object.fromEntries(screens.map((area, index) => [area, areas[index]])) as unknown as Graph["areas"] };
}
