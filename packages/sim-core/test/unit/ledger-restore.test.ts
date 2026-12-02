import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Ledger, LedgerError, MAX_GEN, SLOT_BITS, type LedgerSnapshot } from '../../src/kernel/ledger.js';
import { AccountKind, FirmSector, REASONS } from '../../src/kernel/ledger-reasons.js';
import { cents } from '../../src/math/money.js';

const c = cents;

/** A small but non-trivial ledger: households, firms (one with liability), closed slots on the free list. */
function sample(): Ledger {
  const l = new Ledger({ initialCapacity: 8 });
  l.transfer(l.outsideWorld, l.city, c(1_000_000), 'init.city');
  const h1 = l.openAccount(AccountKind.Household);
  const h2 = l.openAccount(AccountKind.Household);
  const f1 = l.openAccount(AccountKind.Firm, FirmSector.Commerce);
  const f2 = l.openAccount(AccountKind.Firm, FirmSector.Office);
  l.transfer(l.outsideWorld, h1, c(5000), 'hh.immigrate');
  l.transfer(l.outsideWorld, h2, c(700), 'hh.immigrate');
  l.transfer(l.outsideWorld, f1, c(300), 'firm.open');
  l.transferCapped(f1, h1, c(450), 'wage'); // f1 liability 150
  l.transfer(h2, l.outsideWorld, c(700), 'hh.emigrate');
  l.closeAccount(h2);
  l.transfer(f2, l.outsideWorld, c(0), 'firm.close');
  l.closeAccount(f2);
  return l;
}

type Mut = (s: LedgerSnapshot) => LedgerSnapshot;
const setU8 = (a: Uint8Array, i: number, v: number): Uint8Array => {
  const b = a.slice();
  b[i] = v;
  return b;
};
const setF64 = (a: Float64Array, i: number, v: number): Float64Array => {
  const b = a.slice();
  b[i] = v;
  return b;
};

describe('Ledger.restore rejects every structural corruption (table-driven, ROADMAP P18)', () => {
  const base = sample().snapshot();
  const openHousehold = 4; // h1
  const openFirm = 6; // f1 (has liability)
  const closedSlot = base.freeList[0] as number;

  const cases: Array<[string, Mut]> = [
    ['count below the singleton block', (s) => ({ ...s, count: 3 })],
    ['count not an integer', (s) => ({ ...s, count: 4.5 })],
    ['array length mismatch', (s) => ({ ...s, gen: s.gen.slice(0, s.count - 1) })],
    ['periodFlows length mismatch', (s) => ({ ...s, periodFlows: new Float64Array(3) })],
    ['singleton kind changed', (s) => ({ ...s, kind: setU8(s.kind, 0, AccountKind.Household) })],
    ['singleton closed', (s) => ({ ...s, open: setU8(s.open, 1, 0) })],
    ['open flag not 0/1', (s) => ({ ...s, open: setU8(s.open, openHousehold, 2) })],
    ['open slot with invalid kind', (s) => ({ ...s, kind: setU8(s.kind, openHousehold, 9) })],
    ['open slot posing as a singleton kind', (s) => ({ ...s, kind: setU8(s.kind, openHousehold, AccountKind.City) })],
    ['household with a sector', (s) => ({ ...s, sector: setU8(s.sector, openHousehold, FirmSector.Office) })],
    ['firm with invalid sector', (s) => ({ ...s, sector: setU8(s.sector, openFirm, 7) })],
    ['household with liability', (s) => ({ ...s, liability: setF64(s.liability, openHousehold, 5) })],
    ['negative liability', (s) => ({ ...s, liability: setF64(s.liability, openFirm, -1) })],
    ['fractional balance', (s) => ({ ...s, balance: setF64(s.balance, openHousehold, 0.5) })],
    ['money from nowhere (INV-MONEY)', (s) => ({ ...s, balance: setF64(s.balance, openHousehold, (s.balance[openHousehold] as number) + 1) })],
    ['closed slot with residual kind', (s) => ({ ...s, kind: setU8(s.kind, closedSlot, AccountKind.Household) })],
    ['closed slot with residual balance', (s) => ({ ...s, balance: setF64(s.balance, closedSlot, 1) })],
    ['generation above MAX_GEN', (s) => ({ ...s, gen: Object.assign(s.gen.slice(), { [openHousehold]: MAX_GEN + 1 }) })],
    ['freeList lists an open slot', (s) => ({ ...s, freeList: [...s.freeList, openHousehold] })],
    ['freeList duplicates a slot', (s) => ({ ...s, freeList: [...s.freeList, closedSlot] })],
    ['freeList entry out of range', (s) => ({ ...s, freeList: [...s.freeList, s.count + 3] })],
    ['freeList lists a singleton', (s) => ({ ...s, freeList: [...s.freeList, 0] })],
    ['closed slot missing from freeList and not retired', (s) => ({ ...s, freeList: s.freeList.slice(1) })],
    ['negative period flow', (s) => ({ ...s, periodFlows: setF64(s.periodFlows, 0, -1) })],
    ['non-integer period flow', (s) => ({ ...s, periodFlows: setF64(s.periodFlows, 0, 0.25) })],
    ['negative writtenOff', (s) => ({ ...s, writtenOff: -1 })],
    ['count above maxSlots', (s) => ({ ...s, count: SLOT_BITS + 1 })],
  ];

  it('the unmodified sample restores', () => {
    expect(() => Ledger.restore(base)).not.toThrow();
  });

  it.each(cases)('%s -> corrupt-snapshot', (_name, mutate) => {
    let code = 'no error';
    try {
      Ledger.restore(mutate(base));
    } catch (e) {
      code = e instanceof LedgerError ? e.code : `foreign ${(e as Error).name}`;
    }
    expect(code).toBe('corrupt-snapshot');
  });
});

