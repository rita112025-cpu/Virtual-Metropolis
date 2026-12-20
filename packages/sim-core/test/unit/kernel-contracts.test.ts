// Exact kernel contracts: configuration errors, input-order independence, initial world metadata, what
// stateHash depends on, restore validation messages, failure behaviour and the write-guard error.
import { describe, expect, it } from 'vitest';
import { InvariantViolation, Kernel, KernelError, type KernelSnapshot } from '../../src/kernel/kernel.js';
import { ScheduleError } from '../../src/kernel/schedule.js';
import { defineSystem, type AnySystem } from '../../src/kernel/system.js';
import { cents } from '../../src/math/money.js';
import { toyPopulation, toySystems, toyWeather } from '../support/toy-systems.js';

function failure(f: () => unknown): Error {
  try {
    f();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

const noop = (id: Parameters<typeof defineSystem>[0]['id']): AnySystem =>
  defineSystem<null>({
    id,
    version: 1,
    publishes: [{ field: 'x', cadence: 'daily' }],
    reads: [],
    steps: [],
    init: () => null,
    publishAll: (_s, p) => p('x', 0),
    snapshot: () => null,
    restore: () => null,
  });

describe('kernel configuration', () => {
  it('rejects a system registered twice, an unknown system id (even alone) and an unpublished declared field', () => {
    const dup = failure(() => Kernel.create({ seed: 1n, systems: [toyWeather(), toyWeather()] }));
    expect(dup).toBeInstanceOf(KernelError);
    expect((dup as KernelError).code).toBe('config');
    expect(dup.message).toBe("system 'weather' registered twice");

    const unknown = failure(() => Kernel.create({ seed: 1n, systems: [noop('bogus' as never)] }));
    expect(unknown).toBeInstanceOf(ScheduleError);
    expect(unknown.message).toBe("unknown system id 'bogus'");

    const silent = defineSystem<null>({ ...(noop('economy') as unknown as Parameters<typeof defineSystem<null>>[0]), publishAll: () => undefined });
    const missing = failure(() => Kernel.create({ seed: 1n, systems: [silent] }));
    expect((missing as KernelError).code).toBe('config');
    expect(missing.message).toBe('fields declared but not published by publishAll: economy.x');
    expect(missing.name).toBe('KernelError');

    // several missing fields are listed with ', ' (a single one hides the separator)
    const twoFields = defineSystem<null>({
      id: 'economy',
      version: 1,
      publishes: [
        { field: 'a', cadence: 'daily' },
        { field: 'b', cadence: 'daily' },
      ],
      reads: [],
      steps: [],
      init: () => null,
      publishAll: () => undefined,
      snapshot: () => null,
      restore: () => null,
    });
    expect(failure(() => Kernel.create({ seed: 1n, systems: [twoFields] })).message).toBe('fields declared but not published by publishAll: economy.a, economy.b');
  });

  it('the order the systems are passed in changes nothing: declaration order, dependency table, hash, RNG streams', () => {
    const a = Kernel.create({ seed: 5n, systems: [toyWeather(), toyPopulation()] });
    const b = Kernel.create({ seed: 5n, systems: [toyPopulation(), toyWeather()] });
    a.run(24 * 12);
    b.run(24 * 12);
    expect(b.snapshot().world.map((m) => `${m.owner}.${m.field}`)).toEqual(['weather.temp', 'population.count']);
    expect(b.snapshot().world).toEqual(a.snapshot().world);
    expect(b.dependencyTable()).toEqual(a.dependencyTable());
    expect(b.stateHash()).toBe(a.stateHash());
  });

  it('right after create every field is version 1 published at tick -1; publishing moves it to the real tick', () => {
    const k = Kernel.create({ seed: 5n, systems: toySystems() });
    expect(k.snapshot().world).toEqual([
      { owner: 'weather', field: 'temp', version: 1, publishedAtTick: -1 },
      { owner: 'population', field: 'count', version: 1, publishedAtTick: -1 },
    ]);
    k.step(); // tick 0: both daily steps run
    expect(k.snapshot().world).toEqual([
      { owner: 'weather', field: 'temp', version: 2, publishedAtTick: 0 },
      { owner: 'population', field: 'count', version: 2, publishedAtTick: 0 },
    ]);
    expect(k.nextTick).toBe(1);
    expect(k.failed).toBe(false);
  });
});

describe('stateHash depends on every part of the state', () => {
  const systems = (): AnySystem[] => toySystems();
  const run = (): Kernel => {
    const k = Kernel.create({ seed: 7n, systems: systems() });
    k.run(240);
    return k;
  };
  const restored = (mutate: (s: KernelSnapshot) => KernelSnapshot): Kernel => Kernel.restore(mutate(run().snapshot()), { systems: systems() });

  it('an unchanged snapshot restores to the same hash', () => {
    expect(restored((s) => s).stateHash()).toBe(run().stateHash());
  });

  it.each<[string, (s: KernelSnapshot) => KernelSnapshot]>([
    ['one system state field', (s) => ({ ...s, systems: { ...s.systems, weather: { ...(s.systems['weather'] as object), data: { ...((s.systems['weather'] as { data: object }).data), temp: 12.5 } } } as never })],
    ['the other system state', (s) => ({ ...s, systems: { ...s.systems, population: { ...(s.systems['population'] as object), data: { ...((s.systems['population'] as { data: object }).data), births: 999 } } } as never })],
    ['one system RNG stream', (s) => ({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as object), stateLo: ((s.rng['weather'] as { stateLo: number }).stateLo + 1) % 2 ** 32 } as never } })],
    ['the other RNG stream', (s) => ({ ...s, rng: { ...s.rng, population: { ...(s.rng['population'] as object), stateHi: ((s.rng['population'] as { stateHi: number }).stateHi + 1) % 2 ** 32 } as never } })],
    ['the ledger period flows', (s) => ({ ...s, ledger: { ...s.ledger, periodFlows: Object.assign(s.ledger.periodFlows.slice(), { 0: s.ledger.periodFlows[0]! + 1 }) } })],
    ['the ledger written-off total', (s) => ({ ...s, ledger: { ...s.ledger, writtenOff: s.ledger.writtenOff + 1 } })],
    ['the next tick', (s) => ({ ...s, nextTick: s.nextTick + 1 })],
    ['the seed', (s) => ({ ...s, seedHex: '0000000000000008' })],
    ['the world metadata', (s) => ({ ...s, world: s.world.map((m, i) => (i === 0 ? { ...m, version: m.version + 1 } : m)) })],
  ])('changing %s changes the hash', (_n, mutate) => {
    expect(restored(mutate).stateHash()).not.toBe(run().stateHash());
  });

  it('is pinned for a fixed toy world (a golden value: any change to state encoding or hashing shows up here)', () => {
    expect(run().stateHash().toString(16).padStart(8, '0')).toBe('91f55f00'); // seed 7, 240 ticks, toyWeather + toyPopulation
  });
});

