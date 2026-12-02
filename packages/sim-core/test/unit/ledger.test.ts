import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Ledger, LedgerError, type AccountId } from '../../src/kernel/ledger.js';
import { AccountKind, FirmSector, REASONS, type Endpoint } from '../../src/kernel/ledger-reasons.js';
import { cents } from '../../src/math/money.js';
import { bytesEqual, canonicalBytes } from '../support/bytes.js';
import { TIER, bySize } from '../support/tier.js';

const MAX = Number.MAX_SAFE_INTEGER;
const c = cents;

/** Returns an open account satisfying the endpoint (creating household/firm accounts as needed). */
function accountFor(l: Ledger, e: Endpoint): AccountId {
  switch (e.kind) {
    case AccountKind.City:
      return l.city;
    case AccountKind.Landlords:
      return l.landlords;
    case AccountKind.OutsideWorld:
      return l.outsideWorld;
    case AccountKind.Bondholders:
      return l.bondholders;
    case AccountKind.Household:
      return l.openAccount(AccountKind.Household);
    default: {
      const sector = (e.sectors?.[0] ?? FirmSector.Industry) as Exclude<FirmSector, 0>;
      return l.openAccount(AccountKind.Firm, sector);
    }
  }
}

function fund(l: Ledger, id: AccountId, amount: number): void {
  const k = l.kindOf(id);
  if (k === AccountKind.Household) l.transfer(l.outsideWorld, id, c(amount), 'hh.immigrate');
  else if (k === AccountKind.Firm) l.transfer(l.outsideWorld, id, c(amount), 'firm.open');
  else if (k === AccountKind.Landlords) {
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(amount), 'hh.immigrate');
    l.transfer(hh, id, c(amount), 'rent');
  }
}

describe('Ledger: F1–F35 flow table', () => {
  it('has 34 ledger reasons (F1–F35 without boundary-only F18), each unique', () => {
    expect(REASONS.length).toBe(34);
    expect(new Set(REASONS.map((r) => r.code)).size).toBe(34);
    expect(REASONS.some((r) => r.code === 'dev.construct')).toBe(false);
  });

  it.each(REASONS.map((r) => [r.code, r] as const))('%s succeeds for every listed endpoint pair', (_code, rule) => {
    for (const fromE of rule.from) {
      for (const toE of rule.to) {
        const l = new Ledger();
        const from = accountFor(l, fromE);
        let to = accountFor(l, toE);
        if (to === from) to = accountFor(l, toE); // household -> household needs two accounts
        fund(l, from, 1000);
        l.transfer(from, to, c(250), rule.code);
        expect(l.periodFlow(rule.code)).toBeGreaterThanOrEqual(250);
        expect(l.checkInvariants()).toEqual([]);
      }
    }
  });

  it('rejects unknown reasons and endpoint/sector mismatches', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    const office = l.openAccount(AccountKind.Firm, FirmSector.Office);
    const shop = l.openAccount(AccountKind.Firm, FirmSector.Commerce);
    fund(l, hh, 1000);
    fund(l, shop, 1000);
    const code = (f: () => void): string => {
      try {
        f();
        return 'ok';
      } catch (e) {
        return e instanceof LedgerError ? e.code : 'other';
      }
    };
    expect(code(() => l.transfer(hh, l.city, c(1), 'gift'))).toBe('unknown-reason');
    expect(code(() => l.transfer(hh, office, c(1), 'consume.retail'))).toBe('endpoint-mismatch'); // retail goes to commerce only
    expect(code(() => l.transfer(shop, office, c(1), 'consume.retail'))).toBe('endpoint-mismatch'); // payer must be a household
    expect(code(() => l.transfer(l.city, hh, c(1), 'hh.immigrate'))).toBe('endpoint-mismatch'); // immigrate comes from outside
    const office2 = l.openAccount(AccountKind.Firm, FirmSector.Office);
    expect(code(() => l.transfer(office2, office, c(1), 'trade.service'))).toBe('endpoint-mismatch'); // office cannot buy S
    expect(code(() => l.transfer(office, office, c(1), 'trade.service'))).toBe('self-transfer');
    expect(code(() => l.transfer(shop, office, c(1), 'trade.service'))).toBe('ok');
    expect(code(() => l.transfer(l.outsideWorld, shop, c(1), 'trade.export'))).toBe('endpoint-mismatch'); // exports are G producers only
  });
});

