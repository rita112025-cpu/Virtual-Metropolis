#!/usr/bin/env node
// Runs every P1 gate step in order against one frozen worktree, recording each through gate-step.mjs
// (command, start/end time, exit code, HEAD, worktree fingerprint, full log). Earlier attempts are moved
// to evidence/phase-01/history/<timestamp>/ first, so the top-level evidence describes exactly one run.
// Afterwards: node scripts/gate-readme.mjs  (writes evidence/phase-01/README.md)

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'evidence', 'phase-01');
const CLI = 'node packages/sim-headless/build/bin.js';

export const STEPS = [
  ['typecheck', [], 'npm run typecheck'],
  ['lint', [], 'npx eslint .'],
  ['check-deps', [], 'node scripts/check-deps.mjs'],
  ['unit-commit-tier', [], 'npx vitest run'],
  ['slow-tests', [], 'node scripts/slow-tests.mjs'],
  ['unit-gate-tier', ['VM_TEST_TIER=gate'], 'npx vitest run'],
  ['coverage', [], 'npx vitest run --coverage'],
  ['mutation', [], 'npx stryker run'],
  ['mutation-summary', [], 'node scripts/mutation-summary.mjs reports/mutation/mutation.json --out evidence/phase-01/mutation-summary.md'],
  ['mutants-documented', [], 'node scripts/check-mutants-doc.mjs reports/mutation/mutation.json docs/evidence/phase-01-equivalent-mutants.md'],
  ['assertions', [], 'node scripts/count-assertions.mjs --baseline docs/evidence/phase-01-assertions-baseline.json'],
  ['e2e-determinism', [], 'npx playwright test'],
  ['build-cli', [], 'npm run build:cli'],
  ['cli-run-a', [], `${CLI} run --seed 1 --days 3650`],
  ['cli-run-b', [], `${CLI} run --seed 1 --days 3650`],
  ['cli-bench', [], `${CLI} bench --days 360 --repeat 5`],
];

/** Why the gate must not start in this environment, or null. Golden update mode rewrites the tables it checks. */
export function gateEnvProblem(env) {
  if (env.VM_GOLDEN_UPDATE) return 'VM_GOLDEN_UPDATE is set: golden tables would be rewritten instead of checked. Unset it and rerun.';
  return null;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const envProblem = isMain ? gateEnvProblem(process.env) : null;
if (envProblem) {
  process.stderr.write(`gate-p1: ${envProblem}\n`);
  process.exitCode = 1;
} else if (isMain) {
  if (existsSync(DIR) && readdirSync(DIR).some((n) => n !== 'history')) {
    const archive = join(DIR, 'history', new Date().toISOString().replace(/[:.]/g, '-'));
    mkdirSync(archive, { recursive: true });
    for (const n of readdirSync(DIR)) if (n !== 'history') renameSync(join(DIR, n), join(archive, n));
  }
  mkdirSync(DIR, { recursive: true });
  let failed = 0;
  for (const [name, env, command] of STEPS) {
    process.stdout.write(`\n=== ${name}: ${command}\n`);
    const args = ['scripts/gate-step.mjs', '01', name, ...env.flatMap((e) => ['--env', e]), '--', ...command.split(' ')];
    const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) failed++;
  }
  for (const [from, to] of [
    ['coverage/coverage-summary.json', 'coverage-summary.json'],
    ['reports/mutation/mutation.json', 'mutation-report.json'],
    ['reports/e2e/results.json', 'e2e-results.json'],
  ]) {
    if (existsSync(join(ROOT, from))) cpSync(join(ROOT, from), join(DIR, to));
  }
  process.stdout.write(`\ngate-p1: ${STEPS.length - failed}/${STEPS.length} steps exited 0\n`);
  process.exitCode = failed === 0 ? 0 : 1;
}
