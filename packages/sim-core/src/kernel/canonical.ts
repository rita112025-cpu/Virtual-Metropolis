// Canonical byte encoding of simulation values (ARCHITECTURE §5). Used for state hashing and the
// dev write guard. Numbers are written as raw little-endian IEEE-754 bits (so -0 != +0, no JSON),
// object keys are sorted, Map/Set keep insertion order (which is deterministic in the simulation).

export class CanonicalError extends TypeError {
  override readonly name = 'CanonicalError';
}

const T = {
  Undefined: 0,
  Null: 1,
  False: 2,
  True: 3,
  Number: 4,
  String: 5,
  Array: 6,
  Object: 7,
  Map: 8,
  Set: 9,
  Typed: 10,
  BigInt: 11,
} as const;

type AnyTyped =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

const TYPED_TAG: ReadonlyArray<[new (n: number) => AnyTyped, number]> = [
  [Int8Array, 1],
  [Uint8Array, 2],
  [Uint8ClampedArray, 3],
  [Int16Array, 4],
  [Uint16Array, 5],
  [Int32Array, 6],
  [Uint32Array, 7],
  [Float32Array, 8],
  [Float64Array, 9],
  [BigInt64Array, 10],
  [BigUint64Array, 11],
];

class Sink {
  private buf = new Uint8Array(256);
  private dv = new DataView(this.buf.buffer);
  length = 0;

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.dv = new DataView(next.buffer);
  }
  u8(v: number): void {
    this.ensure(1);
    this.dv.setUint8(this.length, v);
    this.length += 1;
  }
  u16(v: number): void {
    this.ensure(2);
    this.dv.setUint16(this.length, v, true);
    this.length += 2;
  }
  u32(v: number): void {
    this.ensure(4);
    this.dv.setUint32(this.length, v, true);
    this.length += 4;
  }
  f64(v: number): void {
    this.ensure(8);
    this.dv.setFloat64(this.length, v, true);
    this.length += 8;
  }
  i64(v: bigint): void {
    this.ensure(8);
    this.dv.setBigInt64(this.length, v, true);
    this.length += 8;
  }
  u64(v: bigint): void {
    this.ensure(8);
    this.dv.setBigUint64(this.length, v, true);
    this.length += 8;
  }
  str(s: string): void {
    this.u32(s.length);
    for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

function typedTag(v: object): number {
  for (const [ctor, tag] of TYPED_TAG) if (v instanceof ctor) return tag;
  return 0;
}

function writeTyped(sink: Sink, v: AnyTyped, tag: number): void {
  sink.u8(T.Typed);
  sink.u8(tag);
  sink.u32(v.length);
  for (let i = 0; i < v.length; i++) {
    switch (tag) {
      case 1:
        sink.u8((v[i] as number) & 0xff);
        break;
      case 2:
      case 3:
        sink.u8(v[i] as number);
        break;
      case 4:
        sink.u16((v[i] as number) & 0xffff);
        break;
      case 5:
        sink.u16(v[i] as number);
        break;
      case 6:
        sink.u32((v[i] as number) >>> 0);
        break;
      case 7:
        sink.u32(v[i] as number);
        break;
      case 8:
      case 9:
        sink.f64(v[i] as number); // Float32 widened exactly to Float64
        break;
      case 10:
        sink.i64(v[i] as bigint);
        break;
      default:
        sink.u64(v[i] as bigint);
    }
  }
}

function write(sink: Sink, v: unknown, stack: object[]): void {
  if (v === undefined) return sink.u8(T.Undefined);
  if (v === null) return sink.u8(T.Null);
  switch (typeof v) {
    case 'boolean':
      return sink.u8(v ? T.True : T.False);
    case 'number':
      sink.u8(T.Number);
      return sink.f64(v);
    case 'string':
      sink.u8(T.String);
      return sink.str(v);
    case 'bigint':
      sink.u8(T.BigInt);
      return sink.str(v.toString(16));
    case 'object':
      break;
    default:
      throw new CanonicalError(`cannot encode a value of type ${typeof v}`);
  }
  const obj = v as object;
  if (stack.includes(obj)) throw new CanonicalError('cannot encode a cyclic structure');
  const tag = typedTag(obj);
  if (tag !== 0) return writeTyped(sink, obj as AnyTyped, tag);
  stack.push(obj);
  if (Array.isArray(obj)) {
    sink.u8(T.Array);
    sink.u32(obj.length);
    for (const item of obj) write(sink, item, stack);
  } else if (obj instanceof Map) {
    sink.u8(T.Map);
    sink.u32(obj.size);
    for (const [k, val] of obj) {
      write(sink, k, stack);
      write(sink, val, stack);
    }
  } else if (obj instanceof Set) {
    sink.u8(T.Set);
    sink.u32(obj.size);
    for (const item of obj) write(sink, item, stack);
  } else {
    const proto = Object.getPrototypeOf(obj) as object | null;
    if (proto !== Object.prototype && proto !== null) {
      throw new CanonicalError(`cannot encode an instance of ${(obj.constructor as { name?: string } | undefined)?.name ?? 'unknown class'}`);
    }
    const keys = Object.keys(obj).sort();
    sink.u8(T.Object);
    sink.u32(keys.length);
    for (const k of keys) {
      sink.str(k);
      write(sink, (obj as Record<string, unknown>)[k], stack);
    }
  }
  stack.pop();
}

/** Canonical bytes of a value built from primitives, arrays, plain objects, Map, Set and TypedArrays. */
export function encodeCanonical(value: unknown): Uint8Array {
  const sink = new Sink();
  write(sink, value, []);
  return sink.bytes();
}

// --- decoding ---------------------------------------------------------------------------------------

export class DecodeError extends RangeError {
  override readonly name = 'DecodeError';
}

const MAX_DEPTH = 64;
const ELEMENT_BYTES: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4, 8: 8, 9: 8, 10: 8, 11: 8 };

