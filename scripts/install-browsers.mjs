import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Engine names among the arguments replace the default three: `npm run browsers:install -- webkit --with-deps`.
const args = process.argv.slice(2);
const named = args.filter(arg => !arg.startsWith('-'));
const engines = named.length ? named : ['chromium', 'firefox', 'webkit'];
/** A GitHub runner installing the system packages too: the one place where the install reaches for package servers. */
const onRunner = process.env.GITHUB_ACTIONS === 'true' && process.platform === 'linux' && args.includes('--with-deps');

/** Whether a package source file has an address on that host: each address is read as one, so a name inside another name is no match. */
function namesHost(text, host) {
  return (text.match(/https?:\/\/[^\s\]]+/g) ?? []).some(address => { try { return new URL(address).hostname === host; } catch { return false; } });
}

/**
 * `--with-deps` refreshes every package list of the runner before it installs, and one source that does not answer fails
 * it: the v1.9.0 tag stopped there, on a 403 from Microsoft's server, which the runner's image lists for its own tools and
 * no browser needs. Those sources are taken out first. Nothing here may stop the install, so every failure is passed over.
 */
function dropUnneededSources() {
  const dir = '/etc/apt/sources.list.d';
  try {
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      const file = join(dir, name);
      if (!namesHost(readFileSync(file, 'utf8'), 'packages.microsoft.com')) continue;
      const removed = spawnSync('sudo', ['-n', 'rm', '-f', file], { stdio: 'inherit' });
      console.log(`${removed.status === 0 ? 'Left out' : 'Could not leave out'} the package source ${file}: the browsers need nothing from it.`);
    }
  } catch (error) { console.log(`The package sources were left as they are: ${error instanceof Error ? error.message : error}`); }
}

const install = () => spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', ...engines, ...args.filter(arg => arg.startsWith('-'))], {
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: resolve('.cache/ms-playwright') },
}).status ?? 1;

if (onRunner) dropUnneededSources();
// A mirror that refuses or stalls for a moment is asked again: three tries on a runner, one anywhere else.
const tries = onRunner ? 3 : 1;
let status = 1;
for (let attempt = 1; attempt <= tries; attempt++) {
  status = install();
  if (status === 0) break;
  if (attempt < tries) { console.log(`The install failed (try ${attempt} of ${tries}). Trying again in 20 seconds.`); spawnSync('sleep', ['20']); }
}
process.exit(status);
