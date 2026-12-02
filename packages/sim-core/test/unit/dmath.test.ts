import { describe, expect, it } from 'vitest';
import { DomainError, TRIG_MAX_ARG, cos, exp, expm1, log, phase, pow, powInt, sigmoid, sin, tanh } from '../../src/math/dmath.js';
import { Pcg32 } from '../../src/math/rng.js';
import {
  expRat,
  expRef,
  exactOf,
  logRef,
  mulRat,
  relError,
  sigmoidRef,
  sinCosRef,
  tanhRef,
  ulpError,
  withinMixedBound,
  type Rat,
} from '../support/bigref.js';
import { bySize } from '../support/tier.js';

const N = bySize(1000, 10_000);

/** Deterministic sample generator: mix of uniform, log-uniform and hand-picked edge values. */
function samples(seed: bigint, gen: (rng: Pcg32) => number, edges: readonly number[]): number[] {
  const rng = Pcg32.fromSeed(seed, 0xd1abn);
  const out = [...edges];
  while (out.length < N) out.push(gen(rng));
  return out;
}

function logUniform(rng: Pcg32, minExp: number, maxExp: number): number {
  const e = minExp + rng.nextFloat() * (maxExp - minExp);
  const sign = rng.chance(0.5) ? -1 : 1;
  return sign * exp(e * 0.6931471805599453);
}

interface Worst {
  ulps: number;
  x: number;
}

function worstUlp(xs: readonly number[], f: (x: number) => number, ref: (x: number) => Rat): Worst {
  let worst: Worst = { ulps: 0, x: Number.NaN };
  for (const x of xs) {
    const u = ulpError(f(x), ref(x));
    if (u > worst.ulps) worst = { ulps: u, x };
  }
  return worst;
}

