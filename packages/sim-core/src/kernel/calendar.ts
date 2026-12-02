// Game calendar (ARCHITECTURE §4.1, ADR-001): 1 tick = 1 game hour, 24 h/day, 30 days/month,
// 12 months/year (360-day year). Every date is derived from the single integer tick.

export const TICKS_PER_DAY = 24;
export const DAYS_PER_MONTH = 30;
export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR; // 360
export const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH; // 720
export const TICKS_PER_YEAR = TICKS_PER_DAY * DAYS_PER_YEAR; // 8640
export const DAYS_PER_SEASON = 90;

/** Start hours of the six daily traffic bands (GAME_DESIGN §8.2). */
export const BAND_START_HOURS: readonly number[] = [0, 6, 8, 12, 17, 20];
/** Longest gap between consecutive band starts, in ticks (used for staleness bounds). */
export const MAX_BAND_GAP = 6;

export const Season = { Spring: 0, Summer: 1, Autumn: 2, Winter: 3 } as const;
export type Season = (typeof Season)[keyof typeof Season];

/** Traffic cost regimes (GAME_DESIGN §8.4): AM peak, PM peak, off-peak. */
export const CostRegime = { AM: 0, PM: 1, OFF: 2 } as const;
export type CostRegime = (typeof CostRegime)[keyof typeof CostRegime];

export interface Calendar {
  readonly tick: number;
  readonly year: number; // 0-based
  readonly month: number; // 0..11
  readonly dayOfMonth: number; // 0..29
  readonly dayOfYear: number; // 0..359
  readonly day: number; // absolute day index since tick 0
  readonly hour: number; // 0..23
  readonly season: Season;
  readonly band: number; // 0..5, the band containing this hour
  readonly isBandStart: boolean;
  readonly isDayStart: boolean;
  readonly isMonthStart: boolean;
  readonly isYearStart: boolean;
}

export class CalendarError extends RangeError {
  override readonly name = 'CalendarError';
}

function bandOfHour(hour: number): number {
  let b = 0;
  for (let i = 1; i < BAND_START_HOURS.length; i++) if (hour >= (BAND_START_HOURS[i] as number)) b = i;
  return b;
}

export function calendarOf(tick: number): Calendar {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new CalendarError(`tick ${tick} must be a non-negative safe integer`);
  const hour = tick % TICKS_PER_DAY;
  const day = (tick - hour) / TICKS_PER_DAY;
  const dayOfYear = day % DAYS_PER_YEAR;
  const year = (day - dayOfYear) / DAYS_PER_YEAR;
  const dayOfMonth = dayOfYear % DAYS_PER_MONTH;
  const month = (dayOfYear - dayOfMonth) / DAYS_PER_MONTH;
  const band = bandOfHour(hour);
  return {
    tick,
    year,
    month,
    dayOfMonth,
    dayOfYear,
    day,
    hour,
    season: Math.floor(dayOfYear / DAYS_PER_SEASON) as Season,
    band,
    isBandStart: BAND_START_HOURS[band] === hour,
    isDayStart: hour === 0,
    isMonthStart: hour === 0 && dayOfMonth === 0,
    isYearStart: hour === 0 && dayOfYear === 0,
  };
}

/** Inverse of calendarOf for (year, month, dayOfMonth, hour). */
export function tickOf(year: number, month: number, dayOfMonth: number, hour: number): number {
  const ok =
    Number.isSafeInteger(year) && year >= 0 &&
    Number.isInteger(month) && month >= 0 && month < MONTHS_PER_YEAR &&
    Number.isInteger(dayOfMonth) && dayOfMonth >= 0 && dayOfMonth < DAYS_PER_MONTH &&
    Number.isInteger(hour) && hour >= 0 && hour < TICKS_PER_DAY;
  if (!ok) throw new CalendarError(`tickOf(${year}, ${month}, ${dayOfMonth}, ${hour}): component out of range`);
  const t = year * TICKS_PER_YEAR + month * TICKS_PER_MONTH + dayOfMonth * TICKS_PER_DAY + hour;
  if (!Number.isSafeInteger(t)) throw new CalendarError('tickOf: result exceeds the safe-integer range');
  return t;
}

/** Cost regime used by traffic trees and mode choice for a band index. */
export function costRegimeOfBand(band: number): CostRegime {
  if (band === 1) return CostRegime.AM; // 06–08
  if (band === 4) return CostRegime.PM; // 17–20
  return CostRegime.OFF;
}
