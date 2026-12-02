import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BAND_START_HOURS,
  CalendarError,
  CostRegime,
  TICKS_PER_YEAR,
  calendarOf,
  costRegimeOfBand,
  tickOf,
  type Calendar,
} from '../../src/kernel/calendar.js';
import {
  CADENCE_RANK,
  SYSTEM_ORDER,
  ScheduleError,
  Scheduler,
  isLagged,
  maxStaleness,
  orderOf,
  periodOf,
  type Cadence,
  type SystemId,
} from '../../src/kernel/schedule.js';

describe('calendar (ADR-001: 1 tick = 1 hour, 360-day year)', () => {
  it('decomposes ticks and round-trips through tickOf (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 * TICKS_PER_YEAR * 10 }), (t) => {
        const c = calendarOf(t);
        return (
          tickOf(c.year, c.month, c.dayOfMonth, c.hour) === t &&
          c.dayOfYear === c.month * 30 + c.dayOfMonth &&
          c.day === c.year * 360 + c.dayOfYear &&
          c.season === Math.floor(c.dayOfYear / 90)
        );
      }),
      { seed: 31, numRuns: 5000 },
    );
  });

  it('marks boundaries at the right ticks', () => {
    const c0 = calendarOf(0);
    expect([c0.isDayStart, c0.isMonthStart, c0.isYearStart, c0.isBandStart]).toEqual([true, true, true, true]);
    expect(calendarOf(720).isMonthStart).toBe(true);
    expect(calendarOf(719).month).toBe(0);
    expect(calendarOf(720).month).toBe(1);
    expect(calendarOf(TICKS_PER_YEAR).year).toBe(1);
    expect(calendarOf(TICKS_PER_YEAR - 1).dayOfYear).toBe(359);
    expect(calendarOf(24 * 90).season).toBe(1);
    expect(calendarOf(864_000).year).toBe(100);
  });

  it('assigns hours to bands and cost regimes', () => {
    const bands = Array.from({ length: 24 }, (_, h) => calendarOf(h).band);
    expect(bands).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5]);
    const starts = Array.from({ length: 24 }, (_, h) => h).filter((h) => calendarOf(h).isBandStart);
    expect(starts).toEqual([...BAND_START_HOURS]);
    expect([0, 1, 2, 3, 4, 5].map(costRegimeOfBand)).toEqual([
      CostRegime.OFF, CostRegime.AM, CostRegime.OFF, CostRegime.OFF, CostRegime.PM, CostRegime.OFF,
    ]);
  });

  it('rejects invalid ticks and components', () => {
    for (const t of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => calendarOf(t)).toThrow(CalendarError);
    const bad: Array<[number, number, number, number]> = [[-1, 0, 0, 0], [0, 12, 0, 0], [0, 0, 30, 0], [0, 0, 0, 24], [0.5, 0, 0, 0]];
    for (const [y, m, d, h] of bad) expect(() => tickOf(y, m, d, h)).toThrow(CalendarError);
    expect(() => tickOf(Number.MAX_SAFE_INTEGER, 0, 0, 0)).toThrow(CalendarError);
  });
});

describe('schedule: authoritative order and derived lag (ARCHITECTURE §4.3)', () => {
  it('SYSTEM_ORDER matches the §4.3 table exactly', () => {
    expect(SYSTEM_ORDER.map((id) => `${orderOf(id)}:${id}`)).toMatchInlineSnapshot(`
      [
        "1:weather",
        "2:terrain",
        "3:grid",
        "4:roads",
        "5:utilities",
        "6:traffic",
        "7:transit",
        "8:services",
        "9:disasters",
        "10:economy",
        "11:population",
        "12:landValue",
        "13:development",
        "14:happiness",
        "15:finance",
        "16:research",
        "17:stats",
      ]
    `);
    expect(() => orderOf('nope')).toThrow(ScheduleError);
  });

  it('derives lagged and maxStaleness from order and field cadence', () => {
    expect(isLagged('population', 'landValue')).toBe(true); // 11 reads 12
    expect(isLagged('landValue', 'population')).toBe(false); // 12 reads 11
    expect(maxStaleness('utilities', 'finance', 'daily')).toBe(25); // §4.3 example
    expect(maxStaleness('economy', 'population', 'monthly')).toBe(721);
    expect(maxStaleness('landValue', 'population', 'daily')).toBe(24);
    expect(maxStaleness('traffic', 'roads', 'onDemand')).toBeNull();
    expect((['tick', 'band', 'daily', 'monthly', 'yearly', 'onDemand'] as Cadence[]).map(periodOf)).toEqual([1, 6, 24, 720, 8640, null]);
  });
});

