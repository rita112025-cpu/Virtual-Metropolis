// Multi-rate scheduler with the single authoritative system order (ARCHITECTURE §4.2, §4.3).

import { MAX_BAND_GAP, TICKS_PER_DAY, TICKS_PER_MONTH, TICKS_PER_YEAR, calendarOf, type Calendar } from './calendar.js';

/** Authoritative execution order. Index + 1 is the system's `order` in ARCHITECTURE §4.3 / §6. */
export const SYSTEM_ORDER = [
  'weather',
  'terrain',
  'grid',
  'roads',
  'utilities',
  'traffic',
  'transit',
  'services',
  'disasters',
  'economy',
  'population',
  'landValue',
  'development',
  'happiness',
  'finance',
  'research',
  'stats',
] as const;
export type SystemId = (typeof SYSTEM_ORDER)[number];

export type Cadence = 'tick' | 'band' | 'daily' | 'monthly' | 'yearly' | 'onDemand';

/**
 * Fixed order of a system's own steps when several are due in the same tick (ARCHITECTURE §4.3):
 * tick (clean up this tick's requests/events first) -> yearly -> monthly -> daily (close older periods
 * before the new day's work) -> band (consumes inputs the daily step just rebuilt).
 */
export const CADENCE_RANK: Readonly<Record<Exclude<Cadence, 'onDemand'>, number>> = {
  tick: 0,
  yearly: 1,
  monthly: 2,
  daily: 3,
  band: 4,
};

export class ScheduleError extends Error {
  override readonly name = 'ScheduleError';
}

const ORDER: ReadonlyMap<string, number> = new Map(SYSTEM_ORDER.map((id, i) => [id, i + 1]));

export function orderOf(id: string): number {
  const o = ORDER.get(id);
  if (o === undefined) throw new ScheduleError(`unknown system id '${id}'`);
  return o;
}

/** True when a step with this cadence runs at the given calendar instant. onDemand steps are never periodic. */
export function isDue(cadence: Cadence, cal: Calendar): boolean {
  switch (cadence) {
    case 'tick':
      return true;
    case 'band':
      return cal.isBandStart;
    case 'daily':
      return cal.isDayStart;
    case 'monthly':
      return cal.isMonthStart;
    case 'yearly':
      return cal.isYearStart;
    case 'onDemand':
      return false;
  }
}

/** Longest interval between two runs of a cadence, in ticks (null for onDemand). */
export function periodOf(cadence: Cadence): number | null {
  switch (cadence) {
    case 'tick':
      return 1;
    case 'band':
      return MAX_BAND_GAP;
    case 'daily':
      return TICKS_PER_DAY;
    case 'monthly':
      return TICKS_PER_MONTH;
    case 'yearly':
      return TICKS_PER_YEAR;
    case 'onDemand':
      return null;
  }
}

/**
 * Derived read semantics (§4.3): a reader sees last tick's value when the writer runs at or after it.
 * Reading one's own published data is forbidden: a system's own state never goes through the world.
 */
export function isLagged(reader: string, writer: string): boolean {
  if (reader === writer) throw new ScheduleError(`system '${reader}' may not declare a read of its own published data`);
  return orderOf(writer) >= orderOf(reader);
}

/** maxStaleness(reader <- writer.field) = period(field cadence) + (lagged ? 1 : 0); null for onDemand fields. */
export function maxStaleness(reader: string, writer: string, fieldCadence: Cadence): number | null {
  const lagged = isLagged(reader, writer);
  const p = periodOf(fieldCadence);
  return p === null ? null : p + (lagged ? 1 : 0);
}

export interface StepRegistration {
  readonly system: SystemId;
  readonly cadence: Exclude<Cadence, 'onDemand'>;
  readonly run: (cal: Calendar) => void;
}

interface RankedStep extends StepRegistration {
  readonly rank: number;
}

/**
 * Runs due steps in SYSTEM_ORDER, and within a system by CADENCE_RANK (at most one step per cadence).
 * Ticks must be consecutive; a step that throws leaves the scheduler failed until it is rebuilt.
 */
export class Scheduler {
  private readonly bySystem = new Map<SystemId, RankedStep[]>();
  private started = false;
  private failure: { tick: number; system: SystemId; cadence: Cadence; error: unknown } | null = null;
  private next: number;

  constructor(firstTick = 0) {
    if (!Number.isSafeInteger(firstTick) || firstTick < 0) throw new ScheduleError(`firstTick ${firstTick} must be a non-negative safe integer`);
    this.next = firstTick;
  }

  get nextTick(): number {
    return this.next;
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  register(step: StepRegistration): void {
    if (this.started) throw new ScheduleError('cannot register steps after the scheduler has started');
    orderOf(step.system);
    const rank = CADENCE_RANK[step.cadence];
    if (rank === undefined) throw new ScheduleError(`cadence '${step.cadence as string}' cannot be scheduled`);
    const list = this.bySystem.get(step.system) ?? [];
    if (list.some((s) => s.cadence === step.cadence)) {
      throw new ScheduleError(`system '${step.system}' already has a '${step.cadence}' step (one step per cadence)`);
    }
    list.push({ ...step, rank });
    list.sort((a, b) => a.rank - b.rank);
    this.bySystem.set(step.system, list);
  }

  /** Executes every step due at `tick`, which must equal nextTick. Returns the number of steps run. */
  runTick(tick: number): number {
    if (this.failure) {
      throw new ScheduleError(
        `scheduler failed at tick ${this.failure.tick} in ${this.failure.system}/${this.failure.cadence}; rebuild from a snapshot`,
      );
    }
    if (tick !== this.next) throw new ScheduleError(`runTick(${tick}): expected tick ${this.next} (ticks must be consecutive)`);
    this.started = true;
    const cal = calendarOf(tick);
    let ran = 0;
    for (const id of SYSTEM_ORDER) {
      const steps = this.bySystem.get(id);
      if (!steps) continue;
      for (const s of steps) {
        if (!isDue(s.cadence, cal)) continue;
        try {
          s.run(cal);
        } catch (error) {
          this.failure = { tick, system: id, cadence: s.cadence, error };
          throw error;
        }
        ran++;
      }
    }
    this.next = tick + 1;
    return ran;
  }
}
