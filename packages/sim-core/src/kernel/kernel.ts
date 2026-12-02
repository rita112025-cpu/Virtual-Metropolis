// Simulation kernel: wires systems, scheduler, world, ledger and per-system RNG streams together.
// ARCHITECTURE §4.3 (order, lag, kernel period switch), §4.4 (contract, dev write guard), §12 (failure).

import { calendarOf } from './calendar.js';
import { combineHashes, hashValue } from './hash.js';
import { ledgerPortFor, type LedgerPort } from './ledger-port.js';
import { Ledger, LedgerError, type LedgerSnapshot } from './ledger.js';
import { SYSTEM_ORDER, Scheduler, orderOf, type SystemId } from './schedule.js';
import type { AnySystem, SystemContext } from './system.js';
import { World, WorldError, type DerivedRead, type FieldMeta } from './world.js';
import { Pcg32, deriveStream, type RngState } from '../math/rng.js';

export class KernelError extends Error {
  override readonly name = 'KernelError';
  constructor(
    readonly code: 'failed' | 'config' | 'corrupt-snapshot' | 'unsupported-version' | 'migration-required',
    message: string,
  ) {
    super(message);
  }
}

/** Thrown by the dev write guard when a step changed another system's published data. */
export class InvariantViolation extends Error {
  override readonly name = 'InvariantViolation';
  constructor(
    readonly offender: SystemId,
    readonly victim: SystemId,
    readonly field: string,
    readonly tick: number,
  ) {
    super(`${offender} modified ${victim}.${field} at tick ${tick}`);
  }
}

export interface KernelOptions {
  readonly seed: bigint;
  readonly systems: readonly AnySystem[];
  /** Enables Proxy views and the hash-based write guard (unit/integration tests, <= 1 game year). */
  readonly dev?: boolean;
}

export interface KernelSnapshot {
  readonly format: 'vm-kernel';
  readonly nextTick: number;
  /** u64 seed as 16 hex digits (JSON numbers lose precision above 2^53). */
  readonly seedHex: string;
  readonly ledger: LedgerSnapshot;
  readonly rng: Readonly<Record<string, RngState>>;
  readonly systems: Readonly<Record<string, { readonly version: number; readonly data: unknown }>>;
  /** Per-field publish metadata (version, publishedAtTick) in SYSTEM_ORDER / declaration order. */
  readonly world: readonly FieldMeta[];
}

interface Slot {
  readonly def: AnySystem;
  state: unknown;
  readonly rng: Pcg32;
  readonly port: LedgerPort;
  readonly reads: readonly DerivedRead[];
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
}

export class Kernel {
  readonly ledger: Ledger;
  private readonly world: World;
  private readonly scheduler: Scheduler;
  private readonly slots = new Map<SystemId, Slot>();
  private readonly seed: bigint;
  private readonly dev: boolean;
  private closed: Float64Array | null = null;

