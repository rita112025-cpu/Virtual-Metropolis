// World contract (ARCHITECTURE §4.3 / §4.4 rule 2): publish bookkeeping, derived reads, metadata and the dev
// Proxy views. Tested directly (not through Kernel) so each rule is pinned on its own.
import { describe, expect, it } from 'vitest';
import { StaleViewError, World, WorldError, type FieldMeta } from '../../src/kernel/world.js';

interface Setup {
  w: World;
  read: (reader: 'population' | 'economy', tick: number) => ReturnType<World['readerFor']>;
}

/** economy(10) owns n (daily), prices (daily), graph (onDemand); population(11) owns jobs (daily). */
function setup(dev = true): Setup {
  const w = new World(dev);
  w.declare('economy', 'n', 'daily');
  w.declare('economy', 'prices', 'daily');
  w.declare('economy', 'graph', 'onDemand');
  w.declare('population', 'jobs', 'daily');
  return {
    w,
    read: (reader, tick) => {
      const reads =
        reader === 'population'
          ? [
              { system: 'economy' as const, field: 'n' },
              { system: 'economy' as const, field: 'prices' },
              { system: 'economy' as const, field: 'graph' },
            ]
          : [{ system: 'population' as const, field: 'jobs' }];
      return w.readerFor(reader, w.deriveReads(reader, reads), tick);
    },
  };
}

function codeOf(f: () => unknown): { code?: string; name: string; message: string } {
  try {
    f();
  } catch (e) {
    const err = e as WorldError;
    return { code: err.code, name: err.name, message: err.message };
  }
  throw new Error('expected an error');
}

describe('World: declaration and publishing', () => {
  it('rejects a duplicate declaration and publishing an undeclared field, with exact messages', () => {
    const { w } = setup();
    expect(codeOf(() => w.declare('economy', 'n', 'daily'))).toEqual({
      code: 'undeclared-publish',
      name: 'WorldError',
      message: 'field economy.n declared twice',
    });
    expect(codeOf(() => w.publish('economy', 'zzz', 1, 0))).toEqual({
      code: 'undeclared-publish',
      name: 'WorldError',
      message: "economy publishes undeclared field 'zzz'",
    });
    // a field exists per (owner, field): another system cannot publish economy's field under its own name
    expect(codeOf(() => w.publish('population', 'n', 1, 0)).code).toBe('undeclared-publish');
  });

  it('tracks version, publishedAtTick, value and cadence; unpublished() names what is missing', () => {
    const { w } = setup();
    expect(w.unpublished()).toEqual(['economy.n', 'economy.prices', 'economy.graph', 'population.jobs']);
    expect(w.cadenceOf('economy', 'graph')).toBe('onDemand');
    expect(w.cadenceOf('economy', 'nope')).toBeUndefined();
    w.publish('economy', 'n', 10, 4);
    w.publish('economy', 'n', 11, 9);
    expect(w.valueOf('economy', 'n')).toBe(11);
    expect(w.meta().find((m) => m.field === 'n')).toEqual({ owner: 'economy', field: 'n', version: 2, publishedAtTick: 9 });
    expect(w.unpublished()).not.toContain('economy.n');
  });

  it('installValue stores the value and marks it published without touching version or publishedAtTick', () => {
    const { w } = setup();
    w.installValue('economy', 'n', 5);
    expect(w.valueOf('economy', 'n')).toBe(5);
    expect(w.unpublished()).not.toContain('economy.n');
    expect(w.meta().find((m) => m.field === 'n')).toEqual({ owner: 'economy', field: 'n', version: 0, publishedAtTick: -1 });
    expect(codeOf(() => w.installValue('economy', 'zzz', 1)).code).toBe('undeclared-publish');
  });
});

