// Adapter-only tests. Save/load and Node <-> web interop live in test/integration/compression.test.ts.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Compressor } from '@vm/sim-core';
import { nodeGzip } from '../src/compression-node.js';

const compressor: Compressor = nodeGzip; // structural conformance is checked here by tsc

describe('node gzip adapter', () => {
  it('round-trips arbitrary bytes (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 0, maxLength: 4096 }), async (bytes) => {
        const back = await compressor.decompress(await compressor.compress(bytes), bytes.length);
        return back.length === bytes.length && back.every((b, i) => b === bytes[i]);
      }),
      { seed: 71, numRuns: 200 },
    );
  });

  it('refuses to produce more than maxBytes', async () => {
    const gz = await nodeGzip.compress(new Uint8Array(100_000));
    await expect(nodeGzip.decompress(gz, 99_999)).rejects.toBeDefined();
    expect((await nodeGzip.decompress(gz, 100_000)).length).toBe(100_000);
    expect((await nodeGzip.decompress(await nodeGzip.compress(new Uint8Array(0)), 0)).length).toBe(0);
    await expect(nodeGzip.decompress(gz, -1)).rejects.toThrow(RangeError);
  });

  it('rejects corrupted gzip data', async () => {
    const gz = await nodeGzip.compress(Uint8Array.from({ length: 2000 }, (_, i) => i % 7));
    await expect(nodeGzip.decompress(gz.slice(0, gz.length - 10), 2000)).rejects.toBeDefined();
  });
});
