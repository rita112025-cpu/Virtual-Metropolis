// Double-entry ledger (GAME_DESIGN §7.1, ARCHITECTURE §4.4 rule 3, INV-MONEY).
// The only way money moves. Balances are integer cents. Boundary accounts (outsideWorld,
// bondholders) may go arbitrarily negative; they act as the source/sink of the city economy, so the
// sum over ALL accounts is always exactly zero.
//
// Account handles carry a generation: handle = gen * 2^24 + slot. Closing an account bumps the slot's
// generation, so a stale handle kept somewhere else can never move money into the slot's next owner.

import { MoneyError, cents, type Cents } from '../math/money.js';
import { AccountKind, FirmSector, REASONS, isBoundary, type Endpoint, type ReasonRule } from './ledger-reasons.js';

export type AccountId = number;

export const SLOT_BITS = 16777216; // 2^24 slots
export const MAX_GEN = 536870911; // 2^29 - 1 keeps handles below 2^53

export type LedgerErrorCode =
  | 'unknown-reason'
  | 'endpoint-mismatch'
  | 'insufficient-funds'
  | 'invalid-amount'
  | 'closed-account'
  | 'stale-account'
  | 'unknown-account'
  | 'close-nonzero'
  | 'singleton'
  | 'self-transfer'
  | 'overflow'
  | 'capacity'
  | 'corrupt-snapshot'
  | 'reason-not-owned'
  | 'account-not-owned';