describe('Ledger: balances and lifecycle', () => {
  it('opens accounts at zero; funding is always an explicit transfer', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    expect(l.balance(hh)).toBe(0);
    expect(l.internalTotal()).toBe(0);
    l.transfer(l.outsideWorld, hh, c(500), 'hh.immigrate');
    expect(l.internalTotal()).toBe(500);
    expect(l.boundaryNetInflow()).toBe(500);
    expect(l.totalAll()).toBe(0);
  });

  it('rejects invalid amounts, self transfers and unknown accounts', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    for (const bad of [-1, 0.5, Number.NaN, MAX + 1]) {
      expect(() => l.transfer(l.outsideWorld, hh, bad as never, 'hh.immigrate')).toThrow(LedgerError);
    }
    const hh2 = l.openAccount(AccountKind.Household);
    expect(() => l.transfer(hh, hh, c(0), 'hh.split')).toThrow(/itself/);
    expect(() => l.transfer(hh, 999, c(1), 'hh.split')).toThrow(/unknown account/);
    expect(() => l.balance(-1)).toThrow(LedgerError);
    l.transfer(hh, hh2, c(0), 'hh.split'); // zero is a valid no-op
    expect(l.periodFlow('hh.split')).toBe(0);
  });

  it('households cannot go negative; the city may overdraw', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(100), 'hh.immigrate');
    expect(() => l.transfer(hh, l.city, c(101), 'tax.income')).toThrow(/insufficient|has 100/);
    l.transfer(l.city, l.outsideWorld, c(10_000), 'city.maintenance');
    expect(l.balance(l.city)).toBe(-10_000);
    expect(l.checkInvariants()).toEqual([]);
  });

  it('transferCapped pays what a firm has and books the rest as liability', () => {
    const l = new Ledger();
    const firm = l.openAccount(AccountKind.Firm, FirmSector.Industry);
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, firm, c(300), 'firm.open');
    expect(l.transferCapped(firm, hh, c(500), 'wage')).toBe(300);
    expect(l.balance(firm)).toBe(0);
    expect(l.liability(firm)).toBe(200);
    expect(l.transferCapped(firm, hh, c(50), 'wage')).toBe(0);
    expect(l.liability(firm)).toBe(250);
    expect(() => l.transferCapped(hh, l.city, c(1), 'tax.income')).toThrow(/only for firm/);
    l.closeAccount(firm);
    expect(l.writtenOff()).toBe(250);
    expect(l.checkInvariants()).toEqual([]);
  });

  it('closing requires zero balance, frees the slot for reuse and rejects later use', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(10), 'hh.immigrate');
    expect(() => l.closeAccount(hh)).toThrow(/balance 10/);
    l.transfer(hh, l.outsideWorld, c(10), 'hh.emigrate');
    l.closeAccount(hh);
    expect(l.isOpen(hh)).toBe(false);
    expect(() => l.balance(hh)).toThrow(/closed/);
    expect(() => l.closeAccount(hh)).toThrow(/closed/);
    const reused = l.openAccount(AccountKind.Household);
    expect(reused % 2 ** 24).toBe(hh % 2 ** 24); // slot reused deterministically (LIFO)...
    expect(reused).not.toBe(hh); // ...under a new generation, so the old handle stays dead
    expect(() => l.closeAccount(l.city)).toThrow(/singleton/);
    expect(() => l.openAccount(AccountKind.City as never)).toThrow(/singleton/);
    expect(() => l.openAccount(AccountKind.Firm, FirmSector.None as never)).toThrow(/sector/);
  });

  it('grows past its initial capacity without losing balances', () => {
    const l = new Ledger({ initialCapacity: 8 });
    const ids: AccountId[] = [];
    for (let i = 0; i < 200; i++) {
      const id = l.openAccount(AccountKind.Household);
      l.transfer(l.outsideWorld, id, c(i + 1), 'hh.immigrate');
      ids.push(id);
    }
    ids.forEach((id, i) => expect(l.balance(id)).toBe(i + 1));
    expect(l.internalTotal()).toBe((200 * 201) / 2);
    expect(l.snapshot().count).toBe(204);
  });

  it('throws instead of overflowing the safe-integer range', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(MAX - 10), 'hh.immigrate');
    expect(() => l.transfer(l.outsideWorld, hh, c(100), 'hh.immigrate')).toThrow(/overflow/);
    expect(l.balance(hh)).toBe(MAX - 10); // failed transfer left no partial state
    expect(l.checkInvariants()).toEqual([]);
  });
});

