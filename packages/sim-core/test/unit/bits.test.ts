import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fromWords, highWord, lowWord, pow2, scaleByPow2 } from '../../src/math/bits.js';
import { exactOf, ulpError } from '../support/bigref.js';

describe('math/bits', () => {
  it('highWord/lowWord/fromWords round-trip every double bit pattern (incl. -0, subnormals)', () => {
    for (const x of [0, -0, 1, -1.5, 5e-324, -5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, Math.PI]) {
      const back = fromWords(highWord(x), lowWord(x));
      expect(Object.is(back, x)).toBe(true);
    }
    fc.assert(
      fc.property(fc.double({ noNaN: true }), (x) => Object.is(fromWords(highWord(x), lowWord(x)), x)),
      { seed: 5, numRuns: 2000 },
    );
    expect(highWord(1)).toBe(0x3ff00000);
    expect(lowWord(1)).toBe(0);
  });

  it('pow2 is exact on its range and rejects out-of-range or non-integer k', () => {
    expect(pow2(0)).toBe(1);
    expect(pow2(1023)).toBe(8.98846567431158e307);
    expect(pow2(-1022)).toBe(2.2250738585072014e-308);
    for (const k of [1024, -1023, 0.5, Number.NaN]) expect(() => pow2(k)).toThrow(RangeError);
  });

  it('scaleByPow2 rounds once, including into the subnormal range', () => {
    // Reference: exact rational x * 2^k, compared in ULPs (must round correctly: <= 0.5 ULP).
    const ref = (x: number, k: number) => {
      const r = exactOf(x);
      return k >= 0 ? { num: r.num << BigInt(k), den: r.den } : { num: r.num, den: r.den << BigInt(-k) };
    };
    for (const [x, k] of [
      [1.5, -1074],
      [1.5, -1075],
      [1.75, -1060],
      [0.75, -1070],
      [1.9999999999999998, -1074],
      [1, 1023],
      [1.5, 1023],
      [0.6, 1024],
      [1, -1022],
      [1.25, -2022],
    ] as Array<[number, number]>) {
      expect(ulpError(scaleByPow2(x, k), ref(x, k)), `x=${x} k=${k}`).toBeLessThanOrEqual(0.5);
    }
    expect(scaleByPow2(1.5, -1074)).toBe(1e-323); // 1.5 * 2^-1074 rounds to 2^-1073 (ties to even)
    expect(scaleByPow2(0, -2000)).toBe(0);
  });

  it('scaleByPow2 validates its preconditions', () => {
    expect(() => scaleByPow2(1, 2024)).toThrow(RangeError);
    expect(() => scaleByPow2(1, -2023)).toThrow(RangeError);
    expect(() => scaleByPow2(1, 0.5)).toThrow(RangeError);
    expect(() => scaleByPow2(2 ** 21, 1)).toThrow(RangeError);
    expect(() => scaleByPow2(2 ** -21, 1)).toThrow(RangeError);
  });
});