export class LedgerError extends Error {
  override readonly name = 'LedgerError';
  constructor(
    readonly code: LedgerErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Complete serializable state. Arrays are copies; order of every field is canonical. */
export interface LedgerSnapshot {
  readonly count: number;
  readonly kind: Uint8Array;
  readonly sector: Uint8Array;
  readonly open: Uint8Array;
  readonly gen: Uint32Array;
  readonly balance: Float64Array;
  readonly liability: Float64Array;
  /** Cents moved per reason this period, indexed like REASONS. */
  readonly periodFlows: Float64Array;
  readonly writtenOff: number;
  readonly freeList: readonly number[];
}

export interface JournalEntry {
  readonly seq: number;
  readonly from: AccountId;
  readonly to: AccountId;
  readonly amount: number;
  readonly reason: string;
}

export interface LedgerOptions {
  readonly initialCapacity?: number;
  /** Dev/test only: keep the last N transfers in a ring buffer (not hashed, not saved). 0 = off. */
  readonly journalSize?: number;
  /** Slot capacity (default and maximum 2^24); lowered only by tests to exercise the capacity error. */
  readonly maxSlots?: number;
}

const RULES: readonly ReasonRule[] = REASONS;
const RULE_INDEX: ReadonlyMap<string, number> = new Map(REASONS.map((r, i) => [r.code, i]));

function matches(endpoints: readonly Endpoint[], kind: number, sector: number): boolean {
  for (const e of endpoints) {
    if (e.kind !== kind) continue;
    if (!e.sectors || e.sectors.includes(sector as FirmSector)) return true;
  }
  return false;
}

export interface UpToResult {
  readonly paid: Cents;
  readonly unpaid: Cents;
}

export class Ledger {
  private kind: Uint8Array;
  private sector: Uint8Array;
  private openFlag: Uint8Array;
  private gen: Uint32Array;
  private bal: Float64Array;
  private liab: Float64Array;
  private count = 0;
  private free: number[] = [];
  private flows = new Float64Array(REASONS.length);
  private writtenOffTotal = 0;
  private readonly journal: JournalEntry[] | null;
  private readonly journalSize: number;
  private readonly maxSlots: number;
  private journalSeq = 0;

  readonly city: AccountId;
  readonly landlords: AccountId;
  readonly outsideWorld: AccountId;
  readonly bondholders: AccountId;

  constructor(options: LedgerOptions = {}) {
    this.maxSlots = options.maxSlots ?? SLOT_BITS;
    if (!Number.isSafeInteger(this.maxSlots) || this.maxSlots < 4 || this.maxSlots > SLOT_BITS) {
      throw new LedgerError('capacity', `maxSlots must be an integer in [4, ${SLOT_BITS}]`);
    }
    const cap = Math.min(this.maxSlots, Math.max(8, options.initialCapacity ?? 1024));
    this.kind = new Uint8Array(cap);
    this.sector = new Uint8Array(cap);
    this.openFlag = new Uint8Array(cap);
    this.gen = new Uint32Array(cap);
    this.bal = new Float64Array(cap);
    this.liab = new Float64Array(cap);
    this.journalSize = options.journalSize ?? 0;
    this.journal = this.journalSize > 0 ? [] : null;
    this.city = this.alloc(AccountKind.City, FirmSector.None);
    this.landlords = this.alloc(AccountKind.Landlords, FirmSector.None);
    this.outsideWorld = this.alloc(AccountKind.OutsideWorld, FirmSector.None);
    this.bondholders = this.alloc(AccountKind.Bondholders, FirmSector.None);
  }

  // --- accounts ---------------------------------------------------------------------------------

  /** Opens a household or firm account with balance 0 (funding is always an explicit transfer). */
  openAccount(kind: typeof AccountKind.Household): AccountId;
  openAccount(kind: typeof AccountKind.Firm, sector: Exclude<FirmSector, typeof FirmSector.None>): AccountId;
  openAccount(kind: AccountKind, sector: FirmSector = FirmSector.None): AccountId {
    if (kind !== AccountKind.Household && kind !== AccountKind.Firm) {
      throw new LedgerError('singleton', `account kind ${kind} is a singleton created by the ledger`);
    }
    if (kind === AccountKind.Firm && sector === FirmSector.None) {
      throw new LedgerError('endpoint-mismatch', 'firm accounts need a sector');
    }
    return this.alloc(kind, kind === AccountKind.Firm ? sector : FirmSector.None);
  }

  /** Closes an account. Its balance must already be 0; outstanding firm liability is written off (F17). */
  closeAccount(id: AccountId): void {
    const s = this.slotOf(id);
    const k = this.kind[s] as AccountKind;
    if (k !== AccountKind.Household && k !== AccountKind.Firm) throw new LedgerError('singleton', `cannot close singleton account ${id}`);
    if (this.bal[s] !== 0) throw new LedgerError('close-nonzero', `account ${id} has balance ${this.bal[s]}; transfer it out first`);
    this.writtenOffTotal = cents(this.writtenOffTotal + (this.liab[s] as number));
    this.liab[s] = 0;
    this.openFlag[s] = 0;
    this.kind[s] = 0;
    this.sector[s] = 0;
    const g = this.gen[s] as number;
    if (g >= MAX_GEN) return; // generation exhausted: retire the slot forever (never reused, no ABA)
    this.gen[s] = g + 1;
    this.free.push(s);
  }

  isOpen(id: AccountId): boolean {
    if (!Number.isSafeInteger(id) || id < 0) return false;
    const s = id % SLOT_BITS;
    const g = Math.floor(id / SLOT_BITS);
    return s < this.count && this.openFlag[s] === 1 && this.gen[s] === g;
  }

  balance(id: AccountId): Cents {
    return this.bal[this.slotOf(id)] as Cents;
  }

  liability(id: AccountId): Cents {
    return this.liab[this.slotOf(id)] as Cents;
  }

  kindOf(id: AccountId): AccountKind {
    return this.kind[this.slotOf(id)] as AccountKind;
  }

  // --- transfers --------------------------------------------------------------------------------

  /**
   * Strict transfer: for flows that can never exceed the payer's means (the caller has checked, or
   * the payer is the city or a boundary account). A household/landlords payer without funds throws.
   */
  transfer(from: AccountId, to: AccountId, amount: Cents, reason: string): void {
    const [f, t, r] = this.validate(from, to, amount, reason);
    if (amount === 0) return;
    if (this.mustStayNonNegative(f) && (this.bal[f] as number) < amount) {
      throw new LedgerError('insufficient-funds', `account ${from} has ${this.bal[f]}, needs ${amount} for ${reason}`);
    }
    this.apply(f, t, r, from, to, amount, reason);
  }

  /**
   * Pays min(balance, amount) and reports the shortfall without throwing. The caller owns what the
   * shortfall means (rent arrears, uncollected tax, a trip not taken: GAME_DESIGN §7.1 shortfall rules).
   */
  transferUpTo(from: AccountId, to: AccountId, amount: Cents, reason: string): UpToResult {
    const [f, t, r] = this.validate(from, to, amount, reason);
    const available = this.mustStayNonNegative(f) ? Math.max(0, this.bal[f] as number) : amount;
    const paid = Math.min(available, amount);
    if (paid > 0) this.apply(f, t, r, from, to, paid, reason);
    return { paid: cents(paid), unpaid: cents(amount - paid) };
  }

  /** Firm payments: like transferUpTo, but the unpaid part is booked as the firm's liability. */
  transferCapped(from: AccountId, to: AccountId, amount: Cents, reason: string): Cents {
    const f = this.slotOf(from);
    if (this.kind[f] !== AccountKind.Firm) throw new LedgerError('endpoint-mismatch', 'transferCapped is only for firm payers');
    const { paid, unpaid } = this.transferUpTo(from, to, amount, reason);
    if (unpaid > 0) this.liab[f] = cents((this.liab[f] as number) + unpaid);
    return paid;
  }

  // --- flows & reporting ---------------------------------------------------------------------

  /** Cents moved for a reason during the current period (since the last closePeriod). */
  periodFlow(reason: string): number {
    const r = RULE_INDEX.get(reason);
    if (r === undefined) throw new LedgerError('unknown-reason', `unknown ledger reason '${reason}'`);
    return this.flows[r] as number;
  }

  /** Returns this period's per-reason flows (indexed like REASONS) and starts a new period. Called by finance at month end. */
  closePeriod(): Float64Array {
    const out = this.flows;
    this.flows = new Float64Array(REASONS.length);
    return out;
  }

  writtenOff(): number {
    return this.writtenOffTotal;
  }

  /** Dev journal, oldest first (empty when disabled). */
  recentTransfers(): readonly JournalEntry[] {
    if (!this.journal) return [];
    const n = this.journal.length;
    if (n < this.journalSize) return [...this.journal];
    const start = this.journalSeq % this.journalSize;
    return [...this.journal.slice(start), ...this.journal.slice(0, start)];
  }

  // --- invariants -----------------------------------------------------------------------------

  /** Sum over every open account, boundary included. Always exactly 0 (INV-MONEY). */
  totalAll(): number {
    let s = 0;
    for (let i = 0; i < this.count; i++) if (this.openFlag[i] === 1) s += this.bal[i] as number;
    return s;
  }

  /** Money stock of the city economy: sum of non-boundary balances. */
  internalTotal(): number {
    let s = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.openFlag[i] === 1 && !isBoundary(this.kind[i] as AccountKind)) s += this.bal[i] as number;
    }
    return s;
  }

