// Tests for tools/play-all.mjs, the runner behind `npm run play:all`.
// Each case copies the runner into a scratch tools/ folder next to small
// fixture bots, so the real bots never run here and nothing is edited.
// Run with `npm run test:play-all` (node:test, no dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'play-all.mjs');

function scratch(bots) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'play-all-'));
  const tools = path.join(root, 'tools');
  fs.mkdirSync(tools);
  fs.copyFileSync(runner, path.join(tools, 'play-all.mjs'));
  for (const [name, body] of Object.entries(bots)) fs.writeFileSync(path.join(tools, name), body);
  const run = spawnSync(process.execPath, [path.join(tools, 'play-all.mjs')], { cwd: root, encoding: 'utf8' });
  fs.rmSync(root, { recursive: true, force: true });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

const ok = "console.log('fixture ok');\n";

test('every bot passing exits 0 and reports each one', () => {
  const { status, out } = scratch({ 'play-alpha.mjs': ok, 'play-beta.mjs': ok });
  assert.equal(status, 0, out);
  assert.match(out, /play:all: 2\/2 bots passed/);
});

test('a bot that calls process.exit(1) fails the run and is named', () => {
  const { status, out } = scratch({ 'play-alpha.mjs': ok, 'play-broken.mjs': 'process.exit(1);\n' });
  assert.notEqual(status, 0, out);
  assert.match(out, /play:all: failed: play-broken\.mjs \(exit 1\)/);
  assert.match(out, /play:all: 1\/2 bots passed/);
});

test('a bot that throws or only sets process.exitCode also fails the run', () => {
  const { status, out } = scratch({
    'play-throws.mjs': "throw new Error('rule broken');\n",
    'play-exitcode.mjs': 'process.exitCode = 1;\n',
  });
  assert.notEqual(status, 0, out);
  assert.match(out, /failed: play-exitcode\.mjs \(exit 1\), play-throws\.mjs \(exit 1\)/);
});

test('a new play-<id>.mjs joins the suite with no edit to the runner', () => {
  const { status, out } = scratch({ 'play-alpha.mjs': ok, 'play-newgame.mjs': ok, 'helper.mjs': 'process.exit(1);\n' });
  assert.equal(status, 0, out);
  assert.match(out, /==> play:all play-newgame\.mjs/);
  assert.doesNotMatch(out, /helper\.mjs/);
  assert.doesNotMatch(out, /==> play:all play-all\.mjs/);
});

test('no bots at all is a failure, not a silent pass', () => {
  const { status, out } = scratch({});
  assert.notEqual(status, 0, out);
  assert.match(out, /no tools\/play-\*\.mjs bots found/);
});
