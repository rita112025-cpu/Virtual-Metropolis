// Runs in Node (which ships CompressionStream); the same module runs unchanged in browsers/Workers.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { webGzip } from '../src/platform/compression-web.js';
import { Kernel } from '../../../packages/sim-core/src/kernel/kernel.js';
import { LoadError, loadGame, saveGame, wrapEnvelope, type Compressor } from '../../../packages/sim-core/src/save/save.js';
import { toySystems } from '../../../packages/sim-core/test/support/toy-systems.js';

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

  it('full save/load through CompressionStream continues bit-identically', async () => {
    const k = Kernel.create({ seed: 7n, systems: toySystems() });
    k.run(24 * 45);
    const gz = await saveGame(k, { gameVersion: 'web' }, webGzip);
    const loaded = await loadGame(gz, toySystems(), webGzip);
    expect(loaded.stateHash()).toBe(k.stateHash());
    k.run(100);
    loaded.run(100);
    expect(loaded.stateHash()).toBe(k.stateHash());
  });

  it('rejects truncated gzip data from the decompressor itself', async () => {
    const gz = await webGzip.compress(Uint8Array.from({ length: 2000 }, (_, i) => i % 7));
    await expect(webGzip.decompress(gz.slice(0, gz.length - 10), 2000)).rejects.toBeDefined();
  });

  it('stops a decompression bomb that lies about its size (declared 1 MB, inflates to 10 MB)', async () => {
    const zeros = new Uint8Array(10 * 1024 * 1024);
    const bomb = await webGzip.compress(zeros);
    expect(bomb.length).toBeLessThan(64 * 1024);
    const declared = new Uint8Array(1024 * 1024); // the forged header claims this raw payload
    const forged = wrapEnvelope(declared, bomb, true); // both checksums recomputed by the attacker
    const err = await loadGame(forged, toySystems(), webGzip, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect((err as LoadError).code).toBe('decompress-failed');
    // an honest header for the same bomb is refused before decompressing at all
    const honest = wrapEnvelope(zeros, bomb, true);
    const err2 = await loadGame(honest, toySystems(), webGzip, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect((err2 as LoadError).code).toBe('too-large');
  });

  it('the adapter itself refuses to produce more than maxBytes', async () => {
    const gz = await webGzip.compress(new Uint8Array(100_000));
    await expect(webGzip.decompress(gz, 99_999)).rejects.toBeDefined();
    expect((await webGzip.decompress(gz, 100_000)).length).toBe(100_000);
    expect((await webGzip.decompress(await webGzip.compress(new Uint8Array(0)), 0)).length).toBe(0);
  });
});