  /** Net money that entered the city from boundary accounts since creation. */
  boundaryNetInflow(): number {
    return -((this.bal[this.outsideWorld] as number) + (this.bal[this.bondholders] as number));
  }

  /** Invariant violations as messages (empty when healthy). */
  checkInvariants(): string[] {
    const out: string[] = [];
    let total = 0;
    for (let i = 0; i < this.count; i++) {
      const b = this.bal[i] as number;
      if (this.openFlag[i] !== 1) {
        if (b !== 0) out.push(`closed slot ${i} holds ${b}`);
        continue;
      }
      if (!Number.isSafeInteger(b)) out.push(`slot ${i} balance ${b} is not a safe integer`);
      if (this.mustStayNonNegative(i) && b < 0) out.push(`slot ${i} (kind ${this.kind[i]}) is negative: ${b}`);
      if ((this.liab[i] as number) < 0) out.push(`slot ${i} has negative liability`);
      total += b;
    }
    if (total !== 0) out.push(`INV-MONEY: sum of all balances is ${total}, expected 0`);
    if (this.internalTotal() !== this.boundaryNetInflow()) out.push('INV-MONEY: internal total != boundary net inflow');
    return out;
  }

  // --- persistence ----------------------------------------------------------------------------

  snapshot(): LedgerSnapshot {
    return {
      count: this.count,
      kind: this.kind.slice(0, this.count),
      sector: this.sector.slice(0, this.count),
      open: this.openFlag.slice(0, this.count),
      gen: this.gen.slice(0, this.count),
      balance: this.bal.slice(0, this.count),
      liability: this.liab.slice(0, this.count),
      periodFlows: this.flows.slice(),
      writtenOff: this.writtenOffTotal,
      freeList: [...this.free],
    };
  }

