// PCG32 (XSH-RR) with 64-bit state held as two uint32 halves, plus SplitMix64 sub-stream derivation.
// Reference: M. E. O'Neill, "PCG: A Family of Simple Fast Space-Efficient Statistically Good
// Algorithms for Random Number Generation" (2014); pcg32_random_r / pcg32_srandom_r.

import { exp, log } from './dmath.js';

const MULT_HI = 0x5851f42d;
const MULT_LO = 0x4c957f2d;
const TWO32 = 4294967296;
const TWO53 = 9007199254740992;
const MASK64 = (1n << 64n) - 1n;

export interface RngState {
  readonly stateHi: number;
  readonly stateLo: number;
  readonly incHi: number;
  readonly incLo: number;
}

/** Full 64-bit product of two uint32 values, returned as [hi, lo]. Exact: every partial stays below 2^53. */
function mul32(a: number, b: number): [number, number] {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
  const mid = a1 * b0 + a0 * b1; // < 2^33
  const lowSum = a0 * b0 + (mid % 65536) * 65536; // < 2^33
  const lo = lowSum % TWO32;
  const hi = (a1 * b1 + Math.floor(mid / 65536) + Math.floor(lowSum / TWO32)) % TWO32;
  return [hi, lo];
}

export class Pcg32 {
  private sHi: number;
  private sLo: number;
  private readonly iHi: number;
  private readonly iLo: number;

  private constructor(state: RngState) {
    this.sHi = state.stateHi >>> 0;
    this.sLo = state.stateLo >>> 0;
    this.iHi = state.incHi >>> 0;
    this.iLo = (state.incLo | 1) >>> 0;
  }

  /** Equivalent to pcg32_srandom_r(initState, initSeq). */
  static fromSeed(initState: bigint, initSeq: bigint): Pcg32 {
    const inc = ((BigInt.asUintN(64, initSeq) << 1n) | 1n) & MASK64;
    const rng = new Pcg32({ stateHi: 0, stateLo: 0, incHi: Number(inc >> 32n), incLo: Number(inc & 0xffffffffn) });
    rng.step();
    const s = BigInt.asUintN(64, initState);
    rng.add64(Number(s >> 32n), Number(s & 0xffffffffn));
    rng.step();
    return rng;
  }

  /** Rebuilds a generator from saved state. Every word must be an integer in [0, 2^32); inc must be odd. */
  static fromState(state: RngState): Pcg32 {
    const words = [state.stateHi, state.stateLo, state.incHi, state.incLo];
    if (!words.every((w) => Number.isInteger(w) && w >= 0 && w < TWO32)) {
      throw new RangeError(`invalid RNG state ${JSON.stringify(state)}: words must be integers in [0, 2^32)`);
    }
    if ((state.incLo & 1) !== 1) throw new RangeError('invalid RNG state: increment must be odd');
    return new Pcg32(state);
  }

  getState(): RngState {
    return { stateHi: this.sHi, stateLo: this.sLo, incHi: this.iHi, incLo: this.iLo };
  }

  private add64(hi: number, lo: number): void {
    const sumLo = this.sLo + lo;
    const carry = sumLo >= TWO32 ? 1 : 0;
    this.sLo = sumLo % TWO32;
    this.sHi = (this.sHi + hi + carry) % TWO32;
  }

  private step(): void {
    const [pHi, pLo] = mul32(this.sLo, MULT_LO);
    const cross = (Math.imul(this.sHi, MULT_LO) + Math.imul(this.sLo, MULT_HI)) >>> 0;
    this.sHi = (pHi + cross) % TWO32;
    this.sLo = pLo;
    this.add64(this.iHi, this.iLo);
  }

  /** Uniform uint32. */
  nextU32(): number {
    const hi = this.sHi;
    const lo = this.sLo;
    this.step();
    // xorshifted = ((old >> 18) ^ old) >> 27, truncated to 32 bits
    const xHi = hi ^ (hi >>> 18);
    const xLo = lo ^ ((lo >>> 18) | (hi << 14));
    const xorshifted = ((xLo >>> 27) | (xHi << 5)) >>> 0;
    const rot = hi >>> 27;
    return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
  }

  /** Uniform float in [0, 1) with 53 random bits. */
  nextFloat(): number {
    const a = this.nextU32() >>> 5; // 27 bits
    const b = this.nextU32() >>> 6; // 26 bits
    return (a * 67108864 + b) / TWO53;
  }

  /** Uniform integer in [min, max] (inclusive), unbiased via rejection sampling. Range must be < 2^32. */
  int(min: number, max: number): number {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max < min) {
      throw new RangeError(`int(${min}, ${max}): bounds must be safe integers with min <= max`);
    }
    const span = max - min + 1;
    if (span > TWO32) throw new RangeError(`int(${min}, ${max}): span exceeds 2^32`);
    if (span === TWO32) return min + this.nextU32();
    const limit = TWO32 - (TWO32 % span); // accept values below the largest multiple of span
    let v = this.nextU32();
    while (v >= limit) v = this.nextU32();
    return min + (v % span);
  }

  /** true with probability p (p clamped to [0, 1]). */
  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.nextFloat() < p;
  }

  /** Standard normal via the Marsaglia polar method (uses deterministic dmath.log). */
  normal(mean = 0, sd = 1): number {
    let u: number;
    let v: number;
    let s: number;
    do {
      u = 2 * this.nextFloat() - 1;
      v = 2 * this.nextFloat() - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    return mean + sd * u * Math.sqrt((-2 * log(s)) / s);
  }

  /** Poisson(lambda). Knuth's multiplication method on chunks of at most 30 (O(lambda) draws). */
  poisson(lambda: number): number {
    if (!(lambda >= 0) || !Number.isFinite(lambda)) throw new RangeError(`poisson(${lambda}): lambda must be finite and >= 0`);
    let remaining = lambda;
    let count = 0;
    while (remaining > 0) {
      const chunk = remaining > 30 ? 30 : remaining;
      remaining -= chunk;
      const threshold = exp(-chunk);
      let p = this.nextFloat();
      while (p > threshold) {
        count++;
        p *= this.nextFloat();
      }
    }
    return count;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError('pick(): empty array');
    return items[this.int(0, items.length - 1)] as T;
  }

  /** In-place Fisher-Yates shuffle. */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = items[i] as T;
      items[i] = items[j] as T;
      items[j] = tmp;
    }
    return items;
  }
}

// --- seeding -----------------------------------------------------------------------------------

/** SplitMix64 finaliser (Steele, Lea, Flood 2014). */
export function splitmix64(x: bigint): bigint {
  let z = (BigInt.asUintN(64, x) + 0x9e3779b97f4a7c15n) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return z ^ (z >> 31n);
}

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

/** FNV-1a 64-bit over the UTF-8 bytes of text. */
export function fnv1a64(text: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (const byte of utf8Bytes(text)) {
    h ^= BigInt(byte);
    h = (h * 0x100000001b3n) & MASK64;
  }
  return h;
}

/** Independent stream for one system: seed = splitmix64(master XOR fnv1a64(id)), seq = splitmix64(seed). */
export function deriveStream(masterSeed: bigint, streamId: string): Pcg32 {
  const seed = splitmix64(BigInt.asUintN(64, masterSeed) ^ fnv1a64(streamId));
  return Pcg32.fromSeed(seed, splitmix64(seed));
}