// --- byte-level fuzz ------------------------------------------------------------------------------

/** Fixed little-endian layout of a snapshot (test-local; the real format lives in save/). */
function encode(s: LedgerSnapshot): Uint8Array {
  const n = s.count;
  const size = 4 + n * (1 + 1 + 1 + 4 + 8 + 8) + REASONS.length * 8 + 8 + 4 + s.freeList.length * 4;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, n, true);
  o += 4;
  for (const arr of [s.kind, s.sector, s.open]) for (let i = 0; i < n; i++) dv.setUint8(o++, arr[i] as number);
  for (let i = 0; i < n; i++, o += 4) dv.setUint32(o, s.gen[i] as number, true);
  for (const arr of [s.balance, s.liability]) for (let i = 0; i < n; i++, o += 8) dv.setFloat64(o, arr[i] as number, true);
  for (let i = 0; i < REASONS.length; i++, o += 8) dv.setFloat64(o, s.periodFlows[i] as number, true);
  dv.setFloat64(o, s.writtenOff, true);
  o += 8;
  dv.setUint32(o, s.freeList.length, true);
  o += 4;
  for (const f of s.freeList) {
    dv.setUint32(o, f, true);
    o += 4;
  }
  return out;
}

class DecodeError extends Error {}

function decode(bytes: Uint8Array): LedgerSnapshot {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const need = (k: number): void => {
    if (o + k > bytes.length) throw new DecodeError('truncated');
  };
  need(4);
  const n = dv.getUint32(o, true);
  o += 4;
  need(n * 23 + REASONS.length * 8 + 12);
  const u8 = (): Uint8Array => {
    const a = bytes.slice(o, o + n);
    o += n;
    return a;
  };
  const kind = u8();
  const sector = u8();
  const open = u8();
  const gen = new Uint32Array(n);
  for (let i = 0; i < n; i++, o += 4) gen[i] = dv.getUint32(o, true);
  const f64 = (len: number): Float64Array => {
    const a = new Float64Array(len);
    for (let i = 0; i < len; i++, o += 8) a[i] = dv.getFloat64(o, true);
    return a;
  };
  const balance = f64(n);
  const liability = f64(n);
  const periodFlows = f64(REASONS.length);
  const writtenOff = dv.getFloat64(o, true);
  o += 8;
  const fl = dv.getUint32(o, true);
  o += 4;
  need(fl * 4);
  const freeList: number[] = [];
  for (let i = 0; i < fl; i++, o += 4) freeList.push(dv.getUint32(o, true));
  if (o !== bytes.length) throw new DecodeError('trailing bytes');
  return { count: n, kind, sector, open, gen, balance, liability, periodFlows, writtenOff, freeList };
}

