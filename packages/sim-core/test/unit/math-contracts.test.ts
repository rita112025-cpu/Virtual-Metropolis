// Exact contracts of the math layer that accuracy/property suites cannot pin down (mutation-testing gaps):
// specific error messages (so a removed guard cannot hide behind a later throw), boundary values,
// independent vectors and golden sequences (the RNG streams are part of the determinism contract).
import { describe, expect, it } from 'vitest';
import { fromWords, highWord, lowWord, pow2, scaleByPow2 } from '../../src/math/bits.js';
import { DomainError, TRIG_MAX_ARG, cos, exp, expm1, log, phase, pow, powInt, sigmoid, sin, tanh } from '../../src/math/dmath.js';
import { MoneyError, cents, mulRate, mulRateBp, roundHalfEven, splitByWeights, splitEven } from '../../src/math/money.js';
import { Pcg32, fnv1a64 } from '../../src/math/rng.js';
import { Pcg32BigInt } from '../support/pcg-bigint.js';
import { expRef, ulpError } from '../support/bigref.js';

describe('bits: guards and messages', () => {
  it('pow2 / scaleByPow2 name the offending argument', () => {
    expect(() => pow2(1024)).toThrow('pow2(1024): k must be an integer in [-1022, 1023]');
    expect(() => scaleByPow2(1, 2024)).toThrow('scaleByPow2: k=2024 out of range [-2022, 2023]');
    expect(() => scaleByPow2(1, -2023)).toThrow('scaleByPow2: k=-2023 out of range [-2022, 2023]');
    expect(() => scaleByPow2(1, 1.5)).toThrow('scaleByPow2: k=1.5 out of range [-2022, 2023]');
    expect(() => scaleByPow2(4194304, 1)).toThrow('scaleByPow2: |x|=4194304 outside [2^-20, 2^20]');
    expect(() => scaleByPow2(-4194304, 1)).toThrow('scaleByPow2: |x|=4194304 outside [2^-20, 2^20]');
  });

  it('scaleByPow2 handles negative x at both ends of the k range', () => {
    expect(scaleByPow2(-1.5, -1074)).toBe(-1e-323);
    expect(scaleByPow2(-1, 2023)).toBe(-(2 ** 1000) * 2 ** 1023);
    expect(scaleByPow2(-1, -2022)).toBe(0 * -1); // rounds to -0
    expect(Object.is(scaleByPow2(-1, -2022), -0)).toBe(true);
    expect(scaleByPow2(1, 2023)).toBe(2 ** 1000 * 2 ** 1023);
  });

  it('highWord reads the value actually passed', () => {
    expect(highWord(2)).toBe(0x40000000);
    expect(highWord(-0)).toBe(0x80000000);
    expect(fromWords(0x40000000, 0)).toBe(2);
  });
});

describe('dmath: every guard throws its own message', () => {
  it.each<[string, () => unknown, string]>([
    ['exp NaN', () => exp(Number.NaN), 'exp(NaN)'],
    ['exp overflow', () => exp(710), 'exp(710): result overflows float64'],
    ['expm1 NaN', () => expm1(Number.NaN), 'expm1(NaN)'],
    ['log 0', () => log(0), 'log(0): argument must be finite and > 0'],
    ['log -1', () => log(-1), 'log(-1): argument must be finite and > 0'],
    ['pow NaN base', () => pow(Number.NaN, 1), 'pow(NaN, 1): NaN input'],
    ['pow NaN exponent', () => pow(2, Number.NaN), 'pow(2, NaN): NaN input'],
    ['pow 0^-1', () => pow(0, -1), 'pow(0, -1): negative power of zero'],
    ['pow negative base', () => pow(-2, 0.5), 'pow(-2, 0.5): negative base with non-integer exponent'],
    ['powInt n=17', () => powInt(2, 17), 'powInt(2, 17): n must be an integer in [-16, 16]'],
    ['powInt n=-17', () => powInt(2, -17), 'powInt(2, -17): n must be an integer in [-16, 16]'],
    ['powInt NaN', () => powInt(Number.NaN, 2), 'powInt(NaN, 2)'],
    ['powInt 0^-1', () => powInt(0, -1), 'powInt(0, -1): negative power of zero'],
    ['sin NaN', () => sin(Number.NaN), 'sin(NaN): argument must be finite'],
    ['cos Infinity', () => cos(Number.POSITIVE_INFINITY), 'cos(Infinity): argument must be finite'],
    ['cos -Infinity', () => cos(Number.NEGATIVE_INFINITY), 'cos(-Infinity): argument must be finite'],
    ['sin too large', () => sin(1e7), `sin(10000000): |x| exceeds ${TRIG_MAX_ARG}; reduce the argument first`],
    ['tanh NaN', () => tanh(Number.NaN), 'tanh(NaN)'],
    ['sigmoid NaN', () => sigmoid(Number.NaN), 'sigmoid(NaN)'],
    ['phase t', () => phase(1.5, 24), 'phase(1.5, 24): t must be a safe integer'],
    ['phase period', () => phase(1, 0), 'phase(1, 0): period must be a positive safe integer'],
  ])('%s', (_n, f, message) => {
    let err: unknown;
    try {
      f();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DomainError);
    expect((err as Error).name).toBe('DomainError');
    expect((err as Error).message.startsWith(message)).toBe(true);
  });
});

