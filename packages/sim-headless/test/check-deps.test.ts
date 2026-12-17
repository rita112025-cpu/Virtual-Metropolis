import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../scripts/check-deps.mjs');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function run(root: string): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' }) };
  } catch (e) {
    const err = e as { status: number; stdout: string };
    return { code: err.status, out: err.stdout };
  }
}

/** Builds a fake monorepo: { 'packages/x/package.json': '...', ... } */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'vm-deps-'));
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), content);
  }
  return root;
}

const pkg = (name: string, deps: Record<string, string> = {}): string => JSON.stringify({ name, dependencies: deps });
const clean = {
  'package.json': JSON.stringify({ name: 'root', devDependencies: { vitest: '1' } }),
  'packages/sim-headless/test/ok.test.ts': "import { it } from 'vitest';\nimport { a } from '@vm/sim-core';\nimport { readFile } from 'node:fs/promises';\nimport '../src/cli.js';\nit('x', () => void [a, readFile]);\n",
  'packages/sim-core/package.json': pkg('@vm/sim-core'),
  'packages/sim-core/src/index.ts': "export { a } from './a.js';\n",
  'packages/sim-core/src/a.ts': "// import x from 'node:fs'  (comment, ignored)\nexport const a = 1;\n",
  'packages/sim-headless/package.json': pkg('@vm/sim-headless', { '@vm/sim-core': '*' }),
  'packages/sim-headless/src/cli.ts': "import { a } from '@vm/sim-core';\nimport { readFile } from 'node:fs/promises';\nexport { a, readFile };\n",
  'apps/web/package.json': pkg('@vm/web', { '@vm/sim-core': '*' }),
  'apps/web/src/main.ts': "import { a } from '@vm/sim-core';\nexport const b = a;\n",
};

describe('scripts/check-deps.mjs (T1.4)', () => {
  it('passes on the real repository', () => {
    const r = run(REPO);
    expect(r.out).toContain('check-deps: ok');
    expect(r.code).toBe(0);
  });

  it('does not mistake strings, template literals, comments or regex literals for imports', () => {
    const tricky = [
      "const s = \"import x from 'react';\";",
      'const t = `export * from \'lodash\'`;',
      "// import 'node:fs'",
      "/* require('node:child_process') */",
      "const r = /may not import '@vm\\/web'/;",
      "const q = { 'x.ts': \"import { b } from '@vm/web';\\n\" };",
      'export { s, t, r, q };',
    ].join('\n');
    const root = fixture({ ...clean, 'packages/sim-core/src/tricky.ts': tricky });
    try {
      expect(run(root)).toEqual({ code: 0, out: 'check-deps: ok\n' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes on a clean fixture', () => {
    const root = fixture(clean);
    try {
      expect(run(root)).toEqual({ code: 0, out: 'check-deps: ok\n' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each<[string, Record<string, string>, RegExp]>([
    ['sim-core importing a node builtin', { 'packages/sim-core/src/b.ts': "import { readFileSync } from 'node:fs';\n" }, /may not import Node builtin 'node:fs'/],
    ['sim-core importing a package', { 'packages/sim-core/src/b.ts': "import x from 'lodash';\n" }, /sim-core may not import package 'lodash'/],
    ['sim-core importing another workspace', { 'packages/sim-core/src/b.ts': "export * from '@vm/web';\n" }, /sim-core may not import package '@vm\/web'/],
    ['sim-core with a runtime dependency', { 'packages/sim-core/package.json': pkg('@vm/sim-core', { left: '1' }) }, /zero runtime dependencies/],
    ['a relative import leaving src', { 'packages/sim-core/src/b.ts': "import { x } from '../../sim-headless/src/cli.js';\n" }, /leaves packages\/sim-core\/src/],
    ['headless importing web (wrong direction)', { 'packages/sim-headless/src/x.ts': "import { b } from '@vm/web';\n" }, /may not import '@vm\/web'/],
    ['an undeclared workspace import', { 'apps/web/package.json': pkg('@vm/web') }, /does not declare it/],
    ['a disallowed declared dependency', { 'packages/sim-headless/package.json': pkg('@vm/sim-headless', { '@vm/sim-core': '*', '@vm/web': '*' }) }, /may not depend on '@vm\/web'/],
    ['the web app importing a node builtin', { 'apps/web/src/n.ts': "const m = await import('node:fs');\nexport { m };\n" }, /'@vm\/web' may not import Node builtin/],
    ['a third-party runtime import', { 'apps/web/src/t.ts': "import React from 'react';\nexport { React };\n" }, /third-party package 'react'/],
    ['an unknown workspace', { 'packages/rogue/package.json': pkg('@vm/rogue') }, /not in the dependency rules/],
    ['a node: import after a string containing //', { 'packages/sim-core/src/b.ts': "const u = 'a//b'; import 'node:fs';\nexport { u };\n" }, /may not import Node builtin 'node:fs'/],
    ['import = require of a node builtin', { 'packages/sim-core/src/b.ts': "import fs = require('node:fs');\nexport { fs };\n" }, /may not import Node builtin 'node:fs'/],
    ['a bare node builtin without the node: prefix', { 'apps/web/src/p.ts': "import path from 'path';\nexport { path };\n" }, /may not import Node builtin 'path'/],
    ['a workspace test importing another workspace by relative path', { 'packages/sim-headless/test/x.test.ts': "import { b } from '../../../apps/web/src/main.js';\nexport { b };\n" }, /leaves packages\/sim-headless/],
    ['a workspace test importing a disallowed workspace', { 'packages/sim-headless/test/y.test.ts': "import { b } from '@vm/web';\nexport { b };\n" }, /may not import '@vm\/web'/],
    ['a node: import in a .tsx file with JSX', { 'apps/web/src/view.tsx': "import fs from 'node:fs';\nexport const V = () => <div className=\"x\">{String(fs)}</div>;\n" }, /view\.tsx: '@vm\/web' may not import Node builtin 'node:fs'/],
    ['a file with a syntax error', { 'packages/sim-core/src/broken.ts': "import { a } from './a.js'\nexport const = ;\n" }, /broken\.ts: cannot be parsed/],
    ['a test importing a package that is not a root devDependency', { 'packages/sim-headless/test/z.test.ts': "import _ from 'lodash';\nexport { _ };\n" }, /not a root devDependency/],
  ])('reports %s', (_name, override, pattern) => {
    const root = fixture({ ...clean, ...override });
    try {
      const r = run(root);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(pattern);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
