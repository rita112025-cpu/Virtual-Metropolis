// Messages and boundaries of calendar.ts / schedule.ts (mutation-testing gaps).
import { describe, expect, it } from 'vitest';
import { CalendarError, TICKS_PER_YEAR, calendarOf, tickOf } from '../../src/kernel/calendar.js';
import { ScheduleError, Scheduler, isDue, isLagged, orderOf, type Cadence } from '../../src/kernel/schedule.js';

function failure(f: () => unknown): Error {
  try {
    f();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

describe('calendar errors', () => {
  it('calendarOf names the bad tick', () => {
    const e = failure(() => calendarOf(-1));
    expect(e).toBeInstanceOf(CalendarError);
    expect(e.name).toBe('CalendarError');
    expect(e.message).toBe('tick -1 must be a non-negative safe integer');
    expect(failure(() => calendarOf(1.5)).message).toBe('tick 1.5 must be a non-negative safe integer');
  });

  it('tickOf accepts exactly the legal range of every component and refuses one step outside it', () => {
    expect(tickOf(0, 11, 29, 23)).toBe(TICKS_PER_YEAR - 1);
    expect(tickOf(0, 0, 0, 0)).toBe(0);
    type Args = [number, number, number, number];
    const bad: Args[] = [
      [-1, 0, 0, 0], [0.5, 0, 0, 0],
      [0, -1, 0, 0], [0, 12, 0, 0], [0, 0.5, 0, 0],
      [0, 0, -1, 0], [0, 0, 30, 0], [0, 0, 0.5, 0],
      [0, 0, 0, -1], [0, 0, 0, 24], [0, 0, 0, 0.5],
      [Number.NaN, 0, 0, 0], [0, Number.NaN, 0, 0], [0, 0, Number.NaN, 0], [0, 0, 0, Number.NaN],
    ];
    for (const a of bad) {
      expect(failure(() => tickOf(...a)).message, JSON.stringify(a)).toBe(`tickOf(${a[0]}, ${a[1]}, ${a[2]}, ${a[3]}): component out of range`);
    }
    expect(failure(() => tickOf(Number.MAX_SAFE_INTEGER, 0, 0, 0)).message).toBe('tickOf: result exceeds the safe-integer range');
  });

  it('band boundaries: each band starts exactly at its hour and contains the hours up to the next start', () => {
    const bandOfHour = (h: number): number => calendarOf(h).band;
    expect([5, 6, 7, 8, 11, 12, 16, 17, 19, 20, 23].map(bandOfHour)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
});

describe('schedule errors and onDemand', () => {
  it('names the offending system id, first tick and cadence', () => {
    const e = failure(() => orderOf('zzz'));
    expect(e).toBeInstanceOf(ScheduleError);
    expect(e.name).toBe('ScheduleError');
    expect(e.message).toBe("unknown system id 'zzz'");
    expect(failure(() => new Scheduler(-1)).message).toBe('firstTick -1 must be a non-negative safe integer');
    expect(failure(() => new Scheduler(0.5)).message).toBe('firstTick 0.5 must be a non-negative safe integer');
    const s = new Scheduler();
    expect(failure(() => s.register({ system: 'stats', cadence: 'onDemand' as never, run: () => undefined })).message).toBe("cadence 'onDemand' cannot be scheduled");
    s.register({ system: 'stats', cadence: 'daily', run: () => undefined });
    expect(failure(() => s.register({ system: 'stats', cadence: 'daily', run: () => undefined })).message).toBe("system 'stats' already has a 'daily' step (one step per cadence)");
  });

  it('isDue is false for onDemand at every kind of instant, and true/false per cadence otherwise', () => {
    const yearStart = calendarOf(0);
    const midDay = calendarOf(7);
    for (const cal of [yearStart, midDay]) expect(isDue('onDemand', cal)).toBe(false);
    const due = (c: Cadence, t: number): boolean => isDue(c, calendarOf(t));
    expect([due('tick', 7), due('band', 6), due('band', 7), due('daily', 24), due('daily', 25), due('monthly', 720), due('monthly', 721), due('yearly', TICKS_PER_YEAR), due('yearly', 720)]).toEqual([
      true, true, false, true, false, true, false, true, false,
    ]);
  });

  it('reading a later system is lagged, an earlier one is not; the same system is an error', () => {
    expect(isLagged('traffic', 'transit')).toBe(true);
    expect(isLagged('transit', 'traffic')).toBe(false);
    expect(failure(() => isLagged('traffic', 'traffic')).message).toBe("system 'traffic' may not declare a read of its own published data");
  });
});
