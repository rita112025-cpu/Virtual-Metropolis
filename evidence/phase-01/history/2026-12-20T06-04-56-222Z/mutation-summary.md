# Mutation testing summary (Stryker)

Report: `D:/github/Virtual Metropolis/reports/mutation/mutation.json`

Total mutants: **2947**  
Killed: 2808 · Survived: 83 · NoCoverage: 3 · Timeout: 48 · RuntimeError: 5

Score = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage).

## Areas

| Area | Mutants | Killed | Survived | NoCoverage | Timeout | Errors | Score | Threshold | Result |
|---|---|---|---|---|---|---|---|---|---|
| sim-core (all) | 2947 | 2808 | 83 | 3 | 48 | 5 | 97.08% | ≥ 75% | PASS |
| math/ | 897 | 825 | 42 | 0 | 30 | 0 | 95.32% | ≥ 85% | PASS |
| kernel/ledger* | 859 | 838 | 14 | 0 | 5 | 2 | 98.37% | ≥ 85% | PASS |
| kernel/ (all files except ledger*) | 997 | 956 | 24 | 1 | 13 | 3 | 97.48% | ≥ 85% | PASS |
| kernel/ world.ts | 151 | 151 | 0 | 0 | 0 | 0 | 100.00% | ≥ 85% | PASS |
| save/ | 194 | 189 | 3 | 2 | 0 | 0 | 97.42% | ≥ 85% | PASS |

## Files

| File | Killed | Survived | NoCoverage | Timeout | Errors | Score |
|---|---|---|---|---|---|---|
| src/kernel/calendar.ts | 115 | 1 | 0 | 1 | 0 | 99.15% |
| src/kernel/canonical.ts | 314 | 19 | 1 | 4 | 2 | 94.08% |
| src/kernel/hash.ts | 41 | 0 | 0 | 8 | 0 | 100.00% |
| src/kernel/kernel.ts | 220 | 2 | 0 | 0 | 0 | 99.10% |
| src/kernel/ledger-port.ts | 51 | 1 | 0 | 0 | 1 | 98.08% |
| src/kernel/ledger-reasons.ts | 228 | 0 | 0 | 0 | 0 | 100.00% |
| src/kernel/ledger.ts | 559 | 13 | 0 | 5 | 1 | 97.75% |
| src/kernel/schedule.ts | 114 | 2 | 0 | 0 | 1 | 98.28% |
| src/kernel/system.ts | 1 | 0 | 0 | 0 | 0 | 100.00% |
| src/kernel/world.ts | 151 | 0 | 0 | 0 | 0 | 100.00% |
| src/math/bits.ts | 72 | 3 | 0 | 1 | 0 | 96.05% |
| src/math/dmath.ts | 416 | 31 | 0 | 11 | 0 | 93.23% |
| src/math/money.ts | 151 | 6 | 0 | 1 | 0 | 96.20% |
| src/math/rng.ts | 186 | 2 | 0 | 17 | 0 | 99.02% |
| src/save/save.ts | 189 | 3 | 2 | 0 | 0 | 97.42% |

## Survived / NoCoverage in save/ and kernel/ (every file): 44

