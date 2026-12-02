import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { encodeCanonical } from '../../src/kernel/canonical.js';
import { Kernel } from '../../src/kernel/kernel.js';
import {
  LoadError,
  SAVE_SCHEMA_VERSION,
  loadGame,
  readPayload,
  saveGame,
  unwrapEnvelope,
  wrapEnvelope,
  type LoadErrorCode,
} from '../../src/save/save.js';
import { bytesEqual } from '../support/bytes.js';
import { toySystems } from '../support/toy-systems.js';

const META = { gameVersion: '0.1.0-test' };

async function sampleSave(ticks = 24 * 20 + 7): Promise<{ kernel: Kernel; file: Uint8Array }> {
  const kernel = Kernel.create({ seed: 0xfeedfacecafebeefn, systems: toySystems() });
  kernel.run(ticks);
  return { kernel, file: await saveGame(kernel, META, null) };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof LoadError ? e.code : `foreign:${(e as Error).name}:${(e as Error).message}`;
  }
}

describe('save/load round trip', () => {
  it('load(save(k)) continues bit-identically to the uninterrupted kernel', async () => {
    const { kernel, file } = await sampleSave();
    const loaded = await loadGame(file, toySystems(), null);
    expect(loaded.stateHash()).toBe(kernel.stateHash());
    expect(bytesEqual(await saveGame(loaded, META, null), file)).toBe(true); // save is a pure function of state
    kernel.run(24 * 15);
    loaded.run(24 * 15);
    expect(loaded.stateHash()).toBe(kernel.stateHash());
  });

  it('preserves -0, subnormals, Map order, a u64 seed and world metadata through the file', async () => {
    const { kernel, file } = await sampleSave(5);
    const payload = await readPayload(file, null);
    const w = payload.kernel.systems['weather']?.data as { history: Float64Array };
    expect(Object.is(w.history[0], -0)).toBe(true);
    expect(w.history[1]).toBe(5e-324);
    expect(payload.kernel.seedHex).toBe('feedfacecafebeef');
    expect(payload.kernel.world).toEqual(kernel.snapshot().world);
    expect(payload.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(payload.gameVersion).toBe(META.gameVersion);
  });
});

describe('TEST_PLAN §6.1b strict corruption property: identical state or a structured LoadError', () => {
  it('any single-byte change anywhere in the file is rejected (property)', async () => {
    const { file } = await sampleSave();
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: file.length - 1 }), fc.integer({ min: 1, max: 255 }), async (pos, xor) => {
        const copy = file.slice();
        copy[pos] = (copy[pos] as number) ^ xor;
        // strict: a changed file must never load (it is not the original) and must fail with a LoadError
        const code = await codeOf(loadGame(copy, toySystems(), null));
        return code !== 'ok' && !code.startsWith('foreign');
      }),
      { seed: 61, numRuns: 1500 },
    );
  });

  it('every truncation and every appended byte is rejected', async () => {
    const { file } = await sampleSave(30);
    for (let len = 0; len < file.length; len += Math.max(1, Math.floor(file.length / 400))) {
      const code = await codeOf(loadGame(file.slice(0, len), toySystems(), null));
      expect(['truncated', 'length-mismatch']).toContain(code);
    }
    const longer = new Uint8Array(file.length + 1);
    longer.set(file);
    expect(await codeOf(loadGame(longer, toySystems(), null))).toBe('length-mismatch');
  });

  it('the checksum covers the header too (flags, version, length are not trusted blindly)', async () => {
    const { file } = await sampleSave(10);
    const flags = file.slice();
    flags[6] = 1; // claim gzip
    expect(await codeOf(loadGame(flags, toySystems(), null))).toBe('checksum-mismatch');
    const unknownFlag = file.slice();
    unknownFlag[6] = 2;
    expect(await codeOf(loadGame(unknownFlag, toySystems(), null))).toBe('bad-flags');
    const env = file.slice();
    env[4] = 9;
    expect(await codeOf(loadGame(env, toySystems(), null))).toBe('unsupported-envelope');
    const magic = file.slice();
    magic[0] = 0;
    expect(await codeOf(loadGame(magic, toySystems(), null))).toBe('bad-magic');
  });

  it('payload corruption with a recomputed checksum still yields only structured errors (decoder/kernel robustness)', async () => {
    const { file } = await sampleSave(40);
    const { stored } = unwrapEnvelope(file);
    const codes = new Set<string>();
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: stored.length - 1 }), fc.integer({ min: 1, max: 255 }), async (pos, xor) => {
        const evil = stored.slice();
        evil[pos] = (evil[pos] as number) ^ xor;
        const code = await codeOf(loadGame(wrapEnvelope(evil, evil, false), toySystems(), null)); // both checksums recomputed
        codes.add(code);
        return !code.startsWith('foreign');
      }),
      { seed: 62, numRuns: 1500 },
    );
    // Without the checksum some flips decode into a *different* valid state ('ok'); that is exactly why
    // the envelope checksum, not the decoder, carries the strict guarantee.
    expect(codes.has('decode-failed') || codes.has('corrupt-snapshot')).toBe(true);
  });

  it('maps schema and system versions to dedicated codes', async () => {
    const { file } = await sampleSave(3);
    const payload = await readPayload(file, null);
    const rewrap = (p: unknown): Uint8Array => {
      const raw = encodeCanonical(p);
      return wrapEnvelope(raw, raw, false);
    };
    const cases: Array<[unknown, LoadErrorCode]> = [
      [{ ...payload, schemaVersion: SAVE_SCHEMA_VERSION + 1 }, 'unsupported-version'],
      
      [{ schemaVersion: 1 }, 'bad-payload'],
      [{ ...payload, schemaVersion: Number.NaN }, 'bad-payload'],
      [{ ...payload, schemaVersion: 0.5 }, 'bad-payload'],
      [{ ...payload, schemaVersion: -1 }, 'bad-payload'],
      [{ ...payload, gameVersion: 'x'.repeat(65) }, 'bad-payload'],
      [{ ...payload, gameVersion: 7 }, 'bad-payload'],
      [42, 'bad-payload'],
      [{ ...payload, kernel: { ...payload.kernel, systems: { ...payload.kernel.systems, weather: { version: 9, data: null } } } }, 'unsupported-version'],
      [{ ...payload, kernel: { ...payload.kernel, systems: { ...payload.kernel.systems, weather: { version: 1, data: { temp: 'hot' } } } } }, 'corrupt-snapshot'],
    ];
    for (const [p, code] of cases) expect(await codeOf(loadGame(rewrap(p), toySystems(), null))).toBe(code);
  });

  it('a compressed save without a decompressor, or with garbage gzip, fails cleanly', async () => {
    const { file } = await sampleSave(3);
    const { stored } = unwrapEnvelope(file);
    const fakeGzip = wrapEnvelope(stored, stored, true);
    expect(await codeOf(loadGame(fakeGzip, toySystems(), null))).toBe('no-decompressor');
    const failing = { compress: async (b: Uint8Array) => b, decompress: async () => Promise.reject(new Error('bad gzip')) };
    expect(await codeOf(loadGame(fakeGzip, toySystems(), failing))).toBe('decompress-failed');
  });

  it('rejects payloads above the size limit before decompressing anything', async () => {
    const { file } = await sampleSave(48);
    const raw = unwrapEnvelope(file).rawLength;
    expect(await codeOf(loadGame(file, toySystems(), null, { maxRawBytes: raw - 1 }))).toBe('too-large');
    expect(await codeOf(loadGame(file, toySystems(), null, { maxRawBytes: raw }))).toBe('ok');
  });

  it('verifies the decompressor output against rawLength and rawChecksum (faulty decompressor)', async () => {
    const { kernel } = await sampleSave(30);
    const identity = { compress: async (b: Uint8Array) => b.slice(), decompress: async (b: Uint8Array) => b.slice() };
    const file = await saveGame(kernel, META, identity); // "compressed" with the identity codec
    expect(await codeOf(loadGame(file, toySystems(), identity))).toBe('ok');
    const flipOne = { ...identity, decompress: async (b: Uint8Array) => Object.assign(b.slice(), { [b.length >> 1]: (b[b.length >> 1] as number) ^ 1 }) };
    expect(await codeOf(loadGame(file, toySystems(), flipOne))).toBe('raw-checksum-mismatch');
    const extraByte = { ...identity, decompress: async (b: Uint8Array) => Uint8Array.from([...b, 0]) };
    expect(await codeOf(loadGame(file, toySystems(), extraByte))).toBe('raw-length-mismatch');
    let capSeen = -1;
    const spy = { ...identity, decompress: async (b: Uint8Array, max: number) => ((capSeen = max), b.slice()) };
    await loadGame(file, toySystems(), spy);
    expect(capSeen).toBe(unwrapEnvelope(file).rawLength); // the declared size is the decompression cap
  });

  it('a failed kernel cannot be saved', async () => {
    const { kernel } = await sampleSave(3);
    (kernel as unknown as { scheduler: { failure: unknown } }).scheduler.failure = { tick: 3, system: 'weather', cadence: 'tick', error: null };
    await expect(saveGame(kernel, META, null)).rejects.toThrow(/must not be saved/);
  });
});
