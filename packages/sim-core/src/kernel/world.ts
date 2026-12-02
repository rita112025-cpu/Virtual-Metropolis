// Published-field registry (ARCHITECTURE §4.3, §4.4 rule 2).
// Values are handed out zero-copy. In dev mode each value is wrapped in a Proxy that
//  - rejects direct property writes (readonly-view),
//  - throws StaleViewError when used after the owner republished a different object (e.g. SoA growth).
// Indirect mutation (Map.prototype.set on a bound method, nested objects) is caught by the kernel's
// hash-based write guard.

import type { Cadence, SystemId } from './schedule.js';
import { isLagged, maxStaleness } from './schedule.js';
import type { ReadDecl, WorldReader } from './system.js';

export class WorldError extends Error {
  override readonly name = 'WorldError';
  constructor(
    readonly code: 'undeclared-publish' | 'undeclared-read' | 'unpublished' | 'stale-read' | 'readonly-view' | 'not-owner' | 'bad-meta',
    message: string,
  ) {
    super(message);
  }
}

export class StaleViewError extends Error {
  override readonly name = 'StaleViewError';
}

interface Entry {
  readonly owner: SystemId;
  readonly field: string;
  readonly cadence: Cadence;
  value: unknown;
  publishedAtTick: number;
  version: number;
  epoch: number;
  published: boolean;
}

export interface FieldMeta {
  readonly owner: SystemId;
  readonly field: string;
  readonly version: number;
  readonly publishedAtTick: number;
}

export interface DerivedRead {
  readonly reader: SystemId;
  readonly writer: SystemId;
  readonly field: string;
  readonly lagged: boolean;
  readonly maxStalenessTicks: number | null;
}

const key = (system: string, field: string): string => `${system}\u0000${field}`;

export class World {
  private readonly entries = new Map<string, Entry>();

  constructor(readonly dev: boolean) {}

  declare(owner: SystemId, field: string, cadence: Cadence): void {
    const k = key(owner, field);
    if (this.entries.has(k)) throw new WorldError('undeclared-publish', `field ${owner}.${field} declared twice`);
    this.entries.set(k, { owner, field, cadence, value: undefined, publishedAtTick: -1, version: 0, epoch: 0, published: false });
  }

  cadenceOf(owner: SystemId, field: string): Cadence | undefined {
    return this.entries.get(key(owner, field))?.cadence;
  }

  publish(owner: SystemId, field: string, value: unknown, tick: number): void {
    const e = this.entry(owner, field);
    if (e.published && e.value !== value) e.epoch++;
    e.value = value;
    e.publishedAtTick = tick;
    e.version++;
    e.published = true;
  }

  /** Restore path: installs a value without touching version / publishedAtTick (set later by applyMeta). */
  installValue(owner: SystemId, field: string, value: unknown): void {
    const e = this.entry(owner, field);
    e.value = value;
    e.published = true;
  }

  /** Per-field publish metadata in declaration order (part of the kernel snapshot and state hash). */
  meta(): FieldMeta[] {
    return [...this.entries.values()].map((e) => ({ owner: e.owner, field: e.field, version: e.version, publishedAtTick: e.publishedAtTick }));
  }

  applyMeta(meta: readonly FieldMeta[]): void {
    const declared = [...this.entries.values()];
    if (meta.length !== declared.length) throw new WorldError('bad-meta', `world metadata has ${meta.length} fields, ${declared.length} are declared`);
    meta.forEach((m, i) => {
      const e = declared[i] as Entry;
      const ok =
        m.owner === e.owner &&
        m.field === e.field &&
        Number.isSafeInteger(m.version) && m.version >= 1 &&
        Number.isSafeInteger(m.publishedAtTick) && m.publishedAtTick >= -1;
      if (!ok) throw new WorldError('bad-meta', `world metadata entry ${i} does not match ${e.owner}.${e.field}`);
      e.version = m.version;
      e.publishedAtTick = m.publishedAtTick;
    });
  }

  valueOf(owner: SystemId, field: string): unknown {
    return this.entry(owner, field).value;
  }

  private entry(owner: SystemId, field: string): Entry {
    const e = this.entries.get(key(owner, field));
    if (!e) throw new WorldError('undeclared-publish', `${owner} publishes undeclared field '${field}'`);
    if (e.owner !== owner) throw new WorldError('not-owner', `${owner} cannot publish ${e.owner}.${field}`);
    return e;
  }

  /** Every declared field that has never been published (checked after init/restore). */
  unpublished(): string[] {
    const out: string[] = [];
    for (const e of this.entries.values()) if (!e.published) out.push(`${e.owner}.${e.field}`);
    return out;
  }

  /** Builds the derived read table (lagged / maxStaleness) for one reader's declarations. */
  deriveReads(reader: SystemId, reads: readonly ReadDecl[]): DerivedRead[] {
    return reads.map((r) => {
      const cadence = this.cadenceOf(r.system, r.field);
      if (cadence === undefined) throw new WorldError('undeclared-read', `${reader} reads ${r.system}.${r.field}, which is not published`);
      return {
        reader,
        writer: r.system,
        field: r.field,
        lagged: isLagged(reader, r.system),
        maxStalenessTicks: maxStaleness(reader, r.system, cadence),
      };
    });
  }

  readerFor(reader: SystemId, allowed: readonly DerivedRead[], tick: number): WorldReader {
    const allowedMap = new Map(allowed.map((d) => [key(d.writer, d.field), d]));
    const lookup = (system: SystemId, field: string): Entry => {
      const d = allowedMap.get(key(system, field));
      if (!d) throw new WorldError('undeclared-read', `${reader} did not declare a read of ${system}.${field}`);
      const e = this.entries.get(key(system, field)) as Entry;
      if (!e.published) throw new WorldError('unpublished', `${system}.${field} has not been published yet`);
      if (d.maxStalenessTicks !== null && tick - e.publishedAtTick > d.maxStalenessTicks) {
        throw new WorldError(
          'stale-read',
          `${reader} read ${system}.${field} published at tick ${e.publishedAtTick}, older than ${d.maxStalenessTicks} ticks at tick ${tick}`,
        );
      }
      return e;
    };
    return {
      get: <T>(system: SystemId, field: string): T => {
        const e = lookup(system, field);
        return (this.dev ? guardView(e) : e.value) as T;
      },
      versionOf: (system: SystemId, field: string): number => lookup(system, field).version,
    };
  }
}

function guardView(e: Entry): unknown {
  const v = e.value;
  if (v === null || typeof v !== 'object') return v;
  const epochAtRead = e.epoch;
  const target = v;
  const name = `${e.owner}.${e.field}`;
  const check = (): void => {
    if (e.epoch !== epochAtRead) {
      throw new StaleViewError(`view of ${name} is stale: the owner republished a new object (epoch ${epochAtRead} -> ${e.epoch}); re-read it via ctx.world`);
    }
  };
  return new Proxy(target, {
    get(t, prop) {
      check();
      const out = Reflect.get(t, prop, t) as unknown;
      // TypedArray / Map / Set methods require the real receiver.
      return typeof out === 'function' ? (out as (...a: unknown[]) => unknown).bind(t) : out;
    },
    set() {
      throw new WorldError('readonly-view', `published view of ${name} is read-only`);
    },
    defineProperty() {
      throw new WorldError('readonly-view', `published view of ${name} is read-only`);
    },
    deleteProperty() {
      throw new WorldError('readonly-view', `published view of ${name} is read-only`);
    },
    has(t, prop) {
      check();
      return Reflect.has(t, prop);
    },
    ownKeys(t) {
      check();
      return Reflect.ownKeys(t);
    },
  });
}
