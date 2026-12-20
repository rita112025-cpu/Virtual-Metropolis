import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { combineHashes, hashValue, xxh32 } from '../../src/kernel/hash.js';
import { encodeCanonical } from '../../src/kernel/canonical.js';
import { Pcg32 } from '../../src/math/rng.js';
import { xxh32Ref } from '../support/xxh32-ref.js';

describe('xxh32 equals the independent BigInt implementation', () => {
  it('for every length 0..130 (covers the tail, 4-byte and 16-byte stripe paths and their boundaries)', () => {
    const rng = Pcg32.fromSeed(77n, 1n);
    for (let len = 0; len <= 130; len++) {
      const bytes = Uint8Array.from({ length: len }, () => rng.int(0, 255));
      for (const seed of [0, 1, 0x564d, 0xffffffff]) {
        expect(xxh32(bytes, seed), `len=${len} seed=${seed}`).toBe(xxh32Ref(bytes, seed));
      }
    }
  });

  it('for random inputs and seeds (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 200 }), fc.integer({ min: 0, max: 0xffffffff }), (bytes, seed) => xxh32(bytes, seed) === xxh32Ref(bytes, seed)),
      { seed: 81, numRuns: 1000 },
    );
  });

  it('hashValue = xxh32(canonical bytes), and combineHashes = xxh32 over little-endian words with seed 0x564d', () => {
    const v = { a: [1, 2, 3], b: new Float64Array([1.5, -0]) };
    expect(hashValue(v)).toBe(xxh32Ref(encodeCanonical(v)));
    expect(hashValue(v, 9)).toBe(xxh32Ref(encodeCanonical(v), 9));
    const hashes = [0x01020304, 0xdeadbeef, 0, 7];
    const le = new Uint8Array(16);
    hashes.forEach((h, i) => new DataView(le.buffer).setUint32(i * 4, h, true));
    expect(combineHashes(hashes)).toBe(xxh32Ref(le, 0x564d));
    expect(combineHashes([])).toBe(xxh32Ref(new Uint8Array(0), 0x564d));
  });
});
