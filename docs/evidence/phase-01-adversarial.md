# P1 對抗測試（G4）

TEST_PLAN §11：每個階段閘門至少 5 個對抗案例。以下 14 個皆為**已存在、會在 commit 層與 gate 層執行**的測試（名稱即測試標題；結果見 `unit-commit-tier.log`、`unit-gate-tier.log`、`e2e-determinism.log`）。每個案例都對應一種攻擊或故障模式，並註明它在測試失敗時代表什麼。

| # | 攻擊／故障模式 | 測試（檔案 › 標題） | 預期（也是實測）結果 |
|---|---|---|---|
| 1 | **解壓炸彈**：約 10 MB 全零資料壓成 < 64 KB，偽造檔頭宣告 1 MB，兩個 checksum 都重算 | test/integration/compression.test.ts › `stops a decompression bomb that lies about its size …`（Node zlib 與 web CompressionStream 各一次） | `decompress-failed`，輸出在宣告大小截斷；誠實檔頭的同一顆炸彈 → `too-large`，完全不解壓 |
| 2 | **重算 checksum 的位元組翻轉**：1,500 次隨機翻轉 payload，再重算外層與 raw checksum | packages/sim-core/test/unit/save.test.ts › `payload corruption with a recomputed checksum still yields only structured errors …` | 只出現結構化 `LoadError`，沒有任何其他例外；證明嚴格保證必須由 checksum 負責 |
| 3 | **未重算 checksum 的單一位元組翻轉**：任何位置 1,500 次；截斷約 400 個位置；尾端多 1 byte | save.test.ts › `any single-byte change anywhere in the file is rejected (property)`、`every truncation and every appended byte is rejected` | 100% 被拒絕且為 `LoadError`（TEST_PLAN §6.1b 嚴格性質） |
| 4 | **−0、subnormal、u64 種子、NaN 位元型樣的往返**（JSON 會失真的值） | save.test.ts › `preserves -0, subnormals, Map order, a u64 seed and world metadata through the file`；canonical-decode.test.ts › `preserves -0, NaN, subnormals, typed-array kinds and Map order`；golden-hashes.test.ts（seed 2⁶⁴−1） | 位元級相同 |
| 5 | **擴容後沿用舊 view**（SoA 換掉底層 buffer，讀者仍拿著舊參照） | world.test.ts › `republishing the SAME object keeps … a DIFFERENT object invalidates them`；kernel.test.ts › `a view kept across an owner buffer swap throws StaleViewError …` | `StaleViewError`，訊息含欄位名與 epoch；重新取得的 view 讀到新值 |
| 6 | **越權寫入別人 published 的 Map**（用綁定的 `map.set` 繞過 Proxy） | kernel.test.ts › `direct writes through a view are rejected; indirect mutation of another system Map is caught by the write guard`；kernel-contracts.test.ts › `InvariantViolation › names the offender, the victim, the field and the tick` | `InvariantViolation{offender, victim, field, tick}` |
| 7 | **跳號、重複、倒退的 tick**；**step 中途拋錯後繼續執行** | schedule.test.ts › `accepts only consecutive ticks starting at firstTick`、`a throwing step fails the scheduler …`；kernel-contracts.test.ts › `retrying a failed tick does not close the ledger period again …` | `ScheduleError`；failed 後所有 `runTick`／`snapshot`／`stateHash` 都拒絕；重試不會重複結算期間 |
| 8 | **ABA：關戶後槽位被重用，舊 handle 轉帳** | ledger.test.ts › `a handle to a closed-then-reused slot is rejected as stale (ABA)`；ledger-restore.test.ts › `a slot whose generation is exhausted is retired …` | `stale-account`；世代用盡的槽位永久退休 |
| 9 | **惡意／損壞的帳本快照**：36 種結構損壞＋2,000 次隨機位元組翻轉 | ledger-restore.test.ts › `Ledger.restore rejects every structural corruption (table-driven …)`、`Ledger.restore under random byte corruption (property)` | `corrupt-snapshot`（附專屬訊息）；永遠不會還原出違反不變量的帳本 |
| 10 | **惡意 canonical 輸入**：隨機位元組、超大 count、深度 65 的巢狀（陣列／物件／Map 值／Map 鍵／Set）、重複鍵、`__proto__` 鍵、非法 bigint | canonical-decode.test.ts › `never throws anything but DecodeError on random bytes (property)`；canonical-contracts.test.ts › `decoder: exact diagnostics` | 只有 `DecodeError`；沒有配置超大記憶體、沒有 stack overflow |
| 11 | **Lint 繞過**：別名 `const M = Math`、解構、computed `Math['ex'+'p']`、傳參、`**`、`Date`、`WeakRef`、`Intl`、`globalThis.Math`… | test/integration/lint-rules.test.ts（18 個「應被攔截」樣本＋1 個合法樣本） | 全部被攔截；合法樣本通過 |
| 12 | **依賴方向的偽裝**：字串裡的 `//` 後接 `import 'node:fs'`、`import x = require()`、regex 字面值與樣板字串內的假 import | packages/sim-headless/test/check-deps.test.ts（22 個測試，其中 19 個違規情境） | 真違規全部抓到、假的 import 不誤報 |
| 13 | **跨引擎位元級差異**：同一份 dmath／RNG／kernel／存檔流程在 Chromium、Firefox、WebKit | test/e2e/determinism.spec.ts；test/integration/dmath-golden.test.ts（1,168 筆位元黃金向量） | 三個瀏覽器皆與 Node、與黃金表逐位元相同 |
| 14 | **資金守恆在極端混合序列下**：遷入、遷出、分家、死亡（含無繼承人）、企業開業／廢棄（含負債）、市府透支，單一 run 10⁴ 步 | ledger.test.ts › `random lifecycles (… runs x <= … steps) keep INV-MONEY exact …`（gate 層 `longestRun ≥ 10⁴`） | 每一步 Σ 全部帳戶 = 0；結束時 `checkInvariants()` 為空 |

## 這份清單的限制（誠實列出）

- 沒有針對「同一份測試被刪除或削弱」的對抗：這由 `scripts/count-assertions.mjs`（斷言數量不得減少）與 mutation 分數負責，不在此表。
- 還沒有人類審查員獨立「提出新的攻擊」：以上案例來自審查意見（#1、#2、#5、#6、#7、#8、#9）與實作端自查（其餘）。審查端若提出新案例，會登記到 DEFECTS.md 並補測試。
