// System contract (ARCHITECTURE §4.4). A system owns its state, mutates only that state, and talks to
// other systems through published fields (World), the Ledger and (later) events / write requests.

import type { Calendar } from './calendar.js';
import type { LedgerPort } from './ledger-port.js';
import type { Pcg32 } from '../math/rng.js';
import type { Cadence, SystemId } from './schedule.js';

export interface PublishDecl {
  readonly field: string;
  readonly cadence: Cadence;
}

/** Only {system, field}: lagged and maxStaleness are derived by the kernel (never hand-written). */
export interface ReadDecl {
  readonly system: SystemId;
  readonly field: string;
}

/** Read-only access to other systems' published fields, valid only during the current step. */
export interface WorldReader {
  get<T>(system: SystemId, field: string): T;
  /** Publish counter of an onDemand (or any) field; increments on every publish. */
  versionOf(system: SystemId, field: string): number;
}

export interface SystemContext {
  readonly tick: number;
  readonly cal: Calendar;
  readonly rng: Pcg32;
  readonly world: WorldReader;
  /** Ledger restricted to this system's F-table flows and owned account kinds. */
  readonly ledger: LedgerPort;
  /** Per-reason flows of the month that just ended (indexed like REASONS); non-null only at month-start ticks after tick 0. */
  readonly closedPeriod: Float64Array | null;
  publish(field: string, value: unknown): void;
}

export interface InitContext {
  readonly rng: Pcg32;
  readonly ledger: LedgerPort;
}

export interface StepDecl<S> {
  readonly cadence: Exclude<Cadence, 'onDemand'>;
  run(state: S, ctx: SystemContext): void;
}

export interface SystemDef<S> {
  readonly id: SystemId;
  /** Schema version of this system's snapshot data. */
  readonly version: number;
  readonly publishes: readonly PublishDecl[];
  readonly reads: readonly ReadDecl[];
  readonly steps: readonly StepDecl<S>[];
  init(ctx: InitContext): S;
  /** Publishes every declared field from the current state (after init and after restore). */
  publishAll(state: S, publish: (field: string, value: unknown) => void): void;
  /** Canonical-encodable copy of the state (primitives, plain objects, arrays, Map, Set, TypedArrays). */
  snapshot(state: S): unknown;
  /** Must be a pure function of (data, version): no ledger, world or RNG side effects (it receives no context). */
  restore(data: unknown, version: number): S;
}

/** Erases the state type so heterogeneous systems can be held in one list. */
export type AnySystem = SystemDef<unknown>;

export function defineSystem<S>(def: SystemDef<S>): AnySystem {
  return def as unknown as AnySystem;
}
