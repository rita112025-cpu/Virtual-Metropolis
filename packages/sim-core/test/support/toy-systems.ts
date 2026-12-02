// Small deterministic systems for save / kernel integration tests.

import { defineSystem, type AnySystem } from '../../src/kernel/system.js';
import type { AccountId } from '../../src/kernel/ledger.js';
import { cents } from '../../src/math/money.js';

interface Weather {
  temp: number;
  history: Float64Array;
}

interface Pop {
  households: AccountId[];
  incomes: Map<number, number>;
  births: number;
}

/** weather publishes a daily temperature drawn from its RNG stream and keeps a typed-array history. */
export const toyWeather = (): AnySystem =>
  defineSystem<Weather>({
    id: 'weather',
    version: 1,
    publishes: [{ field: 'temp', cadence: 'daily' }],
    reads: [],
    steps: [
      {
        cadence: 'daily',
        run: (s, ctx) => {
          s.temp = 10 + ctx.rng.nextFloat() * 20;
          const h = new Float64Array(s.history.length + 1);
          h.set(s.history);
          h[s.history.length] = s.temp === 0 ? -0 : s.temp;
          s.history = h;
          ctx.publish('temp', s.temp);
        },
      },
    ],
    init: () => ({ temp: -0, history: new Float64Array([-0, 5e-324]) }),
    publishAll: (s, p) => p('temp', s.temp),
    snapshot: (s) => ({ temp: s.temp, history: s.history.slice() }),
    restore: (d) => {
      const x = d as Weather;
      if (!(x.history instanceof Float64Array) || typeof x.temp !== 'number') throw new TypeError('bad weather state');
      return { temp: x.temp, history: x.history.slice() };
    },
  });

/** population opens households, moves money and keeps a Map keyed by slot. */
export const toyPopulation = (): AnySystem =>
  defineSystem<Pop>({
    id: 'population',
    version: 1,
    publishes: [{ field: 'count', cadence: 'daily' }],
    reads: [{ system: 'weather', field: 'temp' }],
    steps: [
      {
        cadence: 'daily',
        run: (s, ctx) => {
          const temp = ctx.world.get<number>('weather', 'temp');
          if (ctx.rng.chance(0.5)) {
            const hh = ctx.ledger.openHousehold();
            ctx.ledger.transfer(ctx.ledger.outsideWorld, hh, cents(Math.floor(temp * 100)), 'hh.immigrate');
            s.households.push(hh);
            s.births++;
          }
          if (s.households.length > 3 && ctx.rng.chance(0.3)) {
            const hh = s.households.shift() as AccountId;
            ctx.ledger.transfer(hh, ctx.ledger.outsideWorld, ctx.ledger.balance(hh), 'hh.emigrate');
            ctx.ledger.closeAccount(hh);
          }
          s.incomes.set(ctx.cal.day % 7, ctx.rng.int(0, 1000));
          ctx.publish('count', s.households.length);
        },
      },
    ],
    init: () => ({ households: [], incomes: new Map(), births: 0 }),
    publishAll: (s, p) => p('count', s.households.length),
    snapshot: (s) => ({ households: [...s.households], incomes: new Map(s.incomes), births: s.births }),
    restore: (d) => {
      const x = d as Pop;
      if (!Array.isArray(x.households) || !(x.incomes instanceof Map) || typeof x.births !== 'number') throw new TypeError('bad population state');
      return { households: [...x.households], incomes: new Map(x.incomes), births: x.births };
    },
  });

export const toySystems = (): AnySystem[] => [toyWeather(), toyPopulation()];
