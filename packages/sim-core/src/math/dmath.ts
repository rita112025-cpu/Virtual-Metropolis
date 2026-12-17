// Deterministic transcendental functions.
// Only +, -, *, / and Math.sqrt-free arithmetic are used, so results are bit-identical
// across JS engines (IEEE-754 guarantees correctly rounded basic operations).
// Accuracy targets (ROADMAP P1): exp/log/tanh/sigmoid <= 2 ULP; sin/cos <= 2 ULP + 2^-60 on |x| <= 1e4.

import { highWord, lowWord, fromWords, pow2, scaleByPow2 } from './bits.js';

const LN2_HI = 6.93147180369123816490e-1; // upper 32 bits of ln2 (exact multiples for |k| < 2^20)
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700e0;
const EXP_OVERFLOW = 7.09782712893383973096e2;
const EXP_UNDERFLOW = -7.45133219101941108420e2;
const SQRT2 = 1.4142135623730951;
const TWO54 = 18014398509481984; // 2^54

// 1/n! for n = 2..20, as float64 constants.
const INV_FACT: readonly number[] = (() => {
  const out: number[] = [];
  let f = 1;
  for (let n = 1; n <= 20; n++) {
    f *= n;
    out[n] = 1 / f;
  }
  return out;
})();

function invFact(n: number): number {
  return INV_FACT[n] as number;
}

/** Round half away from zero to an integer (exact for |x| < 2^52). */
function roundToInt(x: number): number {
  return x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5);
}

/** e^r for |r| <= ln2/2 via Taylor series (degree 14), evaluated as 1 + r*q to keep the leading term exact. */
function expKernel(r: number): number {
  let q = invFact(14);
  for (let n = 13; n >= 1; n--) q = invFact(n) + r * q;
  return 1 + r * q;
}

