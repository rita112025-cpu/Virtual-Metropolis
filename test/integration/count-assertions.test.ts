// scripts/count-assertions.mjs: what counts as an assertion, and when a decrease is reported.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs script without type declarations
import { compare, countIn } from '../../scripts/count-assertions.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/count-assertions.mjs');

function run(root: string, ...extra: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, '--root', root, ...extra], { encoding: 'utf8' }) };
  } catch (e) {
    const err = e as { status: number; stdout: string };
    return { code: err.status, out: err.stdout };
  }
}

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'vm-assert-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}

describe('countIn: what is an assertion', () => {
  it('counts expect(...) and fc.assert*(...) call sites, including chained matchers once each', () => {
    const src = `
      it('a', () => { expect(1).toBe(1); expect(2).toBe(2); expect(f()).resolves.toBe(1); });
      it('b', () => { fc.assert(fc.property(fc.nat(), (n) => n >= 0)); });
      it('c', async () => { await fc.assertAsync?.(null as never); });
    `;
    // 3 expect() calls (a chained matcher counts once) + fc.assert + fc.assertAsync (every fc.assert* runner counts);
    // fc.property / fc.nat are not assertions.
    expect(countIn(src)).toBe(3 + 1 + 1);
  });

  it('ignores strings, comments, template literals and other objects called expect', () => {
    const src = [
      "const s = 'expect(1)';",
      '// expect(2)',
      '/* fc.assert(x) */',
      'const t = `expect(3) fc.assert(y)`;',
      'const r = /expect\\(4\\)/;',
      'obj.expect(5);',
      'other.assert(6);',
      'fc.property(fc.nat(), () => true);',
    ].join('\n');
    expect(countIn(src)).toBe(0);
  });
});

describe('compare: decreases against a baseline', () => {
  const base = { total: 5, files: { 'a.test.ts': 3, 'b.test.ts': 2 } };

  it('equal or higher passes', () => {
    expect(compare({ total: 5, files: { 'a.test.ts': 3, 'b.test.ts': 2 } }, base)).toEqual([]);
    expect(compare({ total: 9, files: { 'a.test.ts': 6, 'b.test.ts': 2, 'c.test.ts': 1 } }, base)).toEqual([]);
  });

  it('a lower total, a lower file count and a vanished file are each reported', () => {
    expect(compare({ total: 4, files: { 'a.test.ts': 2, 'b.test.ts': 2 } }, base)).toEqual([
      'total assertions fell from 5 to 4',
      'a.test.ts: assertions fell from 3 to 2',
    ]);
    const gone = compare({ total: 5, files: { 'a.test.ts': 3, 'c.test.ts': 2 } }, base);
    expect(gone).toEqual(["b.test.ts: file disappeared (2 assertions); list it in the baseline's \"movedTo\" if it was moved"]);
  });

  it('a moved file is fine only if the new location kept at least as many assertions', () => {
    const moved = { ...base, movedTo: { 'b.test.ts': 'int/b.test.ts' } };
    expect(compare({ total: 5, files: { 'a.test.ts': 3, 'int/b.test.ts': 2 } }, moved)).toEqual([]);
    expect(compare({ total: 5, files: { 'a.test.ts': 3, 'int/b.test.ts': 1 } }, moved)).toEqual([
      'b.test.ts: moved to int/b.test.ts, which now has fewer assertions than the 2 it had',
    ]);
  });
});

describe('the script end to end', () => {
  const files = {
    'packages/x/test/a.test.ts': "expect(1).toBe(1);\nexpect(2).toBe(2);\n",
    'apps/y/test/b.spec.ts': 'fc.assert(p);\n',
    'test/integration/c.test.ts': 'expect(3).toBe(3);\n',
    'packages/x/test/fixtures/skip.test.ts': 'expect(0);\nexpect(0);\n', // fixtures are data, not tests
    'packages/x/src/not-a-test.ts': 'expect(0);\n',
  };

  it('counts test files only, writes a baseline, then passes against it and fails after an assertion is deleted', () => {
    const root = fixture(files);
    try {
      const first = run(root, '--write', join(root, 'baseline.json'));
      expect(first.out).toContain('assertions: 4 in 3 test files');
      expect(run(root, '--baseline', join(root, 'baseline.json'))).toMatchObject({ code: 0 });
      writeFileSync(join(root, 'packages/x/test/a.test.ts'), 'expect(1).toBe(1);\n');
      const after = run(root, '--baseline', join(root, 'baseline.json'));
      expect(after.code).toBe(1);
      expect(after.out).toContain('DECREASE: total assertions fell from 4 to 3');
      expect(after.out).toContain('DECREASE: packages/x/test/a.test.ts: assertions fell from 2 to 1');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