describe('Ledger: stale handles, shortfalls, periods, journal', () => {
  it('a handle to a closed-then-reused slot is rejected as stale (ABA)', () => {
    const l = new Ledger();
    const old = l.openAccount(AccountKind.Household);
    l.closeAccount(old);
    const fresh = l.openAccount(AccountKind.Household); // same slot, next generation
    expect(fresh).not.toBe(old);
    expect(fresh % 2 ** 24).toBe(old % 2 ** 24);
    let code = '';
    try {
      l.transfer(l.outsideWorld, old, c(5), 'hh.immigrate');
    } catch (e) {
      code = e instanceof LedgerError ? e.code : 'other';
    }
    expect(code).toBe('stale-account');
    expect(l.isOpen(old)).toBe(false);
    l.transfer(l.outsideWorld, fresh, c(5), 'hh.immigrate');
    expect(l.balance(fresh)).toBe(5);
    expect(() => l.closeAccount(old)).toThrow(/stale/);
  });

  it('transferUpTo: household with 100 owing rent 150 pays 100, reports 50, never throws', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(100), 'hh.immigrate');
    const r = l.transferUpTo(hh, l.landlords, c(150), 'rent');
    expect(r).toEqual({ paid: 100, unpaid: 50 });
    expect(l.balance(hh)).toBe(0);
    expect(l.transferUpTo(hh, l.landlords, c(30), 'rent')).toEqual({ paid: 0, unpaid: 30 });
    expect(l.liability(hh)).toBe(0); // households keep arrears in population state, not in the ledger
    expect(l.transferUpTo(l.city, l.outsideWorld, c(999), 'city.maintenance')).toEqual({ paid: 999, unpaid: 0 }); // city may overdraw
    expect(() => l.transferUpTo(hh, l.landlords, c(1), 'gift')).toThrow(/unknown/);
    expect(l.checkInvariants()).toEqual([]);
  });

  it('periodFlow accumulates per reason until closePeriod resets it', () => {
    const l = new Ledger();
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(1000), 'hh.immigrate');
    l.transfer(hh, l.city, c(100), 'tax.income');
    l.transfer(hh, l.city, c(50), 'tax.income');
    expect(l.periodFlow('tax.income')).toBe(150);
    const closed = l.closePeriod();
    expect(closed[REASONS.findIndex((r) => r.code === 'tax.income')]).toBe(150);
    expect(l.periodFlow('tax.income')).toBe(0);
    expect(() => l.periodFlow('nope')).toThrow(LedgerError);
  });

  it('journal keeps the last N transfers in order when enabled, nothing when disabled', () => {
    const l = new Ledger({ journalSize: 3 });
    const hh = l.openAccount(AccountKind.Household);
    for (let i = 1; i <= 5; i++) l.transfer(l.outsideWorld, hh, c(i), 'hh.immigrate');
    expect(l.recentTransfers().map((e) => [e.seq, e.amount])).toEqual([
      [2, 3],
      [3, 4],
      [4, 5],
    ]);
    const off = new Ledger();
    off.transfer(off.outsideWorld, off.city, c(1), 'init.city');
    expect(off.recentTransfers()).toEqual([]);
  });
});

