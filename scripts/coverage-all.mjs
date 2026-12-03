// Line coverage over every source file, not only the files a test happened to load.
//
//   node scripts/coverage-all.mjs <lcov.info> [minimum-percent]
//
// The built-in coverage of `node --test` reports the files that were loaded. A file that no
// test imports is absent from its table, so the total looks better than it is. This script
// adds those files with zero covered lines and prints the honest figure, per folder and in
// total. With a minimum it exits 1 when the total is below it (the quality gate of CI).

import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// --prepare: the reporter of `node --test` does not make the folder of its output file
if (process.argv[2] === '--prepare') {
  mkdirSync('coverage', { recursive: true });
  process.exit(0);
}
const [lcovFile, minimum] = process.argv.slice(2);
if (!lcovFile) {
  console.error('usage: node scripts/coverage-all.mjs <lcov.info> [minimum-percent]');
  process.exit(2);
}

const loaded = new Map();
let current = null;
for (const line of readFileSync(lcovFile, 'utf8').split('\n')) {
  if (line.startsWith('SF:')) {
    current = resolve(line.slice(3));
    loaded.set(current, { found: 0, hit: 0 });
  } else if (line.startsWith('LF:')) loaded.get(current).found = Number(line.slice(3));
  else if (line.startsWith('LH:')) loaded.get(current).hit = Number(line.slice(3));
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
// the production bundle is a copy of the modules, not a source file
const built = (f) => f.split(sep).some((part) => part === 'dist' || part === 'dist.off');
const files = walk('src').filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts') && !built(f));

const groups = new Map();
const never = [];
let found = 0;
let hit = 0;
for (const f of files) {
  const parts = f.split(sep);
  const group = parts.length > 2 ? parts.slice(1, parts[1] === 'web' && parts[2] === 'static' ? 3 : 2).join('/') : '(root)';
  const g = groups.get(group) ?? { found: 0, hit: 0, files: 0 };
  const s = loaded.get(resolve(f));
  // a file that was never loaded counts with all its non-empty lines and none covered
  const lines = s ? s.found : readFileSync(f, 'utf8').split('\n').filter((l) => l.trim() !== '').length;
  g.found += lines;
  g.hit += s ? s.hit : 0;
  g.files++;
  found += lines;
  hit += s ? s.hit : 0;
  if (!s) never.push(f.split(sep).join('/'));
  groups.set(group, g);
}

// The modules that hold the decisions of the dashboard and of the pipeline: what a filter
// shows, what a form accepts, what a request may ask, what stage 1 flags. Each has its own
// minimum of covered lines: a new branch in one of them without a test fails the run,
// whatever the total is.
const GUARDED = [
  ['src/web/static/feed-state.js', 95],
  ['src/web/static/forms.js', 95],
  ['src/web/static/deps.js', 90],
  ['src/api/validate.ts', 90],
  ['src/api/demo.ts', 95],
  ['src/stage1/engine.ts', 90],
];

const pct = (h, f) => (f === 0 ? '—' : `${((100 * h) / f).toFixed(1)} %`);
console.log('Folder'.padEnd(18), 'Files'.padStart(5), 'Lines'.padStart(7), 'Covered'.padStart(8), 'Share'.padStart(8));
for (const [name, g] of [...groups].sort()) console.log(name.padEnd(18), String(g.files).padStart(5), String(g.found).padStart(7), String(g.hit).padStart(8), pct(g.hit, g.found).padStart(8));
console.log('total'.padEnd(18), String(files.length).padStart(5), String(found).padStart(7), String(hit).padStart(8), pct(hit, found).padStart(8));
// The server alone: every folder but the client (web/static) and the replay harness of the
// evaluation, which is a research tool and not a part of the running system.
const BACKEND_MINIMUM = 70;
const backend = [...groups].filter(([name]) => name !== 'web/static' && name !== 'replay').reduce((s, [, g]) => ({ found: s.found + g.found, hit: s.hit + g.hit }), { found: 0, hit: 0 });
console.log(`${'back-end'.padEnd(18)} ${''.padStart(5)} ${String(backend.found).padStart(7)} ${String(backend.hit).padStart(8)} ${pct(backend.hit, backend.found).padStart(8)}   minimum ${BACKEND_MINIMUM} %`);
if ((100 * backend.hit) / backend.found < BACKEND_MINIMUM) {
  console.error(`\nthe coverage of the back-end is below ${BACKEND_MINIMUM} %`);
  process.exit(1);
}
console.log(`\nfiles no test loads (${never.length}): ${never.join(', ') || 'none'}`);
let below = false;
console.log('\nguarded modules:');
for (const [file, min] of GUARDED) {
  const s = loaded.get(resolve(file));
  const share = s && s.found > 0 ? (100 * s.hit) / s.found : 0;
  if (share < min) below = true;
  console.log(`  ${file.padEnd(32)} ${share.toFixed(1).padStart(5)} %   minimum ${min} %${share < min ? '   << below' : ''}`);
}
if (below) {
  console.error('\na guarded module is below its minimum: add the missing tests');
  process.exit(1);
}
if (minimum !== undefined && (100 * hit) / found < Number(minimum)) {
  console.error(`\ncoverage ${pct(hit, found)} is below the minimum of ${minimum} %`);
  process.exit(1);
}
