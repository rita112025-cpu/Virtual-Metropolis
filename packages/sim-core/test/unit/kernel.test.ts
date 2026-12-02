import { describe, expect, it } from 'vitest';
import { InvariantViolation, Kernel, KernelError } from '../../src/kernel/kernel.js';
import { FirmSector, REASONS } from '../../src/kernel/ledger-reasons.js';
import { ledgerPortFor, type LedgerPort } from '../../src/kernel/ledger-port.js';
import { Ledger, LedgerError, type AccountId } from '../../src/kernel/ledger.js';
import { ScheduleError, type SystemId } from '../../src/kernel/schedule.js';
import { defineSystem, type AnySystem, type ReadDecl, type StepDecl } from '../../src/kernel/system.js';
import { StaleViewError, WorldError } from '../../src/kernel/world.js';
import { cents } from '../../src/math/money.js';

// --- toy systems ------------------------------------------------------------------------------------

interface Counter {
  n: number;
  draws: number[];
}

/** Publishes a daily counter 'n' and a random draw each day. */
function counterSystem(id: SystemId, reads: ReadDecl[] = [], extraStep?: StepDecl<Counter>): AnySystem {
  return defineSystem<Counter>({
    id,
    version: 1,
    publishes: [{ field: 'n', cadence: 'daily' }],
    reads,
    steps: [
      {
        cadence: 'daily',
        run: (s, ctx) => {
          s.n++;
          s.draws.push(ctx.rng.nextU32());
          ctx.publish('n', s.n);
        },
      },
      ...(extraStep ? [extraStep] : []),
    ],
    init: () => ({ n: 0, draws: [] }),
    publishAll: (s, publish) => publish('n', s.n),
    snapshot: (s) => ({ n: s.n, draws: [...s.draws] }),
    restore: (d) => {
      const x = d as Counter;
      return { n: x.n, draws: [...x.draws] };
    },
  });
}

describe('kernel: dependency derivation', () => {
  it('derives lagged / maxStaleness from SYSTEM_ORDER and field cadence', () => {
    const k = Kernel.create({
      seed: 1n,
      systems: [
        counterSystem('weather'),
        counterSystem('economy', [{ system: 'population', field: 'n' }]),
        counterSystem('population', [
          { system: 'weather', field: 'n' },
          { system: 'economy', field: 'n' },
        ]),
      ],
    });
    expect(k.dependencyTable()).toEqual([
      { reader: 'economy', writer: 'population', field: 'n', lagged: true, maxStalenessTicks: 25 },
      { reader: 'population', writer: 'weather', field: 'n', lagged: false, maxStalenessTicks: 24 },
      { reader: 'population', writer: 'economy', field: 'n', lagged: false, maxStalenessTicks: 24 },
    ]);
  });

  it('rejects self-reads, reads of unpublished fields, duplicate systems and missing initial publishes', () => {
    expect(() => Kernel.create({ seed: 1n, systems: [counterSystem('weather', [{ system: 'weather', field: 'n' }])] })).toThrow(ScheduleError);
    expect(() => Kernel.create({ seed: 1n, systems: [counterSystem('economy', [{ system: 'weather', field: 'n' }])] })).toThrow(WorldError);
    expect(() => Kernel.create({ seed: 1n, systems: [counterSystem('weather'), counterSystem('weather')] })).toThrow(KernelError);
    const silent = defineSystem<null>({
      id: 'roads',
      version: 1,
      publishes: [{ field: 'graph', cadence: 'onDemand' }],
      reads: [],
      steps: [],
      init: () => null,
      publishAll: () => undefined,
      snapshot: () => null,
      restore: () => null,
    });
    expect(() => Kernel.create({ seed: 1n, systems: [silent] })).toThrow(/not published by publishAll/);
  });
});