describe('scheduler (ROADMAP P1: calls per cadence in one year)', () => {
  type Periodic = Exclude<Cadence, 'onDemand'>;

  it('runs 8,640 / 2,160 / 360 / 12 / 1 times in one year; onDemand cannot be scheduled', () => {
    const s = new Scheduler();
    const counts: Record<Periodic, number> = { tick: 0, band: 0, daily: 0, monthly: 0, yearly: 0 };
    for (const cadence of Object.keys(counts) as Periodic[]) {
      s.register({ system: 'stats', cadence, run: () => void (counts[cadence] += 1) });
    }
    expect(() => s.register({ system: 'weather', cadence: 'onDemand' as Periodic, run: () => undefined })).toThrow(ScheduleError);
    for (let t = 0; t < TICKS_PER_YEAR; t++) s.runTick(t);
    expect(counts).toEqual({ tick: 8640, band: 2160, daily: 360, monthly: 12, yearly: 1 });
  });

  it('runs systems in SYSTEM_ORDER regardless of registration order', () => {
    const s = new Scheduler();
    const log: string[] = [];
    const reg = (system: SystemId, cadence: Periodic = 'tick'): void =>
      s.register({ system, cadence, run: () => void log.push(`${system}:${cadence}`) });
    reg('stats');
    reg('weather');
    reg('population', 'daily');
    reg('population');
    reg('grid');
    s.runTick(0);
    expect(log).toEqual(['weather:tick', 'grid:tick', 'population:tick', 'population:daily', 'stats:tick']);
    log.length = 0;
    s.runTick(1); // daily step not due
    expect(log).toEqual(['weather:tick', 'grid:tick', 'population:tick', 'stats:tick']);
  });

  it('within a system, steps due together run tick -> yearly -> monthly -> daily -> band whatever the registration order', () => {
    const orders: string[][] = [];
    for (const regOrder of [
      ['band', 'daily', 'monthly', 'yearly', 'tick'],
      ['tick', 'yearly', 'monthly', 'daily', 'band'],
      ['daily', 'tick', 'band', 'yearly', 'monthly'],
    ] as Periodic[][]) {
      const s = new Scheduler();
      const log: string[] = [];
      for (const cadence of regOrder) s.register({ system: 'population', cadence, run: () => void log.push(cadence) });
      s.runTick(0); // year start: all five due
      orders.push(log);
    }
    for (const o of orders) expect(o).toEqual(['tick', 'yearly', 'monthly', 'daily', 'band']);
    expect(Object.entries(CADENCE_RANK).sort((a, b) => a[1] - b[1]).map(([k]) => k)).toEqual(['tick', 'yearly', 'monthly', 'daily', 'band']);
  });

  it('rejects a second step with the same cadence in one system', () => {
    const s = new Scheduler();
    s.register({ system: 'finance', cadence: 'monthly', run: () => undefined });
    expect(() => s.register({ system: 'finance', cadence: 'monthly', run: () => undefined })).toThrow(/one step per cadence/);
  });

  it('accepts only consecutive ticks starting at firstTick', () => {
    const s = new Scheduler(720);
    let seen: Calendar | null = null;
    s.register({ system: 'finance', cadence: 'monthly', run: (cal) => void (seen = cal) });
    expect(() => s.register({ system: 'bogus' as SystemId, cadence: 'tick', run: () => undefined })).toThrow(ScheduleError);
    expect(() => s.runTick(0)).toThrow(/expected tick 720/); // wrong start
    expect(s.runTick(720)).toBe(1);
    expect((seen as Calendar | null)?.month).toBe(1);
    expect(s.nextTick).toBe(721);
    expect(() => s.runTick(720)).toThrow(/consecutive/); // repeat
    expect(() => s.runTick(723)).toThrow(/consecutive/); // skip
    expect(() => s.runTick(700)).toThrow(/consecutive/); // backwards
    expect(s.runTick(721)).toBe(0);
    expect(() => s.register({ system: 'stats', cadence: 'tick', run: () => undefined })).toThrow(/after the scheduler has started/);
    expect(() => new Scheduler(-1)).toThrow(ScheduleError);
    expect(() => new Scheduler(0.5)).toThrow(ScheduleError);
  });

  it('a throwing step fails the scheduler: the error propagates, later systems do not run, every later runTick refuses', () => {
    const s = new Scheduler();
    const log: string[] = [];
    s.register({ system: 'grid', cadence: 'tick', run: () => void log.push('grid') });
    s.register({
      system: 'economy',
      cadence: 'tick',
      run: (cal) => {
        if (cal.tick === 2) throw new RangeError('boom');
        log.push('economy');
      },
    });
    s.register({ system: 'stats', cadence: 'tick', run: () => void log.push('stats') });
    s.runTick(0);
    s.runTick(1);
    log.length = 0;
    expect(() => s.runTick(2)).toThrow('boom');
    expect(log).toEqual(['grid']); // half-finished tick: stats never ran
    expect(s.failed).toBe(true);
    expect(s.nextTick).toBe(2);
    expect(() => s.runTick(2)).toThrow(/failed at tick 2 in economy\/tick/);
    expect(() => s.runTick(3)).toThrow(/failed/);
  });
});

describe('schedule: self-reads are forbidden', () => {
  it('isLagged / maxStaleness throw when a system reads its own published data', () => {
    expect(() => isLagged('traffic', 'traffic')).toThrow(/its own published data/);
    expect(() => maxStaleness('finance', 'finance', 'daily')).toThrow(ScheduleError);
  });
});
