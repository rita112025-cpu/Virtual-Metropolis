// Cross-workspace integration: sim-core save/load through both gzip adapters, interop between them,
// and decompression-bomb handling. Only test/integration/ may import across workspaces (check-deps).
import { describe, expect, it } from 'vitest';
import { nodeGzip } from '../../packages/sim-headless/src/compression-node.js';
import { webGzip } from '../../apps/web/src/platform/compression-web.js';
import { Kernel } from '../../packages/sim-core/src/kernel/kernel.js';
import { LoadError, loadGame, saveGame, wrapEnvelope, type Compressor } from '../../packages/sim-core/src/save/save.js';
import { toySystems } from '../../packages/sim-core/test/support/toy-systems.js';

const ADAPTERS: Array<[string, Compressor]> = [
  ['node zlib', nodeGzip],
  ['web CompressionStream', webGzip],
];

describe('gzip adapters are interoperable', () => {
  it('node compress -> web decompress and web compress -> node decompress', async () => {
    const bytes = Uint8Array.from({ length: 10_000 }, (_, i) => (i * 31) % 251);
    expect([...(await webGzip.decompress(await nodeGzip.compress(bytes), bytes.length))]).toEqual([...bytes]);
    expect([...(await nodeGzip.decompress(await webGzip.compress(bytes), bytes.length))]).toEqual([...bytes]);
  });

  it('a save written with one adapter loads with the other to the same state', async () => {
    const k = Kernel.create({ seed: 11n, systems: toySystems() });
    k.run(24 * 20);
    const viaNode = await saveGame(k, { gameVersion: 't' }, nodeGzip);
    const viaWeb = await saveGame(k, { gameVersion: 't' }, webGzip);
    expect((await loadGame(viaNode, toySystems(), webGzip)).stateHash()).toBe(k.stateHash());
    expect((await loadGame(viaWeb, toySystems(), nodeGzip)).stateHash()).toBe(k.stateHash());
  });
});

describe.each(ADAPTERS)('save/load through %s', (_name, adapter) => {
  it('continues bit-identically and shrinks the file', async () => {
    const k = Kernel.create({ seed: 42n, systems: toySystems() });
    k.run(24 * 60);
    const raw = await saveGame(k, { gameVersion: 't' }, null);
    const gz = await saveGame(k, { gameVersion: 't' }, adapter);
    expect(gz.length).toBeLessThan(raw.length);
    const loaded = await loadGame(gz, toySystems(), adapter);
    expect(loaded.stateHash()).toBe(k.stateHash());
    k.run(100);
    loaded.run(100);
    expect(loaded.stateHash()).toBe(k.stateHash());
  });

  it('rejects corrupted compressed saves with a structured error', async () => {
    const k = Kernel.create({ seed: 42n, systems: toySystems() });
    k.run(48);
    const gz = await saveGame(k, { gameVersion: 't' }, adapter);
    for (const pos of [20, 30, Math.floor(gz.length / 2), gz.length - 5]) {
      const copy = gz.slice();
      copy[pos] = (copy[pos] as number) ^ 0x5a;
      await expect(loadGame(copy, toySystems(), adapter)).rejects.toBeInstanceOf(LoadError);
    }
  });

  it('stops a decompression bomb that lies about its size (declared 1 MB, inflates to 10 MB)', async () => {
    const zeros = new Uint8Array(10 * 1024 * 1024);
    const bomb = await adapter.compress(zeros);
    expect(bomb.length).toBeLessThan(64 * 1024);
    const forged = wrapEnvelope(new Uint8Array(1024 * 1024), bomb, true); // both checksums recomputed by the attacker
    const err = await loadGame(forged, toySystems(), adapter, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect((err as LoadError).code).toBe('decompress-failed');
    const honest = wrapEnvelope(zeros, bomb, true); // an honest header is refused before decompressing
    const err2 = await loadGame(honest, toySystems(), adapter, { maxRawBytes: 2 * 1024 * 1024 }).catch((e: unknown) => e);
    expect((err2 as LoadError).code).toBe('too-large');
  });
});
