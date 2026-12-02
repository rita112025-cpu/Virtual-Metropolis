// IEEE-754 bit access helpers. Byte order is always explicit (little-endian) so behaviour
// never depends on host defaults.

const LE = true;
const buf = new DataView(new ArrayBuffer(8));

/** High 32 bits (sign, exponent, top 20 mantissa bits) of a float64. */
export function highWord(x: number): number {
  buf.setFloat64(0, x, LE);
  return buf.getUint32(4, LE);
}

/** Low 32 bits of a float64 mantissa. */
export function lowWord(x: number): number {
  buf.setFloat64(0, x, LE);
  return buf.getUint32(0, LE);
}

export function fromWords(hi: number, lo: number): number {
  buf.setUint32(4, hi >>> 0, LE);
  buf.setUint32(0, lo >>> 0, LE);
  return buf.getFloat64(0, LE);
}

/** Exactly 2^k; k must be an integer in [-1022, 1023] (the normal range). */
export function pow2(k: number): number {
  if (!Number.isInteger(k) || k < -1022 || k > 1023) throw new RangeError(`pow2(${k}): k must be an integer in [-1022, 1023]`);
  return fromWords(((k + 1023) << 20) >>> 0, 0);
}

const SCALE_STEP = 1000;

/**
 * x * 2^k with a single rounding, for |x| in [2^-20, 2^20] (or x = 0) and integer k in [-2022, 2023].
 * When k is outside the normal range the scale is split as 2^(+-1000) * 2^(k -+ 1000); the first factor
 * keeps the intermediate normal, so only the final multiply can round (into the subnormal range).
 */
export function scaleByPow2(x: number, k: number): number {
  if (!Number.isInteger(k) || k < -2022 || k > 2023) throw new RangeError(`scaleByPow2: k=${k} out of range [-2022, 2023]`);
  const a = x < 0 ? -x : x;
  if (a !== 0 && (a < 9.5367431640625e-7 || a > 1048576)) {
    throw new RangeError(`scaleByPow2: |x|=${a} outside [2^-20, 2^20]`);
  }
  if (k > 1023) return x * pow2(SCALE_STEP) * pow2(k - SCALE_STEP);
  if (k < -1022) return x * pow2(-SCALE_STEP) * pow2(k + SCALE_STEP);
  return x * pow2(k);
}
