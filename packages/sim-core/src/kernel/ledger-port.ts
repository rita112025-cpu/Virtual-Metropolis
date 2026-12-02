// Per-system view of the Ledger (ARCHITECTURE §4.4 rule 1/3). A system may only initiate the flows the
// F-table assigns to it, may only open/close the account kinds it owns, and never sees kernel-only
// operations (closePeriod, snapshot, restore).

import type { Cents } from '../math/money.js';
import { Ledger, LedgerError, type AccountId, type UpToResult } from './ledger.js';
import { AccountKind, FirmSector, REASONS } from './ledger-reasons.js';
import type { SystemId } from './schedule.js';

export interface LedgerPort {
  readonly city: AccountId;
  readonly landlords: AccountId;
  readonly outsideWorld: AccountId;
  readonly bondholders: AccountId;
  transfer(from: AccountId, to: AccountId, amount: Cents, reason: string): void;
  transferUpTo(from: AccountId, to: AccountId, amount: Cents, reason: string): UpToResult;
  transferCapped(from: AccountId, to: AccountId, amount: Cents, reason: string): Cents;
  balance(id: AccountId): Cents;
  liability(id: AccountId): Cents;
  isOpen(id: AccountId): boolean;
  kindOf(id: AccountId): AccountKind;
  openHousehold(): AccountId;
  openFirm(sector: Exclude<FirmSector, typeof FirmSector.None>): AccountId;
  closeAccount(id: AccountId): void;
}

/** Who may open/close which account kinds. */
const HOUSEHOLD_OWNERS: readonly SystemId[] = ['population'];
const FIRM_OPENERS: readonly SystemId[] = ['development'];
const FIRM_CLOSERS: readonly SystemId[] = ['development', 'economy'];

const ALLOWED: ReadonlyMap<string, ReadonlySet<SystemId>> = new Map(REASONS.map((r) => [r.code, new Set(r.systems)]));

export function ledgerPortFor(ledger: Ledger, system: SystemId): LedgerPort {
  const checkReason = (reason: string): void => {
    const allowed = ALLOWED.get(reason);
    if (!allowed) throw new LedgerError('unknown-reason', `unknown ledger reason '${reason}'`);
    if (!allowed.has(system)) throw new LedgerError('reason-not-owned', `system '${system}' may not initiate '${reason}'`);
  };
  const deny = (what: string): never => {
    throw new LedgerError('account-not-owned', `system '${system}' may not ${what}`);
  };
  return {
    city: ledger.city,
    landlords: ledger.landlords,
    outsideWorld: ledger.outsideWorld,
    bondholders: ledger.bondholders,
    transfer: (from, to, amount, reason) => {
      checkReason(reason);
      ledger.transfer(from, to, amount, reason);
    },
    transferUpTo: (from, to, amount, reason) => {
      checkReason(reason);
      return ledger.transferUpTo(from, to, amount, reason);
    },
    transferCapped: (from, to, amount, reason) => {
      checkReason(reason);
      return ledger.transferCapped(from, to, amount, reason);
    },
    balance: (id) => ledger.balance(id),
    liability: (id) => ledger.liability(id),
    isOpen: (id) => ledger.isOpen(id),
    kindOf: (id) => ledger.kindOf(id),
    openHousehold: () => (HOUSEHOLD_OWNERS.includes(system) ? ledger.openAccount(AccountKind.Household) : deny('open household accounts')),
    openFirm: (sector) => (FIRM_OPENERS.includes(system) ? ledger.openAccount(AccountKind.Firm, sector) : deny('open firm accounts')),
    closeAccount: (id) => {
      const kind = ledger.kindOf(id);
      const owners = kind === AccountKind.Household ? HOUSEHOLD_OWNERS : kind === AccountKind.Firm ? FIRM_CLOSERS : [];
      if (!owners.includes(system)) deny(`close accounts of kind ${kind}`);
      ledger.closeAccount(id);
    },
  };
}