describe('dmath: boundaries and branches', () => {
  it('powInt accepts exactly +/-16 and handles zero bases', () => {
    expect(powInt(2, 16)).toBe(65536);
    expect(powInt(2, -16)).toBe(1 / 65536);
    expect(powInt(0, 3)).toBe(0);
    expect(powInt(0, 0)).toBe(1);
    expect(powInt(-2, -3)).toBe(-0.125);
  });

  it('tanh saturates for arguments far beyond the exp overflow point', () => {
    expect(tanh(400)).toBe(1);
    expect(tanh(-1e300)).toBe(-1);
    expect(tanh(22.5)).toBe(1);
  });

  it('expm1 beyond its reduced range (x > 700, x < -40) matches the reference', () => {
    for (const x of [700.5, 709.7]) {
      const e = expRef(x);
      expect(ulpError(expm1(x), { num: e.num - e.den, den: e.den }), `x=${x}`).toBeLessThanOrEqual(2);
    }
    expect(expm1(-41)).toBe(-1 + 1.5628821893349888e-18);
    expect(expm1(-1000)).toBe(-1);
  });

  it('pow(1, y) and pow(x, 0) are exactly 1', () => {
    expect(pow(1, 12345.678)).toBe(1);
    expect(pow(1, -1e300)).toBe(1);
    expect(pow(7, 0)).toBe(1);
  });
});