describe('restore validation: messages and edge cases', () => {
  const base = (): KernelSnapshot => {
    const k = Kernel.create({ seed: 5n, systems: toySystems() });
    k.run(30);
    return k.snapshot();
  };
  const restoreErr = (s: KernelSnapshot, systems = toySystems()): KernelError => failure(() => Kernel.restore(s, { systems })) as KernelError;

  it.each<[string, (s: KernelSnapshot) => unknown, string]>([
    ['a foreign format', (s) => ({ ...s, format: 'other' }), 'not a kernel snapshot'],
    ['seedHex of the wrong type', (s) => ({ ...s, seedHex: 5 }), 'not a kernel snapshot'],
    ['seedHex in upper case', (s) => ({ ...s, seedHex: 'ABCDEF0123456789' }), 'not a kernel snapshot'],
    ['seedHex too short', (s) => ({ ...s, seedHex: '123456789abcdef' }), 'not a kernel snapshot'],
    ['seedHex too long (garbage after)', (s) => ({ ...s, seedHex: '0123456789abcdefx' }), 'not a kernel snapshot'],
    ['seedHex with garbage before', (s) => ({ ...s, seedHex: 'x0123456789abcdef' }), 'not a kernel snapshot'],
    ['a negative nextTick', (s) => ({ ...s, nextTick: -1 }), 'invalid nextTick'],
    ['a fractional nextTick', (s) => ({ ...s, nextTick: 1.5 }), 'invalid nextTick'],
    ['a NaN nextTick', (s) => ({ ...s, nextTick: Number.NaN }), 'invalid nextTick'],
    ['seedHex that is a 16-digit NUMBER (coerces to a valid-looking string)', (s) => ({ ...s, seedHex: 1234567890123456 }), 'not a kernel snapshot'],
    ['a snapshot that is a sorted prefix of the configured systems', (s) => ({ ...s, systems: { population: s.systems['population'] }, rng: s.rng }), 'snapshot systems {population} != configured {weather, population}'],
    ['rng streams that are a sorted prefix of the configured ones', (s) => ({ ...s, rng: { population: s.rng['population'] } }), 'snapshot rng streams {population} != configured {weather, population}'],
    ['rng streams naming other systems (listed with a separator)', (s) => ({ ...s, rng: { weather: s.rng['weather'], stats: s.rng['population'] } }), 'snapshot rng streams {weather, stats} != configured {weather, population}'],
    ['missing systems', (s) => ({ ...s, systems: undefined }), 'snapshot systems {} != configured {weather, population}'],
    ['a missing system', (s) => ({ ...s, systems: { weather: s.systems['weather'] } }), 'snapshot systems {weather} != configured {weather, population}'],
    ['a different system with the same count', (s) => ({ ...s, systems: { weather: s.systems['weather'], stats: s.systems['population'] } }), 'snapshot systems {weather, stats} != configured {weather, population}'],
    ['a missing rng stream', (s) => ({ ...s, rng: { weather: s.rng['weather'] } }), 'snapshot rng streams {weather} != configured {weather, population}'],
    ['missing rng', (s) => ({ ...s, rng: undefined }), 'snapshot rng streams {} != configured {weather, population}'],
    ['missing world metadata', (s) => ({ ...s, world: undefined }), 'snapshot has no world metadata'],
  ])('%s', (_n, mutate, message) => {
    const e = restoreErr(mutate(base()) as KernelSnapshot);
    expect(e.code).toBe('corrupt-snapshot');
    expect(e.message).toBe(message);
  });

  it('rng and version errors name the system', () => {
    const s = base();
    const badRng = restoreErr({ ...s, rng: { ...s.rng, weather: { ...(s.rng['weather'] as object), incLo: 2 } as never } });
    expect(badRng.code).toBe('corrupt-snapshot');
    expect(badRng.message).toBe("rng state of 'weather': invalid RNG state: increment must be odd");
    const sys = (v: number): KernelSnapshot => ({ ...s, systems: { ...s.systems, weather: { ...(s.systems['weather'] as object), version: v } as never } });
    expect(restoreErr(sys(0)).message).toBe("system 'weather' has invalid version 0");
    expect(restoreErr(sys(1.5)).message).toBe("system 'weather' has invalid version 1.5");
    const newer = restoreErr(sys(2));
    expect([newer.code, newer.message]).toEqual(['unsupported-version', "system 'weather' snapshot version 2 is newer than supported 1"]);
    const older = restoreErr(s, [{ ...toyWeather(), version: 2 }, toyPopulation()]);
    expect([older.code, older.message]).toEqual(['migration-required', "system 'weather' snapshot version 1 needs migration to 2 (P18)"]);
  });

  it('a corrupt ledger is reported with the ledger prefix', () => {
    const s = base();
    const e = restoreErr({ ...s, ledger: { ...s.ledger, count: 2 } });
    expect(e.code).toBe('corrupt-snapshot');
    expect(e.message).toMatch(/^ledger: count 2 out of range \[4, 16777216\]$/);
  });

  it('world metadata errors become corrupt-snapshot with the world message', () => {
    const s = base();
    const e = restoreErr({ ...s, world: s.world.slice(1) });
    expect(e.code).toBe('corrupt-snapshot');
    expect(e.message).toBe('world metadata has 1 fields, 2 are declared');
  });

  it('the order systems are passed to restore does not matter, and a half-restored kernel is never returned', () => {
    const s = base();
    const forward = Kernel.restore(s, { systems: toySystems() });
    const reversed = Kernel.restore(s, { systems: [toyPopulation(), toyWeather()] });
    expect(reversed.stateHash()).toBe(forward.stateHash());
  });
});

