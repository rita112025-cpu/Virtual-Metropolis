# Mutation testing summary (Stryker)

Report: `D:/github/Virtual Metropolis/reports/mutation/mutation.json`

Total mutants: **2952**  
Killed: 2639 · Survived: 231 · NoCoverage: 34 · Timeout: 42 · RuntimeError: 6

Score = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage).

## Areas

| Area | Mutants | Killed | Survived | NoCoverage | Timeout | Errors | Score | Threshold | Result |
|---|---|---|---|---|---|---|---|---|---|
| sim-core (all) | 2952 | 2639 | 231 | 34 | 42 | 6 | 91.00% | ≥ 75% | PASS |
| math/ | 897 | 802 | 68 | 0 | 26 | 1 | 92.41% | ≥ 85% | PASS |
| kernel/ledger* | 859 | 839 | 14 | 0 | 4 | 2 | 98.37% | ≥ 85% | PASS |
| save/ | 194 | 189 | 3 | 2 | 0 | 0 | 97.42% | ≥ 85% | PASS |

## Files

| File | Killed | Survived | NoCoverage | Timeout | Errors | Score |
|---|---|---|---|---|---|---|
| src/kernel/calendar.ts | 108 | 8 | 0 | 1 | 0 | 93.16% |
| src/kernel/canonical.ts | 274 | 50 | 11 | 3 | 2 | 81.95% |
| src/kernel/hash.ts | 36 | 5 | 0 | 8 | 0 | 89.80% |
| src/kernel/kernel.ts | 177 | 45 | 0 | 0 | 0 | 79.73% |
| src/kernel/ledger-port.ts | 51 | 1 | 0 | 0 | 1 | 98.08% |
| src/kernel/ledger-reasons.ts | 228 | 0 | 0 | 0 | 0 | 100.00% |
| src/kernel/ledger.ts | 560 | 13 | 0 | 4 | 1 | 97.75% |
| src/kernel/schedule.ts | 107 | 6 | 3 | 0 | 1 | 92.24% |
| src/kernel/system.ts | 1 | 0 | 0 | 0 | 0 | 100.00% |
| src/kernel/world.ts | 106 | 32 | 18 | 0 | 0 | 67.95% |
| src/math/bits.ts | 70 | 6 | 0 | 0 | 0 | 92.11% |
| src/math/dmath.ts | 402 | 47 | 0 | 8 | 1 | 89.72% |
| src/math/money.ts | 151 | 6 | 0 | 1 | 0 | 96.20% |
| src/math/rng.ts | 179 | 9 | 0 | 17 | 0 | 95.61% |
| src/save/save.ts | 189 | 3 | 2 | 0 | 0 | 97.42% |

## Survived / NoCoverage in critical areas (save/, kernel/ledger*): 19

| File:line:col | Status | Mutator | Original line | Replacement |
|---|---|---|---|---|
| src/save/save.ts:191:52 | NoCoverage | StringLiteral | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | `""` |
| src/save/save.ts:191:74 | NoCoverage | StringLiteral | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | ```` |
| src/save/save.ts:175:9 | Survived | ConditionalExpression | `if (e instanceof DecodeError) throw new LoadError('decode-failed', e.message, e);` | `true` |
| src/save/save.ts:181:5 | Survived | ConditionalExpression | `typeof p === 'object' &&` | `true` |
| src/save/save.ts:191:7 | Survived | ConditionalExpression | `if (v < SAVE_SCHEMA_VERSION) throw new LoadError('migration-required', `save schema ${v} needs migration (P18)`);` | `false` |
| src/kernel/ledger-port.ts:68:117 | Survived | ArrayDeclaration | `const owners = kind === AccountKind.Household ? HOUSEHOLD_OWNERS : kind === AccountKind.Firm ? FIRM_CLOSERS : [];` | `["Stryker was here"]` |
| src/kernel/ledger.ts:165:9 | Survived | LogicalOperator | `if (!Number.isSafeInteger(id) \|\| id < 0) return false;` | `!Number.isSafeInteger(id) && id < 0` |
| src/kernel/ledger.ts:165:9 | Survived | ConditionalExpression | `if (!Number.isSafeInteger(id) \|\| id < 0) return false;` | `false` |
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
