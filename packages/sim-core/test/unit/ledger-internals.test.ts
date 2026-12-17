// Targeted tests for ledger logic that the behavioural suites reach only indirectly (mutation-testing gaps):
// invariant checks on a deliberately corrupted live ledger, handle resolution boundaries, journal edge
// cases, zero-amount no-ops, snapshot aliasing and capacity management.
import { describe, expect, it } from 'vitest';
import { Ledger, LedgerError, MAX_GEN, SLOT_BITS } from '../../src/kernel/ledger.js';
import { AccountKind, FirmSector } from '../../src/kernel/ledger-reasons.js';
import { cents } from '../../src/math/money.js';

const c = cents;

/** White-box access to the private SoA arrays, used only to corrupt state for invariant tests. */
interface Guts {
  kind: Uint8Array;
  openFlag: Uint8Array;
  gen: Uint32Array;
  bal: Float64Array;
  liab: Float64Array;
  count: number;
}
const guts = (l: Ledger): Guts => l as unknown as Guts;

function funded(): { l: Ledger; hh: number; firm: number; closed: number } {
  const l = new Ledger({ initialCapacity: 8 });
  const hh = l.openAccount(AccountKind.Household);
  const firm = l.openAccount(AccountKind.Firm, FirmSector.Industry);
  const closed = l.openAccount(AccountKind.Household);
  l.transfer(l.outsideWorld, hh, c(500), 'hh.immigrate');
  l.transfer(l.outsideWorld, firm, c(300), 'firm.open');
  l.closeAccount(closed);
  return { l, hh, firm, closed };
}

describe('checkInvariants detects each corruption on a live ledger', () => {
  it('is empty for a healthy ledger', () => {
    expect(funded().l.checkInvariants()).toEqual([]);
  });

  it.each<[string, (g: Guts, ids: { hh: number; firm: number; closed: number }) => void, RegExp]>([
    ['money held by a closed slot', (g, ids) => void (g.bal[ids.closed % SLOT_BITS] = 7), /closed slot 6 holds 7/],
    ['a non-integer balance', (g, ids) => void (g.bal[ids.hh] = 0.5), /slot 4 balance 0.5 is not a safe integer/],
    ['a negative household', (g, ids) => void (g.bal[ids.hh] = -1), /slot 4 \(kind 2\) is negative: -1/],
    ['a negative firm', (g, ids) => void (g.bal[ids.firm] = -3), /slot 5 \(kind 3\) is negative: -3/],
    ['a negative liability', (g, ids) => void (g.liab[ids.firm] = -2), /slot 5 has negative liability/],
  ])('%s', (_n, corrupt, message) => {
    const { l, hh, firm, closed } = funded();
    corrupt(guts(l), { hh, firm, closed });
    const problems = l.checkInvariants();
    expect(problems.some((p) => message.test(p)), problems.join(' | ')).toBe(true);
  });

  it('reports the exact non-zero total, and internal != boundary separately', () => {
    const { l, hh } = funded();
    guts(l).bal[hh] = 503; // +3 from nowhere
    const problems = l.checkInvariants();
    expect(problems).toContain('INV-MONEY: sum of all balances is 3, expected 0');
    expect(problems).toContain('INV-MONEY: internal total != boundary net inflow');
  });

  it('a negative city or boundary account is not an invariant violation', () => {
    const { l } = funded();
    l.transfer(l.city, l.outsideWorld, c(1_000), 'city.maintenance');
    expect(l.balance(l.city)).toBe(-1_000);
    expect(l.checkInvariants()).toEqual([]);
  });
});

describe('totals only count open accounts', () => {
  it('totalAll / internalTotal / boundaryNetInflow ignore residual data in closed slots', () => {
    const { l, closed } = funded();
    expect(l.totalAll()).toBe(0);
    expect(l.internalTotal()).toBe(800);
    expect(l.boundaryNetInflow()).toBe(800);
    guts(l).bal[closed % SLOT_BITS] = 1_000_000; // closed slot: must be ignored by the totals
    expect(l.totalAll()).toBe(0);
    expect(l.internalTotal()).toBe(800);
  });

  it('internalTotal excludes boundary accounts but includes city and landlords', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(100), 'hh.immigrate');
    l.transfer(hh, l.landlords, c(30), 'rent');
    l.transfer(l.bondholders, l.city, c(50), 'bond.issue');
    expect(l.internalTotal()).toBe(150);
    expect(l.boundaryNetInflow()).toBe(150);
    expect(l.balance(l.outsideWorld)).toBe(-100);
    expect(l.balance(l.bondholders)).toBe(-50);
  });
});

