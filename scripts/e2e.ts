import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AREA_NAMES, AREAS, matrixOf, projectSpecs, select, specPath, versionOnlyDiff, type Area, type Selection } from './e2e-areas';
import { buildGraph } from './e2e-graph';

/**
 * The browser suite by what changed (docs/development.md, "Checks").
 *
 *   tsx scripts/e2e.ts plan --base <commit> [--head <commit>] | --full   what the Check workflow runs, as its job matrix
 *   tsx scripts/e2e.ts changed [--since=<ref>] [--engines=all] [...]    runs what the uncommitted changes need
 *   tsx scripts/e2e.ts area <area>... [--engines=all] [...]             runs whole areas
 *
 * `changed` and `area` run WebKit in both shapes, and Firefox too with --engines=all; anything else goes to Playwright.
 * `npm run test:e2e` stays the whole suite.
 */
const ROOT = resolve(import.meta.dirname, '..');
const CI_PROJECTS = ['chromium', 'firefox', 'webkit', 'static-chromium'];
const EVERYTHING: Selection = { everything: true, specs: [], serverSpecs: [], choices: [] };

const git = (...args: string[]): string => {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim() || `exit ${result.status}`}`);
  return result.stdout;
};
const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean);

/** The files that differ between a commit and the work tree (or HEAD), and which of the two package files changed in their version alone. */
function changes(base: string, to: string): { files: string[]; versionOnly: Set<string> } {
  const range = to === 'worktree' ? [base] : [base, to];
  const files = lines(git('diff', '--name-only', '--no-renames', ...range));
  if (to === 'worktree') files.push(...lines(git('ls-files', '--others', '--exclude-standard')));
  const versionOnly = new Set(['package.json', 'package-lock.json'].filter(file => files.includes(file) && versionOnlyDiff(file, git('diff', '--unified=0', ...range, '--', file))));
  return { files: [...new Set(files)], versionOnly };
}

function describe(selection: Selection, title: string): string {
  const rows = selection.choices.map(choice => `| \`${choice.file}\` | ${choice.runs} | ${choice.why} |`);
  return [`### ${title}`, '', ...(rows.length ? ['| Changed | Runs | Why |', '| --- | --- | --- |', ...rows] : [selection.everything ? 'No list of changes: the whole suite.' : 'No file has changed since that run.']), ''].join('\n');
}

async function plan(args: string[]) {
  const value = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const projects = value('--projects')?.split(',').filter(Boolean) ?? CI_PROJECTS;
  const base = value('--base');
  let selection = EVERYTHING, title = 'Browser suite: everything';
  if (args.includes('--full')) title = 'Browser suite: everything (a full run was asked for)';
  else if (!base) title = 'Browser suite: everything (no earlier green run to compare with)';
  else {
    // Whatever goes wrong here (a commit that cannot be read, a file that does not resolve) ends in the whole suite.
    try {
      const { files, versionOnly } = changes(base, value('--head') ?? 'HEAD');
      selection = select(files, await buildGraph(ROOT), versionOnly);
      const matrix = matrixOf(projects, selection);
      title = selection.everything ? `Browser suite: everything (since ${base.slice(0, 7)})` : matrix.length ? `Browser suite: ${[...new Set([...selection.specs, ...selection.serverSpecs])].length} of its specs (since ${base.slice(0, 7)})` : `Browser suite: nothing to run (since ${base.slice(0, 7)})`;
    } catch (error) {
      selection = EVERYTHING;
      title = `Browser suite: everything (the changes could not be read: ${error instanceof Error ? error.message : String(error)})`;
    }
  }
  const matrix = matrixOf(projects, selection);
  const summary = describe(selection, title) + (matrix.length ? `\n${matrix.map(entry => `- **${entry.project}**: ${entry.specs ? entry.specs.split(' ').map(spec => `\`${spec.replace('tests/e2e/', '')}\``).join(', ') : 'all of it'}`).join('\n')}\n` : '');
  console.log(summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify(matrix)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  if (!process.env.GITHUB_OUTPUT) console.log(JSON.stringify(matrix));
}

/** Runs Playwright once per shape, so a spec the server shape alone needs never reaches a static project. */
function run(selection: Selection, engines: string[], rest: string[]): number {
  let ran = false, status = 0;
  for (const shape of ['', 'static-']) {
    const projects = engines.map(engine => `${shape}${engine}`);
    const chosen = projectSpecs(projects[0], selection);
    if (chosen && !chosen.length) continue;
    ran = true;
    const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'tests/playwright.config.ts', ...projects.map(project => `--project=${project}`), ...(chosen ?? []).map(specPath), ...rest], { cwd: ROOT, stdio: 'inherit' });
    status ||= result.status ?? 1;
  }
  if (!ran) console.log('Nothing for the browser.');
  return status;
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'plan') return plan(args);
  const engines = args.includes('--engines=all') ? ['webkit', 'firefox'] : ['webkit'];
  const since = args.find(arg => arg.startsWith('--since='))?.slice('--since='.length);
  const rest = args.filter(arg => arg !== '--engines=all' && !arg.startsWith('--since='));
  if (mode === 'area') {
    const wanted = rest.filter((arg): arg is Area => (AREA_NAMES as readonly string[]).includes(arg));
    if (!wanted.length) { console.error(`Name one or more areas: ${AREA_NAMES.join(', ')}.`); process.exit(2); }
    const selection: Selection = { everything: false, specs: [...new Set(wanted.flatMap(area => AREAS[area].specs))].sort(), serverSpecs: [], choices: [] };
    console.log(`Areas ${wanted.join(', ')}: ${selection.specs.join(', ')}`);
    process.exit(run(selection, engines, rest.filter(arg => !(AREA_NAMES as readonly string[]).includes(arg))));
  }
  if (mode === 'changed') {
    const { files, versionOnly } = changes(since ?? 'HEAD', 'worktree');
    const selection = select(files, await buildGraph(ROOT), versionOnly);
    for (const choice of selection.choices) console.log(`${choice.runs.padEnd(28)} ${choice.file}  (${choice.why})`);
    console.log(selection.everything ? '\nRuns everything.\n' : `\nRuns: ${[...new Set([...selection.specs, ...selection.serverSpecs])].join(', ') || 'nothing'}\n`);
    process.exit(run(selection, engines, rest));
  }
  console.error('Usage: tsx scripts/e2e.ts plan --base <commit> | --full, or changed [--since=<ref>], or area <area>...');
  process.exit(2);
}

await main();
