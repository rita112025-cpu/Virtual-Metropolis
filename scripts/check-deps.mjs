#!/usr/bin/env node
// Dependency-direction check (ARCHITECTURE §3, TASKS T1.4). Imports are extracted from the full
// TypeScript AST (see importsOf). typescript is already a devDependency.
//
// Rules, per workspace (packages/*, apps/*):
//   src/  (production)
//     - @vm/sim-core: no packages, no node: builtins, zero runtime dependencies in package.json.
//     - others: @vm/* only along web -> protocol -> core, web -> core, headless -> core, and declared in
//       package.json dependencies; no third-party runtime imports.
//     - browser-side workspaces (web, protocol) must not import node: builtins.
//     - relative imports must stay inside src/.
//   test/ (workspace tests)
//     - relative imports must stay inside the workspace (its src/ or test/);
//     - @vm/* along the same allowed direction; third-party only from the root devDependencies;
//     - same node: rule as the workspace's src/.
//   Only the repository-level test/integration/ may cross workspace boundaries (not checked).
// Exit code 0 = clean, 1 = violations (printed one per line).

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ALLOWED = {
  '@vm/sim-core': [],
  '@vm/sim-protocol': ['@vm/sim-core'],
  '@vm/sim-headless': ['@vm/sim-core'],
  '@vm/web': ['@vm/sim-core', '@vm/sim-protocol'],
};
const BROWSER_SIDE = new Set(['@vm/web', '@vm/sim-protocol']);
const NODE_BUILTINS = new Set(builtinModules);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'fixtures' || name === 'node_modules') continue; // fixtures are data, not code under test
      out.push(...walk(p));
    } else if (/\.(ts|mts|cts|tsx|js|mjs|cjs)$/.test(name) && !/\.d\.[mc]?ts$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

/**
 * Module specifiers imported by a source file: import/export ... from, `import x = require(...)`,
 * dynamic import(...) and require(...) with a string literal. Uses the full TypeScript parser, so
 * strings, template literals, comments and regex literals can never be mistaken for imports
 * (ts.preProcessFile's scanner misreads regex literals such as /import 'x'/).
 */
function scriptKindOf(fileName) {
  if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
  if (/\.[mc]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export class ParseError extends Error {}

export function importsOf(source, fileName = 'file.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, scriptKindOf(fileName));
  // A file that does not parse could hide imports; report it instead of silently skipping parts of it.
  const diags = sf.parseDiagnostics ?? [];
  if (diags.length > 0) {
    const d = diags[0];
    throw new ParseError(`syntax error at offset ${d.start}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  const out = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const e = node.moduleReference.expression;
      if (ts.isStringLiteral(e)) out.push(e.text);
    } else if (ts.isCallExpression(node)) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      const arg = node.arguments[0];
      if ((isImport || isRequire) && arg && ts.isStringLiteralLike(arg)) out.push(arg.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      out.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function packageOf(spec) {
  return spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
}

function isNodeBuiltin(spec) {
  return spec.startsWith('node:') || NODE_BUILTINS.has(packageOf(spec));
}

function listWorkspaces(root) {
  const out = [];
  for (const group of ['packages', 'apps']) {
    const base = join(root, group);
    let names = [];
    try {
      names = readdirSync(base);
    } catch {
      continue;
    }
    for (const n of names) {
      const dir = join(base, n);
      try {
        out.push({ dir, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) });
      } catch {
        // not a workspace
      }
    }
  }
  return out;
}

export function checkDeps(root) {
  const violations = [];
  const rel = (p) => relative(root, p).split(sep).join('/');
  let rootDev = [];
  try {
    rootDev = Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies ?? {});
  } catch {
    // fixture repos may have no root package.json
  }

  for (const { dir, pkg } of listWorkspaces(root)) {
    const name = pkg.name;
    const allowed = ALLOWED[name];
    if (!allowed) {
      violations.push(`${rel(dir)}: workspace '${name}' is not in the dependency rules`);
      continue;
    }
    const declared = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.peerDependencies ?? {}) });
    for (const d of declared) {
      if (name === '@vm/sim-core') violations.push(`${rel(dir)}/package.json: sim-core must have zero runtime dependencies (found '${d}')`);
      else if (d.startsWith('@vm/') && !allowed.includes(d)) violations.push(`${rel(dir)}/package.json: '${name}' may not depend on '${d}'`);
    }

    for (const kind of ['src', 'test']) {
      const base = join(dir, kind);
      let files = [];
      try {
        files = walk(base);
      } catch {
        continue;
      }
      const fence = kind === 'src' ? base : dir; // tests may reach their own src/
      for (const file of files) {
        const where = rel(file);
        let specs;
        try {
          specs = importsOf(readFileSync(file, 'utf8'), file);
        } catch (e) {
          if (!(e instanceof ParseError)) throw e;
          violations.push(`${where}: cannot be parsed, imports unverifiable (${e.message})`);
          continue;
        }
        for (const spec of specs) {
          if (spec.startsWith('.')) {
            const target = resolve(dirname(file), spec);
            if (target !== fence && !target.startsWith(fence + sep)) {
              violations.push(`${where}: relative import '${spec}' leaves ${rel(fence)} (cross-workspace tests belong in test/integration/)`);
            }
            continue;
          }
          if (isNodeBuiltin(spec)) {
            if (name === '@vm/sim-core' || BROWSER_SIDE.has(name)) violations.push(`${where}: '${name}' may not import Node builtin '${spec}'`);
            continue;
          }
          const p = packageOf(spec);
          if (name === '@vm/sim-core' && kind === 'src') {
            violations.push(`${where}: sim-core may not import package '${p}'`);
            continue;
          }
          if (p.startsWith('@vm/')) {
            if (!allowed.includes(p)) violations.push(`${where}: '${name}' may not import '${p}' (allowed: ${allowed.join(', ') || 'none'})`);
            else if (kind === 'src' && !declared.includes(p)) violations.push(`${where}: imports '${p}' but ${name}'s package.json does not declare it`);
            continue;
          }
          if (kind === 'src') violations.push(`${where}: imports third-party package '${p}' (runtime dependencies need approval)`);
          else if (!rootDev.includes(p)) violations.push(`${where}: test imports '${p}', which is not a root devDependency`);
        }
      }
    }
  }
  return violations;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg > 0 ? resolve(process.argv[rootArg + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const v = checkDeps(root);
  for (const line of v) process.stdout.write(`${line}\n`);
  if (v.length === 0) process.stdout.write('check-deps: ok\n');
  process.exitCode = v.length === 0 ? 0 : 1;
}