describe('World: derived reads and read checks', () => {
  it('deriveReads reports lagged and maxStaleness; an undeclared target is an error with a message', () => {
    const { w } = setup();
    expect(w.deriveReads('population', [{ system: 'economy', field: 'n' }])).toEqual([
      { reader: 'population', writer: 'economy', field: 'n', lagged: false, maxStalenessTicks: 24 },
    ]);
    expect(w.deriveReads('economy', [{ system: 'population', field: 'jobs' }])).toEqual([
      { reader: 'economy', writer: 'population', field: 'jobs', lagged: true, maxStalenessTicks: 25 },
    ]);
    expect(w.deriveReads('population', [{ system: 'economy', field: 'graph' }])[0]?.maxStalenessTicks).toBeNull();
    expect(codeOf(() => w.deriveReads('population', [{ system: 'economy', field: 'zzz' }]))).toEqual({
      code: 'undeclared-read',
      name: 'WorldError',
      message: 'population reads economy.zzz, which is not published',
    });
  });

  it('refuses undeclared reads and unpublished fields, with messages', () => {
    const { w, read } = setup();
    const r = read('population', 0);
    expect(codeOf(() => r.get('economy', 'n'))).toEqual({
      code: 'unpublished',
      name: 'WorldError',
      message: 'economy.n has not been published yet',
    });
    expect(codeOf(() => r.versionOf('economy', 'n')).code).toBe('unpublished');
    expect(codeOf(() => r.get('economy', 'secret'))).toEqual({
      code: 'undeclared-read',
      name: 'WorldError',
      message: 'population did not declare a read of economy.secret',
    });
    w.publish('economy', 'n', 1, 0);
    expect(r.get('economy', 'n')).toBe(1);
  });

  it('a time-based read goes stale exactly one tick past maxStaleness (non-lagged: 24, lagged: 25)', () => {
    const { w, read } = setup();
    w.publish('economy', 'n', 1, 5);
    expect(read('population', 5 + 24).get('economy', 'n')).toBe(1);
    expect(codeOf(() => read('population', 5 + 25).get('economy', 'n'))).toEqual({
      code: 'stale-read',
      name: 'WorldError',
      message: 'population read economy.n published at tick 5, older than 24 ticks at tick 30',
    });
    expect(codeOf(() => read('population', 5 + 25).versionOf('economy', 'n')).code).toBe('stale-read');
    w.publish('population', 'jobs', 7, 2);
    expect(read('economy', 2 + 25).get('population', 'jobs')).toBe(7);
    expect(codeOf(() => read('economy', 2 + 26).get('population', 'jobs')).message).toBe(
      'economy read population.jobs published at tick 2, older than 25 ticks at tick 28',
    );
  });

  it('an onDemand field never goes stale by time, and versionOf counts publishes', () => {
    const { w, read } = setup();
    w.publish('economy', 'graph', { edits: 1 }, 0);
    expect(read('population', 1_000_000).versionOf('economy', 'graph')).toBe(1);
    w.publish('economy', 'graph', { edits: 2 }, 5);
    w.publish('economy', 'graph', { edits: 2 }, 6);
    expect(read('population', 1_000_000).versionOf('economy', 'graph')).toBe(3);
  });
});

