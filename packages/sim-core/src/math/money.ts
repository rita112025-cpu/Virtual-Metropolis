// Money is always an integer number of cents held in a plain number, restricted to the safe-integer range.
// Every operation that could leave that range throws instead of silently losing precision (EX-12).

declare const centsBrand: unique symbol;
/** Integer cents in [-(2^53 - 1), 2^53 - 1]. */
export type Cents = number & { readonly [centsBrand]: true };

export class MoneyError extends RangeError {
  override readonly name = 'MoneyError';
}

export function isCents(x: number): x is Cents {
  return Number.isSafeInteger(x);
}

/** Validates and normalises -0 to +0 (state hashing distinguishes the two bit patterns). */
export function cents(x: number): Cents {
  if (!Number.isSafeInteger(x)) throw new MoneyError(`${x} is not a safe integer number of cents`);
  return (x === 0 ? 0 : x) as Cents;
}

/** Whole currency units (yuan) to cents. */
export function fromUnits(units: number): Cents {
  return cents(units * 100);
}

export function addCents(a: Cents, b: Cents): Cents {
  return cents(a + b);
}

export function subCents(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

/** Round half to even (banker's rounding) to an integer; never returns -0. Exact for |x| < 2^52. */
export function roundHalfEven(x: number): number {
  if (!Number.isFinite(x)) throw new MoneyError(`roundHalfEven(${x})`);
  const f = Math.floor(x);
  const diff = x - f;
  let r: number;
  if (diff > 0.5) r = f + 1;
  else if (diff < 0.5) r = f;
  else r = f % 2 === 0 ? f : f + 1;
  return r === 0 ? 0 : r;
}

/**
 * amount * rate for a float rate (non-fiscal uses: shares, scaling). The float product is rounded
 * first, so decimal ties are not always resolved half-to-even (150 * 0.07 = 10.500000000000002 rounds
 * to 11, not 10); use mulRateBp for taxes.
 */
export function mulRate(amount: Cents, rate: number): Cents {
  if (!Number.isFinite(rate)) throw new MoneyError(`mulRate: rate ${rate} is not finite`);
  return cents(roundHalfEven(amount * rate));
}

/** Integer basis points: 1 bp = 0.01 %, 10000 bp = 100 %. */
export const BP_PER_UNIT = 10000;

/**
 * amount * bp / 10000 with exact integer arithmetic and true half-to-even rounding.
 * Use for every fiscal rate (taxes, interest, fees). bp must be a safe integer (negative allowed).
 */
export function mulRateBp(amount: Cents, bp: number): Cents {
  if (!Number.isSafeInteger(bp)) throw new MoneyError(`mulRateBp: bp=${bp} must be a safe integer`);
  const prod = BigInt(amount) * BigInt(bp);
  const neg = prod < 0n;
  const abs = neg ? -prod : prod;
  const div = BigInt(BP_PER_UNIT);
  let q = abs / div;
  const twice = (abs % div) * 2n;
  if (twice > div || (twice === div && q % 2n === 1n)) q += 1n;
  const result = Number(neg ? -q : q);
  return cents(result);
}

/**
 * Split amount into n integer parts that sum exactly to amount. The remainder goes one cent at a time
 * to the first parts, so the result depends only on (amount, n).
 */
export function splitEven(amount: Cents, n: number): Cents[] {
  if (!Number.isSafeInteger(n) || n <= 0) throw new MoneyError(`splitEven: n=${n} must be a positive integer`);
  const sign = amount < 0 ? -1 : 1;
  const abs = amount * sign;
  const base = Math.floor(abs / n);
  const rem = abs - base * n;
  const out: Cents[] = [];
  for (let i = 0; i < n; i++) out.push(cents(sign * (base + (i < rem ? 1 : 0))));
  return out;
}

/** Split amount proportionally to non-negative integer weights; parts sum exactly to amount (largest remainder, ties by index). */
export function splitByWeights(amount: Cents, weights: readonly number[]): Cents[] {
  if (weights.length === 0) throw new MoneyError('splitByWeights: no weights');
  let total = 0;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new MoneyError(`splitByWeights: weight ${w} must be a non-negative safe integer`);
    total += w;
  }
  if (!Number.isSafeInteger(total)) throw new MoneyError('splitByWeights: weight total exceeds the safe-integer range');
  if (total === 0) throw new MoneyError('splitByWeights: weights sum to zero');
  const sign = amount < 0 ? -1 : 1;
  const abs = amount * sign;
  const parts: number[] = [];
  const rems: Array<{ i: number; r: number }> = [];
  let assigned = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] as number;
    // abs * w can exceed 2^53; use exact integer division via BigInt for the share and remainder.
    const prod = BigInt(abs) * BigInt(w);
    const q = Number(prod / BigInt(total));
    const r = Number(prod % BigInt(total));
    parts.push(q);
    rems.push({ i, r });
    assigned += q;
  }
  let left = abs - assigned;
  rems.sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of rems) {
    if (left === 0) break;
    parts[i] = (parts[i] as number) + 1;
    left--;
  }
  return parts.map((p) => cents(sign * p));
}
