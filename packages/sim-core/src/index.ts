// Public API of @vm/sim-core. Hosts (headless CLI, web worker) import only from here.

export { Kernel, KernelError, InvariantViolation, type KernelOptions, type KernelSnapshot } from './kernel/kernel.js';
export { defineSystem, type AnySystem, type SystemDef, type SystemContext, type InitContext, type ReadDecl, type PublishDecl, type StepDecl, type WorldReader } from './kernel/system.js';
export { SYSTEM_ORDER, type SystemId, type Cadence } from './kernel/schedule.js';
export { calendarOf, tickOf, TICKS_PER_DAY, TICKS_PER_MONTH, TICKS_PER_YEAR, type Calendar } from './kernel/calendar.js';
export { AccountKind, FirmSector, REASONS } from './kernel/ledger-reasons.js';
export type { LedgerPort } from './kernel/ledger-port.js';
export { hashValue, xxh32 } from './kernel/hash.js';
export {
  saveGame,
  loadGame,
  readPayload,
  LoadError,
  DEFAULT_MAX_RAW_BYTES,
  SAVE_SCHEMA_VERSION,
  type Compressor,
  type LoadErrorCode,
  type LoadOptions,
  type SaveMeta,
} from './save/save.js';
export { cents, type Cents } from './math/money.js';
