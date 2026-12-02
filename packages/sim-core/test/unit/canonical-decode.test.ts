import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DecodeError, decodeCanonical, encodeCanonical } from '../../src/kernel/canonical.js';
import { bytesEqual } from '../support/bytes.js';

/** Values the simulation may store: primitives, arrays, sorted-key objects, Maps, typed arrays. */
const leaf = fc.oneof(
  fc.double(), // includes -0, NaN, +/-Infinity, subnormals
  fc.integer(),
  fc.string(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }),
  fc.float64Array({ maxLength: 8 }),
  fc.uint32Array({ maxLength: 8 }),
  fc.int16Array({ maxLength: 8 }),
  fc.uint8Array({ maxLength: 8 }),
  fc.bigUint64Array({ maxLength: 4 }),
);
const value = fc.letrec((tie) => ({
  v: fc.oneof({ depthSize: 'small' }, leaf, tie('arr'), tie('obj'), tie('map')),
  arr: fc.array(tie('v'), { maxLength: 5 }),
  obj: fc.dictionary(fc.string().filter((k) => k !== '__proto__'), tie('v'), { maxKeys: 5 }),
  map: fc.array(fc.tuple(fc.integer(), tie('v')), { maxLength: 4 }).map((es) => new Map(es)),
})).v;

describe('decodeCanonical', () => {
  it('round-trips bit-exactly: encode(decode(encode(v))) === encode(v) (property)', () => {
    fc.assert(
      fc.property(value, (v) => {
        const bytes = encodeCanonical(v);
        return bytesEqual(encodeCanonical(decodeCanonical(bytes)), bytes);
      }),
      { seed: 51, numRuns: 1000 },
    );
  });

  it('preserves -0, NaN, subnormals, typed-array kinds and Map order', () => {
    const v = {
      negZero: -0,
      nan: Number.NaN,
      sub: 5e-324,
      f32: new Float32Array([1.5, -0]),
      i8: new Int8Array([-128, 127]),
      i64: new BigInt64Array([-(2n ** 63n)]),
      map: new Map<unknown, unknown>([['b', 1], ['a', 2]]),
      set: new Set([3, 1]),
      big: 2n ** 64n - 1n,
    };
    const back = decodeCanonical(encodeCanonical(v)) as typeof v;
    expect(Object.is(back.negZero, -0)).toBe(true);
    expect(Number.isNaN(back.nan)).toBe(true);
    expect(back.sub).toBe(5e-324);
    expect(back.f32).toBeInstanceOf(Float32Array);
    expect(Object.is(back.f32[1], -0)).toBe(true);
    expect([...back.i8]).toEqual([-128, 127]);
    expect(back.i64[0]).toBe(-(2n ** 63n));
    expect([...back.map.keys()]).toEqual(['b', 'a']);
    expect([...back.set]).toEqual([3, 1]);
    expect(back.big).toBe(2n ** 64n - 1n);
  });

  const enc = (...parts: number[]): Uint8Array => Uint8Array.from(parts);
  const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  const str = (s: string): number[] => [...u32(s.length), ...[...s].flatMap((ch) => [ch.charCodeAt(0), 0])];

  it.each<[string, Uint8Array]>([
    ['empty input', enc()],
    ['unknown tag', enc(99)],
    ['trailing bytes', enc(1, 1)],
    ['truncated number', enc(4, 0, 0)],
    ['array count larger than the input', enc(6, ...u32(1_000_000))],
    ['string count larger than the input', enc(5, ...u32(0xffffffff))],
    ['unsorted object keys', enc(7, ...u32(2), ...str('b'), 1, ...str('a'), 1)],
    ['duplicate object key', enc(7, ...u32(2), ...str('a'), 1, ...str('a'), 1)],
    ['__proto__ key', enc(7, ...u32(1), ...str('__proto__'), 1)],
    ['duplicate Map key', enc(8, ...u32(2), 1, 1, 1, 1)],
    ['unknown typed-array tag', enc(10, 42, ...u32(0))],
    ['invalid bigint text', enc(11, ...str('xyz'))],
    ['nesting deeper than 64', enc(...new Array<number>(70).fill(0).flatMap(() => [6, ...u32(1)]), 1)],
  ])('rejects %s with DecodeError', (_name, bytes) => {
    expect(() => decodeCanonical(bytes)).toThrow(DecodeError);
  });

  it('never throws anything but DecodeError on random bytes (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 64 }), (bytes) => {
        try {
          decodeCanonical(bytes);
          return true;
        } catch (e) {
          return e instanceof DecodeError;
        }
      }),
      { seed: 52, numRuns: 3000 },
    );
  });
});
