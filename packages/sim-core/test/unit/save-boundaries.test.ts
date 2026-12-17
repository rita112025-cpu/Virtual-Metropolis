// Exact boundaries, payload shapes and error mapping of the save envelope (mutation-testing gaps).
import { describe, expect, it } from 'vitest';
import { encodeCanonical } from '../../src/kernel/canonical.js';
import { Kernel } from '../../src/kernel/kernel.js';
import { defineSystem, type AnySystem } from '../../src/kernel/system.js';
import {
  DEFAULT_MAX_RAW_BYTES,
  HEADER_BYTES,
  LoadError,
  loadGame,
  readPayload,
  saveGame,
  unwrapEnvelope,
  wrapEnvelope,
} from '../../src/save/save.js';
import { toySystems } from '../support/toy-systems.js';

const META = { gameVersion: 'b' };

async function file(ticks = 30): Promise<{ k: Kernel; bytes: Uint8Array }> {
  const k = Kernel.create({ seed: 5n, systems: toySystems() });
  k.run(ticks);
  return { k, bytes: await saveGame(k, META, null) };
}

async function failure(p: Promise<unknown>): Promise<LoadError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof LoadError) return e;
    throw e;
  }
  throw new Error('expected a LoadError');
}

const rewrap = (payload: unknown): Uint8Array => {
  const raw = encodeCanonical(payload);
  return wrapEnvelope(raw, raw, false);
};

describe('envelope boundaries', () => {
  it('a file one byte shorter than the header is truncated; exactly the header is parsed further', async () => {
    expect(HEADER_BYTES).toBe(24);
    const empty = wrapEnvelope(new Uint8Array(0), new Uint8Array(0), false);
    expect(empty.length).toBe(HEADER_BYTES);
    const e1 = await failure(loadGame(empty.slice(0, HEADER_BYTES - 1), toySystems(), null));
    expect(e1.code).toBe('truncated');
    expect(e1.message).toMatch(/file has 23 bytes, the header alone needs 24/);
    const e2 = await failure(loadGame(empty, toySystems(), null));
    expect(e2.code).toBe('decode-failed'); // header fine, payload empty
  });

  it('length mismatch reports both numbers', async () => {
    const { bytes } = await file();
    const longer = new Uint8Array(bytes.length + 2);
    longer.set(bytes);
    const e = await failure(loadGame(longer, toySystems(), null));
    expect(e.code).toBe('length-mismatch');
    expect(e.message).toMatch(new RegExp(`header says ${bytes.length - HEADER_BYTES} payload bytes, file has ${bytes.length - HEADER_BYTES + 2}`));
  });

  it('messages for magic, envelope version, flags and checksum', async () => {
    const { bytes } = await file();
    const set = (i: number, v: number): Uint8Array => Object.assign(bytes.slice(), { [i]: v });
    await expect(loadGame(set(0, 0), toySystems(), null)).rejects.toThrow(/not a Virtual Metropolis save file/);
    await expect(loadGame(set(4, 9), toySystems(), null)).rejects.toThrow(/envelope version 9 is not supported \(expected 1\)/);
    await expect(loadGame(set(6, 4), toySystems(), null)).rejects.toThrow(/unknown flag bits 0x4/);
    await expect(loadGame(set(bytes.length - 1, (bytes[bytes.length - 1] as number) ^ 1), toySystems(), null)).rejects.toThrow(/checksum 0x[0-9a-f]+ != recorded 0x[0-9a-f]+/);
  });
});

describe('size limits are inclusive', () => {
  it('saveGame: a payload exactly at maxRawBytes is written, one byte more is refused', async () => {
    const { k, bytes } = await file();
    const raw = unwrapEnvelope(bytes).rawLength;
    await expect(saveGame(k, META, null, { maxRawBytes: raw })).resolves.toBeInstanceOf(Uint8Array);
    await expect(saveGame(k, META, null, { maxRawBytes: raw - 1 })).rejects.toThrow(new RegExp(`save payload of ${raw} bytes exceeds ${raw - 1}`));
    expect(DEFAULT_MAX_RAW_BYTES).toBe(256 * 1024 * 1024);
  });

  it('loadGame: rawLength exactly at the limit loads, above it is too-large with both numbers', async () => {
    const { bytes } = await file();
    const raw = unwrapEnvelope(bytes).rawLength;
    await expect(loadGame(bytes, toySystems(), null, { maxRawBytes: raw })).resolves.toBeInstanceOf(Kernel);
    const e = await failure(loadGame(bytes, toySystems(), null, { maxRawBytes: raw - 1 }));
    expect(e.code).toBe('too-large');
    expect(e.message).toMatch(new RegExp(`uncompressed payload of ${raw} bytes exceeds the limit of ${raw - 1}`));
  });

  it('gameVersion of exactly 64 characters is accepted, 65 refused on save and on load', async () => {
    const { k } = await file();
    const ok = await saveGame(k, { gameVersion: 'v'.repeat(64) }, null);
    expect((await readPayload(ok, null)).gameVersion).toHaveLength(64);
    await expect(saveGame(k, { gameVersion: 'v'.repeat(65) }, null)).rejects.toThrow(/gameVersion longer than 64/);
    const payload = await readPayload(ok, null);
    const e = await failure(readPayload(rewrap({ ...payload, gameVersion: 'v'.repeat(65) }), null));
    expect(e.code).toBe('bad-payload');
  });
});