describe('kernel: world read rules', () => {
  it('an undeclared read throws even if the field exists', () => {
    const sneaky = counterSystem('economy', [], {
      cadence: 'tick',
      run: (_s, ctx) => void ctx.world.get('weather', 'n'),
    });
    const k = Kernel.create({ seed: 1n, systems: [counterSystem('weather'), sneaky] });
    expect(() => k.step()).toThrow(/did not declare a read/);
  });

  it('a read older than maxStaleness throws stale-read (writer stopped publishing)', () => {
    const lazyWeather = defineSystem<{ n: number }>({
      id: 'weather',
      version: 1,
      publishes: [{ field: 't', cadence: 'daily' }],
      reads: [],
      steps: [{ cadence: 'daily', run: (s, ctx) => (ctx.tick < 48 ? ctx.publish('t', ++s.n) : undefined) }],
      init: () => ({ n: 0 }),
      publishAll: (s, p) => p('t', s.n),
      snapshot: (s) => ({ ...s }),
      restore: (d) => ({ ...(d as { n: number }) }),
    });
    const reader = counterSystem('population', [{ system: 'weather', field: 't' }], {
      cadence: 'tick',
      run: (_s, ctx) => void ctx.world.get<number>('weather', 't'),
    });
    const k = Kernel.create({ seed: 1n, systems: [lazyWeather, reader] });
    // publishes at ticks 0 and 24; the tick-48 publish is skipped. Reads up to tick 48 (age 24) are legal,
    // the read at tick 49 (age 25 > maxStaleness 24) must fail.
    k.run(49);
    expect(() => k.step()).toThrow(/published at tick 24, older than 24 ticks at tick 49/);
  });

  it('onDemand fields report a version that increments on publish', () => {
    interface R {
      edits: number;
    }
    const roads = defineSystem<R>({
      id: 'roads',
      version: 1,
      publishes: [{ field: 'graph', cadence: 'onDemand' }],
      reads: [],
      steps: [{ cadence: 'daily', run: (s, ctx) => (ctx.cal.day === 2 ? ctx.publish('graph', { edits: ++s.edits }) : undefined) }],
      init: () => ({ edits: 0 }),
      publishAll: (s, p) => p('graph', { edits: s.edits }),
      snapshot: (s) => ({ ...s }),
      restore: (d) => ({ ...(d as R) }),
    });
    const seen: number[] = [];
    const traffic = counterSystem('traffic', [{ system: 'roads', field: 'graph' }], {
      cadence: 'tick', // counterSystem already owns the daily step (one step per cadence)
      run: (_s, ctx) => (ctx.cal.isDayStart ? void seen.push(ctx.world.versionOf('roads', 'graph')) : undefined),
    });
    const k = Kernel.create({ seed: 1n, systems: [roads, traffic] });
    k.run(24 * 4);
    expect(seen).toEqual([1, 1, 2, 2]); // the day-2 edit is visible in the same tick (traffic runs after roads)
  });
});

