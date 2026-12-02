// Canonical little-endian byte encoding of snapshot-like objects, for equality tests until kernel/hash exists.

type Field = number | string | readonly number[] | Uint8Array | Uint32Array | Float64Array;

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 127) throw new RangeError('canonicalBytes: non-ASCII key or string');
    out[i] = c;
  }
  return out;
}

export function canonicalBytes(obj: Readonly<Record<string, Field>>): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key] as Field;
    const tag = ascii(key);
    parts.push(tag);
    if (typeof v === 'number') {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, v, true);
      parts.push(b);
    } else if (typeof v === 'string') {
      parts.push(ascii(v));
    } else if (Array.isArray(v)) {
      const b = new Uint8Array(8 * v.length);
      const dv = new DataView(b.buffer);
      v.forEach((x, i) => dv.setFloat64(i * 8, x, true));
      parts.push(b);
    } else {
      const ta = v as Uint8Array | Uint32Array | Float64Array;
      const b = new Uint8Array(ta.byteLength);
      const dv = new DataView(b.buffer);
      const width = ta.BYTES_PER_ELEMENT;
      for (let i = 0; i < ta.length; i++) {
        const x = ta[i] as number;
        if (width === 8) dv.setFloat64(i * 8, x, true);
        else if (width === 4) dv.setUint32(i * 4, x, true);
        else dv.setUint8(i, x);
      }
      parts.push(b);
    }
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