describe('World: metadata (snapshot / restore)', () => {
  const valid = (w: World): FieldMeta[] => w.meta().map((m) => ({ ...m, version: 1, publishedAtTick: -1 }));

  it('applyMeta installs version and publishedAtTick for every field, in declaration order', () => {
    const { w } = setup();
    const meta = valid(w).map((m, i) => ({ ...m, version: i + 1, publishedAtTick: i * 10 }));
    w.applyMeta(meta);
    expect(w.meta()).toEqual(meta);
  });

  it('accepts the smallest legal values: version 1 and publishedAtTick -1', () => {
    const { w } = setup();
    expect(() => w.applyMeta(valid(w))).not.toThrow();
  });

  it.each<[string, (m: FieldMeta[]) => FieldMeta[], string]>([
    ['too few entries', (m) => m.slice(1), 'world metadata has 3 fields, 4 are declared'],
    ['too many entries', (m) => [...m, m[0] as FieldMeta], 'world metadata has 5 fields, 4 are declared'],
    ['another owner', (m) => m.map((x, i) => (i === 0 ? { ...x, owner: 'population' as const } : x)), 'world metadata entry 0 does not match economy.n'],
    ['another field', (m) => m.map((x, i) => (i === 1 ? { ...x, field: 'other' } : x)), 'world metadata entry 1 does not match economy.prices'],
    ['version 0', (m) => m.map((x, i) => (i === 2 ? { ...x, version: 0 } : x)), 'world metadata entry 2 does not match economy.graph'],
    ['fractional version', (m) => m.map((x, i) => (i === 3 ? { ...x, version: 1.5 } : x)), 'world metadata entry 3 does not match population.jobs'],
    ['publishedAtTick -2', (m) => m.map((x, i) => (i === 0 ? { ...x, publishedAtTick: -2 } : x)), 'world metadata entry 0 does not match economy.n'],
    ['fractional publishedAtTick', (m) => m.map((x, i) => (i === 0 ? { ...x, publishedAtTick: 0.5 } : x)), 'world metadata entry 0 does not match economy.n'],
    ['NaN publishedAtTick', (m) => m.map((x, i) => (i === 0 ? { ...x, publishedAtTick: Number.NaN } : x)), 'world metadata entry 0 does not match economy.n'],
  ])('rejects %s', (_n, mutate, message) => {
    const { w } = setup();
    expect(codeOf(() => w.applyMeta(mutate(valid(w))))).toEqual({ code: 'bad-meta', name: 'WorldError', message });
  });
});

