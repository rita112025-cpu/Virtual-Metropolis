#!/usr/bin/env node
// Runs one phase-gate step and records traceable evidence (TEST_PLAN §9).
//
//   node scripts/gate-step.mjs <phase> <step-name> -- <command> [args...]
//
// Writes evidence/phase-<phase>/<step-name>.log (full stdout+stderr) and appends an entry to
// evidence/phase-<phase>/manifest.json:
//   { step, command, cwd, startedAt, endedAt, durationMs, exitCode, head, worktree: { clean, sha256 }, log }
// worktree.sha256 hashes `git diff HEAD --binary` plus every untracked, non-ignored file (path + bytes), so
// a reviewer can tell whether they re-ran against exactly the same uncommitted state.
// The step's own exit code is passed through.

import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'buffer', maxBuffer: 1 << 30 });

export function worktreeFingerprint() {
  const h = createHash('sha256');
  const diff = git('diff', 'HEAD', '--binary', '--', '.', ':(exclude)evidence');
  h.update(diff);
  // evidence/ is excluded: the gate's own logs and manifest must not change the fingerprint of the code under test.
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z', '--', '.', ':(exclude)evidence')
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort();
  for (const p of untracked) {
    h.update(`\0${p}\0`);
    h.update(readFileSync(join(ROOT, p)));
  }
  return { clean: diff.length === 0 && untracked.length === 0, sha256: h.digest('hex'), untrackedFiles: untracked.length };
}

// Optional `--env KEY=VALUE` pairs before `--` set environment variables for the step (cross-platform).
const argv = process.argv.slice(2);
const extraEnv = {};
while (argv[2] === '--env' && typeof argv[3] === 'string' && argv[3].includes('=')) {
  const [k, ...v] = argv[3].split('=');
  extraEnv[k] = v.join('=');
  argv.splice(2, 2);
}
const [phase, step, sep, ...cmd] = argv;
if (!phase || !step || sep !== '--' || cmd.length === 0) {
  process.stderr.write('usage: node scripts/gate-step.mjs <phase> <step-name> [--env KEY=VALUE ...] -- <command> [args...]\n');
  process.exit(2);
}
const stepEnv = { ...process.env, ...extraEnv };

const dir = join(ROOT, 'evidence', `phase-${phase}`);
mkdirSync(dir, { recursive: true });
const logPath = join(dir, `${step}.log`);
const head = git('rev-parse', 'HEAD').toString('utf8').trim();
const worktree = worktreeFingerprint();
const startedAt = new Date();
const log = createWriteStream(logPath);
log.write(`$ ${cmd.join(' ')}\n# started ${startedAt.toISOString()}  HEAD ${head}  worktree ${worktree.sha256}\n\n`);

// One command string through the shell (npx / npm are .cmd shims on Windows); args here are fixed gate commands.
const child = spawn(cmd.join(' '), { cwd: ROOT, shell: true, env: stepEnv });
child.stdout.on('data', (d) => {
  log.write(d);
  process.stdout.write(d);
});
child.stderr.on('data', (d) => {
  log.write(d);
  process.stderr.write(d);
});
child.on('close', (code) => {
  const endedAt = new Date();
  const exitCode = code ?? 1;
  log.end(`\n# ended ${endedAt.toISOString()}  exit ${exitCode}\n`);
  const manifestPath = join(dir, 'manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { phase, steps: [] };
  manifest.steps = manifest.steps.filter((s) => s.step !== step);
  manifest.steps.push({
    step,
    command: cmd.join(' '),
    cwd: '.',
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    durationMs: endedAt.getTime() - startedAt.getTime(),
    exitCode,
    head,
    worktree,
    env: { VM_TEST_TIER: stepEnv.VM_TEST_TIER ?? null, extra: extraEnv, node: process.version, platform: `${process.platform}-${process.arch}` },
    log: `evidence/phase-${phase}/${step}.log`,
  });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  process.exitCode = exitCode;
});
