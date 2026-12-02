import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { nodeGzip } from '../src/compression-node.js';
import { webGzip } from '../../../apps/web/src/platform/compression-web.js';
import { Kernel } from '../../sim-core/src/kernel/kernel.js';
import { LoadError, loadGame, saveGame, wrapEnvelope, type Compressor } from '../../sim-core/src/save/save.js';
import { toySystems } from '../../sim-core/test/support/toy-systems.js';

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

  it('is interoperable with the web CompressionStream adapter in both directions', async () => {
    const bytes = Uint8Array.from({ length: 10_000 }, (_, i) => (i * 31) % 251);
    expect([...(await webGzip.decompress(await nodeGzip.compress(bytes), bytes.length))]).toEqual([...bytes]);
    expect([...(await nodeGzip.decompress(await webGzip.compress(bytes), bytes.length))]).toEqual([...bytes]);
  });

  it('full save/load through gzip continues bit-identically, and shrinks the file', async () => {
    const k = Kernel.create({ seed: 42n, systems: toySystems() });
    k.run(24 * 60);
    const raw = await saveGame(k, { gameVersion: 't' }, null);
    const gz = await saveGame(k, { gameVersion: 't' }, nodeGzip);
    expect(gz.length).toBeLessThan(raw.length);
    const loaded = await loadGame(gz, toySystems(), nodeGzip);
    expect(loaded.stateHash()).toBe(k.stateHash());
  });

  it('rejects corrupted gzip bytes with a structured error', async () => {
    const k = Kernel.create({ seed: 42n, systems: toySystems() });
    k.run(48);
    const gz = await saveGame(k, { gameVersion: 't' }, nodeGzip);
    for (const pos of [20, 30, Math.floor(gz.length / 2), gz.length - 5]) {
      const copy = gz.slice();
      copy[pos] = (copy[pos] as number) ^ 0x5a;
      await expect(loadGame(copy, toySystems(), nodeGzip)).rejects.toBeInstanceOf(LoadError);
    }
  });

  it('stops a decompression bomb that lies about its size (declared 1 MB, inflates to 10 MB)', async () => {
    const zeros = new Uint8Array(10 * 1024 * 1024);
    const bomb = await nodeGzip.compress(zeros);
    expect(bomb.length).toBeLessThan(64 * 1024);
    const declared = new Uint8Array(1024 * 1024); // the forged header claims this raw payload
    const forged = wrapEnvelope(declared, bomb, true); // both checksums recomputed by the attacker
    const err = await loadGame(forged, toySystems(), nodeGzip, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect((err as LoadError).code).toBe('decompress-failed');
    // an honest header for the same bomb is refused before decompressing at all
    const honest = wrapEnvelope(zeros, bomb, true);
    const err2 = await loadGame(honest, toySystems(), nodeGzip, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect((err2 as LoadError).code).toBe('too-large');
  });

  it('the adapter itself refuses to produce more than maxBytes', async () => {
    const gz = await nodeGzip.compress(new Uint8Array(100_000));
    await expect(nodeGzip.decompress(gz, 99_999)).rejects.toBeDefined();
    expect((await nodeGzip.decompress(gz, 100_000)).length).toBe(100_000);
    expect((await nodeGzip.decompress(await nodeGzip.compress(new Uint8Array(0)), 0)).length).toBe(0);
  });
});
