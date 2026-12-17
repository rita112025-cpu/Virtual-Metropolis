// Save files (GAME_DESIGN §19, TEST_PLAN §6.1b).
//
// Layout (little-endian), header = 24 bytes:
//   0  "VMSV"            magic (4 bytes)
//   4  envelopeVersion   u16
//   6  flags             u16   bit 0 = payload is gzip-compressed
//   8  storedLength      u32   length of the stored (possibly compressed) payload
//  12  rawLength         u32   length of the uncompressed canonical payload
//  16  rawChecksum       u32   xxh32 of the uncompressed payload (seed RAW_SEED)
//  20  checksum          u32   xxh32 over bytes [0, 20) ++ stored payload (seed SAVE_SEED)
//  24  payload           canonical encoding of { schemaVersion, gameVersion, kernel }, optionally gzipped
//
// The outer checksum covers every byte except itself, so any *accidental* change to a file is detected
// (up to xxh32's 2^-32 miss rate). xxh32 is not cryptographic and does not stop deliberate tampering;
// the decoder, rawLength / rawChecksum and the size limit keep a hand-crafted file from crashing the
// game or exhausting memory (decompression bombs), and the raw checksum also catches a faulty decompressor.

import { DecodeError, decodeCanonical, encodeCanonical } from '../kernel/canonical.js';
import { xxh32 } from '../kernel/hash.js';
import { Kernel, KernelError, type KernelSnapshot } from '../kernel/kernel.js';
import type { AnySystem } from '../kernel/system.js';

export const SAVE_MAGIC = [0x56, 0x4d, 0x53, 0x56]; // "VMSV"
export const ENVELOPE_VERSION = 1;
export const SAVE_SCHEMA_VERSION = 1;
export const HEADER_BYTES = 24;
/** Hard ceiling on the uncompressed payload (B-save budget for 100k citizens is <= 15 MB compressed). */
export const DEFAULT_MAX_RAW_BYTES = 256 * 1024 * 1024;
const MAX_GAME_VERSION_LENGTH = 64;
const FLAG_GZIP = 1;
const SAVE_SEED = 0x5641_5645; // "SAVE"
const RAW_SEED = 0x5241_5721; // "RAW!"

/**
 * Host-provided gzip (Node zlib in sim-headless, CompressionStream in the browser). The core never imports
 * either. decompress must reject (and stop allocating) as soon as the output would exceed maxBytes.
 */
export interface Compressor {
  compress(bytes: Uint8Array): Promise<Uint8Array>;
  decompress(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array>;
}

export type LoadErrorCode =
  | 'truncated'
  | 'bad-magic'
  | 'unsupported-envelope'
  | 'bad-flags'
  | 'length-mismatch'
  | 'checksum-mismatch'
  | 'too-large'
  | 'no-decompressor'
  | 'decompress-failed'
  | 'raw-length-mismatch'
  | 'raw-checksum-mismatch'
  | 'decode-failed'
  | 'bad-payload'
  | 'unsupported-version'
  | 'migration-required'
  | 'corrupt-snapshot';

export class LoadError extends Error {
  override readonly name = 'LoadError';
  constructor(
    readonly code: LoadErrorCode,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
  }
}

export interface SaveMeta {
  readonly gameVersion: string;
}

export interface SavePayload {
  readonly schemaVersion: number;
  readonly gameVersion: string;
  readonly kernel: KernelSnapshot;
}

export interface LoadOptions {
  /** Upper bound on the uncompressed payload; defaults to DEFAULT_MAX_RAW_BYTES. */
  readonly maxRawBytes?: number;
  readonly dev?: boolean;
}

function outerChecksum(header20: Uint8Array, stored: Uint8Array): number {
  const buf = new Uint8Array(20 + stored.length);
  buf.set(header20, 0);
  buf.set(stored, 20);
  return xxh32(buf, SAVE_SEED);
}

export function rawChecksum(raw: Uint8Array): number {
  return xxh32(raw, RAW_SEED);
}

/** Wraps a payload in the envelope. `raw` is the uncompressed canonical payload, `stored` what is written. */
export function wrapEnvelope(raw: Uint8Array, stored: Uint8Array, gzip: boolean): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES + stored.length);
  const dv = new DataView(out.buffer);
  SAVE_MAGIC.forEach((b, i) => dv.setUint8(i, b));
  dv.setUint16(4, ENVELOPE_VERSION, true);
  dv.setUint16(6, gzip ? FLAG_GZIP : 0, true);
  dv.setUint32(8, stored.length, true);
  dv.setUint32(12, raw.length, true);
  dv.setUint32(16, rawChecksum(raw), true);
  dv.setUint32(20, outerChecksum(out.subarray(0, 20), stored), true);
  out.set(stored, HEADER_BYTES);
  return out;
}

export interface Envelope {
  readonly stored: Uint8Array;
  readonly gzip: boolean;
  readonly rawLength: number;
  readonly rawChecksum: number;
}