describe('kernel: dev protections (ARCHITECTURE §4.4 rule 2)', () => {
  it('a view kept across an owner buffer swap throws StaleViewError; a fresh read sees the new buffer', () => {
    interface Pop {
      buf: Float64Array;
    }
    const population = defineSystem<Pop>({
      id: 'population',
      version: 1,
      publishes: [{ field: 'income', cadence: 'tick' }],
      reads: [],
      steps: [
        {
          cadence: 'tick',
          run: (s, ctx) => {
            if (ctx.tick === 2) {
              const grown = new Float64Array(s.buf.length * 2); // SoA growth replaces the ArrayBuffer
              grown.set(s.buf);
              grown[3] = 42;
              s.buf = grown;
            }
            ctx.publish('income', s.buf);
          },
        },
      ],
      init: () => ({ buf: new Float64Array([1, 2]) }),
      publishAll: (s, p) => p('income', s.buf),
      snapshot: (s) => ({ buf: s.buf.slice() }),
      restore: (d) => ({ buf: (d as Pop).buf.slice() }),
    });
    const kept: { view: Float64Array | null; fresh: number } = { view: null, fresh: 0 };
    const landValue = counterSystem('landValue', [{ system: 'population', field: 'income' }], {
      cadence: 'tick',
      run: (_s, ctx) => {
        if (ctx.tick === 1) kept.view = ctx.world.get<Float64Array>('population', 'income'); // bad practice
        if (ctx.tick === 3) {
          kept.fresh = ctx.world.get<Float64Array>('population', 'income')[3] as number;
          void kept.view?.[0];
        }
      },
    });
    const k = Kernel.create({ seed: 1n, systems: [population, landValue], dev: true });
    k.run(3);
    expect(() => k.step()).toThrow(StaleViewError);
    expect(kept.fresh).toBe(42);
  });

  it('direct writes through a view are rejected; indirect mutation of another system Map is caught by the write guard', () => {
    interface Eco {
      jobs: Map<number, number>;
      prices: Float64Array;
    }
    const economy = defineSystem<Eco>({
      id: 'economy',
      version: 1,
      publishes: [
        { field: 'jobs', cadence: 'daily' },
        { field: 'prices', cadence: 'daily' },
      ],
      reads: [],
      steps: [{ cadence: 'daily', run: (s, ctx) => (ctx.publish('jobs', s.jobs), ctx.publish('prices', s.prices)) }],
      init: () => ({ jobs: new Map([[1, 10]]), prices: new Float64Array([5]) }),
      publishAll: (s, p) => (p('jobs', s.jobs), p('prices', s.prices)),
      snapshot: (s) => ({ jobs: new Map(s.jobs), prices: s.prices.slice() }),
      restore: (d) => ({ jobs: new Map((d as Eco).jobs), prices: (d as Eco).prices.slice() }),
    });
    const vandal = (mode: 'index' | 'map'): AnySystem =>
      counterSystem(
        'population',
        [
          { system: 'economy', field: 'jobs' },
          { system: 'economy', field: 'prices' },
        ],
        {
          cadence: 'tick',
          run: (_s, ctx) => {
            if (ctx.tick !== 5) return;
            if (mode === 'index') ctx.world.get<Float64Array>('economy', 'prices')[0] = 999;
            else ctx.world.get<Map<number, number>>('economy', 'jobs').set(1, 0); // bound method bypasses the Proxy
          },
        },
      );
    const k1 = Kernel.create({ seed: 1n, systems: [economy, vandal('index')], dev: true });
    k1.run(5);
    expect(() => k1.step()).toThrow(/read-only/);

    const k2 = Kernel.create({ seed: 1n, systems: [economy, vandal('map')], dev: true });
    k2.run(5);
    let caught: unknown;
    try {
      k2.step();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvariantViolation);
    expect(caught).toMatchObject({ offender: 'population', victim: 'economy', field: 'jobs', tick: 5 });
  });

  it('without dev mode, views are the raw objects (zero-copy, no Proxy)', () => {
    let same = false;
    const owner = defineSystem<{ a: Float64Array }>({
      id: 'economy',
      version: 1,
      publishes: [{ field: 'a', cadence: 'daily' }],
      reads: [],
      steps: [],
      init: () => ({ a: new Float64Array(1) }),
      publishAll: (s, p) => p('a', s.a),
      snapshot: (s) => ({ a: s.a.slice() }),
      restore: (d) => ({ a: (d as { a: Float64Array }).a.slice() }),
    });
    const holder: { ref: Float64Array | null } = { ref: null };
    const reader = counterSystem('population', [{ system: 'economy', field: 'a' }], {
      cadence: 'tick',
      run: (_s, ctx) => {
        const v = ctx.world.get<Float64Array>('economy', 'a');
        same = holder.ref === null || holder.ref === v;
        holder.ref = v;
      },
    });
    const k = Kernel.create({ seed: 1n, systems: [owner, reader] });
    k.run(2);
    expect(same).toBe(true);
  });
});

