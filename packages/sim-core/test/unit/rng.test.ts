import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Pcg32, deriveStream, fnv1a64, splitmix64 } from '../../src/math/rng.js';
import { Pcg32BigInt } from '../support/pcg-bigint.js';
import { TIER, bySize } from '../support/tier.js';

describe('FR-tech RNG: PCG32 correctness', () => {
  it('matches the published pcg32-demo output for seed 42, sequence 54', () => {
    const rng = Pcg32.fromSeed(42n, 54n);
    const got = Array.from({ length: 6 }, () => rng.nextU32());
    expect(got).toEqual([0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e]);
  });

  it('matches an independent BigInt implementation for the first 1,000 values', () => {
    const fast = Pcg32.fromSeed(42n, 54n);
    const ref = new Pcg32BigInt(42n, 54n);
    for (let i = 0; i < 1000; i++) expect(fast.nextU32()).toBe(ref.next());
  });

  it('matches the BigInt oracle for arbitrary 64-bit seeds (property)', () => {
    const u64 = fc.bigInt({ min: 0n, max: (1n << 64n) - 1n });
    fc.assert(
      fc.property(u64, u64, (seed, seq) => {
        const fast = Pcg32.fromSeed(seed, seq);
        const ref = new Pcg32BigInt(seed, seq);
        for (let i = 0; i < 64; i++) if (fast.nextU32() !== ref.next()) return false;
        return true;
      }),
      { seed: 20261128, numRuns: 300 },
    );
  });

  it('round-trips through getState/fromState without changing the sequence', () => {
    const a = Pcg32.fromSeed(7n, 11n);
    for (let i = 0; i < 17; i++) a.nextU32();
    const b = Pcg32.fromState(a.getState());
    for (let i = 0; i < 100; i++) expect(b.nextU32()).toBe(a.nextU32());
  });
});