describe('dmath accuracy vs BigInt reference (ROADMAP P1)', () => {
  it(`exp <= 2 ULP on [-745, 709.78] (${N} samples incl. subnormal results)`, () => {
    const xs = samples(
      1n,
      (r) => (r.chance(0.3) ? logUniform(r, -40, 0) : -745 + r.nextFloat() * (709.78 + 745)),
      [1e-300, -1e-300, 1, -1, 0.5, 709.78, 709.782712893384, -708.39, -744.4, -745.1, 0.34657359027997264, -0.34657359027997264],
    );
    const w = worstUlp(xs, exp, expRef);
    expect(w.ulps, `worst at x=${w.x}`).toBeLessThanOrEqual(2);
  });

  it(`log <= 2 ULP over all positive finite doubles (${N} samples incl. subnormals and near 1)`, () => {
    const xs = samples(
      2n,
      (r) => {
        if (r.chance(0.25)) return 1 + (r.nextFloat() - 0.5) * 2 ** -(r.int(1, 50));
        return Math.abs(logUniform(r, -1074, 1023.99)) || 5e-324;
      },
      [5e-324, 1e-310, 2.2250738585072014e-308, 0.5, 0.7071067811865476, 1.4142135623730951, 2, 1.0000000000000002, 0.9999999999999999, 1.7976931348623157e308],
    );
    const w = worstUlp(xs, log, logRef);
    expect(w.ulps, `worst at x=${w.x}`).toBeLessThanOrEqual(2);
    expect(log(1)).toBe(0);
  });

  const trigSamples = samples(
    3n,
    (r) => {
      const u = r.nextFloat();
      if (u < 0.2) return logUniform(r, -40, 0);
      if (u < 0.35) return r.int(-6366, 6366) * 1.5707963267948966; // near multiples of pi/2
      return -1e4 + r.nextFloat() * 2e4;
    },
    [1e-300, 0.7853981633974483, 1.5707963267948966, 3.141592653589793, 4.71238898038469, 6.283185307179586, 9999.999, -9999.999, 355, 1e4],
  );

  it(`sin <= 2 ULP + 2^-60 on |x| <= 1e4 (${N} samples)`, () => {
    for (const x of trigSamples) {
      expect(withinMixedBound(sin(x), sinCosRef(x).sin, 2, -60), `x=${x}`).toBe(true);
    }
  });

  it(`cos <= 2 ULP + 2^-60 on |x| <= 1e4 (${N} samples)`, () => {
    for (const x of trigSamples) {
      expect(withinMixedBound(cos(x), sinCosRef(x).cos, 2, -60), `x=${x}`).toBe(true);
    }
  });

  const largeTrigSamples = samples(
    7n,
    (r) => {
      if (r.chance(0.3)) return r.int(-524288, 524288) * 1.5707963267948966; // near multiples of pi/2
      return (2 * r.nextFloat() - 1) * TRIG_MAX_ARG;
    },
    [TRIG_MAX_ARG, -TRIG_MAX_ARG, TRIG_MAX_ARG * 0.999999, 1e4 + 0.5, 1e5, 5e5, 823549.5],
  );

  it(`sin/cos <= 2 ULP + 2^-60 on 1e4 < |x| <= 2^19*pi/2 (${N} samples)`, () => {
    for (const x of largeTrigSamples) {
      const ref = sinCosRef(x);
      expect(withinMixedBound(sin(x), ref.sin, 2, -60), `sin x=${x}`).toBe(true);
      expect(withinMixedBound(cos(x), ref.cos, 2, -60), `cos x=${x}`).toBe(true);
    }
  });

  it(`tanh <= 2 ULP (${N} samples, |x| in [2^-40, 30] plus edges)`, () => {
    const xs = samples(4n, (r) => logUniform(r, -40, 4.9), [1, -1, 0.5, 0.99999, 1.00001, 21.9, 22.1, 3.7e-9, 3.8e-9]);
    const w = worstUlp(xs, tanh, tanhRef);
    expect(w.ulps, `worst at x=${w.x}`).toBeLessThanOrEqual(2);
  });

  it(`sigmoid <= 2 ULP (${N} samples on [-740, 740])`, () => {
    const xs = samples(
      5n,
      (r) => (r.chance(0.3) ? logUniform(r, -40, 1) : -740 + r.nextFloat() * 1480),
      [0, 1, -1, 1.0000001, -1.0000001, 37, -37, 740, -740],
    );
    const w = worstUlp(xs, sigmoid, sigmoidRef);
    expect(w.ulps, `worst at x=${w.x}`).toBeLessThanOrEqual(2);
  });

  it('pow relative error <= (3|z| + 4) * 2^-53 at |z| in {1, 10, 50} and random points', () => {
    const rng = Pcg32.fromSeed(6n, 6n);
    const cases: Array<[number, number]> = [
      [2.718281828459045, 1],
      [10, 1],
      [10, 21.71472409516259 / 5], // z ~ 10
      [1.5, 50 / 0.4054651081081644], // z ~ 50
      [0.25, -36], // z ~ 49.9
    ];
    for (let i = 0; i < 500; i++) cases.push([0.01 + rng.nextFloat() * 100, -10 + rng.nextFloat() * 20]);
    for (const [x, y] of cases) {
      const ref = expRat(mulRat(exactOf(y), logRef(x)));
      const z = Math.abs(y * log(x));
      expect(relError(pow(x, y), ref), `pow(${x}, ${y})`).toBeLessThanOrEqual((3 * z + 4) * 2 ** -53);
    }
  });
});

describe('dmath.phase: periodic inputs stay bounded', () => {
  it('phase(864000*k + r, P) is bit-identical to phase(r, P)', () => {
    for (const P of [24, 360, 8640]) {
      for (const r of [0, 1, 7, P - 1]) {
        for (const k of [1, 10, 100, -3]) {
          // 864000 ticks = 100 years, a multiple of 24, 360 and 8640
          expect(Object.is(phase(864000 * k + r, P), phase(r, P))).toBe(true);
          expect(Object.is(phase(P * k * 1000 + r, P), phase(r, P))).toBe(true);
        }
      }
    }
  });

  it('returns values in [0, 2*pi) and sin(phase(tick, 24)) works at year 100', () => {
    for (const t of [0, 1, 23, 24, 864000, 864023, -1, Number.MAX_SAFE_INTEGER]) {
      const p = phase(t, 24);
      expect(p >= 0 && p < 2 * Math.PI).toBe(true);
    }
    expect(() => sin(phase(864000, 24))).not.toThrow();
    expect(phase(6, 24)).toBe(Math.PI / 2);
    expect(phase(-6, 24)).toBe((3 * Math.PI) / 2);
  });

  it('rejects non-integer or non-positive arguments', () => {
    expect(() => phase(1.5, 24)).toThrow(DomainError);
    expect(() => phase(1, 0)).toThrow(DomainError);
    expect(() => phase(1, -24)).toThrow(DomainError);
    expect(() => phase(1, 2.5)).toThrow(DomainError);
  });
});

