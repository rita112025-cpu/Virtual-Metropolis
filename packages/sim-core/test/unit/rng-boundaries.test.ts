// Rare-value boundaries of the RNG that random sampling cannot reach: forced with spies on the raw draws.
// (Random tests would need ~2^32 or ~2^53 samples to hit these; the logic is still a correctness contract.)
import { describe, expect, it, vi } from 'vitest';
import { exp, log } from '../../src/math/dmath.js';
import { Pcg32 } from '../../src/math/rng.js';

const fresh = (): Pcg32 => Pcg32.fromSeed(1n, 1n);

describe('int(): rejection sampling boundary', () => {
  it('a raw draw equal to the limit is rejected (it would bias the modulo); the next draw is used', () => {
    // span 3 -> limit = 2^32 - (2^32 mod 3) = 4294967295: values >= limit must be redrawn.
    const r = fresh();
    const spy = vi.spyOn(r, 'nextU32').mockReturnValueOnce(4294967295).mockReturnValueOnce(5);
    expect(r.int(0, 2)).toBe(5 % 3);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('a raw draw just below the limit is accepted without a redraw', () => {
    const r = fresh();
    const spy = vi.spyOn(r, 'nextU32').mockReturnValueOnce(4294967294);
    expect(r.int(10, 12)).toBe(10 + (4294967294 % 3));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('keeps redrawing while every draw is at or above the limit', () => {
    const r = fresh();
    const spy = vi.spyOn(r, 'nextU32').mockReturnValueOnce(4294967295).mockReturnValueOnce(4294967295).mockReturnValueOnce(1);
    expect(r.int(0, 2)).toBe(1);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('chance(): strict comparison', () => {
  it('a draw exactly equal to p is a miss (the draw is uniform on [0, p) for a hit)', () => {
    const r = fresh();
    vi.spyOn(r, 'nextFloat').mockReturnValueOnce(0.5);
    expect(r.chance(0.5)).toBe(false);
    vi.spyOn(r, 'nextFloat').mockReturnValueOnce(0.4999999999999999);
    expect(r.chance(0.5)).toBe(true);
  });
});

describe('normal(): polar-method rejection region', () => {
  it('rejects s = 1 exactly (u = -1, v = 0) and redraws', () => {
    const r = fresh();
    const spy = vi.spyOn(r, 'nextFloat').mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValueOnce(0.7).mockReturnValueOnce(0.2);
    const v = r.normal();
    expect(spy).toHaveBeenCalledTimes(4);
    // the value comes from the second pair (0.7, 0.2), not from the rejected (0, 0.5)
    const u = 2 * 0.7 - 1;
    const w = 2 * 0.2 - 1;
    const s = u * u + w * w; // 0.52 < 1, accepted
    expect(v).toBe(0 + 1 * u * Math.sqrt((-2 * log(s)) / s));
    expect(v).not.toBe(0);
  });

  it('rejects s = 0 exactly (u = v = 0) instead of taking log(0)', () => {
    const r = fresh();
    const spy = vi.spyOn(r, 'nextFloat').mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValueOnce(0.25).mockReturnValueOnce(0.75);
    const v = r.normal(0, 1);
    expect(spy).toHaveBeenCalledTimes(4);
    expect(Number.isFinite(v)).toBe(true);
  });
});

describe('poisson(): inverse-transform boundary', () => {
  it('a product exactly equal to exp(-lambda) stops the count (strict >)', () => {
    const r = fresh();
    const spy = vi.spyOn(r, 'nextFloat').mockReturnValueOnce(exp(-1));
    expect(r.poisson(1)).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a product just above exp(-lambda) counts one event and draws again', () => {
    const r = fresh();
    const t = exp(-1);
    const spy = vi.spyOn(r, 'nextFloat').mockReturnValueOnce(t * (1 + 1e-12)).mockReturnValueOnce(0.5);
    expect(r.poisson(1)).toBe(1);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
