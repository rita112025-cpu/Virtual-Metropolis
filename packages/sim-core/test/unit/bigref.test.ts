import { describe, expect, it } from 'vitest';
import {
  LN2_FIX,
  P,
  PI_FIX,
  expRat,
  expRef,
  exactOf,
  logRef,
  relError,
  scaledDecimal,
  sinCosRef,
  type Rat,
} from '../support/bigref.js';

// Published constants (first 40 decimals after the leading digit), e.g. OEIS A001113, A000796, A002162, A049469, A049470.
const E_DIGITS = '2718281828459045235360287471352662497757';
const PI_DIGITS = '3141592653589793238462643383279502884197';
const LN2_DIGITS = '6931471805599453094172321214581765680755';
const SIN1_DIGITS = '8414709848078965066525023216302989996225';
const COS1_DIGITS = '5403023058681397174009366074429766037323';

function digits(r: Rat, n: number): string {
  return scaledDecimal(r, n).toString();
}

function fix(f: bigint): Rat {
  return { num: f, den: 1n << P };
}

describe('bigref self-verification against published constants (>= 39 digits)', () => {
  it('e', () => expect(digits(expRef(1), 39)).toBe(E_DIGITS));
  it('pi', () => expect(digits(fix(PI_FIX), 39)).toBe(PI_DIGITS));
  it('ln 2', () => expect(digits(fix(LN2_FIX), 40)).toBe(LN2_DIGITS));
  it('sin 1', () => expect(digits(sinCosRef(1).sin, 40)).toBe(SIN1_DIGITS));
  it('cos 1', () => expect(digits(sinCosRef(1).cos, 40)).toBe(COS1_DIGITS));
  it('ln 2 via logRef', () => expect(digits(logRef(2), 40)).toBe(LN2_DIGITS));
});

describe('bigref identities in the exact domain', () => {
  it.each([1e-300, 1e-5, 0.3, 1, 1.0000000000000002, 2.5, 1e10, 1.7e308])('exp(log x) = x for x = %d', (x) => {
    const back = expRat(logRef(x));
    expect(relError(x, back)).toBeLessThan(2 ** -290);
  });

  it('sin^2 + cos^2 = 1 for several arguments', () => {
    for (const x of [0.1, 1, 3, -7.5, 1234.5, 9999.9]) {
      const { sin, cos } = sinCosRef(x);
      const sum: Rat = { num: sin.num * sin.num + cos.num * cos.num, den: sin.den * sin.den };
      const diff = sum.num - sum.den;
      expect(Number(((diff < 0n ? -diff : diff) << 290n) / sum.den)).toBeLessThan(1);
    }
  });

  it('exactOf reproduces doubles exactly, including subnormals and -0 sign handling', () => {
    const same = (r: Rat, num: bigint, den: bigint): boolean => r.num * den === num * r.den;
    expect(same(exactOf(0.5), 1n, 2n)).toBe(true);
    expect(same(exactOf(-3), -3n, 1n)).toBe(true);
    expect(same(exactOf(5e-324), 1n, 1n << 1074n)).toBe(true);
    expect(same(exactOf(0.1), 3602879701896397n, 1n << 55n)).toBe(true);
    expect(exactOf(-0).num).toBe(0n);
    expect(() => exactOf(Number.NaN)).toThrow(RangeError);
  });
});