describe('accuracy tests are sensitive (negative controls)', () => {
  it('a 3-ULP perturbation of exp is rejected by the 2-ULP check', () => {
    const x = 1.2345;
    const perturbed = exp(x) * (1 + 3 * 2 ** -52);
    expect(ulpError(perturbed, expRef(x))).toBeGreaterThan(2);
  });

  it('a 3-ULP perturbation of sin away from zeros is rejected by the mixed bound', () => {
    const x = 0.9;
    const perturbed = sin(x) * (1 + 3 * 2 ** -52);
    expect(withinMixedBound(perturbed, sinCosRef(x).sin, 2, -60)).toBe(false);
  });
});

describe('dmath special values and domain errors (INV-FINITE)', () => {
  it('exp edges', () => {
    expect(exp(0)).toBe(1);
    expect(exp(-746)).toBe(0);
    expect(exp(-745.1) > 0).toBe(true);
    expect(() => exp(710)).toThrow(DomainError);
    expect(() => exp(Number.NaN)).toThrow(DomainError);
  });

  it('expm1 is accurate near zero and continuous at |x| = 1', () => {
    expect(expm1(0)).toBe(0);
    expect(Object.is(expm1(-0), -0)).toBe(true);
    expect(ulpError(expm1(1e-10), { num: expRef(1e-10).num - expRef(1e-10).den, den: expRef(1e-10).den })).toBeLessThanOrEqual(1);
    for (const x of [0.999999, 1, -0.999999, -1, 2, -3]) {
      const e = expRef(x);
      expect(ulpError(expm1(x), { num: e.num - e.den, den: e.den }), `x=${x}`).toBeLessThanOrEqual(2);
    }
    expect(() => expm1(Number.NaN)).toThrow(DomainError);
  });

  it('log rejects non-positive, NaN and infinite input', () => {
    for (const bad of [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => log(bad)).toThrow(DomainError);
  });

  it('trig rejects non-finite input and keeps sin(-0) = -0', () => {
    expect(Object.is(sin(-0), -0)).toBe(true);
    expect(cos(0)).toBe(1);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, TRIG_MAX_ARG * 1.0000001, -TRIG_MAX_ARG * 1.0000001, 1e7]) {
      expect(() => sin(bad)).toThrow(DomainError);
      expect(() => cos(bad)).toThrow(DomainError);
    }
  });

  it('tanh and sigmoid saturate and reject NaN', () => {
    expect(tanh(30)).toBe(1);
    expect(tanh(-30)).toBe(-1);
    expect(tanh(1e-12)).toBe(1e-12);
    expect(sigmoid(0)).toBe(0.5);
    expect(sigmoid(800)).toBe(1);
    expect(sigmoid(-800)).toBe(0);
    expect(() => tanh(Number.NaN)).toThrow(DomainError);
    expect(() => sigmoid(Number.NaN)).toThrow(DomainError);
  });

  it('pow special cases and domain errors', () => {
    expect(pow(5, 0)).toBe(1);
    expect(pow(0, 0)).toBe(1);
    expect(pow(1, 1e9)).toBe(1);
    expect(pow(0, 3)).toBe(0);
    expect(pow(1e-300, 0.5) > 0).toBe(true);
    expect(pow(-2, 3)).toBeCloseTo(-8, 12);
    expect(pow(-2, 2)).toBeCloseTo(4, 12);
    expect(() => pow(-2, 0.5)).toThrow(DomainError);
    expect(() => pow(0, -1)).toThrow(DomainError);
    expect(() => pow(Number.NaN, 1)).toThrow(DomainError);
    expect(() => pow(2, Number.NaN)).toThrow(DomainError);
  });

  it('powInt is exact for small integer powers and validates n', () => {
    expect(powInt(3, 4)).toBe(81);
    expect(powInt(0.5, 3)).toBe(0.125);
    expect(powInt(2, -2)).toBe(0.25);
    expect(powInt(-3, 3)).toBe(-27);
    expect(powInt(7, 0)).toBe(1);
    expect(powInt(1.1, 16)).toBeCloseTo(4.594972986357221, 14);
    expect(() => powInt(2, 17)).toThrow(DomainError);
    expect(() => powInt(2, 1.5)).toThrow(DomainError);
    expect(() => powInt(0, -1)).toThrow(DomainError);
    expect(() => powInt(Number.NaN, 2)).toThrow(DomainError);
  });
});