describe('Ledger.restore under random byte corruption (property)', () => {
  const original = sample();
  const bytes = encode(original.snapshot());

  it('round-trips through the test encoding', () => {
    expect(encode(Ledger.restore(decode(bytes)).snapshot())).toEqual(bytes);
  });

  it('a flipped byte yields corrupt-snapshot or a ledger that satisfies every invariant, never another error', () => {
    // Note: a flip into, say, a period-flow value can be structurally valid; detecting *any* change
    // is the save envelope's checksum job (P18), not the ledger's.
    let detected = 0;
    fc.assert(
      fc.property(fc.nat({ max: bytes.length - 1 }), fc.integer({ min: 1, max: 255 }), (pos, xor) => {
        const copy = bytes.slice();
        copy[pos] = (copy[pos] as number) ^ xor;
        let snap: LedgerSnapshot;
        try {
          snap = decode(copy);
        } catch (e) {
          if (e instanceof DecodeError) {
            detected++;
            return true;
          }
          throw e;
        }
        try {
          const restored = Ledger.restore(snap);
          return restored.checkInvariants().length === 0;
        } catch (e) {
          if (e instanceof LedgerError && e.code === 'corrupt-snapshot') {
            detected++;
            return true;
          }
          return false;
        }
      }),
      { seed: 424242, numRuns: 2000 },
    );
    expect(detected).toBeGreaterThan(1000); // most flips must be caught structurally
  });
});

describe('Ledger capacity and generation retirement', () => {
  it("throws 'capacity' instead of writing past the slot limit", () => {
    const l = new Ledger({ maxSlots: 6, initialCapacity: 4 });
    l.openAccount(AccountKind.Household);
    l.openAccount(AccountKind.Household);
    let code = '';
    try {
      l.openAccount(AccountKind.Household);
    } catch (e) {
      code = e instanceof LedgerError ? e.code : 'other';
    }
    expect(code).toBe('capacity');
    expect(l.checkInvariants()).toEqual([]);
    expect(() => new Ledger({ maxSlots: 3 })).toThrow(LedgerError);
    expect(() => new Ledger({ maxSlots: SLOT_BITS + 1 })).toThrow(LedgerError);
  });

  it('a slot whose generation is exhausted is retired, never reused, and its old handle stays dead', () => {
    const l = new Ledger({ initialCapacity: 8 });
    const h = l.openAccount(AccountKind.Household);
    const snap = l.snapshot();
    const gen = snap.gen.slice();
    gen[h] = MAX_GEN;
    const restored = Ledger.restore({ ...snap, gen });
    const exhausted = MAX_GEN * SLOT_BITS + h;
    expect(restored.isOpen(exhausted)).toBe(true);
    restored.closeAccount(exhausted);
    const next = restored.openAccount(AccountKind.Household);
    expect(next % SLOT_BITS).not.toBe(h); // retired slot is skipped
    expect(restored.isOpen(exhausted)).toBe(false);
    expect(() => restored.balance(exhausted)).toThrow(LedgerError);
    // the retired slot survives a further snapshot/restore cycle as "closed, not free, gen exhausted"
    const again = Ledger.restore(restored.snapshot());
    expect(again.checkInvariants()).toEqual([]);
    expect(again.snapshot().freeList).not.toContain(h);
  });
});