  private constructor(opts: KernelOptions, firstTick: number, ledger: Ledger, restored: KernelSnapshot | null) {
    this.seed = BigInt.asUintN(64, opts.seed);
    this.dev = opts.dev ?? false;
    this.ledger = ledger;
    this.world = new World(this.dev);
    this.scheduler = new Scheduler(firstTick);

    const ids = new Set<string>();
    for (const def of opts.systems) {
      orderOf(def.id);
      if (ids.has(def.id)) throw new KernelError('config', `system '${def.id}' registered twice`);
      ids.add(def.id);
    }
    // Declaration order is canonical (SYSTEM_ORDER, then each system's publish list) whatever the input order.
    const sorted = [...opts.systems].sort((a, b) => orderOf(a.id) - orderOf(b.id));
    for (const def of sorted) for (const p of def.publishes) this.world.declare(def.id, p.field, p.cadence);

    if (restored) Kernel.validateAgainst(restored, sorted);

    for (const def of sorted) {
      const port = ledgerPortFor(ledger, def.id);
      let rng: Pcg32;
      let state: unknown;
      if (restored) {
        rng = Pcg32.fromState(restored.rng[def.id] as RngState);
        const s = restored.systems[def.id] as { version: number; data: unknown };
        state = def.restore(s.data, s.version);
      } else {
        rng = deriveStream(this.seed, def.id);
        state = def.init({ rng, ledger: port });
      }
      const reads = this.world.deriveReads(def.id, def.reads);
      this.slots.set(def.id, { def, state, rng, port, reads });
    }
    for (const slot of this.slots.values()) {
      const id = slot.def.id;
      slot.def.publishAll(slot.state, (field, value) =>
        restored ? this.world.installValue(id, field, value) : this.world.publish(id, field, value, firstTick - 1),
      );
    }
    const missing = this.world.unpublished();
    if (missing.length > 0) throw new KernelError('config', `fields declared but not published by publishAll: ${missing.join(', ')}`);
    if (restored) {
      try {
        this.world.applyMeta(restored.world);
      } catch (e) {
        if (e instanceof WorldError) throw new KernelError('corrupt-snapshot', e.message);
        throw e;
      }
    }

    for (const slot of this.slots.values()) {
      for (const step of slot.def.steps) {
        this.scheduler.register({
          system: slot.def.id,
          cadence: step.cadence,
          run: (cal) => this.runStep(slot, cal.tick, (ctx) => step.run(slot.state, ctx)),
        });
      }
    }
  }

  static create(opts: KernelOptions): Kernel {
    return new Kernel(opts, 0, new Ledger(), null);
  }

  static restore(snapshot: KernelSnapshot, opts: Omit<KernelOptions, 'seed'>): Kernel {
    if (snapshot.format !== 'vm-kernel' || typeof snapshot.seedHex !== 'string' || !/^[0-9a-f]{16}$/.test(snapshot.seedHex)) {
      throw new KernelError('corrupt-snapshot', 'not a kernel snapshot');
    }
    if (!Number.isSafeInteger(snapshot.nextTick) || snapshot.nextTick < 0) throw new KernelError('corrupt-snapshot', 'invalid nextTick');
    let ledger: Ledger;
    try {
      ledger = Ledger.restore(snapshot.ledger);
    } catch (e) {
      if (e instanceof LedgerError) throw new KernelError('corrupt-snapshot', `ledger: ${e.message}`);
      throw e;
    }
    return new Kernel({ ...opts, seed: BigInt(`0x${snapshot.seedHex}`) }, snapshot.nextTick, ledger, snapshot);
  }

  /** The snapshot must describe exactly the configured systems, with valid RNG states and known versions. */
  private static validateAgainst(s: KernelSnapshot, defs: readonly AnySystem[]): void {
    const bad = (code: KernelError['code'], msg: string): never => {
      throw new KernelError(code, msg);
    };
    const ids = defs.map((d) => d.id);
    if (!s.systems || !sameKeys(Object.keys(s.systems), ids)) bad('corrupt-snapshot', `snapshot systems {${Object.keys(s.systems ?? {}).join(', ')}} != configured {${ids.join(', ')}}`);
    if (!s.rng || !sameKeys(Object.keys(s.rng), ids)) bad('corrupt-snapshot', `snapshot rng streams {${Object.keys(s.rng ?? {}).join(', ')}} != configured {${ids.join(', ')}}`);
    if (!Array.isArray(s.world)) bad('corrupt-snapshot', 'snapshot has no world metadata');
    for (const def of defs) {
      try {
        Pcg32.fromState(s.rng[def.id] as RngState);
      } catch (e) {
        bad('corrupt-snapshot', `rng state of '${def.id}': ${(e as Error).message}`);
      }
      const v = (s.systems[def.id] as { version: unknown }).version;
      if (!Number.isSafeInteger(v) || (v as number) < 1) bad('corrupt-snapshot', `system '${def.id}' has invalid version ${String(v)}`);
      if ((v as number) > def.version) bad('unsupported-version', `system '${def.id}' snapshot version ${String(v)} is newer than supported ${def.version}`);
      if ((v as number) < def.version) bad('migration-required', `system '${def.id}' snapshot version ${String(v)} needs migration to ${def.version} (P18)`);
    }
  }