/** Validates the envelope header and outer checksum. */
export function unwrapEnvelope(file: Uint8Array): Envelope {
  if (file.length < HEADER_BYTES) throw new LoadError('truncated', `file has ${file.length} bytes, the header alone needs ${HEADER_BYTES}`);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (!SAVE_MAGIC.every((b, i) => dv.getUint8(i) === b)) throw new LoadError('bad-magic', 'not a Virtual Metropolis save file');
  const env = dv.getUint16(4, true);
  if (env !== ENVELOPE_VERSION) throw new LoadError('unsupported-envelope', `envelope version ${env} is not supported (expected ${ENVELOPE_VERSION})`);
  const flags = dv.getUint16(6, true);
  if ((flags & ~FLAG_GZIP) !== 0) throw new LoadError('bad-flags', `unknown flag bits 0x${flags.toString(16)}`);
  const len = dv.getUint32(8, true);
  if (HEADER_BYTES + len !== file.length) throw new LoadError('length-mismatch', `header says ${len} payload bytes, file has ${file.length - HEADER_BYTES}`);
  const stored = file.subarray(HEADER_BYTES);
  const expected = dv.getUint32(20, true);
  const actual = outerChecksum(file.subarray(0, 20), stored);
  if (expected !== actual) throw new LoadError('checksum-mismatch', `checksum 0x${actual.toString(16)} != recorded 0x${expected.toString(16)}`);
  return { stored, gzip: (flags & FLAG_GZIP) !== 0, rawLength: dv.getUint32(12, true), rawChecksum: dv.getUint32(16, true) };
}

export async function saveGame(
  kernel: Kernel,
  meta: SaveMeta,
  compressor: Compressor | null,
  options: Pick<LoadOptions, 'maxRawBytes'> = {},
): Promise<Uint8Array> {
  if (meta.gameVersion.length > MAX_GAME_VERSION_LENGTH) throw new RangeError(`gameVersion longer than ${MAX_GAME_VERSION_LENGTH}`);
  const maxRaw = options.maxRawBytes ?? DEFAULT_MAX_RAW_BYTES;
  const payload: SavePayload = { schemaVersion: SAVE_SCHEMA_VERSION, gameVersion: meta.gameVersion, kernel: kernel.snapshot() };
  const raw = encodeCanonical(payload);
  if (raw.length > maxRaw) throw new RangeError(`save payload of ${raw.length} bytes exceeds ${maxRaw}`);
  const stored = compressor ? await compressor.compress(raw) : raw;
  return wrapEnvelope(raw, stored, compressor !== null);
}

/** Parses and validates a save file down to the payload (no kernel construction). */
export async function readPayload(file: Uint8Array, compressor: Compressor | null, options: LoadOptions = {}): Promise<SavePayload> {
  const maxRaw = options.maxRawBytes ?? DEFAULT_MAX_RAW_BYTES;
  const env = unwrapEnvelope(file);
  if (env.rawLength > maxRaw) throw new LoadError('too-large', `uncompressed payload of ${env.rawLength} bytes exceeds the limit of ${maxRaw}`);
  let raw = env.stored;
  if (env.gzip) {
    if (!compressor) throw new LoadError('no-decompressor', 'the save is compressed but no decompressor was provided');
    try {
      // The declared rawLength is the cap: a bomb that lies about it is cut off at that size.
      raw = await compressor.decompress(env.stored, env.rawLength);
    } catch (e) {
      throw new LoadError('decompress-failed', 'gzip payload could not be decompressed within the declared size', e);
    }
  }
  if (raw.length !== env.rawLength) throw new LoadError('raw-length-mismatch', `payload is ${raw.length} bytes, header declares ${env.rawLength}`);
  if (rawChecksum(raw) !== env.rawChecksum) throw new LoadError('raw-checksum-mismatch', 'uncompressed payload does not match its checksum');
  let value: unknown;
  try {
    value = decodeCanonical(raw);
  } catch (e) {
    if (e instanceof DecodeError) throw new LoadError('decode-failed', e.message, e);
    throw e;
  }
  const p = value as Partial<SavePayload> | null;
  const shapeOk =
    p !== null &&
    typeof p === 'object' &&
    Number.isSafeInteger(p.schemaVersion) &&
    (p.schemaVersion as number) >= 1 &&
    typeof p.gameVersion === 'string' &&
    p.gameVersion.length <= MAX_GAME_VERSION_LENGTH &&
    typeof p.kernel === 'object' &&
    p.kernel !== null;
  if (!shapeOk) throw new LoadError('bad-payload', 'payload is not { schemaVersion: integer >= 1, gameVersion: string <= 64, kernel }');
  const v = p.schemaVersion as number;
  if (v > SAVE_SCHEMA_VERSION) throw new LoadError('unsupported-version', `save schema ${v} is newer than ${SAVE_SCHEMA_VERSION}`);
  if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);
  return p as SavePayload;
}

export async function loadGame(file: Uint8Array, systems: readonly AnySystem[], compressor: Compressor | null, options: LoadOptions = {}): Promise<Kernel> {
  const payload = await readPayload(file, compressor, options);
  try {
    return Kernel.restore(payload.kernel, { systems, dev: options.dev ?? false });
  } catch (e) {
    if (e instanceof KernelError) {
      const code: LoadErrorCode = e.code === 'unsupported-version' || e.code === 'migration-required' ? e.code : 'corrupt-snapshot';
      throw new LoadError(code, e.message, e);
    }
    // A system's restore() rejected the data: still a structured load failure, with the cause attached.
    throw new LoadError('corrupt-snapshot', `system state rejected: ${(e as Error).message}`, e);
  }
}