describe('handle resolution boundaries', () => {
  it('isOpen is false for negative, fractional, past-the-end, closed and stale handles, true for open ones', () => {
    const { l, hh, closed } = funded();
    const count = guts(l).count;
    expect(l.isOpen(hh)).toBe(true);
    expect(l.isOpen(0)).toBe(true); // city, slot 0
    for (const bad of [-1, 0.5, count, count + 1, closed, Number.NaN]) expect(l.isOpen(bad), `id ${bad}`).toBe(false);
    expect(l.isOpen(count - 1)).toBe(false); // last slot is the closed one
    const reopened = l.openAccount(AccountKind.Household); // reuses the closed slot under gen 1
    expect(l.isOpen(reopened)).toBe(true);
    expect(l.isOpen(closed)).toBe(false); // stale: same slot, gen 0
  });

  it.each<[string, number, string]>([
    ['negative id', -1, 'unknown-account'],
    ['fractional id', 4.5, 'unknown-account'],
    ['id equal to count', 7, 'unknown-account'],
    ['NaN', Number.NaN, 'unknown-account'],
  ])('balance(%s) -> %s', (_n, id, code) => {
    const { l } = funded();
    expect(guts(l).count).toBe(7);
    let got = '';
    try {
      l.balance(id);
    } catch (e) {
      got = (e as LedgerError).code;
    }
    expect(got).toBe(code);
  });

  it('the last valid slot resolves (boundary of s < count)', () => {
    const l = new Ledger({ initialCapacity: 8 });
    const last = l.openAccount(AccountKind.Household);
    expect(last).toBe(guts(l).count - 1);
    expect(l.balance(last)).toBe(0);
  });
});

describe('journal edge cases', () => {
  it('returns entries in order while the ring is not yet full, and is absent when journalSize is 0', () => {
    const l = new Ledger({ journalSize: 5 });
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(1), 'hh.immigrate');
    l.transfer(l.outsideWorld, hh, c(2), 'hh.immigrate');
    expect(l.recentTransfers()).toEqual([
      { seq: 0, from: l.outsideWorld, to: hh, amount: 1, reason: 'hh.immigrate' },
      { seq: 1, from: l.outsideWorld, to: hh, amount: 2, reason: 'hh.immigrate' },
    ]);
    const off = new Ledger({ journalSize: 0 });
    off.transfer(off.outsideWorld, off.city, c(1), 'init.city');
    expect(off.recentTransfers()).toEqual([]);
    expect((off as unknown as { journal: unknown }).journal).toBeNull();
  });

  it('a ring of size 1 keeps only the latest transfer', () => {
    const l = new Ledger({ journalSize: 1 });
    for (let i = 1; i <= 3; i++) l.transfer(l.outsideWorld, l.city, c(i), 'init.city');
    expect(l.recentTransfers().map((e) => [e.seq, e.amount])).toEqual([[2, 3]]);
  });

  it('zero-amount and fully-unpaid transfers move nothing and record nothing', () => {
    const l = new Ledger({ journalSize: 8 });
    const hh = l.openAccount(AccountKind.Household);
    const firm = l.openAccount(AccountKind.Firm, FirmSector.Office);
    l.transfer(l.outsideWorld, hh, c(0), 'hh.immigrate');
    expect(l.transferUpTo(hh, l.landlords, c(40), 'rent')).toEqual({ paid: 0, unpaid: 40 });
    expect(l.transferCapped(firm, hh, c(9), 'wage')).toBe(0);
    expect(l.recentTransfers()).toEqual([]);
    expect(l.periodFlow('hh.immigrate')).toBe(0);
    expect(l.periodFlow('rent')).toBe(0);
    expect(l.liability(firm)).toBe(9);
  });

  it('transferCapped books no liability when fully paid', () => {
    const l = new Ledger();
    const firm = l.openAccount(AccountKind.Firm, FirmSector.Office);
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, firm, c(100), 'firm.open');
    expect(l.transferCapped(firm, hh, c(100), 'wage')).toBe(100);
    expect(l.liability(firm)).toBe(0);
    expect(Object.is(l.liability(firm), 0)).toBe(true);
  });
});

describe('snapshot isolation', () => {
  it('snapshot arrays and periodFlows are copies, not views of live state', () => {
    const { l, hh } = funded();
    const s = l.snapshot();
    (s.balance as Float64Array)[hh] = 99_999;
    (s.periodFlows as Float64Array).fill(123);
    (s.freeList as number[]).push(42);
    expect(l.balance(hh)).toBe(500);
    expect(l.periodFlow('hh.immigrate')).toBe(500);
    expect(l.snapshot().freeList).not.toContain(42);
  });

  it('closePeriod returns the finished period and starts a fresh zeroed one', () => {
    const { l } = funded();
    const closed = l.closePeriod();
    closed.fill(7); // must not leak into the new period
    expect(l.periodFlow('hh.immigrate')).toBe(0);
    expect(l.periodFlow('firm.open')).toBe(0);
  });
});

