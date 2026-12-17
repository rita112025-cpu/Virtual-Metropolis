// Adapter-only tests; runs in Node (which ships CompressionStream) and unchanged in browsers/Workers.
// Save/load and Node <-> web interop live in test/integration/compression.test.ts.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Compressor } from '@vm/sim-core';
import { webGzip } from '../src/platform/compression-web.js';

const compressor: Compressor = webGzip;

describe('web CompressionStream gzip adapter', () => {
  it('round-trips arbitrary bytes (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 0, maxLength: 4096 }), async (bytes) => {
        const back = await compressor.decompress(await compressor.compress(bytes), bytes.length);
        return back.length === bytes.length && back.every((b, i) => b === bytes[i]);
      }),
      { seed: 72, numRuns: 200 },
    );
  });

  it('refuses to produce more than maxBytes', async () => {
    const gz = await webGzip.compress(new Uint8Array(100_000));
    await expect(webGzip.decompress(gz, 99_999)).rejects.toBeDefined();
    expect((await webGzip.decompress(gz, 100_000)).length).toBe(100_000);
    expect((await webGzip.decompress(await webGzip.compress(new Uint8Array(0)), 0)).length).toBe(0);
    await expect(webGzip.decompress(gz, -1)).rejects.toThrow(RangeError);
  });

  it('rejects truncated gzip data', async () => {
    const gz = await webGzip.compress(Uint8Array.from({ length: 2000 }, (_, i) => i % 7));
    await expect(webGzip.decompress(gz.slice(0, gz.length - 10), 2000)).rejects.toBeDefined();
  });
});
