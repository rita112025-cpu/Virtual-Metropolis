import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, type Io } from '../src/cli.js';

function capture(): Io & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, out: (l) => void lines.push(l), err: (l) => void errors.push(l) };
}

async function json(argv: string[]): Promise<Record<string, unknown>> {
  const io = capture();
  const code = await main(argv, io);
  expect(code, io.errors.join('\n')).toBe(0);
  return JSON.parse(io.lines[0] as string) as Record<string, unknown>;
}

describe('vm CLI (T1.15)', () => {
  it('ROADMAP P1: `vm run --seed 1 --days 3650` twice gives the same hash in under 2 seconds', async () => {
    const a = await json(['run', '--seed', '1', '--days', '3650']);
    const b = await json(['run', '--seed', '1', '--days', '3650']);
    expect(a['ticks']).toBe(3650 * 24);
    expect(a['stateHash']).toBe(b['stateHash']);
    expect(a['ms'] as number).toBeLessThan(2000);
    const other = await json(['run', '--seed', '2', '--days', '3650']);
    expect(other['stateHash']).not.toBe(a['stateHash']);
  });

  it('accepts u64 seeds in decimal and hex', async () => {
    const dec = await json(['run', '--seed', '18446744073709551615', '--days', '1']);
    const hx = await json(['run', '--seed', '0xffffffffffffffff', '--days', '1']);
    expect(dec['stateHash']).toBe(hx['stateHash']);
    expect(dec['seed']).toBe('0xffffffffffffffff');
  });

  it('`vm run --save` writes a save whose `vm hash` matches, gzip or not', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vm-cli-'));
    try {
      for (const gzip of [false, true]) {
        const path = join(dir, gzip ? 'a.vmsave.gz' : 'a.vmsave');
        const run = await json(['run', '--seed', '7', '--days', '40', '--save', path, ...(gzip ? ['--gzip'] : [])]);
        const hash = await json(['hash', path]);
        expect(hash['stateHash']).toBe(run['stateHash']);
        expect(hash['nextTick']).toBe(40 * 24);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('`vm hash` on a corrupted file reports a structured load error with exit code 1', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vm-cli-'));
    try {
      const path = join(dir, 'b.vmsave');
      await json(['run', '--seed', '7', '--days', '2', '--save', path]);
      const bytes = await readFile(path);
      bytes[bytes.length - 3] = (bytes[bytes.length - 3] as number) ^ 0xff;
      await writeFile(path, bytes);
      const io = capture();
      expect(await main(['hash', path], io)).toBe(1);
      expect(JSON.parse(io.errors[0] as string)).toMatchObject({ error: 'load-failed', code: 'checksum-mismatch' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('`vm bench` reports a deterministic hash and timing statistics', async () => {
    const r = await json(['bench', '--days', '30', '--repeat', '3']);
    expect(r['repeat']).toBe(3);
    expect(typeof r['msPerDayMedian']).toBe('number');
    expect(r['stateHash']).toMatch(/^[0-9a-f]{8}$/);
    expect(r['systems']).toEqual([]);
  });

  it.each([
    [['frobnicate']],
    [['run', '--days', 'ten']],
    [['run', '--seed', '-1', '--days', '1']],
    [['run', '--seed', '18446744073709551616', '--days', '1']],
    [['run', '--days', '1', '--save']],
    [['hash']],
    [['bench', '--days', '0']],
  ])('usage error for %j -> exit code 2', async (argv) => {
    const io = capture();
    expect(await main(argv, io)).toBe(2);
    expect(io.errors.join('\n')).toMatch(/usage:/);
  });

  it('help prints usage', async () => {
    const io = capture();
    expect(await main(['help'], io)).toBe(0);
    expect(io.lines[0]).toMatch(/vm run/);
    expect(await main([], capture())).toBe(2);
  });
});
