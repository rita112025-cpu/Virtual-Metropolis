#!/usr/bin/env node
// Mechanical "no valid assertion was deleted" check (TEST_PLAN §3, ROADMAP G6).
// Counts assertion call sites in every test file with the TypeScript AST: `expect(...)` and `fc.assert(...)` /
// `fc.assertAsync`-style property runners (callee `fc.assert*`). Strings, comments and `x.expect(...)` do not count.
//
//   node scripts/count-assertions.mjs [--root <dir>] [--write <file>] [--baseline <file>]
//     --write     save the current counts as a baseline
//     --baseline  fail (exit 1) if the total, or any file's count, is lower than in the baseline
//                 (a file that disappeared counts as a decrease unless it is listed in the baseline's "movedTo")
// Test files: packages/*/test, apps/*/test and test/ (any *.test.ts / *.spec.ts); fixtures directories are skipped.

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export function countIn(source, fileName = 'file.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  let n = 0;
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const c = node.expression;
      if (ts.isIdentifier(c) && c.text === 'expect') n++;
      else if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'fc' && /^assert/.test(c.name.text)) n++;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return n;
}

function walk(dir) {
  const out = [];
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'fixtures' || name === 'node_modules') continue;
      out.push(...walk(p));
    } else if (/\.(test|spec)\.ts$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

export function countAll(root) {
  const roots = [join(root, 'test')];
  for (const group of ['packages', 'apps']) {
    try {
      for (const n of readdirSync(join(root, group))) roots.push(join(root, group, n, 'test'));
    } catch {
      // group absent
    }
  }
  const files = {};
  let total = 0;
  for (const r of roots) {
    for (const f of walk(r)) {
      const key = relative(root, f).split(sep).join('/');
      const c = countIn(readFileSync(f, 'utf8'), f);
      files[key] = c;
      total += c;
    }
  }
  return { total, files };
}

export function compare(current, baseline) {
  const problems = [];
  if (current.total < baseline.total) problems.push(`total assertions fell from ${baseline.total} to ${current.total}`);
  const moved = baseline.movedTo ?? {};
  for (const [file, was] of Object.entries(baseline.files)) {
    const now = current.files[file];
    if (now === undefined) {
      const target = moved[file];
      if (!target) problems.push(`${file}: file disappeared (${was} assertions); list it in the baseline's "movedTo" if it was moved`);
      else if ((current.files[target] ?? -1) < was) problems.push(`${file}: moved to ${target}, which now has fewer assertions than the ${was} it had`);
    } else if (now < was) {
      problems.push(`${file}: assertions fell from ${was} to ${now}`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const root = resolve(arg('--root') ?? resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  const current = countAll(root);
  const write = arg('--write');
  const baselinePath = arg('--baseline');
  process.stdout.write(`assertions: ${current.total} in ${Object.keys(current.files).length} test files\n`);
  if (write) {
    writeFileSync(resolve(write), `${JSON.stringify({ total: current.total, files: current.files }, null, 2)}\n`);
    process.stdout.write(`baseline written to ${write}\n`);
  }
  if (baselinePath) {
    const baseline = JSON.parse(readFileSync(resolve(baselinePath), 'utf8'));
    const problems = compare(current, baseline);
    for (const p of problems) process.stdout.write(`DECREASE: ${p}\n`);
    process.stdout.write(problems.length === 0 ? `ok: >= baseline ${baseline.total}\n` : `${problems.length} decrease(s) against baseline ${baseline.total}\n`);
    process.exitCode = problems.length === 0 ? 0 : 1;
  }
}