describe('FR-tech RNG: distributions', () => {
  it('nextFloat stays in [0, 1)', () => {
    // One assertion on the extremes of 100,000 draws is exactly as strict as 100,000 assertions, and ~50x cheaper
    // (a per-draw expect() made this a 1 s test, too slow to be safe under mutation instrumentation).
    const rng = Pcg32.fromSeed(1n, 2n);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 100_000; i++) {
      const v = rng.nextFloat();
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThan(1);
    expect(max).toBeGreaterThan(0.999); // the draws actually cover the range (not a constant)
    expect(min).toBeLessThan(0.001);
  });

  // Acceptance (ROADMAP P1): 100 bins, 1e6 samples, >= 4 of 5 seeds at p = 0.01 -> gate tier.
  // Commit tier (also used by Stryker, where coverage instrumentation makes 5e6 draws exceed the test
  // timeout) runs the same statistic on 1e5 samples per seed as a smoke test. It is NOT the acceptance check.
  const chiN = bySize(100_000, 1_000_000);
  it(`passes a chi-square uniformity test (100 bins, ${chiN} samples, tier=${TIER}) for at least 4 of 5 seeds`, () => {
    // Critical value for df = 99 at p = 0.01 is 134.64 (independent of n).
    let passes = 0;
    for (let s = 1; s <= 5; s++) {
      const rng = deriveStream(BigInt(s), 'chi-square');
      const bins = new Array<number>(100).fill(0);
      const n = chiN;
      for (let i = 0; i < n; i++) {
        const b = Math.floor(rng.nextFloat() * 100);
        bins[b] = (bins[b] as number) + 1;
      }
      const expected = n / 100;
      const chi = bins.reduce((acc, o) => acc + ((o - expected) * (o - expected)) / expected, 0);
      if (chi < 134.64) passes++;
    }
    expect(passes).toBeGreaterThanOrEqual(4);
  });

  it('int(a, b) is unbiased on a span that does not divide 2^32', () => {
    const rng = Pcg32.fromSeed(3n, 5n);
    const counts = [0, 0, 0];
    const n = 300_000;
    for (let i = 0; i < n; i++) {
      const v = rng.int(0, 2);
      counts[v] = (counts[v] as number) + 1;
    }
    for (const c of counts) expect(Math.abs(c / n - 1 / 3)).toBeLessThan(0.005);
  });

  it('int(a, b) honours bounds and rejects invalid ranges', () => {
    const rng = Pcg32.fromSeed(9n, 9n);
    fc.assert(
      fc.property(fc.integer({ min: -1e9, max: 1e9 }), fc.integer({ min: 0, max: 1e6 }), (lo, span) => {
        const v = rng.int(lo, lo + span);
        return Number.isInteger(v) && v >= lo && v <= lo + span;
      }),
      { seed: 1, numRuns: 2000 },
    );
    expect(rng.int(5, 5)).toBe(5);
    expect(() => rng.int(2, 1)).toThrow(RangeError);
    expect(() => rng.int(0.5, 2)).toThrow(RangeError);
    expect(() => rng.int(0, 2 ** 32)).toThrow(RangeError);
    const full = rng.int(0, 2 ** 32 - 1);
    expect(full >= 0 && full < 2 ** 32).toBe(true);
  });

  it('normal() has mean ~0 and variance ~1', () => {
    const rng = Pcg32.fromSeed(11n, 13n);
    const n = 200_000;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const v = rng.normal();
      sum += v;
      sq += v * v;
    }
    const mean = sum / n;
    expect(Math.abs(mean)).toBeLessThan(0.01);
    expect(Math.abs(sq / n - mean * mean - 1)).toBeLessThan(0.015);
    expect(rng.normal(10, 0) === 10).toBe(true);
  });

  // lambda = 200 costs ~200 draws per sample: 20,000 samples was a ~1.9 s CPU-bound test, too slow under mutation
  // instrumentation. ONLY that case is scaled down in the commit tier (2,000 samples), as a smoke test; the gate tier
  // keeps 20,000 samples and the 5% variance bound.
  for (const lambda of [0.1, 5, 200]) {
    const smoke = lambda > 100 && TIER !== 'gate';
    const n = lambda > 100 ? bySize(2_000, 20_000) : 100_000;
    it(`poisson(${lambda}) has mean ~lambda and variance ~lambda (n=${n}${smoke ? ', smoke - not acceptance' : ''})`, () => {
      const rng = Pcg32.fromSeed(17n, BigInt(Math.round(lambda * 10)));
      let sum = 0;
      let sq = 0;
      for (let i = 0; i < n; i++) {
        const v = rng.poisson(lambda);
        sum += v;
        sq += v * v;
      }
      const mean = sum / n;
      const variance = sq / n - mean * mean;
      // sd(sample mean) = sqrt(lambda / n);  relative sd(sample variance) = sqrt((1 / lambda + 2) / n) for Poisson.
      // Acceptance bound on the variance is 5% or 5 sigma, whichever is stricter; the smoke run cannot resolve 5%.
      const fiveSigma = 5 * Math.sqrt((1 / lambda + 2) / n);
      expect(Math.abs(mean - lambda)).toBeLessThan(5 * Math.sqrt(lambda / n));
      expect(Math.abs(variance - lambda) / lambda).toBeLessThan(smoke ? fiveSigma : Math.min(0.05, fiveSigma));
    });
  }

  it('poisson rejects invalid lambda and returns 0 for lambda = 0', () => {
    const rng = Pcg32.fromSeed(1n, 1n);
    expect(rng.poisson(0)).toBe(0);
    expect(() => rng.poisson(-1)).toThrow(RangeError);
    expect(() => rng.poisson(Number.NaN)).toThrow(RangeError);
    expect(() => rng.poisson(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('chance, pick and shuffle behave at their edges', () => {
    const rng = Pcg32.fromSeed(21n, 22n);
    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(1)).toBe(true);
    expect(rng.pick(['only'])).toBe('only');
    expect(() => rng.pick([])).toThrow(RangeError);
    const arr = Array.from({ length: 50 }, (_, i) => i);
    const shuffled = rng.shuffle([...arr]);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(arr);
    expect(shuffled).not.toEqual(arr);
  });
});

describe('FR-tech RNG: sub-streams', () => {
  it('splitmix64 matches the reference sequence from seed 0', () => {
    // SplitMix64 outputs for state 0, 0x9e37..., 2*0x9e37... (reference: Vigna's splitmix64.c)
    const gamma = 0x9e3779b97f4a7c15n;
    const mask = (1n << 64n) - 1n;
    expect(splitmix64(0n)).toBe(0xe220a8397b1dcdafn);
    expect(splitmix64(gamma & mask)).toBe(0x6e789e6aa1b965f4n);
    expect(splitmix64((2n * gamma) & mask)).toBe(0x06c45d188009454fn);
  });

  it('fnv1a64 matches known vectors', () => {
    expect(fnv1a64('')).toBe(0xcbf29ce484222325n);
    expect(fnv1a64('a')).toBe(0xaf63dc4c8601ec8cn);
    expect(fnv1a64('foobar')).toBe(0x85944171f73967e8n);
  });

  // Acceptance (ROADMAP P1, CHANGELOG A-002): n = 1e7, |r| < 0.002 (~6.3 sigma), gate tier only.
  // Commit tier is a SMOKE test, NOT the acceptance check: n = 1e5, |r| < 0.016. For independent streams
  // sd(r) = 1/sqrt(n) = 0.00316, so 0.016 is ~5 sigma. It must stay far below the Stryker dry-run timeout:
  // at n = 1e6 this test ran ~2 s normally but exceeded 60 s under mutation instrumentation (reviewer round 10).
  const corrN = bySize(100_000, 10_000_000);
  const corrBound = TIER === 'gate' ? 0.002 : 0.016;

  it(`streams for different systems are uncorrelated (n=${corrN}, |r| < ${corrBound}, tier=${TIER}${TIER === 'gate' ? ', acceptance' : ', smoke - not acceptance'})`, () => {
    const ids = ['terrain', 'population', 'economy', 'traffic'];
    const n = corrN;
    const rngs = ids.map((id) => deriveStream(123456789n, id));
    const k = ids.length;
    const sum = new Float64Array(k);
    const sumSq = new Float64Array(k);
    const cross = new Float64Array(k * k);
    const v = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < k; a++) {
        const x = (rngs[a] as ReturnType<typeof deriveStream>).nextFloat() - 0.5;
        v[a] = x;
        sum[a] = (sum[a] as number) + x;
        sumSq[a] = (sumSq[a] as number) + x * x;
      }
      for (let a = 0; a < k; a++) {
        for (let b = a + 1; b < k; b++) cross[a * k + b] = (cross[a * k + b] as number) + (v[a] as number) * (v[b] as number);
      }
    }
    for (let a = 0; a < k; a++) {
      for (let b = a + 1; b < k; b++) {
        const ma = (sum[a] as number) / n;
        const mb = (sum[b] as number) / n;
        const cov = (cross[a * k + b] as number) / n - ma * mb;
        const r = cov / Math.sqrt(((sumSq[a] as number) / n - ma * ma) * ((sumSq[b] as number) / n - mb * mb));
        expect(Math.abs(r)).toBeLessThan(corrBound);
      }
    }
  });

  it('derivation is deterministic and adding a stream does not change existing ones', () => {
    const a1 = deriveStream(99n, 'economy');
    const a2 = deriveStream(99n, 'economy');
    deriveStream(99n, 'new-system');
    for (let i = 0; i < 100; i++) expect(a1.nextU32()).toBe(a2.nextU32());
  });
});