  get nextTick(): number {
    return this.scheduler.nextTick;
  }

  get failed(): boolean {
    return this.scheduler.failed;
  }

  /** Runs one tick. A month-start tick first closes the ledger period (before any system runs). */
  step(): void {
    if (this.scheduler.failed) this.scheduler.runTick(this.scheduler.nextTick); // throws the recorded failure
    const tick = this.scheduler.nextTick;
    this.closed = tick > 0 && calendarOf(tick).isMonthStart ? this.ledger.closePeriod() : null;
    this.scheduler.runTick(tick);
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }

  /** Derived read table of every system, in SYSTEM_ORDER (compared against ARCHITECTURE §6). */
  dependencyTable(): DerivedRead[] {
    return SYSTEM_ORDER.flatMap((id) => this.slots.get(id)?.reads ?? []);
  }

  /** Complete state as a canonical-encodable snapshot. Refused after a failure (half-finished tick). */
  snapshot(): KernelSnapshot {
    if (this.scheduler.failed) {
      throw new KernelError('failed', 'the kernel failed mid-tick; its state is inconsistent and must not be saved. Restore the last complete snapshot instead');
    }
    const rng: Record<string, RngState> = {};
    const systems: Record<string, { version: number; data: unknown }> = {};
    for (const id of SYSTEM_ORDER) {
      const slot = this.slots.get(id);
      if (!slot) continue;
      rng[id] = slot.rng.getState();
      systems[id] = { version: slot.def.version, data: slot.def.snapshot(slot.state) };
    }
    return {
      format: 'vm-kernel',
      nextTick: this.scheduler.nextTick,
      seedHex: this.seed.toString(16).padStart(16, '0'),
      ledger: this.ledger.snapshot(),
      rng,
      systems,
      world: this.world.meta(),
    };
  }

  /** Hash of the full state: per-system state and RNG in SYSTEM_ORDER, then ledger and world metadata. */
  stateHash(): number {
    const s = this.snapshot();
    const parts: number[] = [hashValue(s.nextTick), hashValue(s.seedHex)];
    for (const id of SYSTEM_ORDER) {
      const sys = s.systems[id];
      if (sys) parts.push(hashValue(sys), hashValue(s.rng[id]));
    }
    parts.push(hashValue(s.ledger as unknown as Record<string, unknown>), hashValue(s.world as unknown as unknown[]));
    return combineHashes(parts);
  }

  // --- internals --------------------------------------------------------------------------------

  private runStep(slot: Slot, tick: number, body: (ctx: SystemContext) => void): void {
    const id = slot.def.id;
    const before = this.dev ? this.guardHashes(slot) : null;
    const ctx: SystemContext = {
      tick,
      cal: calendarOf(tick),
      rng: slot.rng,
      world: this.world.readerFor(id, slot.reads, tick),
      ledger: slot.port,
      closedPeriod: this.closed,
      publish: (field, value) => this.world.publish(id, field, value, tick),
    };
    body(ctx);
    if (before) {
      const after = this.guardHashes(slot);
      for (const [k, h] of before) {
        if (after.get(k) !== h) {
          const [victim, field] = k.split('\u0000') as [SystemId, string];
          throw new InvariantViolation(id, victim, field, tick);
        }
      }
    }
  }

  /**
   * Hashes only the fields this system declared it reads. A step can reach other systems' published
   * objects solely through ctx.world, which rejects undeclared reads, so this set bounds what it can
   * mutate. If events or write requests ever carry references to published objects, re-evaluate.
   */
  private guardHashes(slot: Slot): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of slot.reads) out.set(`${r.writer}\u0000${r.field}`, hashValue(this.world.valueOf(r.writer, r.field)));
    return out;
  }
}
