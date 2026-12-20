// Exact behaviour of the canonical encoder/decoder at its edges: buffer growth, every typed-array kind,
// error classes and messages, nesting limits in every container, and malformed-input diagnostics.
import { describe, expect, it } from 'vitest';
import { CanonicalError, decodeCanonical, encodeCanonical } from '../../src/kernel/canonical.js';

const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const str = (s: string): number[] => [...u32(s.length), ...[...s].flatMap((ch) => [ch.charCodeAt(0), 0])];
const bytes = (...p: number[]): Uint8Array => Uint8Array.from(p);

function failure(f: () => unknown): Error {
  try {
    f();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

describe('encoder: growth and typed arrays', () => {
  it('grows its buffer for large values and produces exactly the expected number of bytes', () => {
    const nums = Array.from({ length: 300 }, (_, i) => i / 7);
    const enc = encodeCanonical(nums);
    expect(enc.length).toBe(1 + 4 + 300 * 9); // tag + count + 300 * (tag + f64)
    expect(decodeCanonical(enc)).toEqual(nums);
    const big = new BigInt64Array(500).map((_, i) => BigInt(i) * -123456789n);
    expect(decodeCanonical(encodeCanonical(big))).toEqual(big);
    expect(encodeCanonical(big).length).toBe(1 + 1 + 4 + 500 * 8);
    const long = 'é'.repeat(700);
    expect(decodeCanonical(encodeCanonical(long))).toBe(long);
  });

  it('round-trips every typed-array kind with extreme and negative values, bit for bit', () => {
    const values = [
      new Int8Array([-128, -1, 0, 127]),
      new Uint8Array([0, 255]),
      new Uint8ClampedArray([0, 255]),
      new Int16Array([-32768, -1, 32767]),
      new Uint16Array([0, 65535]),
      new Int32Array([-2147483648, -1, 2147483647]),
      new Uint32Array([0, 4294967295]),
      new Float32Array([1.5, -0, 3.4028234663852886e38]),
      new Float64Array([5e-324, -0, 1.7976931348623157e308]),
      new BigInt64Array([-(2n ** 63n), 2n ** 63n - 1n]),
      new BigUint64Array([0n, 2n ** 64n - 1n]),
    ];
    for (const v of values) {
      const back = decodeCanonical(encodeCanonical(v)) as typeof v;
      expect(back.constructor).toBe(v.constructor);
      expect(Array.from(back as unknown as ArrayLike<unknown>).map((x) => (Object.is(x, -0) ? '-0' : String(x)))).toEqual(
        Array.from(v as unknown as ArrayLike<unknown>).map((x) => (Object.is(x, -0) ? '-0' : String(x))),
      );
    }
  });

  it('encodes a sub-array view by its own elements, not the whole backing buffer', () => {
    const whole = new Float64Array([1, 2, 3, 4]);
    expect(encodeCanonical(whole.subarray(1, 3))).toEqual(encodeCanonical(new Float64Array([2, 3])));
  });

  it.each<[string, () => unknown, RegExp]>([
    ['a function', () => encodeCanonical(() => 1), /^cannot encode a value of type function$/],
    ['a symbol', () => encodeCanonical(Symbol('s')), /^cannot encode a value of type symbol$/],
    ['a cyclic structure', () => { const o: Record<string, unknown> = {}; o['self'] = o; return encodeCanonical(o); }, /^cannot encode a cyclic structure$/],
    ['a class instance', () => encodeCanonical(new (class Thing { x = 1; })()), /^cannot encode an instance of Thing$/],
    ['an object with an inherited prototype', () => encodeCanonical(Object.create({})), /^cannot encode an instance of Object$/],
    ['an object whose prototype has no constructor', () => encodeCanonical(Object.create(Object.create(null))), /^cannot encode an instance of unknown class$/],
  ])('refuses %s', (_n, f, message) => {
    const e = failure(f);
    expect(e).toBeInstanceOf(CanonicalError);
    expect(e.name).toBe('CanonicalError');
    expect(e.message).toMatch(message);
  });

  it('a value referenced twice (not cyclic) is fine; a self-containing array is cyclic', () => {
    const shared = [1];
    expect(() => encodeCanonical([shared, shared])).not.toThrow();
    const a: unknown[] = [];
    a.push(a);
    expect(failure(() => encodeCanonical(a)).message).toBe('cannot encode a cyclic structure');
  });
});

describe('decoder: exact diagnostics', () => {
  it('names the tag and the byte of an unknown value tag, and the count of trailing bytes', () => {
    expect(failure(() => decodeCanonical(bytes(99))).message).toBe('unknown value tag 99 at byte 0');
    expect(failure(() => decodeCanonical(bytes(6, ...u32(1), 99))).message).toBe('unknown value tag 99 at byte 5');
    expect(failure(() => decodeCanonical(bytes(1, 1, 1))).message).toBe('2 trailing bytes after the value');
    expect(failure(() => decodeCanonical(bytes(1, 1))).name).toBe('DecodeError');
  });

  it('truncation reports where, for every primitive width', () => {
    expect(failure(() => decodeCanonical(bytes())).message).toBe('truncated input at byte 0 (need 1)');
    expect(failure(() => decodeCanonical(bytes(4, 0, 0, 0))).message).toBe('truncated input at byte 1 (need 8)');
    expect(failure(() => decodeCanonical(bytes(5, ...u32(1), 65))).message).toBe('count 1 exceeds the remaining 1 bytes');
    expect(failure(() => decodeCanonical(bytes(6, ...u32(2), 1))).message).toBe('count 2 exceeds the remaining 1 bytes');
    expect(failure(() => decodeCanonical(bytes(10, 9, ...u32(2), 0, 0, 0, 0, 0, 0, 0, 0))).message).toBe('count 2 exceeds the remaining 8 bytes');
    expect(failure(() => decodeCanonical(bytes(5))).message).toBe('truncated input at byte 1 (need 4)');
  });

  it('a count that cannot fit in the remaining input is refused before any allocation (huge counts)', () => {
    expect(failure(() => decodeCanonical(bytes(6, ...u32(0xffffffff)))).message).toBe('count 4294967295 exceeds the remaining 0 bytes');
    expect(failure(() => decodeCanonical(bytes(10, 9, ...u32(0x10000000)))).message).toMatch(/^count 268435456 exceeds the remaining 0 bytes$/);
  });

  it('typed arrays: unknown tag, Uint16 / Int32 decoding, and the float32 representability check', () => {
    expect(failure(() => decodeCanonical(bytes(10, 42, ...u32(0)))).message).toBe('unknown typed-array tag 42');
    const f = new DataView(new ArrayBuffer(8));
    f.setFloat64(0, 0.1, true); // not representable as float32
    const bad = bytes(10, 8, ...u32(1), ...new Uint8Array(f.buffer));
    expect(failure(() => decodeCanonical(bad)).message).toBe('Float32Array element is not representable in float32');
    f.setFloat64(0, Number.NaN, true); // NaN is accepted
    expect(Number.isNaN((decodeCanonical(bytes(10, 8, ...u32(1), ...new Uint8Array(f.buffer))) as Float32Array)[0])).toBe(true);
    f.setFloat64(0, 0.5, true);
    expect(decodeCanonical(bytes(10, 8, ...u32(1), ...new Uint8Array(f.buffer)))).toEqual(new Float32Array([0.5]));
    expect(decodeCanonical(bytes(10, 5, ...u32(2), 1, 0, 255, 255))).toEqual(new Uint16Array([1, 65535]));
    expect(decodeCanonical(bytes(10, 6, ...u32(1), 255, 255, 255, 255))).toEqual(new Int32Array([-1]));
    expect(decodeCanonical(bytes(10, 1, ...u32(1), 255))).toEqual(new Int8Array([-1]));
    expect(decodeCanonical(bytes(10, 4, ...u32(1), 255, 255))).toEqual(new Int16Array([-1]));
  });

  it('objects: strictly ascending keys, no __proto__, exact messages', () => {
    expect(failure(() => decodeCanonical(bytes(7, ...u32(2), ...str('b'), 1, ...str('a'), 1))).message).toBe('object keys are not strictly sorted (non-canonical input)');
    expect(failure(() => decodeCanonical(bytes(7, ...u32(2), ...str('a'), 1, ...str('a'), 1))).message).toBe('object keys are not strictly sorted (non-canonical input)');
    expect(failure(() => decodeCanonical(bytes(7, ...u32(1), ...str('__proto__'), 1))).message).toBe("object key '__proto__' is not allowed");
    expect(decodeCanonical(bytes(7, ...u32(2), ...str('a'), 1, ...str('b'), 1))).toEqual({ a: null, b: null });
  });

  it('maps and sets: duplicates are refused with their own messages', () => {
    expect(failure(() => decodeCanonical(bytes(8, ...u32(2), 1, 1, 1, 1))).message).toBe('duplicate Map key');
    expect(failure(() => decodeCanonical(bytes(9, ...u32(2), 1, 1))).message).toBe('duplicate Set element');
    expect(decodeCanonical(bytes(9, ...u32(2), 2, 3))).toEqual(new Set([false, true]));
  });

  it('bigints: only an optionally negative lower-case hex string anchored at both ends', () => {
    for (const bad of ['1zz', 'zz1', '', '--1', '1-', 'A1']) {
      expect(failure(() => decodeCanonical(bytes(11, ...str(bad)))).message, bad).toBe(`invalid bigint '${bad}'`);
    }
    expect(decodeCanonical(bytes(11, ...str('-ff')))).toBe(-255n);
    expect(decodeCanonical(bytes(11, ...str('0')))).toBe(0n);
  });

  describe('nesting limit: 64 levels are fine, 65 are refused, in every container kind', () => {
    const nest = (kind: 'array' | 'object' | 'map' | 'set', levels: number): Uint8Array => {
      const open = (): number[] => {
        switch (kind) {
          case 'array':
            return [6, ...u32(1)];
          case 'object':
            return [7, ...u32(1), ...str('k')];
          case 'map':
            return [8, ...u32(1), 1]; // key null, value = nested
          case 'set':
            return [9, ...u32(1)];
        }
      };
      return bytes(...Array.from({ length: levels }, open).flat(), 1);
    };
    it.each(['array', 'object', 'map', 'set'] as const)('%s', (kind) => {
      expect(() => decodeCanonical(nest(kind, 64))).not.toThrow();
      expect(failure(() => decodeCanonical(nest(kind, 65))).message).toBe('nesting deeper than 64');
      expect(failure(() => decodeCanonical(nest(kind, 500))).message).toBe('nesting deeper than 64');
    });

    it('a Map KEY counts towards the depth too (nesting through keys)', () => {
      // map { <key: array nested N levels> : null }
      const viaKey = (levels: number): Uint8Array => bytes(8, ...u32(1), ...Array.from({ length: levels }, () => [6, ...u32(1)]).flat(), 1, 1);
      expect(() => decodeCanonical(viaKey(63))).not.toThrow(); // the key sits one level below the map
      expect(failure(() => decodeCanonical(viaKey(65))).message).toBe('nesting deeper than 64');
      expect(failure(() => decodeCanonical(viaKey(500))).message).toBe('nesting deeper than 64');
    });
  });
});