describe('math: exact behaviour at domain edges (mutants once mislabelled as equivalent)', () => {
  it('lowWord and highWord read the value they are given, not whatever was read last', () => {
    expect(highWord(1)).toBe(0x3ff00000);
    expect(lowWord(1 + 2 ** -52)).toBe(1);
    expect(highWord(-2)).toBe(0xc0000000);
    expect(lowWord(-2)).toBe(0);
  });

  it('scaleByPow2 accepts both ends of its |x| range', () => {
    expect(scaleByPow2(2 ** -20, 1)).toBe(2 ** -19);
    expect(scaleByPow2(2 ** 20, 1)).toBe(2 ** 21);
    expect(scaleByPow2(-(2 ** 20), -1)).toBe(-(2 ** 19));
  });

  it('exp underflows to 0 far below the threshold and keeps the smallest subnormal at it', () => {
    expect(exp(-2000)).toBe(0);
    expect(exp(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(exp(-7.45133219101941108420e2)).toBe(Number.MIN_VALUE);
  });

  it('pow(1, y) is 1 even for infinite y', () => {
    expect(pow(1, Number.POSITIVE_INFINITY)).toBe(1);
    expect(pow(1, Number.NEGATIVE_INFINITY)).toBe(1);
  });
});

describe('rng: independent vectors and golden sequences', () => {
  it('fnv1a64 encodes multi-byte UTF-8 (2, 3 and 4 byte sequences and their boundaries)', () => {
    expect(fnv1a64('é')).toBe(0xac21707b7181e01n);
    expect(fnv1a64('中文')).toBe(0x514dcc99d8cadec5n);
    expect(fnv1a64('😀')).toBe(0xfeff073875020288n);
    expect(fnv1a64('aé中😀')).toBe(0x50af5a534d8c59d6n);
    expect(fnv1a64('\u007f\u0080߿ࠀ￿')).toBe(0xf33aa4bb46b3f789n);
    // each side of the 3-byte / 4-byte boundary on its own (values from Node's Buffer UTF-8 encoder)
    expect(fnv1a64('￿')).toBe(0x6f6d641b96585ee4n);
    expect(fnv1a64('\u{10000}')).toBe(0x7da26c38bbcdded5n);
    expect(fnv1a64('\u{10FFFF}')).toBe(0x6eb1861c2c1fff5an);
    expect(fnv1a64('ࠀ')).toBe(0x4119b21b7b3f8777n);
  });

  it('nextFloat equals ((a >>> 5) * 2^26 + (b >>> 6)) / 2^53 from the BigInt oracle', () => {
    const fast = Pcg32.fromSeed(99n, 3n);
    const ref = new Pcg32BigInt(99n, 3n);
    for (let i = 0; i < 1000; i++) {
      const a = ref.next() >>> 5;
      const b = ref.next() >>> 6;
      expect(fast.nextFloat()).toBe((a * 67108864 + b) / 9007199254740992);
    }
  });

  it('carries correctly when the low state word overflows exactly to 2^32', () => {
    // After the first step the state equals inc; choose initState so that inc.lo + initState.lo === 2^32.
    const seq = 1234n;
    const inc = ((seq << 1n) | 1n) & ((1n << 64n) - 1n);
    const initState = (5n << 32n) | ((1n << 32n) - (inc & 0xffffffffn));
    const fast = Pcg32.fromSeed(initState, seq);
    const ref = new Pcg32BigInt(initState, seq);
    for (let i = 0; i < 50; i++) expect(fast.nextU32()).toBe(ref.next());
  });

  it('normal and poisson sequences are pinned (changing them breaks replay compatibility)', () => {
    const r = Pcg32.fromSeed(2026n, 12n);
    expect([r.normal(), r.normal(), r.normal(), r.normal(10, 2)]).toEqual([
      0.46409912840013007, -0.11745672367204155, -0.9277006505351332, 8.955366303440437,
    ]);
    const p = Pcg32.fromSeed(2026n, 13n);
    expect([p.poisson(0.7), p.poisson(4), p.poisson(45), p.poisson(200)]).toEqual([1, 2, 40, 191]);
  });

  it('chance(p) has frequency p', () => {
    const r = Pcg32.fromSeed(5n, 5n);
    for (const p of [0.3, 0.75]) {
      let hits = 0;
      const n = 100_000;
      for (let i = 0; i < n; i++) if (r.chance(p)) hits++;
      expect(Math.abs(hits / n - p)).toBeLessThan(0.006); // > 4 sigma
    }
    expect(r.chance(1.5)).toBe(true);
    expect(r.chance(-0.5)).toBe(false);
  });

  it('chance() consumes no draw when the outcome is certain (p <= 0 or p >= 1), exactly one otherwise', () => {
    // Stream consumption is part of the determinism contract: a shifted stream changes every later result.
    for (const p of [0, -0.5, -Infinity, 1, 1.5, Infinity]) {
      const a = Pcg32.fromSeed(31n, 7n);
      const b = Pcg32.fromSeed(31n, 7n);
      a.chance(p);
      expect(a.nextU32(), `p=${p}`).toBe(b.nextU32());
    }
    for (const p of [0.25, 0.999]) {
      const a = Pcg32.fromSeed(31n, 7n);
      const b = Pcg32.fromSeed(31n, 7n);
      a.chance(p);
      b.nextFloat(); // exactly one nextFloat (two u32 words)
      expect(a.nextU32(), `p=${p}`).toBe(b.nextU32());
    }
  });

  it('shuffle of n items consumes exactly n - 1 draws', () => {
    const a = Pcg32.fromSeed(8n, 8n);
    const b = Pcg32.fromSeed(8n, 8n);
    a.shuffle([1, 2, 3, 4, 5]);
    for (let i = 4; i > 0; i--) b.int(0, i);
    expect(a.nextU32()).toBe(b.nextU32());
  });

  it('error messages', () => {
    const r = Pcg32.fromSeed(1n, 1n);
    expect(() => r.pick([])).toThrow('pick(): empty array');
    expect(() => r.int(3, 1)).toThrow('int(3, 1): bounds must be safe integers with min <= max');
    expect(() => r.int(0, 2 ** 32)).toThrow('int(0, 4294967296): span exceeds 2^32');
    expect(() => r.poisson(-1)).toThrow('poisson(-1): lambda must be finite and >= 0');
    expect(() => Pcg32.fromState({ stateHi: 0, stateLo: 0, incHi: 0, incLo: 2 })).toThrow('invalid RNG state: increment must be odd');
    expect(() => Pcg32.fromState({ stateHi: -1, stateLo: 0, incHi: 0, incLo: 1 })).toThrow(/words must be integers in \[0, 2\^32\)/);
  });
});

describe('money: exact results and messages', () => {
  it('splitEven puts the extra cents first, for negative amounts too', () => {
    expect(splitEven(cents(-10), 3)).toEqual([-4, -3, -3]);
    expect(splitEven(cents(10), 4)).toEqual([3, 3, 2, 2]);
    expect(splitEven(cents(0), 2).every((x) => Object.is(x, 0))).toBe(true);
  });

  it('splitByWeights gives leftover cents to the largest remainders, ties to the lowest index', () => {
    expect(splitByWeights(cents(7), [3, 1])).toEqual([5, 2]); // 5.25 / 1.75 -> the 0.75 remainder wins
    expect(splitByWeights(cents(7), [1, 3])).toEqual([2, 5]);
    expect(splitByWeights(cents(2), [1, 1, 1])).toEqual([1, 1, 0]); // equal remainders: lowest index first
    expect(splitByWeights(cents(10), [1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(splitByWeights(cents(11), [1, 2, 3, 4])).toEqual([1, 2, 3, 5]); // 4.4 has the largest remainder
    expect(splitByWeights(cents(-7), [3, 1])).toEqual([-5, -2]);
    expect(splitByWeights(cents(100), [0, 1])).toEqual([0, 100]);
  });

  it('splitByWeights breaks every remainder tie by ascending index, for many sizes', () => {
    for (let n = 2; n <= 12; n++) {
      for (let extra = 0; extra < n; extra++) {
        const weights = new Array<number>(n).fill(1);
        const parts = splitByWeights(cents(n * 5 + extra), weights); // equal remainders: first `extra` indexes get +1
        expect(parts, `n=${n} extra=${extra}`).toEqual(weights.map((_, i) => 5 + (i < extra ? 1 : 0)));
      }
    }
    // mixed: remainders 0.5, 0.5, 0.25 -> the single leftover cent goes to the lower index among equal remainders
    expect(splitByWeights(cents(5), [2, 2, 1])).toEqual([2, 2, 1]);
    expect(splitByWeights(cents(1), [2, 2, 1])).toEqual([1, 0, 0]);
  });

  it.each<[string, () => unknown, string]>([
    ['cents', () => cents(0.5), '0.5 is not a safe integer number of cents'],
    ['roundHalfEven', () => roundHalfEven(Number.POSITIVE_INFINITY), 'roundHalfEven(Infinity)'],
    ['mulRate NaN', () => mulRate(cents(1), Number.NaN), 'mulRate: rate NaN is not finite'],
    ['mulRate Infinity', () => mulRate(cents(1), Number.POSITIVE_INFINITY), 'mulRate: rate Infinity is not finite'],
    ['mulRateBp', () => mulRateBp(cents(1), 0.5), 'mulRateBp: bp=0.5 must be a safe integer'],
    ['splitEven', () => splitEven(cents(1), 0), 'splitEven: n=0 must be a positive integer'],
    ['splitByWeights empty', () => splitByWeights(cents(1), []), 'splitByWeights: no weights'],
    ['splitByWeights negative', () => splitByWeights(cents(1), [2, -1]), 'splitByWeights: weight -1 must be a non-negative safe integer'],
    ['splitByWeights fractional', () => splitByWeights(cents(1), [0.5]), 'splitByWeights: weight 0.5 must be a non-negative safe integer'],
    ['splitByWeights total', () => splitByWeights(cents(1), [2 ** 52, 2 ** 52]), 'splitByWeights: weight total exceeds the safe-integer range'],
    ['splitByWeights zero', () => splitByWeights(cents(1), [0, 0]), 'splitByWeights: weights sum to zero'],
  ])('%s', (_n, f, message) => {
    let err: unknown;
    try {
      f();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MoneyError);
    expect((err as Error).name).toBe('MoneyError');
    expect((err as Error).message).toBe(message);
  });
});