describe('kernel: ledger period switch happens before any system runs', () => {
  it('a transfer made at hour 0 of a month start by an earlier system belongs to the new month', () => {
    interface Pop {
      a: AccountId;
      b: AccountId;
    }
    const splitIdx = REASONS.findIndex((r) => r.code === 'hh.split');
    const closedSeen: Array<{ tick: number; amount: number }> = [];
    const paidByMonth = new Map<number, number>();
    // population (order 11) pays at hour 0 every day; finance (order 15) reads the closed month afterwards.
    const population = defineSystem<Pop>({
      id: 'population',
      version: 1,
      publishes: [],
      reads: [],
      steps: [
        {
          cadence: 'daily',
          run: (s, ctx) => {
            const amount = 100 + ctx.cal.dayOfMonth; // varies so a misplaced day would change the sums
            ctx.ledger.transfer(s.a, s.b, cents(amount), 'hh.split');
            const m = ctx.cal.year * 12 + ctx.cal.month;
            paidByMonth.set(m, (paidByMonth.get(m) ?? 0) + amount);
          },
        },
      ],
      init: ({ ledger }) => {
        const a = ledger.openHousehold();
        const b = ledger.openHousehold();
        ledger.transfer(ledger.outsideWorld, a, cents(10_000_000), 'hh.immigrate');
        return { a, b };
      },
      publishAll: () => undefined,
      snapshot: (s) => ({ ...s }),
      restore: (d) => ({ ...(d as Pop) }),
    });
    const finance = counterSystem('finance', [], {
      cadence: 'monthly',
      run: (_s, ctx) => {
        if (ctx.closedPeriod) closedSeen.push({ tick: ctx.tick, amount: ctx.closedPeriod[splitIdx] as number });
      },
    });
    const k = Kernel.create({ seed: 1n, systems: [population, finance] });
    k.run(720 * 3 + 1); // three month boundaries (720, 1440, 2160) are processed
    expect(closedSeen.map((c) => c.tick)).toEqual([720, 1440, 2160]);
    expect(closedSeen.map((c) => c.amount)).toEqual([paidByMonth.get(0), paidByMonth.get(1), paidByMonth.get(2)]);
    expect(k.ledger.periodFlow('hh.split')).toBe(paidByMonth.get(3)); // tick 2160's hour-0 transfer is in the open period
  });
});

describe('kernel: failure handling (ARCHITECTURE §12)', () => {
  const flaky = (failAt: number | null): AnySystem =>
    counterSystem('economy', [{ system: 'weather', field: 'n' }], {
      cadence: 'tick',
      run: (_s, ctx) => {
        if (ctx.tick === failAt) throw new RangeError('injected failure');
      },
    });

  it('refuses to snapshot after a mid-tick failure and refuses further ticks', () => {
    const k = Kernel.create({ seed: 7n, systems: [counterSystem('weather'), flaky(30), counterSystem('stats')] });
    k.run(30);
    expect(() => k.step()).toThrow('injected failure');
    expect(k.failed).toBe(true);
    let code = '';
    try {
      k.snapshot();
    } catch (e) {
      code = e instanceof KernelError ? e.code : 'other';
    }
    expect(code).toBe('failed');
    expect(() => k.stateHash()).toThrow(KernelError);
    expect(() => k.step()).toThrow(/failed at tick 30/);
  });

  it('continuing from the last complete snapshot equals an uninterrupted run', () => {
    const systems = (failAt: number | null): AnySystem[] => [counterSystem('weather'), flaky(failAt), counterSystem('stats', [{ system: 'economy', field: 'n' }])];
    const straight = Kernel.create({ seed: 7n, systems: systems(null) });
    straight.run(24 * 40);

    const k = Kernel.create({ seed: 7n, systems: systems(24 * 20 + 5) });
    k.run(24 * 20);
    const lastGood = k.snapshot(); // e.g. the monthly autosave
    k.run(5);
    expect(() => k.step()).toThrow('injected failure');
    const resumed = Kernel.restore(JSON.parse(JSON.stringify(lastGood, replacer), reviver) as typeof lastGood, { systems: systems(null) });
    resumed.run(24 * 40 - resumed.nextTick);
    expect(resumed.nextTick).toBe(straight.nextTick);
    expect(resumed.stateHash()).toBe(straight.stateHash());
  });
});

describe('kernel: determinism', () => {
  it('same seed -> same hash; different seed -> different hash; per-system RNG streams differ', () => {
    const make = (seed: bigint): Kernel => Kernel.create({ seed, systems: [counterSystem('weather'), counterSystem('economy')] });
    const a = make(99n);
    const b = make(99n);
    const c = make(100n);
    for (const k of [a, b, c]) k.run(24 * 10);
    expect(a.stateHash()).toBe(b.stateHash());
    expect(a.stateHash()).not.toBe(c.stateHash());
    const snap = a.snapshot();
    expect((snap.systems['weather']?.data as Counter).draws).not.toEqual((snap.systems['economy']?.data as Counter).draws);
    expect(snap.seedHex).toBe('0000000000000063');
  });

  it('a u64 seed above 2^53 survives snapshot/restore exactly', () => {
    const seed = 2n ** 64n - 1n;
    const k = Kernel.create({ seed, systems: [counterSystem('weather')] });
    k.run(24);
    const back = Kernel.restore(k.snapshot(), { systems: [counterSystem('weather')] });
    expect(back.snapshot().seedHex).toBe('ffffffffffffffff');
    back.run(24);
    k.run(24);
    expect(back.stateHash()).toBe(k.stateHash());
  });

  it('restore rejects foreign or incomplete snapshots', () => {
    const k = Kernel.create({ seed: 1n, systems: [counterSystem('weather')] });
    const s = k.snapshot();
    expect(() => Kernel.restore({ ...s, format: 'nope' as 'vm-kernel' }, { systems: [counterSystem('weather')] })).toThrow(KernelError);
    expect(() => Kernel.restore({ ...s, seedHex: '12' }, { systems: [counterSystem('weather')] })).toThrow(KernelError);
    expect(() => Kernel.restore(s, { systems: [counterSystem('weather'), counterSystem('economy')] })).toThrow(/snapshot systems \{weather\} != configured/);
  });
});

