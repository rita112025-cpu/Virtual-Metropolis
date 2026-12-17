// `vm` headless CLI (TASKS T1.15). Pure command logic; bin.ts wires it to process.argv / stdout.
//
//   vm run   --seed <u64> --days <n> [--save <file>] [--gzip]   run an (empty, P1) world, print its state hash
//   vm hash  <file>                                              load a save and print its state hash
//   vm bench --days <n> [--repeat <n>] [--seed <u64>]            median ms per game day over repeats

import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { Kernel, LoadError, TICKS_PER_DAY, loadGame, saveGame, type AnySystem } from '@vm/sim-core';
import { nodeGzip } from './compression-node.js';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

export const GAME_VERSION = '0.1.0';
const U64_MAX = (1n << 64n) - 1n;

/** Systems wired into the headless world. Empty in P1; real systems are added phase by phase. */
export function defaultSystems(): AnySystem[] {
  return [];
}

class UsageError extends Error {}

function parseFlags(args: readonly string[]): { positional: string[]; flags: Map<string, string | true> } {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(name, next);
      i++;
    } else {
      flags.set(name, true);
    }
  }
  return { positional, flags };
}

function parseSeed(v: string | true | undefined, fallback: bigint): bigint {
  if (v === undefined) return fallback;
  if (v === true || !/^(0x[0-9a-fA-F]+|\d+)$/.test(v)) throw new UsageError(`--seed must be a decimal or 0x-hex integer, got '${String(v)}'`);
  const seed = BigInt(v);
  if (seed > U64_MAX) throw new UsageError('--seed must fit in 64 bits');
  return seed;
}

function parseCount(name: string, v: string | true | undefined, fallback?: number): number {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'string' || !/^\d+$/.test(v)) throw new UsageError(`--${name} must be a non-negative integer`);
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new UsageError(`--${name} is too large`);
  return n;
}

const hex = (h: number): string => h.toString(16).padStart(8, '0');

async function cmdRun(args: readonly string[], io: Io): Promise<number> {
  const { flags } = parseFlags(args);
  const seed = parseSeed(flags.get('seed'), 1n);
  const days = parseCount('days', flags.get('days'));
  const kernel = Kernel.create({ seed, systems: defaultSystems() });
  const t0 = performance.now();
  kernel.run(days * TICKS_PER_DAY);
  const ms = performance.now() - t0;
  const result: Record<string, unknown> = {
    command: 'run',
    seed: `0x${seed.toString(16)}`,
    days,
    ticks: kernel.nextTick,
    stateHash: hex(kernel.stateHash()),
    ms: Math.round(ms * 1000) / 1000,
  };
  const savePath = flags.get('save');
  if (savePath !== undefined) {
    if (savePath === true) throw new UsageError('--save needs a file path');
    const bytes = await saveGame(kernel, { gameVersion: GAME_VERSION }, flags.has('gzip') ? nodeGzip : null);
    await writeFile(savePath, bytes);
    result['saved'] = { path: savePath, bytes: bytes.length, gzip: flags.has('gzip') };
  }
  io.out(JSON.stringify(result));
  return 0;
}

async function cmdHash(args: readonly string[], io: Io): Promise<number> {
  const { positional } = parseFlags(args);
  const path = positional[0];
  if (path === undefined) throw new UsageError('vm hash needs a save file path');
  const bytes = new Uint8Array(await readFile(path));
  const kernel = await loadGame(bytes, defaultSystems(), nodeGzip);
  io.out(JSON.stringify({ command: 'hash', path, nextTick: kernel.nextTick, stateHash: hex(kernel.stateHash()) }));
  return 0;
}

async function cmdBench(args: readonly string[], io: Io): Promise<number> {
  const { flags } = parseFlags(args);
  const seed = parseSeed(flags.get('seed'), 1n);
  const days = parseCount('days', flags.get('days'), 360);
  const repeat = parseCount('repeat', flags.get('repeat'), 5);
  if (days === 0 || repeat === 0) throw new UsageError('--days and --repeat must be at least 1');
  const perDay: number[] = [];
  let hash = '';
  for (let r = 0; r < repeat; r++) {
    const kernel = Kernel.create({ seed, systems: defaultSystems() });
    const t0 = performance.now();
    kernel.run(days * TICKS_PER_DAY);
    perDay.push((performance.now() - t0) / days);
    const h = hex(kernel.stateHash());
    if (hash !== '' && h !== hash) throw new Error(`non-deterministic run: hash ${h} != ${hash}`);
    hash = h;
  }
  const sorted = [...perDay].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] as number;
  const mean = perDay.reduce((a, b) => a + b, 0) / perDay.length;
  const sd = Math.sqrt(perDay.reduce((a, b) => a + (b - mean) * (b - mean), 0) / perDay.length);
  io.out(
    JSON.stringify({
      command: 'bench',
      systems: defaultSystems().map((s) => s.id),
      days,
      repeat,
      msPerDayMedian: Math.round(median * 1e6) / 1e6,
      coefficientOfVariation: mean > 0 ? Math.round((sd / mean) * 1e4) / 1e4 : 0,
      stateHash: hash,
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
    }),
  );
  return 0;
}

const USAGE = [
  'usage:',
  '  vm run   --seed <u64> --days <n> [--save <file>] [--gzip]',
  '  vm hash  <file>',
  '  vm bench [--days <n>] [--repeat <n>] [--seed <u64>]',
].join('\n');

/** Returns the process exit code: 0 ok, 1 runtime/load failure, 2 usage error. */
export async function main(argv: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'run':
        return await cmdRun(rest, io);
      case 'hash':
        return await cmdHash(rest, io);
      case 'bench':
        return await cmdBench(rest, io);
      case undefined:
      case 'help':
      case '--help':
        io.out(USAGE);
        return command === undefined ? 2 : 0;
      default:
        throw new UsageError(`unknown command '${command}'`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`error: ${e.message}\n${USAGE}`);
      return 2;
    }
    if (e instanceof LoadError) {
      io.err(JSON.stringify({ error: 'load-failed', code: e.code, message: e.message }));
      return 1;
    }
    io.err(`error: ${(e as Error).message}`);
    return 1;
  }
}
