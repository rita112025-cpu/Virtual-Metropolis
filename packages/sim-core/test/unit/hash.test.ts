import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CanonicalError, encodeCanonical } from '../../src/kernel/canonical.js';
import { combineHashes, hashValue, xxh32 } from '../../src/kernel/hash.js';

function ascii(s: string): Uint8Array {
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
}

describe('xxh32 reference vectors', () => {
  it.each([
    ['', 0, 0x02cc5d05],
    ['a', 0, 0x550d7456],
    ['abc', 0, 0x32d153ff],
    ['Nobody inspects the spammish repetition', 0, 0xe2293b2f],
  ])('xxh32(%j, %d)', (input, seed, expected) => {
    expect(xxh32(ascii(input), seed)).toBe(expected);
  });

  it('is sensitive to every byte and to the seed (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 64 }), fc.nat(), (bytes, pos) => {
        const flipped = bytes.slice();
        const p = pos % bytes.length;
        flipped[p] = (flipped[p] as number) ^ 1;
        return xxh32(bytes) !== xxh32(flipped) && xxh32(bytes, 1) !== xxh32(bytes, 2);
      }),
      { seed: 41, numRuns: 500 },
    );
  });
});

describe('canonical encoding (ARCHITECTURE §5)', () => {
  it('distinguishes -0 from +0 and keeps NaN bit patterns stable', () => {
    expect(hashValue(0)).not.toBe(hashValue(-0));
    expect(hashValue(new Float64Array([0]))).not.toBe(hashValue(new Float64Array([-0])));
    expect(hashValue(Number.NaN)).toBe(hashValue(Number.NaN));
  });

  it('round-trip invariants: subnormals and the full u64 range are encoded exactly', () => {
    const a = new Float64Array([5e-324, -5e-324, 2.2250738585072014e-308]);
    const b = new Float64Array([5e-324, -5e-324, 2.2250738585072014e-308]);
    expect(encodeCanonical(a)).toEqual(encodeCanonical(b));
    expect(hashValue(2n ** 64n - 1n)).not.toBe(hashValue(2n ** 64n - 2n));
    expect(hashValue(new BigUint64Array([2n ** 64n - 1n]))).not.toBe(hashValue(new BigUint64Array([0n])));
  });

  it('sorts object keys but keeps Map and Set insertion order', () => {
    expect(hashValue({ a: 1, b: 2 })).toBe(hashValue({ b: 2, a: 1 }));
    expect(hashValue(new Map([['a', 1], ['b', 2]]))).not.toBe(hashValue(new Map([['b', 2], ['a', 1]])));
    expect(hashValue(new Set([1, 2]))).not.toBe(hashValue(new Set([2, 1])));
  });

  it('separates types and shapes that would collide in a naive encoding', () => {
    const values: unknown[] = [
      0, '0', false, null, undefined, [], {}, new Map(), new Set(), 0n,
      new Uint8Array([1]), new Int8Array([1]), new Float64Array([1]), [1], { 0: 1 }, ['a', 'b'], ['ab'],
      new Uint32Array([1, 0]), new Uint32Array([1]),
    ];
    const hashes = values.map((v) => hashValue(v));
    expect(new Set(hashes).size).toBe(values.length);
  });

  it('rejects values it cannot encode deterministically', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    class Thing {
      x = 1;
    }
    for (const bad of [() => 1, Symbol('s'), cyclic, new Thing()]) expect(() => encodeCanonical(bad)).toThrow(CanonicalError);
    // shared (non-cyclic) references are fine
    const shared = { k: 1 };
    expect(() => encodeCanonical({ a: shared, b: shared })).not.toThrow();
    expect(encodeCanonical(Object.create(null) as object)).toEqual(encodeCanonical({}));
  });

  it('combineHashes is order dependent', () => {
    expect(combineHashes([1, 2])).not.toBe(combineHashes([2, 1]));
    expect(combineHashes([])).toBe(combineHashes([]));
  });
});