describe('World: dev views (epoch and Proxy traps)', () => {
  it('republishing the SAME object keeps previously obtained views valid; a DIFFERENT object invalidates them', () => {
    const { w, read } = setup();
    const a = { x: 1 };
    w.publish('economy', 'prices', a, 0);
    const view = read('population', 0).get<{ x: number }>('economy', 'prices');
    expect(view.x).toBe(1);
    w.publish('economy', 'prices', a, 1); // same object: epoch unchanged
    expect(view.x).toBe(1);
    w.publish('economy', 'prices', { x: 2 }, 2); // different object: epoch +1
    expect(codeOf(() => view.x).name).toBe('StaleViewError');
    expect(read('population', 2).get<{ x: number }>('economy', 'prices').x).toBe(2); // fresh view sees the new object
  });

  it('stale-view message names the field and both epochs; an A -> B -> A swap is still stale', () => {
    const { w, read } = setup();
    const a = { x: 1 };
    w.publish('economy', 'prices', a, 0);
    const first = read('population', 0).get<{ x: number }>('economy', 'prices');
    w.publish('economy', 'prices', { x: 2 }, 1);
    expect(codeOf(() => first.x).message).toBe('view of economy.prices is stale: the owner republished a new object (epoch 0 -> 1); re-read it via ctx.world');
    w.publish('economy', 'prices', a, 2); // back to the original object, but the epoch is now 2
    expect(codeOf(() => first.x).message).toBe('view of economy.prices is stale: the owner republished a new object (epoch 0 -> 2); re-read it via ctx.world');
    expect(new StaleViewError('x').name).toBe('StaleViewError');
  });

  it('the very first publish does not bump the epoch (a view taken after it survives a same-object republish)', () => {
    const { w, read } = setup();
    const a = [1, 2, 3];
    w.publish('economy', 'prices', a, 0);
    const v = read('population', 0).get<number[]>('economy', 'prices');
    w.publish('economy', 'prices', a, 1);
    expect(v.length).toBe(3);
  });

  it('returns primitives, null and undefined untouched (nothing to proxy)', () => {
    const { w, read } = setup();
    const r = read('population', 0);
    w.publish('economy', 'n', 42, 0);
    w.publish('economy', 'prices', null, 0);
    w.publish('economy', 'graph', undefined, 0);
    expect(r.get('economy', 'n')).toBe(42);
    expect(r.get('economy', 'prices')).toBeNull();
    expect(r.get('economy', 'graph')).toBeUndefined();
  });

  it('non-dev mode hands out the raw object (zero-copy, no Proxy), whatever the owner does later', () => {
    const { w, read } = setup(false);
    const a = { x: 1 };
    w.publish('economy', 'prices', a, 0);
    const view = read('population', 0).get('economy', 'prices');
    expect(view).toBe(a);
    w.publish('economy', 'prices', { x: 2 }, 1);
    expect((view as { x: number }).x).toBe(1);
  });

  describe('Proxy traps, fresh and stale', () => {
    const fresh = (value: unknown): { view: Record<string, unknown>; republish: () => void } => {
      const { w, read } = setup();
      w.publish('economy', 'prices', value, 0);
      const view = read('population', 0).get<Record<string, unknown>>('economy', 'prices');
      return { view, republish: () => w.publish('economy', 'prices', {}, 1) };
    };
    const readOnly = 'published view of economy.prices is read-only';

    it('get works for properties and for methods (bound to the real receiver)', () => {
      const { view } = fresh({ x: 1, nested: { y: 2 } });
      expect(view['x']).toBe(1);
      expect(view['missing']).toBeUndefined();
      const m = fresh(new Map([['a', 1]])).view as unknown as Map<string, number>;
      expect(m.get('a')).toBe(1);
      expect(m.size).toBe(1);
      const t = fresh(new Float64Array([1.5, 2.5])).view as unknown as Float64Array;
      expect(t[1]).toBe(2.5);
      expect(t.length).toBe(2);
      expect([...t.slice(0, 1)]).toEqual([1.5]);
    });

    it('set / defineProperty / deleteProperty are rejected with the read-only error', () => {
      const { view } = fresh({ x: 1 });
      expect(codeOf(() => ((view as Record<string, unknown>)['x'] = 5))).toEqual({ code: 'readonly-view', name: 'WorldError', message: readOnly });
      expect(codeOf(() => Object.defineProperty(view, 'y', { value: 1 }))).toEqual({ code: 'readonly-view', name: 'WorldError', message: readOnly });
      expect(codeOf(() => delete view['x'])).toEqual({ code: 'readonly-view', name: 'WorldError', message: readOnly });
      expect(view['x']).toBe(1);
      const t = fresh(new Float64Array(2)).view as unknown as Float64Array;
      expect(codeOf(() => (t[0] = 9)).code).toBe('readonly-view');
    });

    it("has and ownKeys work on a fresh view (`'x' in view`, Object.keys, spread)", () => {
      const { view } = fresh({ x: 1, y: 2 });
      expect('x' in view).toBe(true);
      expect('zzz' in view).toBe(false);
      expect(Object.keys(view)).toEqual(['x', 'y']);
      expect({ ...view }).toEqual({ x: 1, y: 2 });
    });

    it('get, has and ownKeys all throw StaleViewError once the owner republished a different object', () => {
      const { view, republish } = fresh({ x: 1 });
      republish();
      expect(codeOf(() => view['x']).name).toBe('StaleViewError');
      expect(codeOf(() => 'x' in view).name).toBe('StaleViewError');
      expect(codeOf(() => Object.keys(view)).name).toBe('StaleViewError');
    });

    it('writes are rejected the same way on a stale view (read-only wins over stale for set/define/delete)', () => {
      const { view, republish } = fresh({ x: 1 });
      republish();
      expect(codeOf(() => ((view as Record<string, unknown>)['x'] = 5)).code).toBe('readonly-view');
      expect(codeOf(() => delete view['x']).code).toBe('readonly-view');
      expect(codeOf(() => Object.defineProperty(view, 'y', { value: 1 })).code).toBe('readonly-view');
    });
  });
});
