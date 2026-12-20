// Independent, deliberately naive BigInt implementation of XXH32 (Yann Collet's spec) used as a test oracle.

const M = 0xffffffffn;
const P1 = 2654435761n;
const P2 = 2246822519n;
const P3 = 3266489917n;
const P4 = 668265263n;
const P5 = 374761393n;

const rotl = (x: bigint, r: bigint): bigint => ((x << r) | (x >> (32n - r))) & M;
const lane = (b: Uint8Array, i: number): bigint => BigInt(b[i] as number) | (BigInt(b[i + 1] as number) << 8n) | (BigInt(b[i + 2] as number) << 16n) | (BigInt(b[i + 3] as number) << 24n);
const round = (acc: bigint, input: bigint): bigint => (rotl((acc + input * P2) & M, 13n) * P1) & M;

export function xxh32Ref(bytes: Uint8Array, seed = 0): number {
  const s = BigInt(seed) & M;
  const len = bytes.length;
  let i = 0;
  let h: bigint;
  if (len >= 16) {
    let v1 = (s + P1 + P2) & M;
    let v2 = (s + P2) & M;
    let v3 = s;
    let v4 = (s - P1) & M;
    while (i + 16 <= len) {
      v1 = round(v1, lane(bytes, i));
      v2 = round(v2, lane(bytes, i + 4));
      v3 = round(v3, lane(bytes, i + 8));
      v4 = round(v4, lane(bytes, i + 12));
      i += 16;
    }
    h = (rotl(v1, 1n) + rotl(v2, 7n) + rotl(v3, 12n) + rotl(v4, 18n)) & M;
  } else {
    h = (s + P5) & M;
  }
  h = (h + BigInt(len)) & M;
  while (i + 4 <= len) {
    h = (rotl((h + lane(bytes, i) * P3) & M, 17n) * P4) & M;
    i += 4;
  }
  while (i < len) {
    h = (rotl((h + BigInt(bytes[i] as number) * P5) & M, 11n) * P1) & M;
    i++;
  }
  h ^= h >> 15n;
  h = (h * P2) & M;
  h ^= h >> 13n;
  h = (h * P3) & M;
  h ^= h >> 16n;
  return Number(h);
}
