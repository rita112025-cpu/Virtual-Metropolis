// Shared determinism workload. Runs unchanged in Node (Playwright test process, reference values) and in
// each browser (Chromium, Firefox, WebKit) via index.html, so results can be compared bit for bit.
// ROADMAP P1: RNG + dmath bit-identical across engines; kernel stateHash and save -> load -> continue
// identical across engines. Compressed bytes are NOT compared (implementations differ, TEST_PLAN §6.1b);
// the decompressed payload hash and stateHash are.

import { Pcg32, deriveStream } from '../../../packages/sim-core/src/math/rng.js';
import { cos, exp, log, pow, sigmoid, sin, tanh, TRIG_MAX_ARG } from '../../../packages/sim-core/src/math/dmath.js';
import { xxh32 } from '../../../packages/sim-core/src/kernel/hash.js';
import { Kernel } from '../../../packages/sim-core/src/kernel/kernel.js';
import { loadGame, readPayload, saveGame, unwrapEnvelope, type Compressor } from '../../../packages/sim-core/src/save/save.js';
import { encodeCanonical } from '../../../packages/sim-core/src/kernel/canonical.js';
import { toySystems } from '../../../packages/sim-core/test/support/toy-systems.js';
import { webGzip } from '../../../apps/web/src/platform/compression-web.js';
import { goldenMismatches, type GoldenFile } from '../../golden/dmath-golden.js';
import goldenJson from '../../golden/dmath-golden.json' with { type: 'json' };

export interface DeterminismResult {
  readonly rngU32: string;
  readonly rngFloat: string;
  readonly dmath: Readonly<Record<string, string>>;
  /** Entries where this engine's dmath output differs from the committed bit-exact table (must be empty). */
  readonly goldenMismatches: readonly string[];
  readonly kernelHash: string;
  readonly rawPayloadHash: string;
  readonly resumedRawHash: string;
  readonly resumedGzipHash: string;
  readonly gzipPayloadHash: string;
  readonly samples: number;
}

const hex = (h: number): string => h.toString(16).padStart(8, '0');

function hashF64(values: Float64Array): string {
  return hex(xxh32(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)));
}

export const SAMPLES = 10_000;

export async function computeDeterminism(compressor: Compressor = webGzip): Promise<DeterminismResult> {
  // RNG: raw u32 stream and 53-bit floats from two independent derivations.
  const a = Pcg32.fromSeed(42n, 54n);
  const u32 = new Uint32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) u32[i] = a.nextU32();
  const b = deriveStream(0xdeadbeefcafef00dn, 'determinism');
  const f = new Float64Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) f[i] = b.nextFloat();

  // dmath: deterministic input sets spanning each function's domain.
  const src = Pcg32.fromSeed(7n, 7n);
  const n = Math.floor(SAMPLES / 7);
  const sets: Record<string, (r: Pcg32) => number> = {
    exp: (r) => -745 + r.nextFloat() * 1454.78,
    log: (r) => exp(-700 + r.nextFloat() * 1400),
    sin: (r) => (2 * r.nextFloat() - 1) * TRIG_MAX_ARG,
    cos: (r) => (2 * r.nextFloat() - 1) * 1e4,
    tanh: (r) => (2 * r.nextFloat() - 1) * 30,
    sigmoid: (r) => (2 * r.nextFloat() - 1) * 740,
    pow: (r) => 0.01 + r.nextFloat() * 100,
  };
  const fns: Record<string, (x: number, r: Pcg32) => number> = {
    exp: (x) => exp(x),
    log: (x) => log(x),
    sin: (x) => sin(x),
    cos: (x) => cos(x),
    tanh: (x) => tanh(x),
    sigmoid: (x) => sigmoid(x),
    pow: (x, r) => pow(x, -10 + r.nextFloat() * 20),
  };
  const dmath: Record<string, string> = {};
  for (const name of Object.keys(sets)) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = (sets[name] as (r: Pcg32) => number)(src);
      out[i] = (fns[name] as (x: number, r: Pcg32) => number)(x, src);
    }
    dmath[name] = hashF64(out);
  }

  // Kernel: run, save (raw + gzip), load, continue.
  const kernel = Kernel.create({ seed: 0x0123456789abcdefn, systems: toySystems() });
  kernel.run(24 * 60);
  const kernelHash = hex(kernel.stateHash());
  const rawFile = await saveGame(kernel, { gameVersion: 'e2e' }, null);
  const gzFile = await saveGame(kernel, { gameVersion: 'e2e' }, compressor);
  const rawPayloadHash = hex(xxh32(unwrapEnvelope(rawFile).stored));
  const gzipPayloadHash = hex(xxh32(encodeCanonical(await readPayload(gzFile, compressor))));
  const fromRaw = await loadGame(rawFile, toySystems(), null);
  const fromGz = await loadGame(gzFile, toySystems(), compressor);
  kernel.run(24 * 30);
  fromRaw.run(24 * 30);
  fromGz.run(24 * 30);
  const continued = hex(kernel.stateHash());
  const resumedRawHash = hex(fromRaw.stateHash());
  const resumedGzipHash = hex(fromGz.stateHash());
  if (resumedRawHash !== continued || resumedGzipHash !== continued) {
    throw new Error(`save/load diverged within one engine: ${continued} vs raw ${resumedRawHash} / gzip ${resumedGzipHash}`);
  }

  return {
    rngU32: hex(xxh32(new Uint8Array(u32.buffer))),
    rngFloat: hashF64(f),
    dmath,
    goldenMismatches: goldenMismatches(goldenJson as unknown as GoldenFile),
    kernelHash,
    rawPayloadHash,
    resumedRawHash,
    resumedGzipHash,
    gzipPayloadHash,
    samples: SAMPLES,
  };
}