  /** Structural validation of an untrusted snapshot; throws corrupt-snapshot with the first problem found. */
  static validateSnapshot(s: LedgerSnapshot, maxSlots: number = SLOT_BITS): void {
    const bad = (msg: string): never => {
      throw new LedgerError('corrupt-snapshot', msg);
    };
    const n = s.count;
    if (!Number.isSafeInteger(n) || n < 4 || n > maxSlots) bad(`count ${n} out of range [4, ${maxSlots}]`);
    if (![s.kind, s.sector, s.open, s.gen, s.balance, s.liability].every((a) => a.length === n)) bad('inconsistent array lengths');
    if (s.periodFlows.length !== REASONS.length) bad('periodFlows length does not match the reason table');
    const singletons = [AccountKind.City, AccountKind.Landlords, AccountKind.OutsideWorld, AccountKind.Bondholders];
    singletons.forEach((k, i) => {
      if (s.kind[i] !== k || s.open[i] !== 1 || s.gen[i] !== 0 || s.sector[i] !== 0) bad(`slot ${i} is not the expected singleton`);
    });
    for (let i = 0; i < n; i++) {
      const open = s.open[i] as number;
      const kind = s.kind[i] as number;
      const sector = s.sector[i] as number;
      const b = s.balance[i] as number;
      const li = s.liability[i] as number;
      const g = s.gen[i] as number;
      if (g > MAX_GEN) bad(`slot ${i} generation ${g} exceeds ${MAX_GEN}`);
      if (!Number.isSafeInteger(b)) bad(`slot ${i} balance is not a safe integer`);
      if (!Number.isSafeInteger(li) || li < 0) bad(`slot ${i} liability is not a non-negative safe integer`);
      if (open === 0) {
        if (kind !== 0 || sector !== 0 || b !== 0 || li !== 0) bad(`closed slot ${i} has residual data`);
      } else if (open === 1) {
        if (i >= 4 && kind !== AccountKind.Household && kind !== AccountKind.Firm) bad(`slot ${i} has invalid kind ${kind}`);
        if (kind === AccountKind.Household && sector !== FirmSector.None) bad(`household slot ${i} has a sector`);
        if (kind === AccountKind.Firm && (sector < FirmSector.Industry || sector > FirmSector.Office)) bad(`firm slot ${i} has invalid sector ${sector}`);
        if (kind !== AccountKind.Firm && li !== 0) bad(`non-firm slot ${i} has liability`);
      } else {
        bad(`slot ${i} open flag ${open} is not 0/1`);
      }
    }
    // freeList: distinct closed slots; every closed slot not listed must be retired (gen exhausted).
    const seen = new Set<number>();
    for (const f of s.freeList) {
      if (!Number.isSafeInteger(f) || f < 4 || f >= n) bad(`freeList entry ${f} out of range`);
      if (seen.has(f)) bad(`freeList entry ${f} duplicated`);
      if (s.open[f] !== 0) bad(`freeList entry ${f} is an open slot`);
      seen.add(f);
    }
    for (let i = 4; i < n; i++) {
      if (s.open[i] === 0 && !seen.has(i) && s.gen[i] !== MAX_GEN) bad(`closed slot ${i} is neither free nor retired`);
    }
    for (let r = 0; r < s.periodFlows.length; r++) {
      const v = s.periodFlows[r] as number;
      if (!Number.isSafeInteger(v) || v < 0) bad(`periodFlows[${r}] is not a non-negative safe integer`);
    }
    if (!Number.isSafeInteger(s.writtenOff) || s.writtenOff < 0) bad('writtenOff is not a non-negative safe integer');
  }

  static restore(s: LedgerSnapshot, options: LedgerOptions = {}): Ledger {
    Ledger.validateSnapshot(s, options.maxSlots ?? SLOT_BITS);
    const n = s.count;
    const l = new Ledger({ ...options, initialCapacity: Math.max(n, options.initialCapacity ?? 8) });
    l.kind.set(s.kind);
    l.sector.set(s.sector);
    l.openFlag.set(s.open);
    l.gen.set(s.gen);
    l.bal.set(s.balance);
    l.liab.set(s.liability);
    l.count = n;
    l.free = [...s.freeList];
    l.flows = s.periodFlows.slice();
    l.writtenOffTotal = s.writtenOff;
    const problems = l.checkInvariants();
    if (problems.length > 0) throw new LedgerError('corrupt-snapshot', `restored ledger violates invariants: ${problems.join('; ')}`);
    return l;
  }

