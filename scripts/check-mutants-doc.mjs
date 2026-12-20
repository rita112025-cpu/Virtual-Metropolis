#!/usr/bin/env node
// Verifies docs/evidence/phase-01-equivalent-mutants.md against the final Stryker report: every surviving /
// uncovered mutant in save/, kernel/ (every file) and math/ must sit on a source line the document names.
//   node scripts/check-mutants-doc.mjs [report.json] [doc.md]
// Exit 0 = every survivor is accounted for; 1 = lists the undocumented survivors.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const report = JSON.parse(readFileSync(resolve(process.argv[2] ?? 'reports/mutation/mutation.json'), 'utf8'));
const doc = readFileSync(resolve(process.argv[3] ?? 'docs/evidence/phase-01-equivalent-mutants.md'), 'utf8');

const mentioned = new Map(); // short file name -> Set of lines mentioned
const add = (file, line) => (mentioned.get(file) ?? mentioned.set(file, new Set()).get(file)).add(Number(line));
for (const m of doc.matchAll(/((?:save|kernel|math)\/[\w-]+\.ts):(\d+)((?:[,，]\d+)*)/g)) {
  add(m[1], m[2]);
  for (const extra of m[3].split(/[,，]/).filter(Boolean)) add(m[1], extra);
}
// math/ rows list lines per file, e.g. "bits.ts:40,41；dmath.ts:47（`exp(0)`）、97（e = 0）、122" (parenthetical notes allowed).
// Each `<name>.ts:` token owns the text up to the next such token (or the end of the table cell).
for (const row of doc.split('\n').filter((l) => l.startsWith('|'))) {
  for (const cell of row.split('|')) {
    const parts = cell.split(/(?=\b(?:bits|dmath|money|rng)\.ts:)/);
    for (const part of parts) {
      const m = part.match(/^(bits|dmath|money|rng)\.ts:([\s\S]*)$/);
      if (!m) continue;
      const body = m[2].replace(/`[^`]*`/g, '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');
      const nums = (body.match(/^[\d,，、／\s]*/)?.[0] ?? '').match(/\d+/g) ?? [];
      for (const n of nums) add(`math/${m[1]}.ts`, n);
    }
  }
}

const missing = [];
let checked = 0;
for (const [file, data] of Object.entries(report.files)) {
  const short = file.replace(/\\/g, '/').replace(/^.*src\//, '');
  if (!/^(save\/|kernel\/|math\/)/.test(short)) continue;
  for (const m of data.mutants) {
    if (m.status !== 'Survived' && m.status !== 'NoCoverage') continue;
    checked++;
    const line = m.location.start.line;
    if (!mentioned.get(short)?.has(line)) missing.push(`${short}:${line} ${m.status} ${m.mutatorName}`);
  }
}
for (const l of missing) process.stdout.write(`undocumented: ${l}\n`);
process.stdout.write(`check-mutants-doc: ${checked - missing.length}/${checked} survivors documented\n`);
process.exitCode = missing.length === 0 ? 0 : 1;
