#!/usr/bin/env node
// Lists commit-tier tests that are too slow to be safe under mutation testing (TEST_PLAN §2, "Flaky 測試 0").
//
// Why: Stryker runs every test once in a dry run with coverage instrumentation before it mutates anything, and
// that run has a hard timeout (vitest testTimeout, 60 s). CPU-bound tests that run instrumented sim-core code
// in-process slowed by more than 25x there (the commit-tier stream-correlation test: ~2 s normally, > 60 s under
// Stryker, a timeout that failed a whole gate run). Tests that only spawn uninstrumented child processes are not
// slowed by instrumentation, so they get a looser limit.
//
//   node scripts/slow-tests.mjs [--json <vitest-json>] [--core-ms 1000] [--other-ms 5000]
//     without --json it runs `vitest run --reporter=json` itself (commit tier; VM_TEST_TIER unset).
// Exit 0 when no test exceeds its limit; 1 otherwise (offenders are listed, slowest first).

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_CORE_MS = 1000; // 50% of the 60 s timeout / ~30x instrumentation slowdown, rounded
export const DEFAULT_OTHER_MS = 5000;

/** Pure: turns a vitest JSON report into the list of offenders. */
export function findSlow(report, { coreMs = DEFAULT_CORE_MS, otherMs = DEFAULT_OTHER_MS } = {}) {
  const slow = [];
  let total = 0;
  for (const file of report.testResults) {
    const name = file.name.replace(/\\/g, '/');
    const inCore = /\/packages\/sim-core\/test\//.test(name);
    const limit = inCore ? coreMs : otherMs;
    for (const t of file.assertionResults) {
      total++;
      const d = t.duration ?? 0;
      if (d > limit) slow.push({ file: name.replace(/^.*?\/(packages|apps|test)\//, '$1/'), title: t.title, ms: Math.round(d), limit });
    }
  }
  slow.sort((a, b) => b.ms - a.ms);
  return { total, slow };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = (n, d) => {
    const i = process.argv.indexOf(n);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const limits = { coreMs: Number(arg('--core-ms', DEFAULT_CORE_MS)), otherMs: Number(arg('--other-ms', DEFAULT_OTHER_MS)) };
  let jsonPath = arg('--json');
  let tmp = null;
  if (!jsonPath) {
    tmp = mkdtempSync(join(tmpdir(), 'vm-slow-'));
    jsonPath = join(tmp, 'vitest.json');
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const env = { ...process.env };
    delete env.VM_TEST_TIER;
    spawnSync('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${jsonPath}`], { cwd: root, env, shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const { total, slow } = findSlow(report, limits);
  process.stdout.write(`slow-tests: ${total} tests measured; limits: sim-core ${limits.coreMs} ms, others ${limits.otherMs} ms\n`);
  for (const s of slow) process.stdout.write(`TOO SLOW ${String(s.ms).padStart(6)} ms (limit ${s.limit}) ${s.file} :: ${s.title}\n`);
  process.stdout.write(slow.length === 0 ? 'ok: no commit-tier test exceeds its limit\n' : `${slow.length} test(s) exceed their limit\n`);
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  process.exitCode = slow.length === 0 ? 0 : 1;
}