describe('Ledger: snapshot / restore', () => {
  function script(l: Ledger, step: number): void {
    // deterministic workload depending only on the step number
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(1000 + step), 'hh.immigrate');
    const firm = l.openAccount(AccountKind.Firm, FirmSector.Industry);
    l.transfer(l.outsideWorld, firm, c(10 * step), 'firm.open');
    l.transferCapped(firm, hh, c(25 * step), 'wage');
    l.transferUpTo(hh, l.landlords, c(700 + step), 'rent');
    l.transfer(firm, l.outsideWorld, l.balance(firm), 'firm.close');
    l.closeAccount(firm);
    if (step % 3 === 0) {
      l.transfer(hh, l.outsideWorld, l.balance(hh), 'hh.emigrate');
      l.closeAccount(hh);
    }
  }

  const bytesOf = (l: Ledger): Uint8Array => {
    const s = l.snapshot();
    return canonicalBytes({ ...s, freeList: s.freeList } as never);
  };

  it('snapshot -> restore -> continue equals an uninterrupted run (balances, gens, flows, writtenOff)', () => {
    const straight = new Ledger({ initialCapacity: 8 });
    for (let i = 1; i <= 40; i++) script(straight, i);

    const first = new Ledger({ initialCapacity: 8 });
    for (let i = 1; i <= 17; i++) script(first, i);
    const resumed = Ledger.restore(first.snapshot());
    for (let i = 18; i <= 40; i++) script(resumed, i);

    expect(bytesEqual(bytesOf(resumed), bytesOf(straight))).toBe(true);
    expect(resumed.periodFlow('wage')).toBe(straight.periodFlow('wage'));
    expect(resumed.writtenOff()).toBe(straight.writtenOff());
    expect(straight.writtenOff()).toBeGreaterThan(0);
  });

  it('two ledgers differing only in one period flow or in writtenOff serialize differently', () => {
    const a = new Ledger();
    const b = new Ledger();
    const ha = a.openAccount(AccountKind.Household);
    const hb = b.openAccount(AccountKind.Household);
    a.transfer(a.outsideWorld, ha, c(10), 'hh.immigrate');
    b.transfer(b.outsideWorld, hb, c(10), 'hh.immigrate');
    expect(bytesEqual(bytesOf(a), bytesOf(b))).toBe(true);
    a.transfer(ha, a.city, c(3), 'tax.income');
    b.transfer(hb, b.city, c(3), 'fee.utility'); // same balances, different reason
    expect(a.balance(ha)).toBe(b.balance(hb));
    expect(bytesEqual(bytesOf(a), bytesOf(b))).toBe(false);
  });

  it('restore rejects corrupt snapshots', () => {
    const s = new Ledger().snapshot();
    expect(() => Ledger.restore({ ...s, count: 3 })).toThrow(LedgerError);
    expect(() => Ledger.restore({ ...s, periodFlows: new Float64Array(2) })).toThrow(LedgerError);
    const badBalance = s.balance.slice();
    badBalance[0] = 5; // money from nowhere
    expect(() => Ledger.restore({ ...s, balance: badBalance })).toThrow(/INV-MONEY/);
    const badKind = s.kind.slice();
    badKind[0] = AccountKind.Household;
    expect(() => Ledger.restore({ ...s, kind: badKind })).toThrow(/singleton/);
  });
});

