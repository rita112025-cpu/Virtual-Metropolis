#!/usr/bin/env node
// Summarises reports/mutation/mutation.json (Stryker mutation-testing-report-schema) for the phase-gate evidence:
// totals per status, per file and per area, mutation scores, and every survivor / no-coverage mutant in the
// critical areas (save/, kernel/ledger*) with its location, mutator and replacement.
//
//   node scripts/mutation-summary.mjs [report.json] [--out evidence/phase-01/mutation-summary.md]
// Exit 0 when every area meets its threshold, 1 otherwise (thresholds from TEST_PLAN §3).

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
const reportPath = resolve(args.find((a, i) => !a.startsWith('--') && i !== outIdx + 1) ?? 'reports/mutation/mutation.json');
const report = JSON.parse(readFileSync(reportPath, 'utf8'));

const STATUSES = ['Killed', 'Survived', 'NoCoverage', 'Timeout', 'CompileError', 'RuntimeError', 'Ignored', 'Pending'];
const isLedger = (f) => /\/src\/kernel\/ledger[^/]*\.ts$/.test(f);
const AREAS = [
  { name: 'sim-core (all)', match: () => true, threshold: 75 },
  { name: 'math/', match: (f) => f.includes('/src/math/'), threshold: 85 },
  { name: 'kernel/ledger*', match: isLedger, threshold: 85 },
  { name: 'kernel/ (all files except ledger*)', match: (f) => f.includes('/src/kernel/') && !isLedger(f), threshold: 85 },
  { name: 'kernel/ world.ts', match: (f) => f.endsWith('/src/kernel/world.ts'), threshold: 85 },
  { name: 'save/', match: (f) => f.includes('/src/save/'), threshold: 85 },
];
const CRITICAL = (f) => f.includes('/src/save/') || f.includes('/src/kernel/');

const norm = (p) => p.replace(/\\/g, '/');
const count = () => Object.fromEntries(STATUSES.map((s) => [s, 0]));
// Stryker's definition: score = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage); errors excluded.
const score = (c) => {
  const detected = c.Killed + c.Timeout;
  const valid = detected + c.Survived + c.NoCoverage;
  return valid === 0 ? 100 : (100 * detected) / valid;
};

const perFile = [];
const total = count();
const critical = [];
for (const [file, data] of Object.entries(report.files)) {
  const f = norm(file);
  const c = count();
  for (const m of data.mutants) {
    c[m.status] = (c[m.status] ?? 0) + 1;
    total[m.status] = (total[m.status] ?? 0) + 1;
    if (CRITICAL(f) && (m.status === 'Survived' || m.status === 'NoCoverage')) {
      const lines = data.source.split('\n');
      critical.push({
        file: f,
        line: m.location.start.line,
        column: m.location.start.column,
        status: m.status,
        mutator: m.mutatorName,
        replacement: m.replacement ?? '',
        original: (lines[m.location.start.line - 1] ?? '').trim(),
      });
    }
  }
  perFile.push({ file: f, c });
}
perFile.sort((a, b) => a.file.localeCompare(b.file));

const areaRows = AREAS.map((a) => {
  const c = count();
  for (const { file, c: fc } of perFile) if (a.match(file)) for (const s of STATUSES) c[s] += fc[s];
  const total = STATUSES.reduce((n, s) => n + c[s], 0);
  return { ...a, c, total, score: score(c), pass: score(c) >= a.threshold };
});

const fmt = (n) => n.toFixed(2);
const out = [];
out.push('# Mutation testing summary (Stryker)', '');
out.push(`Report: \`${norm(reportPath)}\``, '');
out.push(`Total mutants: **${STATUSES.reduce((n, s) => n + total[s], 0)}**  `);
out.push(STATUSES.filter((s) => total[s] > 0).map((s) => `${s}: ${total[s]}`).join(' · '), '');
out.push('Score = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage).', '');
out.push('## Areas', '', '| Area | Mutants | Killed | Survived | NoCoverage | Timeout | Errors | Score | Threshold | Result |', '|---|---|---|---|---|---|---|---|---|---|');
for (const r of areaRows) {
  out.push(`| ${r.name} | ${r.total} | ${r.c.Killed} | ${r.c.Survived} | ${r.c.NoCoverage} | ${r.c.Timeout} | ${r.c.CompileError + r.c.RuntimeError} | ${fmt(r.score)}% | ≥ ${r.threshold}% | ${r.pass ? 'PASS' : '**FAIL**'} |`);
}
out.push('', '## Files', '', '| File | Killed | Survived | NoCoverage | Timeout | Errors | Score |', '|---|---|---|---|---|---|---|');
for (const { file, c } of perFile) {
  out.push(`| ${file.replace(/^.*packages\/sim-core\//, '')} | ${c.Killed} | ${c.Survived} | ${c.NoCoverage} | ${c.Timeout} | ${c.CompileError + c.RuntimeError} | ${fmt(score(c))}% |`);
}
out.push('', `## Survived / NoCoverage in save/ and kernel/ (every file): ${critical.length}`, '');
if (critical.length > 0) {
  out.push('| File:line:col | Status | Mutator | Original line | Replacement |', '|---|---|---|---|---|');
  for (const m of critical) {
    const esc = (s) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 140);
    out.push(`| ${m.file.replace(/^.*packages\/sim-core\//, '')}:${m.line}:${m.column} | ${m.status} | ${m.mutator} | \`${esc(m.original)}\` | \`${esc(m.replacement)}\` |`);
  }
}
const text = `${out.join('\n')}\n`;
if (outPath) writeFileSync(outPath, text);
process.stdout.write(text);
process.exitCode = areaRows.every((r) => r.pass) ? 0 : 1;