  // --- internals --------------------------------------------------------------------------------

  private mustStayNonNegative(slot: number): boolean {
    const k = this.kind[slot] as AccountKind;
    return k !== AccountKind.City && !isBoundary(k);
  }

  /** Resolves a handle to its slot, rejecting unknown, closed and stale (old-generation) handles. */
  private slotOf(id: AccountId): number {
    if (!Number.isSafeInteger(id) || id < 0) throw new LedgerError('unknown-account', `unknown account ${id}`);
    const s = id % SLOT_BITS;
    const g = Math.floor(id / SLOT_BITS);
    if (s >= this.count) throw new LedgerError('unknown-account', `unknown account ${id}`);
    if (this.gen[s] !== g) throw new LedgerError('stale-account', `account handle ${id} is stale (slot ${s} was closed and reused)`);
    if (this.openFlag[s] !== 1) throw new LedgerError('closed-account', `account ${id} is closed`);
    return s;
  }

  private validate(from: AccountId, to: AccountId, amount: Cents, reason: string): [number, number, number] {
    const r = RULE_INDEX.get(reason);
    if (r === undefined) throw new LedgerError('unknown-reason', `unknown ledger reason '${reason}'`);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new LedgerError('invalid-amount', `amount ${amount} must be a non-negative safe integer`);
    const f = this.slotOf(from);
    const t = this.slotOf(to);
    if (f === t) throw new LedgerError('self-transfer', `transfer from account ${from} to itself`);
    const rule = RULES[r] as ReasonRule;
    if (!matches(rule.from, this.kind[f] as number, this.sector[f] as number)) {
      throw new LedgerError('endpoint-mismatch', `'${reason}' cannot be paid by account ${from} (kind ${this.kind[f]}, sector ${this.sector[f]})`);
    }
    if (!matches(rule.to, this.kind[t] as number, this.sector[t] as number)) {
      throw new LedgerError('endpoint-mismatch', `'${reason}' cannot be received by account ${to} (kind ${this.kind[t]}, sector ${this.sector[t]})`);
    }
    return [f, t, r];
  }

  private apply(f: number, t: number, r: number, from: AccountId, to: AccountId, amount: number, reason: string): void {
    let newFrom: number;
    let newTo: number;
    let newFlow: number;
    try {
      newFrom = cents((this.bal[f] as number) - amount);
      newTo = cents((this.bal[t] as number) + amount);
      newFlow = cents((this.flows[r] as number) + amount);
    } catch (e) {
      if (e instanceof MoneyError) throw new LedgerError('overflow', `transfer of ${amount} would overflow: ${e.message}`);
      throw e;
    }
    this.bal[f] = newFrom;
    this.bal[t] = newTo;
    this.flows[r] = newFlow;
    if (this.journal) {
      const entry: JournalEntry = { seq: this.journalSeq, from, to, amount, reason };
      if (this.journal.length < this.journalSize) this.journal.push(entry);
      else this.journal[this.journalSeq % this.journalSize] = entry;
      this.journalSeq++;
    }
  }

  private alloc(kind: AccountKind, sector: FirmSector): AccountId {
    let s = this.free.pop();
    if (s === undefined) {
      if (this.count >= this.maxSlots) throw new LedgerError('capacity', `ledger slot capacity (${this.maxSlots}) exhausted`);
      if (this.count === this.kind.length) this.grow();
      s = this.count++;
    }
    this.kind[s] = kind;
    this.sector[s] = sector;
    this.openFlag[s] = 1;
    this.bal[s] = 0;
    this.liab[s] = 0;
    return (this.gen[s] as number) * SLOT_BITS + s;
  }

  private grow(): void {
    const cap = Math.min(this.maxSlots, Math.ceil(this.kind.length * 1.5));
    const g8 = (a: Uint8Array): Uint8Array => {
      const n = new Uint8Array(cap);
      n.set(a);
      return n;
    };
    const g64 = (a: Float64Array): Float64Array => {
      const n = new Float64Array(cap);
      n.set(a);
      return n;
    };
    const g32 = new Uint32Array(cap);
    g32.set(this.gen);
    this.kind = g8(this.kind);
    this.sector = g8(this.sector);
    this.openFlag = g8(this.openFlag);
    this.gen = g32;
    this.bal = g64(this.bal);
    this.liab = g64(this.liab);
  }
}