describe('Ledger: conservation under random lifecycles (property, ROADMAP P7)', () => {
  type Op =
    | { t: 'immigrate'; amt: number }
    | { t: 'emigrate'; pick: number }
    | { t: 'split'; pick: number; pct: number }
    | { t: 'death'; pick: number; heir: boolean }
    | { t: 'firmOpen'; amt: number; sector: number }
    | { t: 'firmClose'; pick: number }
    | { t: 'wage'; firm: number; hh: number; amt: number }
    | { t: 'tax'; pick: number; amt: number }
    | { t: 'cityBuild'; amt: number };

  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ t: fc.constant('immigrate' as const), amt: fc.integer({ min: 0, max: 1e9 }) }),
    fc.record({ t: fc.constant('emigrate' as const), pick: fc.nat() }),
    fc.record({ t: fc.constant('split' as const), pick: fc.nat(), pct: fc.integer({ min: 0, max: 100 }) }),
    fc.record({ t: fc.constant('death' as const), pick: fc.nat(), heir: fc.boolean() }),
    fc.record({ t: fc.constant('firmOpen' as const), amt: fc.integer({ min: 0, max: 1e10 }), sector: fc.integer({ min: 1, max: 4 }) }),
    fc.record({ t: fc.constant('firmClose' as const), pick: fc.nat() }),
    fc.record({ t: fc.constant('wage' as const), firm: fc.nat(), hh: fc.nat(), amt: fc.integer({ min: 0, max: 1e9 }) }),
    fc.record({ t: fc.constant('tax' as const), pick: fc.nat(), amt: fc.integer({ min: 0, max: 1e8 }) }),
    fc.record({ t: fc.constant('cityBuild' as const), amt: fc.integer({ min: 0, max: 1e10 }) }),
  );

  // gate tier: a single run reaches 10^4 steps (ROADMAP P7); commit tier: 25 runs x <= 400 steps
  const maxSteps = bySize(400, 10_000);
  const runs = bySize(25, 5);

  it(`random lifecycles (${runs} runs x <= ${maxSteps} steps) keep INV-MONEY exact, no internal account (except city) negative`, () => {
    let longestRun = 0;
    fc.assert(
      // minLength is explicit: fast-check's default size otherwise caps arrays near 10 elements
      fc.property(fc.array(op, { minLength: TIER === 'gate' ? maxSteps : 200, maxLength: maxSteps }), (ops) => {
        longestRun = Math.max(longestRun, ops.length);
        const l = new Ledger({ initialCapacity: 8 });
        l.transfer(l.outsideWorld, l.city, c(1e12), 'init.city');
        const households: AccountId[] = [];
        const firms: AccountId[] = [];
        const take = (arr: AccountId[], i: number): AccountId | undefined => (arr.length ? arr[i % arr.length] : undefined);
        const removeFrom = (arr: AccountId[], id: AccountId): void => {
          arr.splice(arr.indexOf(id), 1);
        };
        for (const o of ops) {
          switch (o.t) {
            case 'immigrate': {
              const id = l.openAccount(AccountKind.Household);
              l.transfer(l.outsideWorld, id, c(o.amt), 'hh.immigrate');
              households.push(id);
              break;
            }
            case 'emigrate': {
              const id = take(households, o.pick);
              if (id === undefined) break;
              l.transfer(id, l.outsideWorld, l.balance(id), 'hh.emigrate');
              l.closeAccount(id);
              removeFrom(households, id);
              break;
            }
            case 'split': {
              const parent = take(households, o.pick);
              if (parent === undefined) break;
              const child = l.openAccount(AccountKind.Household);
              l.transfer(parent, child, c(Math.floor((l.balance(parent) * o.pct) / 100)), 'hh.split');
              households.push(child);
              break;
            }
            case 'death': {
              const id = take(households, o.pick);
              if (id === undefined) break;
              const heir = o.heir ? households.find((h) => h !== id) : undefined;
              if (heir !== undefined) l.transfer(id, heir, l.balance(id), 'hh.inherit');
              else l.transfer(id, l.city, l.balance(id), 'hh.escheat');
              l.closeAccount(id);
              removeFrom(households, id);
              break;
            }
            case 'firmOpen': {
              const id = l.openAccount(AccountKind.Firm, o.sector as Exclude<FirmSector, 0>);
              l.transfer(l.outsideWorld, id, c(o.amt), 'firm.open');
              firms.push(id);
              break;
            }
            case 'firmClose': {
              const id = take(firms, o.pick);
              if (id === undefined) break;
              l.transfer(id, l.outsideWorld, l.balance(id), 'firm.close');
              l.closeAccount(id);
              removeFrom(firms, id);
              break;
            }
            case 'wage': {
              const f = take(firms, o.firm);
              const h = take(households, o.hh);
              if (f === undefined || h === undefined) break;
              l.transferCapped(f, h, c(o.amt), 'wage');
              break;
            }
            case 'tax': {
              const h = take(households, o.pick);
              if (h === undefined) break;
              l.transfer(h, l.city, c(Math.min(o.amt, l.balance(h))), 'tax.income');
              break;
            }
            case 'cityBuild':
              l.transfer(l.city, l.outsideWorld, c(o.amt), 'city.construct');
              break;
          }
          if (l.totalAll() !== 0) return false;
        }
        return l.checkInvariants().length === 0;
      }),
      { seed: 20261129, numRuns: runs },
    );
    // guard against the generator silently producing shorter runs than the acceptance criterion needs
    if (TIER === 'gate') expect(longestRun).toBeGreaterThanOrEqual(10_000);
    else expect(longestRun).toBeGreaterThanOrEqual(200);
  });
});