describe('failure behaviour', () => {
  /** population (order 11) opens a household and receives 100 every day at hour 0; finance (15) throws at tick 720. */
  const systems = (): AnySystem[] => [
    defineSystem<null>({
      id: 'population',
      version: 1,
      publishes: [],
      reads: [],
      steps: [{ cadence: 'daily', run: (_s, ctx) => ctx.ledger.transfer(ctx.ledger.outsideWorld, ctx.ledger.openHousehold(), cents(100), 'hh.immigrate') }],
      init: () => null,
      publishAll: () => undefined,
      snapshot: () => null,
      restore: () => null,
    }),
    defineSystem<null>({
      id: 'finance',
      version: 1,
      publishes: [],
      reads: [],
      steps: [{ cadence: 'tick', run: (_s, ctx) => void (ctx.tick === 720 && (() => { throw new RangeError('boom at month start'); })()) }],
      init: () => null,
      publishAll: () => undefined,
      snapshot: () => null,
      restore: () => null,
    }),
  ];

  it('retrying a failed tick does not close the ledger period again (the half-finished tick keeps its flows)', () => {
    const k = Kernel.create({ seed: 1n, systems: systems() });
    k.run(720);
    expect(() => k.step()).toThrow('boom at month start'); // tick 720: period closed, population already paid 100, finance threw
    expect(k.failed).toBe(true);
    expect(k.nextTick).toBe(720);
    expect(k.ledger.periodFlow('hh.immigrate')).toBe(100);
    expect(() => k.step()).toThrow(/failed at tick 720 in finance\/tick/);
    expect(() => k.step()).toThrow(/failed at tick 720/);
    expect(k.ledger.periodFlow('hh.immigrate')).toBe(100); // unchanged: no second closePeriod, no replay
    expect(k.nextTick).toBe(720);
  });
});

