// Every check of the project in one command, the same list as .github/workflows/checks.yml.
// Run it before a deployment or a publication:
//
//   docker compose -f compose.dev.yml up -d --wait
//   npm run check
//
// Nothing is skipped: without the development database or without a browser the run fails.
// (`npm test` alone skips the database tests when TEST_DATABASE_URL is not set; that is how a
// change of the test data once broke a database test without anybody seeing it.)

import { spawnSync } from 'node:child_process';

const DB = process.env.TEST_DATABASE_URL ?? 'postgres://npm_monitor:dev@127.0.0.1:55432/npm_monitor';
const env = { ...process.env, TEST_DATABASE_URL: DB, E2E_ADMIN_URL: process.env.E2E_ADMIN_URL ?? DB.replace(/\/[^/]*$/, '/postgres'), E2E_REQUIRED: '1' };
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const STEPS = [
  ['types', npm, ['run', '-s', 'typecheck']],
  ['lint and format', npm, ['run', '-s', 'lint']],
  ['text contrast', process.execPath, ['scripts/ui-contrast.mjs']],
  ['API specification file', process.execPath, ['scripts/api-spec.mjs', '--check']],
  ['client types', process.execPath, ['scripts/api-types.mjs', '--check']],
  ['tests with coverage minimums', npm, ['run', '-s', 'test:coverage']],
  ['browser tests, unbundled', npm, ['run', '-s', 'test:e2e']],
  ['production bundle', npm, ['run', '-s', 'build:web']],
  ['browser tests, bundle', npm, ['run', '-s', 'test:e2e'], { E2E_BUNDLE: '1' }],
];

const results = [];
for (const [name, cmd, args, extra] of STEPS) {
  const started = Date.now();
  // the long reports go to the terminal only when the step fails
  const run = spawnSync(cmd, args, { env: { ...env, ...extra }, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 1 << 28 });
  const ok = run.status === 0;
  results.push([name, ok, Date.now() - started]);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  if (!ok) {
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim().split('\n');
    console.log(out.slice(-60).join('\n'));
    break;
  }
}
const failed = results.find(([, ok]) => !ok);
console.log(failed ? `\ncheck failed at: ${failed[0]}` : `\nall ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