| File:line:col | Status | Mutator | Original line | Replacement |
|---|---|---|---|---|
| src/kernel/canonical.ts:59:35 | NoCoverage | AssignmentOperator | `while (cap < this.length + n) cap *= 2;` | `cap /= 2` |
| src/kernel/canonical.ts:59:12 | Survived | ConditionalExpression | `while (cap < this.length + n) cap *= 2;` | `false` |
| src/kernel/canonical.ts:58:15 | Survived | ArithmeticOperator | `let cap = this.buf.length * 2;` | `this.buf.length / 2` |
| src/kernel/canonical.ts:57:9 | Survived | EqualityOperator | `if (this.length + n <= this.buf.length) return;` | `this.length + n < this.buf.length` |
| src/kernel/canonical.ts:59:12 | Survived | EqualityOperator | `while (cap < this.length + n) cap *= 2;` | `cap <= this.length + n` |
| src/kernel/canonical.ts:59:18 | Survived | ArithmeticOperator | `while (cap < this.length + n) cap *= 2;` | `this.length - n` |
| src/kernel/canonical.ts:115:7 | Survived | ConditionalExpression | `case 1:` | `case 1:` |
| src/kernel/canonical.ts:128:7 | Survived | ConditionalExpression | `case 6:` | `case 6:` |
| src/kernel/canonical.ts:122:7 | Survived | ConditionalExpression | `case 4:` | `case 4:` |
| src/kernel/canonical.ts:138:7 | Survived | ConditionalExpression | `case 10:` | `case 10:` |
| src/kernel/canonical.ts:254:5 | Survived | CallExpression | `this.need(8);` | `;` |
| src/kernel/canonical.ts:260:5 | Survived | CallExpression | `this.need(8);` | `;` |
| src/kernel/canonical.ts:229:9 | Survived | ConditionalExpression | `if (n < 0 \|\| this.pos + n > this.bytes.length) throw new DecodeError(`truncated input at byte ${this.pos} (need ${n})`);` | `false` |
| src/kernel/canonical.ts:229:9 | Survived | EqualityOperator | `if (n < 0 \|\| this.pos + n > this.bytes.length) throw new DecodeError(`truncated input at byte ${this.pos} (need ${n})`);` | `n <= 0` |
| src/kernel/canonical.ts:236:5 | Survived | CallExpression | `this.need(2);` | `;` |
| src/kernel/canonical.ts:288:7 | Survived | ConditionalExpression | `case 1:` | `case 1:` |
| src/kernel/canonical.ts:295:7 | Survived | ConditionalExpression | `case 4:` | `case 4:` |
| src/kernel/canonical.ts:316:7 | Survived | ConditionalExpression | `case 10:` | `case 10:` |
| src/kernel/canonical.ts:301:7 | Survived | ConditionalExpression | `case 6:` | `case 6:` |
| src/kernel/canonical.ts:206:22 | Survived | ArrayDeclaration | `write(sink, value, []);` | `["Stryker was here"]` |
| src/save/save.ts:191:52 | NoCoverage | StringLiteral | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | `""` |
| src/save/save.ts:191:74 | NoCoverage | StringLiteral | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | ```` |
| src/save/save.ts:175:9 | Survived | ConditionalExpression | `if (e instanceof DecodeError) throw new LoadError('decode-failed', e.message, e);` | `true` |
| src/save/save.ts:181:5 | Survived | ConditionalExpression | `typeof p === 'object' &&` | `true` |
| src/save/save.ts:191:7 | Survived | ConditionalExpression | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | `false` |
| src/kernel/calendar.ts:46:19 | Survived | EqualityOperator | `for (let i = 1; i < BAND_START_HOURS.length; i++) if (hour >= (BAND_START_HOURS[i] as number)) b = i;` | `i <= BAND_START_HOURS.length` |
| src/kernel/kernel.ts:124:13 | Survived | ConditionalExpression | `if (e instanceof WorldError) throw new KernelError('corrupt-snapshot', e.message);` | `true` |
| src/kernel/kernel.ts:153:11 | Survived | ConditionalExpression | `if (e instanceof LedgerError) throw new KernelError('corrupt-snapshot', `ledger: ${e.message}`);` | `true` |
| src/kernel/ledger-port.ts:68:117 | Survived | ArrayDeclaration | `const owners = kind === AccountKind.Household ? HOUSEHOLD_OWNERS : kind === AccountKind.Firm ? FIRM_CLOSERS : [];` | `["Stryker was here"]` |
| src/kernel/ledger.ts:165:9 | Survived | ConditionalExpression | `if (!Number.isSafeInteger(id) \|\| id < 0) return false;` | `false` |
| src/kernel/ledger.ts:165:9 | Survived | LogicalOperator | `if (!Number.isSafeInteger(id) \|\| id < 0) return false;` | `!Number.isSafeInteger(id) && id < 0` |
| src/kernel/ledger.ts:165:38 | Survived | ConditionalExpression | `if (!Number.isSafeInteger(id) \|\| id < 0) return false;` | `false` |
| src/kernel/ledger.ts:168:12 | Survived | EqualityOperator | `return s < this.count && this.openFlag[s] === 1 && this.gen[s] === g;` | `s <= this.count` |
| src/kernel/ledger.ts:168:12 | Survived | ConditionalExpression | `return s < this.count && this.openFlag[s] === 1 && this.gen[s] === g;` | `true` |
| src/kernel/ledger.ts:243:9 | Survived | ConditionalExpression | `if (n < this.journalSize) return [...this.journal];` | `false` |
| src/kernel/ledger.ts:253:21 | Survived | EqualityOperator | `for (let i = 0; i < this.count; i++) if (this.openFlag[i] === 1) s += this.bal[i] as number;` | `i <= this.count` |
| src/kernel/ledger.ts:260:21 | Survived | EqualityOperator | `for (let i = 0; i < this.count; i++) {` | `i <= this.count` |
| src/kernel/ledger.ts:350:21 | Survived | EqualityOperator | `for (let i = 4; i < n; i++) {` | `i <= n` |
| src/kernel/ledger.ts:423:11 | Survived | ConditionalExpression | `if (e instanceof MoneyError) throw new LedgerError('overflow', `transfer of ${amount} would overflow: ${e.message}`);` | `true` |
| src/kernel/ledger.ts:431:11 | Survived | ConditionalExpression | `if (this.journal.length < this.journalSize) this.journal.push(entry);` | `false` |
| src/kernel/ledger.ts:215:9 | Survived | ConditionalExpression | `if (unpaid > 0) this.liab[f] = cents((this.liab[f] as number) + unpaid);` | `true` |
| src/kernel/ledger.ts:215:9 | Survived | EqualityOperator | `if (unpaid > 0) this.liab[f] = cents((this.liab[f] as number) + unpaid);` | `unpaid >= 0` |
| src/kernel/schedule.ts:96:10 | Survived | EqualityOperator | `return orderOf(writer) >= orderOf(reader);` | `orderOf(writer) > orderOf(reader)` |
| src/kernel/schedule.ts:144:52 | Survived | ArrayDeclaration | `const list = this.bySystem.get(step.system) ?? [];` | `["Stryker was here"]` |