export function exp(x: number): number {
  if (x !== x) throw new DomainError('exp(NaN)');
  if (x > EXP_OVERFLOW) throw new DomainError(`exp(${x}): result overflows float64`);
  if (x < EXP_UNDERFLOW) return 0;
  if (x === 0) return 1;
  const k = roundToInt(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  return scaleByPow2(expKernel(r), k);
}

/** e^r - 1 for |r| <= ln2/2 via Taylor series (degree 18); no cancellation in this range. */
function expm1Kernel(r: number): number {
  let q = invFact(18);
  for (let n = 17; n >= 2; n--) q = invFact(n) + r * q;
  return r + r * r * q;
}

/** e^x - 1, accurate near zero and free of cancellation for moderate |x|. */
export function expm1(x: number): number {
  if (x !== x) throw new DomainError('expm1(NaN)');
  if (x === 0) return x;
  const a = x < 0 ? -x : x;
  if (a <= 0.34657359027997264) return expm1Kernel(x);
  if (x > 700) return exp(x) - 1;
  if (x < -40) return exp(x) - 1; // result rounds to -1 + tiny
  // x = k ln2 + r  =>  e^x - 1 = (2^k - 1) + 2^k (e^r - 1); 2^k - 1 is exact for |k| <= 53 and 2^k * p is exact.
  const k = roundToInt(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  const twoK = pow2(k);
  return twoK - 1 + twoK * expm1Kernel(r);
}

export function log(x: number): number {
  if (x !== x || x <= 0 || x === Number.POSITIVE_INFINITY) throw new DomainError(`log(${x}): argument must be finite and > 0`);
  let v = x;
  let e = 0;
  if (v < 2.2250738585072014e-308) {
    v *= TWO54;
    e = -54;
  }
  const hi = highWord(v);
  e += ((hi >>> 20) & 0x7ff) - 1023;
  // mantissa in [1, 2)
  let m = fromWords((hi & 0x000fffff) | 0x3ff00000, lowWord(v));
  if (m > SQRT2) {
    m *= 0.5;
    e += 1;
  }
  // log m = 2 atanh(f), f = (m-1)/(m+1), |f| <= 0.1716
  const f = (m - 1) / (m + 1);
  const s = f * f;
  let q = 1 / 23;
  for (let n = 21; n >= 3; n -= 2) q = 1 / n + s * q;
  const logm = 2 * f + 2 * f * s * q;
  if (e === 0) return logm;
  return e * LN2_HI + (e * LN2_LO + logm);
}

/** Thrown for inputs outside a function's real domain; simulation state must never hold NaN (INV-FINITE). */
export class DomainError extends RangeError {
  override readonly name = 'DomainError';
}

/**
 * x^y = exp(y * ln x). Error grows with z = y * ln x: relative error <= (3|z| + 4) * 2^-53.
 * Prefer powInt for small integer exponents (BPR (v/c)^4, wind^3, ...).
 */
export function pow(x: number, y: number): number {
  if (x !== x || y !== y) throw new DomainError(`pow(${x}, ${y}): NaN input`);
  if (y === 0) return 1;
  if (x === 0) {
    if (y < 0) throw new DomainError(`pow(0, ${y}): negative power of zero`);
    return 0;
  }
  if (x < 0) {
    if (Math.floor(y) !== y) throw new DomainError(`pow(${x}, ${y}): negative base with non-integer exponent`);
    const mag = exp(y * log(-x));
    return Math.floor(y / 2) * 2 === y ? mag : -mag;
  }
  if (x === 1) return 1;
  return exp(y * log(x));
}

/** x^n for integer |n| <= 16 by repeated squaring (at most ~2 roundings per bit of n). */
export function powInt(x: number, n: number): number {
  if (!Number.isInteger(n) || n < -16 || n > 16) throw new DomainError(`powInt(${x}, ${n}): n must be an integer in [-16, 16]`);
  if (x !== x) throw new DomainError(`powInt(NaN, ${n})`);
  if (n === 0) return 1;
  if (x === 0 && n < 0) throw new DomainError(`powInt(0, ${n}): negative power of zero`);
  let e = n < 0 ? -n : n;
  let base = x;
  let result = 1;
  while (e > 0) {
    if (e & 1) result *= base;
    base *= base;
    e >>>= 1;
  }
  return n < 0 ? 1 / result : result;
}

// --- trigonometry -----------------------------------------------------------------------------

const INV_PIO2 = 6.36619772367581382433e-1;
const PIO2_1 = 1.57079632673412561417e0; // first 33 bits of pi/2
const PIO2_2 = 6.07710050630396597660e-11;
const PIO2_3 = 2.02226624871116645580e-21;
const PIO2_3T = 8.47842766036889956997e-32;

interface Reduced {
  readonly n: number;
  readonly y: number;
  readonly yLo: number;
}

/** x = n*pi/2 + (y + yLo), |y| <= ~pi/4. Accurate for |x| up to ~2^20 * pi/2. */
function reducePio2(x: number): Reduced {
  // fdlibm three-round Cody-Waite reduction (good to ~151 bits of pi/2). pi/2 is split as
  // PIO2_1 + PIO2_2 + PIO2_3 + PIO2_3T; round 2 subtracts PIO2_2 exactly, round 3 subtracts PIO2_3 and
  // carries the PIO2_3T tail. (fdlibm also forms a round-2 tail with pio2_2t, but only for its early exit;
  // since this always runs round 3, that tail would be overwritten unused and is omitted.)
  // fn * PIO2_k is exact because each PIO2_k has 33 significant bits and |fn| < 2^20.
  const fn = roundToInt(x * INV_PIO2);
  let t = x - fn * PIO2_1;
  let w = fn * PIO2_2;
  let r = t - w;
  t = r;
  w = fn * PIO2_3;
  r = t - w;
  w = fn * PIO2_3T - (t - r - w);
  const y = r - w;
  const yLo = r - y - w;
  return { n: fn, y, yLo };
}

/** sin(y + yLo) for |y| <= pi/4. */
function sinKernel(y: number, yLo: number): number {
  const z = y * y;
  // series sin y = y - y^3/3! + ... - y^19/19!
  let p = -invFact(19);
  let sign = 1;
  for (let n = 17; n >= 3; n -= 2) {
    p = sign * invFact(n) + z * p;
    sign = -sign;
  }
  // p now = -1/3! + z/5! - ...  (sign alternation ends at n=3 with negative)
  return y + (y * z * p + yLo * (1 - 0.5 * z));
}

/** cos(y + yLo) for |y| <= pi/4. */
function cosKernel(y: number, yLo: number): number {
  const z = y * y;
  // q = 1/4! - z/6! + z^2/8! - ... (+/-) z^8/20!
  let q = invFact(20);
  let sign = -1;
  for (let n = 18; n >= 4; n -= 2) {
    q = sign * invFact(n) + z * q;
    sign = -sign;
  }
  const hz = 0.5 * z;
  const w = 1 - hz;
  return w + (1 - w - hz + (z * z * q - y * yLo));
}

function quadrant(n: number): number {
  return ((n % 4) + 4) % 4;
}

/**
 * Largest accepted trig argument: 2^19 * pi/2 (~823,550). The reduction is exact up to |fn| < 2^20,
 * so this keeps a factor-of-two margin. Larger arguments throw instead of silently losing accuracy.
 */
export const TRIG_MAX_ARG = 524288 * 1.5707963267948966;

const TWO_PI = 6.283185307179586;

/**
 * Angle in [0, 2*pi) for position t within an integer period, e.g. sin(phase(tick, 24)).
 * The modulo is taken in integers first, so the result for t = k*period + r is bit-identical to r's
 * and periodic inputs never grow past TRIG_MAX_ARG, however long the simulation runs.
 */
export function phase(t: number, period: number): number {
  if (!Number.isSafeInteger(t)) throw new DomainError(`phase(${t}, ${period}): t must be a safe integer`);
  if (!Number.isSafeInteger(period) || period <= 0) throw new DomainError(`phase(${t}, ${period}): period must be a positive safe integer`);
  const r = ((t % period) + period) % period;
  return (r / period) * TWO_PI;
}

function assertTrigDomain(name: string, x: number): void {
  if (x !== x || x === Number.POSITIVE_INFINITY || x === Number.NEGATIVE_INFINITY) {
    throw new DomainError(`${name}(${x}): argument must be finite`);
  }
  if (x > TRIG_MAX_ARG || x < -TRIG_MAX_ARG) {
    throw new DomainError(`${name}(${x}): |x| exceeds ${TRIG_MAX_ARG}; reduce the argument first (e.g. phase modulo period)`);
  }
}

export function sin(x: number): number {
  assertTrigDomain('sin', x);
  if (x === 0) return x;
  const { n, y, yLo } = reducePio2(x);
  switch (quadrant(n)) {
    case 0:
      return sinKernel(y, yLo);
    case 1:
      return cosKernel(y, yLo);
    case 2:
      return -sinKernel(y, yLo);
    default:
      return -cosKernel(y, yLo);
  }
}

export function cos(x: number): number {
  assertTrigDomain('cos', x);
  const { n, y, yLo } = reducePio2(x);
  switch (quadrant(n)) {
    case 0:
      return cosKernel(y, yLo);
    case 1:
      return -sinKernel(y, yLo);
    case 2:
      return -cosKernel(y, yLo);
    default:
      return sinKernel(y, yLo);
  }
}

// --- error-free transformations (basic operations only, so still deterministic) ----------------

const SPLIT = 134217729; // 2^27 + 1 (Veltkamp)

/** Exact product a*b = hi + lo (Dekker). Valid for |a|, |b| well below 2^996. */
function twoProd(a: number, b: number): [number, number] {
  const p = a * b;
  let c = SPLIT * a;
  const aHi = c - (c - a);
  const aLo = a - aHi;
  c = SPLIT * b;
  const bHi = c - (c - b);
  const bLo = b - bHi;
  return [p, aHi * bHi - p + aHi * bLo + aLo * bHi + aLo * bLo];
}

/** n / (dHi + dLo) with the rounding error of the first quotient corrected (|dLo| << |dHi|). */
function divCorrected(n: number, dHi: number, dLo: number): number {
  const q = n / dHi;
  const [pHi, pLo] = twoProd(q, dHi);
  const r = n - pHi - pLo - q * dLo;
  return q + r / dHi;
}

/** n / (big + small) where |big| >= |small|; the sum is formed exactly with Fast2Sum. */
function divBySum(n: number, big: number, small: number): number {
  const s = big + small;
  const err = small - (s - big);
  return divCorrected(n, s, err);
}

// --- hyperbolic / logistic -----------------------------------------------------------------

export function tanh(x: number): number {
  if (x !== x) throw new DomainError('tanh(NaN)');
  const a = x < 0 ? -x : x;
  let z: number;
  if (a > 22) {
    z = 1;
  } else if (a < 3.725290298461914e-9) {
    return x; // tanh x = x - x^3/3, x^3 term below half an ULP
  } else if (a >= 1) {
    z = 1 - divBySum(2, 2, expm1(2 * a));
  } else {
    const t = expm1(-2 * a); // t in (-0.865, 0)
    z = divBySum(-t, 2, t);
  }
  return x < 0 ? -z : z;
}

/** Logistic function 1 / (1 + e^-x). */
export function sigmoid(x: number): number {
  if (x !== x) throw new DomainError('sigmoid(NaN)');
  if (x >= -1 && x <= 1) return 0.5 + 0.5 * tanh(0.5 * x);
  if (x > 0) return divBySum(1, 1, exp(-x));
  const e = exp(x);
  return divBySum(e, 1, e);
}
