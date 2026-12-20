// Golden state hashes: the baseline for replay-consistency checks from P2 on (ROADMAP P18, TEST_PLAN §6.1).
// A hash that changes without an explicit change record means state encoding, hashing or a system's behaviour
// changed. VM_GOLDEN_UPDATE=1 rewrites the file (then log the reason in docs/CHANGELOG-acceptance.md).
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel } from '../../packages/sim-core/src/kernel/kernel.js';
import { TICKS_PER_DAY } from '../../packages/sim-core/src/kernel/calendar.js';
import { toySystems } from '../../packages/sim-core/test/support/toy-systems.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '../golden/golden-hashes.json');
const hex = (h: number): string => h.toString(16).padStart(8, '0');

interface Golden {
  version: 1;
  note: string;
  emptyWorld: Array<{ seed: string; days: number; stateHash: string }>;
  toyWorld: Array<{ seed: string; ticks: number; stateHash: string; systems: string }>;
}

const SEEDS = ['1', '2', '42', '18446744073709551615'];

const emptyWorldHash = (seed: string, days: number): string => {
  const k = Kernel.create({ seed: BigInt(seed), systems: [] });
  k.run(days * TICKS_PER_DAY);
  return hex(k.stateHash());
};
const toyWorldHash = (seed: string, ticks: number): string => {
  const k = Kernel.create({ seed: BigInt(seed), systems: toySystems() });
  k.run(ticks);
  return hex(k.stateHash());
};

const updating = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.['VM_GOLDEN_UPDATE'] === '1';
if (updating) {
  const next: Golden = {
    version: 1,
    note: (JSON.parse(readFileSync(FILE, 'utf8')) as Golden).note,
    emptyWorld: [...SEEDS.map((seed) => ({ seed, days: 3650, stateHash: emptyWorldHash(seed, 3650) })), { seed: '1', days: 360, stateHash: emptyWorldHash('1', 360) }],
    toyWorld: [
      { seed: '7', ticks: 240, stateHash: toyWorldHash('7', 240), systems: 'toyWeather + toyPopulation (packages/sim-core/test/support/toy-systems.ts)' },
      { seed: '9223372036854775808', ticks: 24 * 400, stateHash: toyWorldHash('9223372036854775808', 24 * 400), systems: 'toyWeather + toyPopulation (packages/sim-core/test/support/toy-systems.ts)' },
    ],
  };
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
}
const golden = JSON.parse(readFileSync(FILE, 'utf8')) as Golden;

describe('golden state hashes', () => {
  it('the empty world reproduces its recorded hash for every seed (incl. a u64 seed above 2^53)', () => {
    expect(golden.emptyWorld.length).toBeGreaterThanOrEqual(5);
    for (const e of golden.emptyWorld) expect(emptyWorldHash(e.seed, e.days), `seed ${e.seed}, ${e.days} days`).toBe(e.stateHash);
  });

  it('the toy world (two systems, ledger traffic, 400 game days) reproduces its recorded hashes', () => {
    expect(golden.toyWorld.length).toBeGreaterThanOrEqual(2);
    for (const e of golden.toyWorld) expect(toyWorldHash(e.seed, e.ticks), `seed ${e.seed}, ${e.ticks} ticks`).toBe(e.stateHash);
  });

  it('different seeds give different hashes (the table is not constant)', () => {
    const hashes = golden.emptyWorld.filter((e) => e.days === 3650).map((e) => e.stateHash);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(golden.emptyWorld.find((e) => e.seed === '1' && e.days === 3650)?.stateHash).not.toBe(golden.emptyWorld.find((e) => e.seed === '1' && e.days === 360)?.stateHash);
  });

  it('the CLI reports the same recorded hash for seed 1 / 3650 days as the golden table', async () => {
    const { main } = await import('../../packages/sim-headless/src/cli.js');
    const lines: string[] = [];
    const code = await main(['run', '--seed', '1', '--days', '3650'], { out: (l) => void lines.push(l), err: () => undefined });
    expect(code).toBe(0);
    expect((JSON.parse(lines[0] as string) as { stateHash: string }).stateHash).toBe(golden.emptyWorld.find((e) => e.seed === '1' && e.days === 3650)?.stateHash);
  });
});

// Update mode rewrites the golden file before the comparisons above, so those prove nothing: fail on purpose.
if (updating) {
  it('golden rewritten: review the diff and rerun without VM_GOLDEN_UPDATE', () => {
    expect.fail('golden rewritten, review the diff and rerun without the flag');
  });
}
