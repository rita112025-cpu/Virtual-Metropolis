// scripts/gate-p1.mjs must refuse to run while golden update mode is on (it would compare the tables to themselves).
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs script without type declarations
import { gateEnvProblem } from '../../scripts/gate-p1.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/gate-p1.mjs');

describe('gate-p1 environment check', () => {
  it('rejects any non-empty VM_GOLDEN_UPDATE and accepts a clean environment', () => {
    for (const value of ['1', '0', 'true']) expect(gateEnvProblem({ VM_GOLDEN_UPDATE: value }), value).toContain('VM_GOLDEN_UPDATE is set');
    expect(gateEnvProblem({})).toBeNull();
    expect(gateEnvProblem({ VM_GOLDEN_UPDATE: '' })).toBeNull();
  });

  it('exits 1 before running any step or touching the evidence', () => {
    const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { ...process.env, VM_GOLDEN_UPDATE: '1' }, timeout: 4_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('VM_GOLDEN_UPDATE is set');
    expect(r.stdout).toBe('');
  });
});