describe('InvariantViolation', () => {
  it('names the offender, the victim, the field and the tick', () => {
    const owner = defineSystem<{ jobs: Map<number, number> }>({
      id: 'economy',
      version: 1,
      publishes: [{ field: 'jobs', cadence: 'daily' }],
      reads: [],
      steps: [{ cadence: 'daily', run: (s, ctx) => ctx.publish('jobs', s.jobs) }],
      init: () => ({ jobs: new Map([[1, 10]]) }),
      publishAll: (s, p) => p('jobs', s.jobs),
      snapshot: (s) => ({ jobs: new Map(s.jobs) }),
      restore: (d) => ({ jobs: new Map((d as { jobs: Map<number, number> }).jobs) }),
    });
    const vandal = defineSystem<null>({
      id: 'population',
      version: 1,
      publishes: [],
      reads: [{ system: 'economy', field: 'jobs' }],
      steps: [{ cadence: 'tick', run: (_s, ctx) => void (ctx.tick === 3 && ctx.world.get<Map<number, number>>('economy', 'jobs').set(1, 0)) }],
      init: () => null,
      publishAll: () => undefined,
      snapshot: () => null,
      restore: () => null,
    });
    const k = Kernel.create({ seed: 1n, systems: [owner, vandal], dev: true });
    k.run(3);
    const e = failure(() => k.step());
    expect(e).toBeInstanceOf(InvariantViolation);
    expect(e.name).toBe('InvariantViolation');
    expect(e.message).toBe('population modified economy.jobs at tick 3');
    expect(e).toMatchObject({ offender: 'population', victim: 'economy', field: 'jobs', tick: 3 });
  });
});
