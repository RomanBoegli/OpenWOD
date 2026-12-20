import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Engine names among the arguments replace the default three: `npm run browsers:install -- webkit --with-deps`.
const args = process.argv.slice(2);
const named = args.filter(arg => !arg.startsWith('-'));
const engines = named.length ? named : ['chromium', 'firefox', 'webkit'];
const result = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', ...engines, ...args.filter(arg => arg.startsWith('-'))], {
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: resolve('.cache/ms-playwright') },
});
process.exit(result.status ?? 1);
