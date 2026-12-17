// The F-table is a contract (GAME_DESIGN §7.1): every code, endpoint, sector and initiating system is
// pinned here by an independently written spec, so no entry can drift silently.
import { describe, expect, it } from 'vitest';
import { AccountKind, FirmSector, NON_OWN_REVENUE, REASONS, isBoundary } from '../../src/kernel/ledger-reasons.js';

const K = AccountKind;
const S = FirmSector;
type E = readonly [number, ...number[]]; // [kind, ...sectors]

// [F#, code, from endpoints, to endpoints, initiating systems]
const SPEC: ReadonlyArray<readonly [string, string, readonly E[], readonly E[], readonly string[]]> = [
  ['F1', 'init.city', [[K.OutsideWorld]], [[K.City]], ['finance']],
  ['F2', 'hh.immigrate', [[K.OutsideWorld]], [[K.Household]], ['population']],
  ['F3', 'hh.emigrate', [[K.Household]], [[K.OutsideWorld]], ['population']],
  ['F4', 'hh.split', [[K.Household]], [[K.Household]], ['population']],
  ['F5', 'hh.inherit', [[K.Household]], [[K.Household]], ['population']],
  ['F6', 'hh.escheat', [[K.Household]], [[K.City]], ['population']],
  ['F7', 'wage', [[K.Firm], [K.City]], [[K.Household]], ['economy', 'finance']],
  ['F8', 'pension', [[K.City]], [[K.Household]], ['finance']],
  ['F9', 'consume.retail', [[K.Household]], [[K.Firm, S.Commerce]], ['economy']],
  ['F10', 'rent', [[K.Household]], [[K.Landlords]], ['population']],
  ['F11', 'rent.commercial', [[K.Firm]], [[K.Landlords]], ['economy']],
  ['F12', 'landlords.remit', [[K.Landlords]], [[K.OutsideWorld]], ['finance']],
  ['F13', 'trade.input', [[K.Firm, S.Commerce]], [[K.Firm, S.Industry, S.Agri]], ['economy']],
  ['F14', 'trade.import', [[K.Firm]], [[K.OutsideWorld]], ['economy']],
  ['F15', 'trade.export', [[K.OutsideWorld]], [[K.Firm, S.Industry, S.Agri]], ['economy']],
  ['F16', 'firm.open', [[K.OutsideWorld]], [[K.Firm]], ['development']],
  ['F17', 'firm.close', [[K.Firm]], [[K.OutsideWorld]], ['development', 'economy']],
  ['F19', 'city.construct', [[K.City]], [[K.OutsideWorld]], ['grid']],
  ['F20', 'city.demolishRefund', [[K.OutsideWorld]], [[K.City]], ['grid']],
  ['F21', 'city.maintenance', [[K.City]], [[K.OutsideWorld]], ['finance']],
  ['F22', 'tax.property', [[K.Household], [K.Landlords]], [[K.City]], ['finance']],
  ['F23', 'tax.income', [[K.Household]], [[K.City]], ['finance']],
  ['F24', 'tax.business', [[K.Firm]], [[K.City]], ['finance']],
  ['F25', 'fee.utility', [[K.Household], [K.Firm]], [[K.City]], ['utilities']],
  ['F26', 'fare.transit', [[K.Household]], [[K.City]], ['transit']],
  ['F27', 'transit.opex', [[K.City]], [[K.OutsideWorld]], ['transit']],
  ['F28', 'bond.issue', [[K.Bondholders]], [[K.City]], ['finance']],
  ['F29', 'bond.service', [[K.City]], [[K.Bondholders]], ['finance']],
  ['F30', 'aid.disaster', [[K.OutsideWorld]], [[K.City]], ['disasters']],
  ['F31', 'aid.trustee', [[K.OutsideWorld]], [[K.City]], ['finance']],
  ['F32', 'policy.subsidy', [[K.City]], [[K.Household], [K.Firm]], ['happiness', 'finance']],
  ['F33', 'trade.service', [[K.Firm, S.Industry, S.Commerce]], [[K.Firm, S.Office]], ['economy']],
  ['F34', 'trade.exportService', [[K.OutsideWorld]], [[K.Firm, S.Office]], ['economy']],
  ['F35', 'trade.importService', [[K.Firm, S.Industry, S.Commerce]], [[K.OutsideWorld]], ['economy']],
];

const toEndpoint = ([kind, ...sectors]: E): { kind: number; sectors?: number[] } =>
  sectors.length > 0 ? { kind, sectors: [...sectors] } : { kind };

describe('ledger-reasons: F-table contract (GAME_DESIGN §7.1)', () => {
  it('REASONS equals the spec exactly, in order (codes, endpoints, sectors, initiating systems)', () => {
    const actual = REASONS.map((r) => ({
      code: r.code,
      from: r.from.map((e) => (e.sectors ? { kind: e.kind, sectors: [...e.sectors] } : { kind: e.kind })),
      to: r.to.map((e) => (e.sectors ? { kind: e.kind, sectors: [...e.sectors] } : { kind: e.kind })),
      systems: [...r.systems],
    }));
    const expected = SPEC.map(([, code, from, to, systems]) => ({ code, from: from.map(toEndpoint), to: to.map(toEndpoint), systems: [...systems] }));
    expect(actual).toEqual(expected);
  });

  it('enum values are stable (they are persisted in saves)', () => {
    expect(AccountKind).toEqual({ City: 1, Household: 2, Firm: 3, Landlords: 4, OutsideWorld: 5, Bondholders: 6 });
    expect(FirmSector).toEqual({ None: 0, Industry: 1, Agri: 2, Commerce: 3, Office: 4 });
  });

  it('isBoundary is true exactly for outsideWorld and bondholders', () => {
    expect(Object.values(AccountKind).filter((k) => isBoundary(k))).toEqual([K.OutsideWorld, K.Bondholders]);
  });

  it('non-own revenue for trusteeship (GAME_DESIGN §7.4) is exactly F28, F30, F31', () => {
    expect([...NON_OWN_REVENUE].sort()).toEqual(['aid.disaster', 'aid.trustee', 'bond.issue']);
  });
});