describe('capacity management', () => {
  it('maxSlots accepts 4 and 2^24, rejects 3, 2^24 + 1 and non-integers', () => {
    expect(() => new Ledger({ maxSlots: 4 })).not.toThrow();
    expect(() => new Ledger({ maxSlots: SLOT_BITS, initialCapacity: 8 })).not.toThrow();
    for (const bad of [3, SLOT_BITS + 1, 6.5, Number.NaN]) expect(() => new Ledger({ maxSlots: bad }), `maxSlots ${bad}`).toThrow(LedgerError);
  });

  it('initial capacity never exceeds maxSlots, and growth stops exactly at maxSlots', () => {
    const l = new Ledger({ maxSlots: 10, initialCapacity: 1024 });
    expect(guts(l).kind.length).toBe(10);
    const g = new Ledger({ maxSlots: 10, initialCapacity: 8 });
    for (let i = 0; i < 4; i++) g.openAccount(AccountKind.Household); // fills 8 slots exactly
    expect(guts(g).kind.length).toBe(8); // no premature growth while not full
    g.openAccount(AccountKind.Household); // 9th slot: grow to min(10, 12) = 10
    expect(guts(g).kind.length).toBe(10);
    g.openAccount(AccountKind.Household);
    expect(() => g.openAccount(AccountKind.Household)).toThrow(/capacity \(10\) exhausted/);
  });

  it('a household account never stores a sector even if one is passed', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household as never, FirmSector.Office as never);
    expect(l.snapshot().sector[hh]).toBe(FirmSector.None);
  });

  it('closing a slot whose generation reached MAX_GEN retires it instead of wrapping', () => {
    const l = new Ledger({ initialCapacity: 8 });
    const h = l.openAccount(AccountKind.Household);
    const s = l.snapshot();
    const restored = Ledger.restore({ ...s, gen: Object.assign(s.gen.slice(), { [h]: MAX_GEN }) });
    restored.closeAccount(MAX_GEN * SLOT_BITS + h);
    expect(restored.snapshot().gen[h]).toBe(MAX_GEN); // not wrapped to 0
  });
});

describe('error messages name the offending account and reason', () => {
  it.each<[string, (l: Ledger, hh: number) => void, RegExp]>([
    ['unknown reason', (l, hh) => l.transfer(hh, l.city, c(1), 'gift'), /unknown ledger reason 'gift'/],
    ['invalid amount', (l, hh) => l.transfer(l.outsideWorld, hh, -5 as never, 'hh.immigrate'), /amount -5 must be a non-negative safe integer/],
    ['self transfer', (l, hh) => l.transfer(hh, hh, c(1), 'hh.split'), /transfer from account 4 to itself/],
    ['wrong payer kind', (l, hh) => l.transfer(l.city, hh, c(1), 'hh.immigrate'), /'hh\.immigrate' cannot be paid by account 0 \(kind 1, sector 0\)/],
    ['wrong payee kind', (l, hh) => l.transfer(hh, l.landlords, c(1), 'tax.income'), /'tax\.income' cannot be received by account 1 \(kind 4, sector 0\)/],
    ['insufficient funds', (l, hh) => l.transfer(hh, l.city, c(1_000), 'tax.income'), /account 4 has 500, needs 1000 for tax\.income/],
    ['closing with a balance', (l, hh) => l.closeAccount(hh), /account 4 has balance 500; transfer it out first/],
    ['closing a singleton', (l) => l.closeAccount(l.city), /cannot close singleton account 0/],
    ['opening a singleton kind', (l) => l.openAccount(AccountKind.City as never), /account kind 1 is a singleton created by the ledger/],
    ['firm without a sector', (l) => l.openAccount(AccountKind.Firm, FirmSector.None as never), /firm accounts need a sector/],
    ['capped payment by a household', (l, hh) => l.transferCapped(hh, l.city, c(1), 'tax.income'), /transferCapped is only for firm payers/],
    ['periodFlow of an unknown reason', (l) => l.periodFlow('nope'), /unknown ledger reason 'nope'/],
    ['closed account', (l) => {
      const x = l.openAccount(AccountKind.Household);
      l.closeAccount(x);
      const y = l.openAccount(AccountKind.Household); // same slot, next generation
      l.closeAccount(y);
      l.balance(y);
    }, /is stale/],
  ])('%s', (_n, act, message) => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(500), 'hh.immigrate');
    expect(() => act(l, hh)).toThrow(message);
  });

  it('overflow is reported as such and leaves no partial state', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(Number.MAX_SAFE_INTEGER - 1), 'hh.immigrate');
    let err: LedgerError | undefined;
    try {
      l.transfer(l.outsideWorld, hh, c(5), 'hh.immigrate');
    } catch (e) {
      err = e as LedgerError;
    }
    expect(err?.code).toBe('overflow');
    expect(err?.message).toMatch(/transfer of 5 would overflow/);
    expect(l.periodFlow('hh.immigrate')).toBe(Number.MAX_SAFE_INTEGER - 1);
  });
});
