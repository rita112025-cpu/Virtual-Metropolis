// High-precision reference implementations (320-bit fixed point / exact rationals, BigInt only).
// Used as the accuracy oracle for dmath. Self-verified against published constants in bigref.test.ts.

export const P = 320n;
const ONE = 1n << P;

/** Exact rational num/den with den > 0. */
export interface Rat {
  readonly num: bigint;
  readonly den: bigint;
}

const view = new DataView(new ArrayBuffer(8));

/** Exact rational value of a finite double. */
export function exactOf(d: number): Rat {
  if (!Number.isFinite(d)) throw new RangeError(`exactOf(${d})`);
  view.setFloat64(0, d, true);
  const bits = view.getBigUint64(0, true);
  const sign = bits >> 63n ? -1n : 1n;
  const expBits = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  const mant = expBits === 0 ? frac : frac | (1n << 52n);
  const e = (expBits === 0 ? 1 : expBits) - 1075; // value = mant * 2^e
  return e >= 0 ? { num: sign * (mant << BigInt(e)), den: 1n } : { num: sign * mant, den: 1n << BigInt(-e) };
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function bitLength(x: bigint): number {
  return x === 0n ? 0 : abs(x).toString(2).length;
}

/** Fixed-point (scale 2^P) value of a rational, truncated toward zero. */
function toFixed(r: Rat): bigint {
  return (r.num << P) / r.den;
}

function fixedToRat(f: bigint): Rat {
  return { num: f, den: ONE };
}

function mulFix(a: bigint, b: bigint): bigint {
  return (a * b) >> P;
}

/** atanh(t) for |t| < 1 (fixed point). */
function atanhFix(t: bigint): bigint {
  const t2 = mulFix(t, t);
  let term = t;
  let sum = 0n;
  for (let n = 1n; term !== 0n; n += 2n) {
    sum += term / n;
    term = mulFix(term, t2);
  }
  return sum;
}

/** atan(1/q) for integer q > 1 (fixed point). */
function atanInvFix(q: bigint): bigint {
  const q2 = q * q;
  let term = ONE / q;
  let sum = 0n;
  let sign = 1n;
  for (let n = 1n; term !== 0n; n += 2n) {
    sum += (sign * term) / n;
    term /= q2;
    sign = -sign;
  }
  return sum;
}

export const LN2_FIX = 2n * atanhFix(ONE / 3n);
export const PI_FIX = 16n * atanInvFix(5n) - 4n * atanInvFix(239n);

/** e^r for small |r| (fixed point). */
function expTaylorFix(r: bigint): bigint {
  let term = ONE;
  let sum = ONE;
  for (let n = 1n; term !== 0n; n++) {
    term = mulFix(term, r) / n;
    sum += term;
  }
  return sum;
}

function sinCosTaylorFix(r: bigint): { s: bigint; c: bigint } {
  const r2 = mulFix(r, r);
  let s = 0n;
  let c = 0n;
  let termS = r; // r^(2k+1)/(2k+1)!
  let termC = ONE; // r^(2k)/(2k)!
  let sign = 1n;
  for (let k = 0n; termS !== 0n || termC !== 0n; k++) {
    s += sign * termS;
    c += sign * termC;
    termC = mulFix(termC, r2) / ((2n * k + 1n) * (2n * k + 2n));
    termS = mulFix(termS, r2) / ((2n * k + 2n) * (2n * k + 3n));
    sign = -sign;
  }
  return { s, c };
}

/** e^x for an exact rational x with |x| < ~1100. */
export function expRat(x: Rat): Rat {
  const X = toFixed(x);
  const k = (X * 2n + LN2_FIX) / (2n * LN2_FIX) - (X < 0n ? 1n : 0n); // ~ round(x / ln2)
  const r = X - k * LN2_FIX;
  const m = expTaylorFix(r);
  const shift = P - k;
  return shift >= 0n ? { num: m, den: 1n << shift } : { num: m << -shift, den: 1n };
}

export function expRef(x: number): Rat {
  return expRat(exactOf(x));
}

/** ln x for a finite double x > 0 (result as fixed-point rational). */
export function logRef(x: number): Rat {
  const { num, den } = exactOf(x);
  if (num <= 0n) throw new RangeError(`logRef(${x})`);
  // x = num / den = mant * 2^E with mant in [1, 2)
  const E = bitLength(num) - bitLength(den);
  // mant = x / 2^E as fixed point
  const mant = E >= 0 ? (num << P) / (den << BigInt(E)) : ((num << BigInt(-E)) << P) / den;
  const f = ((mant - ONE) << P) / (mant + ONE);
  const logFix = 2n * atanhFix(f) + BigInt(E) * LN2_FIX;
  return fixedToRat(logFix);
}

/** sin and cos of a finite double. */
export function sinCosRef(x: number): { sin: Rat; cos: Rat } {
  const X = toFixed(exactOf(x));
  const pio2 = PI_FIX / 2n;
  let n = (2n * X + pio2) / (2n * pio2);
  if (2n * X + pio2 < 0n && (2n * X + pio2) % (2n * pio2) !== 0n) n -= 1n; // floor for negatives
  const r = X - n * pio2;
  const { s, c } = sinCosTaylorFix(r);
  const q = Number(((n % 4n) + 4n) % 4n);
  const sinFix = q === 0 ? s : q === 1 ? c : q === 2 ? -s : -c;
  const cosFix = q === 0 ? c : q === 1 ? -s : q === 2 ? -c : s;
  return { sin: fixedToRat(sinFix), cos: fixedToRat(cosFix) };
}

export function tanhRef(x: number): Rat {
  const e = expRat(mulRat(exactOf(x), { num: 2n, den: 1n }));
  return { num: e.num - e.den, den: e.num + e.den };
}

export function sigmoidRef(x: number): Rat {
  const e = expRat(mulRat(exactOf(x), { num: -1n, den: 1n }));
  return { num: e.den, den: e.den + e.num };
}

export function mulRat(a: Rat, b: Rat): Rat {
  return { num: a.num * b.num, den: a.den * b.den };
}

/** Truncated decimal digits of |r| scaled by 10^digits, e.g. digitsOf(pi, 5) = 314159n. */
export function scaledDecimal(r: Rat, digits: number): bigint {
  return (abs(r.num) * 10n ** BigInt(digits)) / r.den;
}

/** floor(log2 |r|) for r != 0. */
function floorLog2(r: Rat): number {
  const n = abs(r.num);
  let q = bitLength(n) - bitLength(r.den);
  const lhs = q >= 0 ? n : n << BigInt(-q);
  const rhs = q >= 0 ? r.den << BigInt(q) : r.den;
  if (lhs < rhs) q -= 1;
  return q;
}

/** Exponent of ulp(ref) for float64 (clamped to the subnormal spacing 2^-1074). */
export function ulpExponent(ref: Rat): number {
  if (ref.num === 0n) return -1074;
  const e = floorLog2(ref) - 52;
  return e < -1074 ? -1074 : e;
}

/** |d - ref| as an exact rational. */
export function absDiff(d: number, ref: Rat): Rat {
  const x = exactOf(d);
  return { num: abs(x.num * ref.den - ref.num * x.den), den: x.den * ref.den };
}

/** |d - ref| measured in units of ulp(ref), as an approximate double. */
export function ulpError(d: number, ref: Rat): number {
  const diff = absDiff(d, ref);
  if (diff.num === 0n) return 0;
  const ue = ulpExponent(ref);
  // diff / 2^ue, with 2^20 extra precision
  const scaledNum = ue >= 0 ? diff.num << 20n : diff.num << BigInt(20 - ue);
  const scaledDen = ue >= 0 ? diff.den << BigInt(ue) : diff.den;
  return Number(scaledNum / scaledDen) / 2 ** 20;
}

/** True when |d - ref| <= ulps * ulp(ref) + 2^absExp (exact rational comparison). */
export function withinMixedBound(d: number, ref: Rat, ulps: number, absExp: number): boolean {
  const diff = absDiff(d, ref);
  const ue = ulpExponent(ref);
  // bound = ulps * 2^ue + 2^absExp; compare diff.num * 2^-minE ... using common power of two
  const minE = Math.min(ue, absExp);
  const bound = BigInt(ulps) * (1n << BigInt(ue - minE)) + (1n << BigInt(absExp - minE)); // in units of 2^minE
  // diff <= bound * 2^minE  <=>  diff.num * 2^-minE <= bound * diff.den
  const lhs = minE <= 0 ? diff.num << BigInt(-minE) : diff.num;
  const rhs = minE <= 0 ? bound * diff.den : (bound * diff.den) << BigInt(minE);
  return lhs <= rhs;
}

/** Relative error |d - ref| / |ref| as an approximate double. */
export function relError(d: number, ref: Rat): number {
  const diff = absDiff(d, ref);
  if (diff.num === 0n) return 0;
  const num = diff.num * abs(ref.den);
  const den = diff.den * abs(ref.num);
  return Number((num << 200n) / den) / 2 ** 200;
}
