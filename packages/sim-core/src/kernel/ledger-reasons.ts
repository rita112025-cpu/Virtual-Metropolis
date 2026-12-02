import type { SystemId } from './schedule.js';

// Money-flow table (GAME_DESIGN §7.1, F1–F35). A transfer whose reason is not listed here,
// or whose endpoints do not match the listed account kinds/sectors, is rejected by the Ledger.

export const AccountKind = {
  City: 1,
  Household: 2,
  Firm: 3,
  Landlords: 4,
  OutsideWorld: 5,
  Bondholders: 6,
} as const;
export type AccountKind = (typeof AccountKind)[keyof typeof AccountKind];

export const FirmSector = {
  None: 0,
  Industry: 1,
  Agri: 2,
  Commerce: 3,
  Office: 4,
} as const;
export type FirmSector = (typeof FirmSector)[keyof typeof FirmSector];

/** Boundary accounts sit outside the city economy; flows to/from them change the city's money stock. */
export function isBoundary(kind: AccountKind): boolean {
  return kind === AccountKind.OutsideWorld || kind === AccountKind.Bondholders;
}

/** An endpoint matcher: an account kind, optionally restricted to firm sectors. */
export interface Endpoint {
  readonly kind: AccountKind;
  readonly sectors?: readonly FirmSector[];
}

export interface ReasonRule {
  readonly code: string;
  /** Systems allowed to initiate this flow (GAME_DESIGN §7.1 column 系統), enforced by LedgerPort. */
  readonly systems: readonly SystemId[];
  readonly from: readonly Endpoint[];
  readonly to: readonly Endpoint[];
}

const K = AccountKind;
const S = FirmSector;
const city: Endpoint = { kind: K.City };
const household: Endpoint = { kind: K.Household };
const landlords: Endpoint = { kind: K.Landlords };
const outside: Endpoint = { kind: K.OutsideWorld };
const bondholders: Endpoint = { kind: K.Bondholders };
const anyFirm: Endpoint = { kind: K.Firm };
const firmOf = (...sectors: FirmSector[]): Endpoint => ({ kind: K.Firm, sectors });

/**
 * F18 (dev.construct, outsideWorld -> outsideWorld) is intentionally absent: both ends are boundary
 * accounts, so it never touches the ledger and is recorded in stats only.
 */
export const REASONS: readonly ReasonRule[] = [
  { code: 'init.city', systems: ['finance'], from: [outside], to: [city] }, // F1
  { code: 'hh.immigrate', systems: ['population'], from: [outside], to: [household] }, // F2
  { code: 'hh.emigrate', systems: ['population'], from: [household], to: [outside] }, // F3
  { code: 'hh.split', systems: ['population'], from: [household], to: [household] }, // F4
  { code: 'hh.inherit', systems: ['population'], from: [household], to: [household] }, // F5
  { code: 'hh.escheat', systems: ['population'], from: [household], to: [city] }, // F6
  { code: 'wage', systems: ['economy', 'finance'], from: [anyFirm, city], to: [household] }, // F7
  { code: 'pension', systems: ['finance'], from: [city], to: [household] }, // F8
  { code: 'consume.retail', systems: ['economy'], from: [household], to: [firmOf(S.Commerce)] }, // F9
  { code: 'rent', systems: ['population'], from: [household], to: [landlords] }, // F10
  { code: 'rent.commercial', systems: ['economy'], from: [anyFirm], to: [landlords] }, // F11
  { code: 'landlords.remit', systems: ['finance'], from: [landlords], to: [outside] }, // F12
  { code: 'trade.input', systems: ['economy'], from: [firmOf(S.Commerce)], to: [firmOf(S.Industry, S.Agri)] }, // F13
  { code: 'trade.import', systems: ['economy'], from: [anyFirm], to: [outside] }, // F14
  { code: 'trade.export', systems: ['economy'], from: [outside], to: [firmOf(S.Industry, S.Agri)] }, // F15
  { code: 'firm.open', systems: ['development'], from: [outside], to: [anyFirm] }, // F16
  { code: 'firm.close', systems: ['development', 'economy'], from: [anyFirm], to: [outside] }, // F17
  { code: 'city.construct', systems: ['grid'], from: [city], to: [outside] }, // F19
  { code: 'city.demolishRefund', systems: ['grid'], from: [outside], to: [city] }, // F20
  { code: 'city.maintenance', systems: ['finance'], from: [city], to: [outside] }, // F21
  { code: 'tax.property', systems: ['finance'], from: [household, landlords], to: [city] }, // F22
  { code: 'tax.income', systems: ['finance'], from: [household], to: [city] }, // F23
  { code: 'tax.business', systems: ['finance'], from: [anyFirm], to: [city] }, // F24
  { code: 'fee.utility', systems: ['utilities'], from: [household, anyFirm], to: [city] }, // F25
  { code: 'fare.transit', systems: ['transit'], from: [household], to: [city] }, // F26
  { code: 'transit.opex', systems: ['transit'], from: [city], to: [outside] }, // F27
  { code: 'bond.issue', systems: ['finance'], from: [bondholders], to: [city] }, // F28
  { code: 'bond.service', systems: ['finance'], from: [city], to: [bondholders] }, // F29
  { code: 'aid.disaster', systems: ['disasters'], from: [outside], to: [city] }, // F30
  { code: 'aid.trustee', systems: ['finance'], from: [outside], to: [city] }, // F31
  { code: 'policy.subsidy', systems: ['happiness', 'finance'], from: [city], to: [household, anyFirm] }, // F32
  { code: 'trade.service', systems: ['economy'], from: [firmOf(S.Industry, S.Commerce)], to: [firmOf(S.Office)] }, // F33
  { code: 'trade.exportService', systems: ['economy'], from: [outside], to: [firmOf(S.Office)] }, // F34
  { code: 'trade.importService', systems: ['economy'], from: [firmOf(S.Industry, S.Commerce)], to: [outside] }, // F35
];

export type ReasonCode = (typeof REASONS)[number]['code'];

/** Revenue that counts towards the trusteeship "own surplus" (GAME_DESIGN §7.4): excludes F28, F30, F31. */
export const NON_OWN_REVENUE: ReadonlySet<string> = new Set(['bond.issue', 'aid.disaster', 'aid.trustee']);