describe('kernel: world metadata survives snapshot/restore (version, publishedAtTick)', () => {
  interface R {
    edits: number;
  }
  /** roads republishes 'graph' (onDemand) every 3rd day. */
  const roads = (): AnySystem =>
    defineSystem<R>({
      id: 'roads',
      version: 1,
      publishes: [{ field: 'graph', cadence: 'onDemand' }],
      reads: [],
      steps: [{ cadence: 'daily', run: (s, ctx) => (ctx.cal.day % 3 === 0 ? ctx.publish('graph', { edits: ++s.edits }) : undefined) }],
      init: () => ({ edits: 0 }),
      publishAll: (s, p) => p('graph', { edits: s.edits }),
      snapshot: (s) => ({ ...s }),
      restore: (d) => ({ ...(d as R) }),
    });
  interface T {
    lastSeen: number;
    rebuilds: number;
  }
  /** traffic rebuilds whenever the graph version moved, remembering the last version in its own state. */
  const traffic = (): AnySystem =>
    defineSystem<T>({
      id: 'traffic',
      version: 1,
      publishes: [],
      reads: [{ system: 'roads', field: 'graph' }],
      steps: [
        {
          cadence: 'daily',
          run: (s, ctx) => {
            const v = ctx.world.versionOf('roads', 'graph');
            if (v !== s.lastSeen) {
              s.lastSeen = v;
              s.rebuilds++;
            }
          },
        },
      ],
      init: () => ({ lastSeen: 0, rebuilds: 0 }),
      publishAll: () => undefined,
      snapshot: (s) => ({ ...s }),
      restore: (d) => ({ ...(d as T) }),
    });

  it('a reader tracking lastSeenVersion rebuilds exactly as often after save/load as without it', () => {
    const straight = Kernel.create({ seed: 3n, systems: [roads(), traffic()] });
    straight.run(24 * 30);
    const k = Kernel.create({ seed: 3n, systems: [roads(), traffic()] });
    k.run(24 * 13 + 5);
    const resumed = Kernel.restore(k.snapshot(), { systems: [roads(), traffic()] });
    resumed.run(24 * 30 - resumed.nextTick);
    const rebuilds = (kk: Kernel): number => (kk.snapshot().systems['traffic']?.data as T).rebuilds;
    expect(rebuilds(resumed)).toBe(rebuilds(straight));
    expect(resumed.stateHash()).toBe(straight.stateHash());
    expect(resumed.snapshot().world).toEqual(straight.snapshot().world);
  });

  it('stateHash covers world metadata', () => {
    const k = Kernel.create({ seed: 3n, systems: [roads(), traffic()] });
    k.run(30);
    const s = k.snapshot();
    const bumped = { ...s, world: s.world.map((m) => ({ ...m, version: m.version + 1 })) };
    expect(Kernel.restore(bumped, { systems: [roads(), traffic()] }).stateHash()).not.toBe(k.stateHash());
  });

  it('stale-read fires at the same tick with or without a save/load in between', () => {
    interface W {
      n: number;
    }
    const weather = (): AnySystem =>
      defineSystem<W>({
        id: 'weather',
        version: 1,
        publishes: [{ field: 'x', cadence: 'daily' }],
        reads: [],
        steps: [{ cadence: 'tick', run: (s, ctx) => (ctx.tick === 40 ? ctx.publish('x', ++s.n) : undefined) }],
        init: () => ({ n: 0 }),
        publishAll: (s, p) => p('x', s.n),
        snapshot: (s) => ({ ...s }),
        restore: (d) => ({ ...(d as W) }),
      });
    // economy (10) reads weather (1): not lagged, daily -> maxStaleness 24... use a lagged reader for 25:
    const reader = (): AnySystem =>
      defineSystem<W>({
        id: 'terrain', // order 2 reads weather (1): maxStaleness 24
        version: 1,
        publishes: [],
        reads: [{ system: 'weather', field: 'x' }],
        steps: [{ cadence: 'tick', run: (_s, ctx) => (ctx.tick >= 40 ? void ctx.world.get('weather', 'x') : undefined) }],
        init: () => ({ n: 0 }),
        publishAll: () => undefined,
        snapshot: (s) => ({ ...s }),
        restore: (d) => ({ ...(d as W) }),
      });
    const failTick = (kk: Kernel): number => {
      for (;;) {
        const t = kk.nextTick;
        try {
          kk.step();
        } catch (e) {
          expect(e).toBeInstanceOf(WorldError);
          return t;
        }
      }
    };
    const straight = Kernel.create({ seed: 1n, systems: [weather(), reader()] });
    const k = Kernel.create({ seed: 1n, systems: [weather(), reader()] });
    k.run(50);
    const resumed = Kernel.restore(k.snapshot(), { systems: [weather(), reader()] });
    expect(failTick(straight)).toBe(65); // published at 40, 65 - 40 = 25 > 24
    expect(failTick(resumed)).toBe(65);
  });
});