describe('payload shape and decoding errors', () => {
  it('undecodable bytes are decode-failed with the decoder message', async () => {
    const raw = Uint8Array.from([99]);
    const e = await failure(readPayload(wrapEnvelope(raw, raw, false), null));
    expect(e.code).toBe('decode-failed');
    expect(e.message).toMatch(/unknown value tag 99/);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a string', 'save'],
    ['a number', 1],
    ['an array', [1, 1, {}]],
    ['kernel null', { schemaVersion: 1, gameVersion: 'x', kernel: null }],
    ['kernel a number', { schemaVersion: 1, gameVersion: 'x', kernel: 5 }],
    ['kernel missing', { schemaVersion: 1, gameVersion: 'x' }],
    ['schemaVersion a string', { schemaVersion: '1', gameVersion: 'x', kernel: {} }],
    ['schemaVersion 0', { schemaVersion: 0, gameVersion: 'x', kernel: {} }],
    ['gameVersion missing', { schemaVersion: 1, kernel: {} }],
  ])('a payload that is %s is bad-payload', async (_n, payload) => {
    const e = await failure(readPayload(rewrap(payload), null));
    expect(e.code).toBe('bad-payload');
    expect(e.message).toMatch(/payload is not \{ schemaVersion: integer >= 1, gameVersion: string <= 64, kernel \}/);
  });

  it('a newer schema names both versions', async () => {
    const { bytes } = await file();
    const payload = await readPayload(bytes, null);
    await expect(readPayload(rewrap({ ...payload, schemaVersion: 2 }), null)).rejects.toThrow(/save schema 2 is newer than 1/);
  });
});

describe('kernel error mapping in loadGame', () => {
  const bumped = (systems: AnySystem[], version: number): AnySystem[] => systems.map((s) => ({ ...s, version }));

  it('a system snapshot older than the code is migration-required; newer is unsupported-version', async () => {
    const { bytes } = await file();
    const older = await failure(loadGame(bytes, bumped(toySystems(), 2), null));
    expect(older.code).toBe('migration-required');
    expect(older.message).toMatch(/needs migration to 2/);
    const payload = await readPayload(bytes, null);
    const newer = {
      ...payload,
      kernel: { ...payload.kernel, systems: Object.fromEntries(Object.entries(payload.kernel.systems).map(([id, s]) => [id, { ...s, version: 3 }])) },
    };
    const e = await failure(loadGame(rewrap(newer), toySystems(), null));
    expect(e.code).toBe('unsupported-version');
  });

  it('other kernel errors become corrupt-snapshot with the kernel message and the cause attached', async () => {
    const { bytes } = await file();
    const e = await failure(loadGame(bytes, [toySystems()[0] as AnySystem], null)); // population missing
    expect(e.code).toBe('corrupt-snapshot');
    expect(e.message).toMatch(/snapshot systems \{.*\} != configured \{weather\}/);
    expect((e.detail as Error).name).toBe('KernelError');
  });

  it("a system's own restore() failure is corrupt-snapshot prefixed 'system state rejected'", async () => {
    const { bytes } = await file();
    const picky = defineSystem<null>({
      id: 'weather',
      version: 1,
      publishes: [{ field: 'temp', cadence: 'daily' }],
      reads: [],
      steps: [],
      init: () => null,
      publishAll: (_s, p) => p('temp', 0),
      snapshot: () => null,
      restore: () => {
        throw new TypeError('nope');
      },
    });
    const e = await failure(loadGame(bytes, [picky, toySystems()[1] as AnySystem], null));
    expect(e.code).toBe('corrupt-snapshot');
    expect(e.message).toBe('system state rejected: nope');
    expect(e.detail).toBeInstanceOf(TypeError);
  });

  it('the dev option reaches the restored kernel', async () => {
    const { bytes } = await file();
    const dev = await loadGame(bytes, toySystems(), null, { dev: true });
    const prod = await loadGame(bytes, toySystems(), null);
    expect((dev as unknown as { dev: boolean }).dev).toBe(true);
    expect((prod as unknown as { dev: boolean }).dev).toBe(false);
  });
});
