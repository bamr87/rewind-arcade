// Runs every headless bot in this folder (`tools/play-<id>.mjs`) one after
// another and exits non-zero when any of them fails. The bots are the
// arcade's rule suite: `npm run play:all` is what CI and `make check` run.
//
// Bots are discovered by file name, so a new `play-<id>.mjs` is picked up
// without editing this script or package.json. A bot fails by throwing or by
// setting `process.exitCode`, so each one runs in its own Node process and
// its exit status is what counts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const self = path.basename(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const bots = fs
  .readdirSync(here)
  .filter((f) => /^play-.+\.mjs$/.test(f) && f !== self)
  .sort();

if (bots.length === 0) {
  console.error('play:all: no tools/play-*.mjs bots found');
  process.exit(1);
}

const results = [];
for (const bot of bots) {
  console.log(`\n==> play:all ${bot}`);
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(here, bot)], { cwd: root, stdio: 'inherit' });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const ok = run.status === 0;
  const why = run.error ? String(run.error) : run.signal ? `signal ${run.signal}` : `exit ${run.status}`;
  results.push({ bot, ok, seconds, why });
  console.log(`<== play:all ${bot} ${ok ? 'ok' : `FAILED (${why})`} in ${seconds}s`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nplay:all: ${results.length - failed.length}/${results.length} bots passed`);
for (const r of results) console.log(`  ${r.ok ? 'ok    ' : 'FAILED'} ${r.bot} (${r.seconds}s)`);
if (failed.length > 0) {
  console.error(`\nplay:all: failed: ${failed.map((r) => `${r.bot} (${r.why})`).join(', ')}`);
  process.exit(1);
}