describe('kernel: restore validates the snapshot against the configured systems', () => {
  const systems = (): AnySystem[] => [counterSystem('weather'), counterSystem('economy')];
  const base = (): ReturnType<Kernel['snapshot']> => {
    const k = Kernel.create({ seed: 5n, systems: systems() });
    k.run(30);
    return k.snapshot();
  };
  const codeOf = (f: () => unknown): string => {
    try {
      f();
      return 'ok';
    } catch (e) {
      return e instanceof KernelError ? e.code : `foreign:${(e as Error).name}`;
    }
  };

  it.each<[string, (s: ReturnType<Kernel['snapshot']>) => ReturnType<Kernel['snapshot']>, string]>([
    ['an extra system in the snapshot', (s) => ({ ...s, systems: { ...s.systems, stats: { version: 1, data: { n: 0, draws: [] } } } }), 'corrupt-snapshot'],
    ['a missing system state', (s) => ({ ...s, systems: { weather: s.systems['weather'] as never } }), 'corrupt-snapshot'],
    ['an extra rng stream', (s) => ({ ...s, rng: { ...s.rng, stats: s.rng['weather'] as never } }), 'corrupt-snapshot'],
    ['rng word 1.5', (s) => ({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as never as object), stateLo: 1.5 } as never } }), 'corrupt-snapshot'],
    ['rng word 2^32', (s) => ({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as never as object), stateHi: 2 ** 32 } as never } }), 'corrupt-snapshot'],
    ['rng word -1', (s) => ({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as never as object), incHi: -1 } as never } }), 'corrupt-snapshot'],
    ['even rng increment', (s) => ({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as never as object), incLo: 2 } as never } }), 'corrupt-snapshot'],
    ['a newer system version', (s) => ({ ...s, systems: { ...s.systems, weather: { version: 2, data: s.systems['weather']?.data } } }), 'unsupported-version'],
    ['an older system version', (s) => ({ ...s, systems: { ...s.systems, weather: { version: 0.5, data: s.systems['weather']?.data } } }), 'corrupt-snapshot'],
    ['world metadata for another field', (s) => ({ ...s, world: s.world.map((m, i) => (i === 0 ? { ...m, field: 'zzz' } : m)) }), 'corrupt-snapshot'],
    ['world metadata missing', (s) => ({ ...s, world: [] }), 'corrupt-snapshot'],
    ['a corrupt ledger', (s) => ({ ...s, ledger: { ...s.ledger, count: 2 } }), 'corrupt-snapshot'],
    ['a negative nextTick', (s) => ({ ...s, nextTick: -1 }), 'corrupt-snapshot'],
  ])('%s -> %s', (_name, mutate, code) => {
    expect(codeOf(() => Kernel.restore(mutate(base()), { systems: systems() }))).toBe(code);
  });

  it('an older (lower) supported version requires migration instead of reaching restore()', () => {
    const v2 = (id: SystemId): AnySystem => ({ ...counterSystem(id), version: 2 });
    expect(codeOf(() => Kernel.restore(base(), { systems: [v2('weather'), counterSystem('economy')] }))).toBe('migration-required');
  });
});

