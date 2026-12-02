import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MoneyError,
  addCents,
  cents,
  fromUnits,
  isCents,
  mulRate,
  mulRateBp,
  roundHalfEven,
  splitByWeights,
  splitEven,
  subCents,
} from '../../src/math/money.js';

const MAX = Number.MAX_SAFE_INTEGER;

describe('math/money', () => {
  it('cents() accepts safe integers and rejects everything else (EX-12)', () => {
    expect(cents(0)).toBe(0);
    expect(cents(-MAX)).toBe(-MAX);
    for (const bad of [0.5, MAX + 1, -MAX - 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => cents(bad)).toThrow(MoneyError);
      expect(isCents(bad)).toBe(false);
    }
    expect(fromUnits(12)).toBe(1200);
  });

  it('add/sub throw instead of overflowing the safe range', () => {
    expect(addCents(cents(1), cents(2))).toBe(3);
    expect(subCents(cents(1), cents(2))).toBe(-1);
    expect(() => addCents(cents(MAX), cents(1))).toThrow(MoneyError);
    expect(() => subCents(cents(-MAX), cents(1))).toThrow(MoneyError);
  });

  it('roundHalfEven rounds ties to even', () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, -2.5, 2.4999, 2.5001].map(roundHalfEven)).toEqual([0, 2, 2, 0, -2, -2, 2, 3]);
    // money must never hold -0: it hashes differently from +0
    for (const z of [-0, -0.3, -0.5]) expect(Object.is(roundHalfEven(z), 0)).toBe(true);
    expect(Object.is(cents(-0), 0)).toBe(true);
    expect(Object.is(mulRate(cents(-10), 0.01), 0)).toBe(true); // -0.1 rounds to +0, never -0
    expect(() => roundHalfEven(Number.NaN)).toThrow(MoneyError);
  });

  it('mulRate rounds half-to-even and validates the rate', () => {
    expect(mulRate(cents(250), 0.01)).toBe(2); // 2.5 -> 2
    expect(mulRate(cents(350), 0.01)).toBe(4); // 3.5 -> 4
    expect(mulRate(cents(1000), 0.075)).toBe(75);
    expect(() => mulRate(cents(1), Number.NaN)).toThrow(MoneyError);
    expect(() => mulRate(cents(MAX), 2)).toThrow(MoneyError);
  });

  it('mulRateBp rounds exact decimal ties half-to-even (fiscal rates)', () => {
    expect(mulRateBp(cents(12345), 1000)).toBe(1234); // 1234.5 -> 1234 (even)
    expect(mulRateBp(cents(12355), 1000)).toBe(1236); // 1235.5 -> 1236 (even)
    // The float path cannot always see a decimal tie: 150 * 0.07 = 10.500000000000002 in float64.
    expect(mulRate(cents(150), 0.07)).toBe(11);
    expect(mulRateBp(cents(150), 700)).toBe(10); // exact 10.5 -> 10 (even)
    expect(mulRateBp(cents(-12345), 1000)).toBe(-1234);
    expect(mulRateBp(cents(12346), 1000)).toBe(1235); // 1234.6 -> 1235
    expect(mulRateBp(cents(1), 4999)).toBe(0);
    expect(mulRateBp(cents(1), 5000)).toBe(0); // 0.5 -> 0 (even)
    expect(mulRateBp(cents(3), 5000)).toBe(2); // 1.5 -> 2
    expect(Object.is(mulRateBp(cents(-1), 4000), 0)).toBe(true); // -0.4 -> +0
    expect(mulRateBp(cents(MAX), 10000)).toBe(MAX); // BigInt product beyond 2^53 stays exact
    expect(() => mulRateBp(cents(MAX), 10001)).toThrow(MoneyError);
    expect(() => mulRateBp(cents(1), 0.5)).toThrow(MoneyError);
    fc.assert(
      fc.property(fc.integer({ min: -1e12, max: 1e12 }), fc.integer({ min: 0, max: 30000 }), (a, bp) => {
        const exact = (a * bp) / 10000;
        return Math.abs(mulRateBp(cents(a), bp) - exact) <= 0.5 + Math.abs(exact) * 1e-15;
      }),
      { seed: 13, numRuns: 2000 },
    );
  });

  it('splitEven parts sum exactly and differ by at most one cent (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e12, max: 1e12 }), fc.integer({ min: 1, max: 500 }), (amount, n) => {
        const parts = splitEven(cents(amount), n);
        const sum = parts.reduce((a, b) => a + b, 0);
        const max = Math.max(...parts);
        const min = Math.min(...parts);
        return parts.length === n && sum === amount && max - min <= 1;
      }),
      { seed: 11, numRuns: 1000 },
    );
    expect(() => splitEven(cents(10), 0)).toThrow(MoneyError);
    expect(splitEven(cents(10), 3)).toEqual([4, 3, 3]);
  });

  it('splitByWeights parts sum exactly, are deterministic and roughly proportional (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e15, max: 1e15 }),
        fc.array(fc.integer({ min: 0, max: 1e9 }), { minLength: 1, maxLength: 50 }).filter((w) => w.some((x) => x > 0)),
        (amount, weights) => {
          const parts = splitByWeights(cents(amount), weights);
          const sum = parts.reduce((a, b) => a + b, 0);
          const total = weights.reduce((a, b) => a + b, 0);
          const proportional = parts.every((p, i) => Math.abs(p - (amount * (weights[i] as number)) / total) <= 1 + Math.abs(amount) * 1e-15);
          return sum === amount && proportional && JSON.stringify(parts) === JSON.stringify(splitByWeights(cents(amount), weights));
        },
      ),
      { seed: 12, numRuns: 1000 },
    );
    expect(splitByWeights(cents(10), [1, 1, 1])).toEqual([4, 3, 3]);
    expect(splitByWeights(cents(100), [0, 3, 1])).toEqual([0, 75, 25]);
    expect(() => splitByWeights(cents(10), [])).toThrow(MoneyError);
    expect(() => splitByWeights(cents(10), [0, 0])).toThrow(MoneyError);
    expect(() => splitByWeights(cents(10), [1, -1])).toThrow(MoneyError);
    expect(() => splitByWeights(cents(10), [MAX, MAX])).toThrow(MoneyError);
  });
});
