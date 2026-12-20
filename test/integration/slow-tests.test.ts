// scripts/slow-tests.mjs: which tests count as too slow for mutation testing, and how the verdict is reported.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs script without type declarations
import { findSlow, DEFAULT_CORE_MS, DEFAULT_OTHER_MS } from '../../scripts/slow-tests.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/slow-tests.mjs');

const report = (entries: Array<[string, string, number]>): unknown => ({
  testResults: entries.reduce<Array<{ name: string; assertionResults: Array<{ title: string; duration: number }> }>>((acc, [file, title, duration]) => {
    const existing = acc.find((f) => f.name === file);
    if (existing) existing.assertionResults.push({ title, duration });
    else acc.push({ name: file, assertionResults: [{ title, duration }] });
    return acc;
  }, []),
});

describe('findSlow', () => {
  const core = 'D:/repo/packages/sim-core/test/unit/rng.test.ts';
  const other = 'D:/repo/test/integration/check.test.ts';

  it('uses the strict limit for sim-core tests (instrumented in-process) and the loose one elsewhere', () => {
    expect([DEFAULT_CORE_MS, DEFAULT_OTHER_MS]).toEqual([1000, 5000]);
    const { total, slow } = findSlow(report([[core, 'fast', 999], [core, 'at the limit', 1000], [core, 'slow', 1001], [other, 'spawns a process', 4999], [other, 'too slow', 5001]]));
    expect(total).toBe(5);
    expect(slow.map((s: { title: string }) => s.title)).toEqual(['too slow', 'slow']);
  });

  it('lists offenders slowest first with rounded milliseconds, the limit that applied and a short path', () => {
    const { slow } = findSlow(report([[core, 'a', 1500.4], [core, 'b', 2500.6]]));
    expect(slow).toEqual([
      { file: 'packages/sim-core/test/unit/rng.test.ts', title: 'b', ms: 2501, limit: 1000 },
      { file: 'packages/sim-core/test/unit/rng.test.ts', title: 'a', ms: 1500, limit: 1000 },
    ]);
  });

  it('honours custom limits and treats a missing duration as zero', () => {
    const r = { testResults: [{ name: core, assertionResults: [{ title: 'no duration' }, { title: 'x', duration: 300 }] }] };
    expect(findSlow(r, { coreMs: 200, otherMs: 5000 }).slow.map((s: { title: string }) => s.title)).toEqual(['x']);
    expect(findSlow(r, { coreMs: 1000, otherMs: 5000 }).slow).toEqual([]);
  });
});

describe('the script end to end (reading a vitest JSON report)', () => {
  const run = (json: unknown, ...extra: string[]): { code: number; out: string } => {
    const dir = mkdtempSync(join(tmpdir(), 'vm-slow-'));
    try {
      const path = join(dir, 'r.json');
      writeFileSync(path, JSON.stringify(json));
      try {
        return { code: 0, out: execFileSync(process.execPath, [SCRIPT, '--json', path, ...extra], { encoding: 'utf8' }) };
      } catch (e) {
        const err = e as { status: number; stdout: string };
        return { code: err.status, out: err.stdout };
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('exit 0 when everything is fast, exit 1 and the offender when something is slow', () => {
    const file = 'D:/repo/packages/sim-core/test/unit/rng.test.ts';
    const ok = run(report([[file, 'quick', 10]]));
    expect(ok).toEqual({ code: 0, out: 'slow-tests: 1 tests measured; limits: sim-core 1000 ms, others 5000 ms\nok: no commit-tier test exceeds its limit\n' });
    const bad = run(report([[file, 'streams are uncorrelated', 2200]]));
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('TOO SLOW   2200 ms (limit 1000) packages/sim-core/test/unit/rng.test.ts :: streams are uncorrelated');
    expect(bad.out).toContain('1 test(s) exceed their limit');
    expect(run(report([[file, 'streams are uncorrelated', 2200]]), '--core-ms', '3000').code).toBe(0);
  });
});