describe('kernel: LedgerPort restricts each system to its F-table flows (§4.4 rule 1)', () => {
  it('rejects flows the system does not own and account kinds it does not manage', () => {
    const ledger = new Ledger();
    const population = ledgerPortFor(ledger, 'population');
    const development = ledgerPortFor(ledger, 'development');
    const finance = ledgerPortFor(ledger, 'finance');
    const hh = population.openHousehold();
    population.transfer(population.outsideWorld, hh, cents(500), 'hh.immigrate');
    const firm = development.openFirm(FirmSector.Office);
    const codeOf = (f: () => unknown): string => {
      try {
        f();
        return 'ok';
      } catch (e) {
        return e instanceof LedgerError ? e.code : 'foreign';
      }
    };
    expect(codeOf(() => population.transfer(firm, population.city, cents(1), 'tax.business'))).toBe('reason-not-owned');
    expect(codeOf(() => population.transfer(hh, population.city, cents(1), 'tax.income'))).toBe('reason-not-owned'); // taxes belong to finance
    expect(codeOf(() => ledgerPortFor(ledger, 'landValue').transfer(hh, ledger.landlords, cents(1), 'rent'))).toBe('reason-not-owned'); // single payer: population
    expect(codeOf(() => population.transfer(hh, population.landlords, cents(1), 'rent'))).toBe('ok');
    expect(codeOf(() => finance.transfer(hh, finance.city, cents(1), 'tax.income'))).toBe('ok');
    expect(codeOf(() => finance.openHousehold())).toBe('account-not-owned');
    expect(codeOf(() => population.openFirm(FirmSector.Office))).toBe('account-not-owned');
    expect(codeOf(() => finance.closeAccount(hh))).toBe('account-not-owned');
    expect(codeOf(() => population.closeAccount(firm))).toBe('account-not-owned');
    expect(codeOf(() => population.transfer(hh, hh, cents(0), 'nope'))).toBe('unknown-reason');
    expect(codeOf(() => ledgerPortFor(ledger, 'economy').closeAccount(firm))).toBe('ok'); // economy closes firms on BuildingRemoved
  });

  it('every F-table rule names at least one initiating system, and kernel-only operations are not on the port type', () => {
    for (const r of REASONS) expect(r.systems.length, r.code).toBeGreaterThan(0);
    const port: LedgerPort = ledgerPortFor(new Ledger(), 'finance');
    // Type-level assertions, checked by `tsc -b` (the functions are never called):
    // @ts-expect-error closePeriod is kernel-only
    const close = (): unknown => port.closePeriod();
    // @ts-expect-error snapshot is kernel-only
    const snap = (): unknown => port.snapshot();
    // @ts-expect-error openAccount is replaced by owner-checked openHousehold/openFirm
    const open = (): unknown => port.openAccount(2);
    expect([close, snap, open].every((f) => typeof f === 'function')).toBe(true);
    expect('closePeriod' in port).toBe(false);
  });
});

// JSON round-trip that keeps TypedArrays (stands in for the real save format, P18).
function replacer(_k: string, v: unknown): unknown {
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return { __typed: v.constructor.name, data: Array.from(v as Float64Array) };
  return v;
}
function reviver(_k: string, v: unknown): unknown {
  if (v && typeof v === 'object' && '__typed' in v) {
    const { __typed, data } = v as { __typed: string; data: number[] };
    const ctors: Record<string, (d: number[]) => unknown> = {
      Uint8Array: (d) => Uint8Array.from(d),
      Uint32Array: (d) => Uint32Array.from(d),
      Float64Array: (d) => Float64Array.from(d),
    };
    const make = ctors[__typed];
    if (!make) throw new Error(`unsupported typed array ${__typed}`);
    return make(data);
  }
  return v;
}