class Source {
  private readonly dv: DataView;
  pos = 0;
  constructor(private readonly bytes: Uint8Array) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get remaining(): number {
    return this.bytes.length - this.pos;
  }
  need(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) throw new DecodeError(`truncated input at byte ${this.pos} (need ${n})`);
  }
  u8(): number {
    this.need(1);
    return this.dv.getUint8(this.pos++);
  }
  u16(): number {
    this.need(2);
    const v = this.dv.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }
  i64(): bigint {
    this.need(8);
    const v = this.dv.getBigInt64(this.pos, true);
    this.pos += 8;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = this.dv.getBigUint64(this.pos, true);
    this.pos += 8;
    return v;
  }
  /** A count of items that each occupy at least minBytes; rejects counts the remaining input cannot hold. */
  count(minBytes: number): number {
    const n = this.u32();
    if (n * minBytes > this.remaining) throw new DecodeError(`count ${n} exceeds the remaining ${this.remaining} bytes`);
    return n;
  }
  str(): string {
    const n = this.count(2);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u16());
    return s;
  }
}

function readTyped(src: Source): unknown {
  const tag = src.u8();
  const width = ELEMENT_BYTES[tag];
  if (width === undefined) throw new DecodeError(`unknown typed-array tag ${tag}`);
  const n = src.count(width);
  const make = (TYPED_TAG.find(([, t]) => t === tag) as [new (n: number) => AnyTyped, number])[0];
  const out = new make(n);
  for (let i = 0; i < n; i++) {
    switch (tag) {
      case 1:
        (out as Int8Array)[i] = (src.u8() << 24) >> 24;
        break;
      case 2:
      case 3:
        (out as Uint8Array)[i] = src.u8();
        break;
      case 4:
        (out as Int16Array)[i] = (src.u16() << 16) >> 16;
        break;
      case 5:
        (out as Uint16Array)[i] = src.u16();
        break;
      case 6:
        (out as Int32Array)[i] = src.u32() | 0;
        break;
      case 7:
        (out as Uint32Array)[i] = src.u32();
        break;
      case 8: {
        const v = src.f64();
        if (Math.fround(v) !== v && v === v) throw new DecodeError('Float32Array element is not representable in float32');
        (out as Float32Array)[i] = v;
        break;
      }
      case 9:
        (out as Float64Array)[i] = src.f64();
        break;
      case 10:
        (out as BigInt64Array)[i] = src.i64();
        break;
      default:
        (out as BigUint64Array)[i] = src.u64();
    }
  }
  return out;
}

function read(src: Source, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new DecodeError(`nesting deeper than ${MAX_DEPTH}`);
  const tag = src.u8();
  switch (tag) {
    case T.Undefined:
      return undefined;
    case T.Null:
      return null;
    case T.False:
      return false;
    case T.True:
      return true;
    case T.Number:
      return src.f64();
    case T.String:
      return src.str();
    case T.BigInt: {
      const hex = src.str();
      if (!/^-?[0-9a-f]+$/.test(hex)) throw new DecodeError(`invalid bigint '${hex}'`);
      return hex.startsWith('-') ? -BigInt(`0x${hex.slice(1)}`) : BigInt(`0x${hex}`);
    }
    case T.Array: {
      const n = src.count(1);
      const out: unknown[] = [];
      for (let i = 0; i < n; i++) out.push(read(src, depth + 1));
      return out;
    }
    case T.Object: {
      const n = src.count(5);
      const out: Record<string, unknown> = {};
      let prev: string | null = null;
      for (let i = 0; i < n; i++) {
        const k = src.str();
        if (prev !== null && !(prev < k)) throw new DecodeError('object keys are not strictly sorted (non-canonical input)');
        if (k === '__proto__') throw new DecodeError("object key '__proto__' is not allowed");
        prev = k;
        out[k] = read(src, depth + 1);
      }
      return out;
    }
    case T.Map: {
      const n = src.count(2);
      const out = new Map<unknown, unknown>();
      for (let i = 0; i < n; i++) {
        const k = read(src, depth + 1);
        if (out.has(k)) throw new DecodeError('duplicate Map key');
        out.set(k, read(src, depth + 1));
      }
      return out;
    }
    case T.Set: {
      const n = src.count(1);
      const out = new Set<unknown>();
      for (let i = 0; i < n; i++) {
        const v = read(src, depth + 1);
        if (out.has(v)) throw new DecodeError('duplicate Set element');
        out.add(v);
      }
      return out;
    }
    case T.Typed:
      return readTyped(src);
    default:
      throw new DecodeError(`unknown value tag ${tag} at byte ${src.pos - 1}`);
  }
}

/** Inverse of encodeCanonical. Rejects truncated, trailing, oversized, non-canonical or unknown input. */
export function decodeCanonical(bytes: Uint8Array): unknown {
  const src = new Source(bytes);
  const value = read(src, 0);
  if (src.remaining !== 0) throw new DecodeError(`${src.remaining} trailing bytes after the value`);
  return value;
}
