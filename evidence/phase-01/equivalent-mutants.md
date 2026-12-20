# P1 mutation 存活變異判定（Stryker）

依使用者要求：存檔（save/）與帳本（kernel/ledger*）的每一個存活變異逐一列出並說明原因；math/ 依成因分組並列出行號。
鍵值為 `檔案:行`，由 `scripts/check-mutants-doc.mjs` 對照最終的 `mutation-report.json` 驗證：報告中的每一個 save/、ledger*、math/ 存活變異所在行，都必須在本文件出現。

判定類別：
- **E（等價）**：變異後行為在所有輸入上都相同，任何測試都殺不掉。
- **U（目前不可達）**：該程式路徑現在沒有合法輸入能到達，已登記到後續階段的義務。
- **S（低於驗收精度）**：變異只造成低於 ROADMAP P1 驗收界限（2 ULP ＋ 2⁻⁶⁰ 絕對值）的數值差異；以該界限判定時不可偵測。

## A. save/ 與 kernel/ledger*（逐一列出）

| 位置 | 變異 | 類別 | 理由 |
|---|---|---|---|
| save/save.ts:175 | `e instanceof DecodeError` → `true` | E | try 內只有 `decodeCanonical`，它的所有 throw 都是 `DecodeError`（深度上限 64、計數以剩餘位元組為界，沒有其他例外來源）。改成永遠為真時，另一條分支（重新拋出）本來就走不到。 |
| save/save.ts:181 | `typeof p === 'object'` → `true` | E | 前面已有 `p !== null`，後面緊接 `Number.isSafeInteger(p.schemaVersion)`；非物件（字串、數字、布林）沒有 `schemaVersion` 屬性，該檢查必為 false，整體結果相同。 |
| save/save.ts:191（條件） | `v < SAVE_SCHEMA_VERSION` → `false` | U | `shapeOk` 保證 `schemaVersion ≥ 1`，而目前 `SAVE_SCHEMA_VERSION = 1`，所以 `v < 1` 不可能。出現第 2 版 schema 之前無法觸發。TASKS P18 已登記：「出現第 2 版 save schema 時，補上 migration-required 路徑的測試」。 |
| save/save.ts:191（2 個字串） | 錯誤訊息字串 → `""` / 空樣板 | U | 同上，所在分支目前不可達。 |
| kernel/ledger-port.ts:68 | `[]` → `["Stryker was here"]` | E | 這個 `[]` 是「非 household、非 firm」帳戶種類的擁有者清單。沒有任何系統 id 等於該字串，`includes(system)` 一樣為 false，結果同樣是拒絕。 |
| kernel/ledger.ts:165 ×3 | `isOpen` 的 `!Number.isSafeInteger(id) \|\| id < 0` 守衛被改成 `false` / `&&` | E | 守衛是防禦性的重複檢查。沒有它時：負數的 `id % SLOT_BITS` 為負、`openFlag[-1]` 為 `undefined`；小數 id 的 `openFlag[4.5]` 為 `undefined`；NaN、±Infinity 讓 `s < count` 為 false。所有情況都回傳 false，與有守衛時相同（`ledger-internals.test.ts` 已驗證輸出）。 |
| kernel/ledger.ts:168 ×2 | `s < this.count` → `true` / `s <= this.count` | E | 索引 ≥ `count` 的 slot 從未被開啟（TypedArray 預設為 0，超出長度為 `undefined`），`openFlag[s] === 1` 必為 false，結果不變。 |
| kernel/ledger.ts:243 | `n < this.journalSize` → `false` | E | 環形緩衝尚未寫滿時改走環形分支：`start = journalSeq % size = n`（因為此時 `journalSeq = n`），`slice(n)` 為空、`slice(0, n)` 為全部，順序與直接複製相同。 |
| kernel/ledger.ts:253 | 迴圈邊界 `<` → `<=` | E | 多讀一格 `slot[count]`，其 `openFlag` 為 0 或 `undefined`，不會被加總。 |
| kernel/ledger.ts:260 | 迴圈邊界 `<` → `<=` | E | 同上。 |
| kernel/ledger.ts:350 | `validateSnapshot` 的 `i < n` → `i <= n` | E | `s.open[n]` 為 `undefined`，`=== 0` 為 false，不會產生任何違規。 |
| kernel/ledger.ts:423 | `e instanceof MoneyError` → `true` | E | try 區塊內只有 `cents()` 呼叫，它只會拋 `MoneyError`；另一條（重新拋出其他錯誤）的分支走不到。 |
| kernel/ledger.ts:431 | `length < journalSize` → `false` | E | 緩衝尚未寫滿時，環形分支的 `journal[journalSeq % size] = entry` 索引恰好等於 `length`，與 `push` 完全相同。 |
| kernel/ledger.ts:215 ×2 | `unpaid > 0` → `true` / `unpaid >= 0` | E | `unpaid` 為 0 時只是把負債加上 0，值不變。 |

已殺死的原存活變異：`ledger.ts:375` 錯誤訊息的 `'; '` 分隔符（`error-contracts.test.ts` 現在釘住含兩個違規的完整訊息）。

## A2. kernel/ 其餘檔案（canonical、calendar、kernel、schedule；逐一列出）

審查 round 10 指出 world.ts 67.95%、kernel.ts 79.73%、canonical.ts 81.95% 沒有被逐一判定。補測試後（world.test.ts、kernel-contracts.test.ts、canonical-contracts.test.ts、hash-oracle.test.ts、calendar-schedule-contracts.test.ts），`world.ts` 為 100%、`hash.ts` 為 100%，其餘如下；下表是**每一個**仍存活的變異。

| 位置 | 變異 | 類別 | 理由 |
|---|---|---|---|
| kernel/canonical.ts:57 | `length + n <= buf.length` → `<` | E | 只是提早一個位元組擴容，輸出位元組完全相同。 |
| kernel/canonical.ts:58 | `cap = buf.length * 2` → `/ 2` | E | 擴容後的 `while` 迴圈會繼續加倍到足夠為止；最終的緩衝區容量不影響輸出位元組。 |
| kernel/canonical.ts:59 | `while (cap < length + n)` 的條件、`cap *= 2` 的算術與整個迴圈（含 `cap /= 2` 的 NoCoverage） | E | 每一次 `ensure(n)` 的 n ≤ 8，初始容量 256，所以加倍一次永遠足夠，迴圈的第二圈不可達；改動只影響內部容量。 |
| kernel/canonical.ts:115,122,128,138 | 編碼端 `case 1/4/6/10:` 子句被移除（落入相鄰型別的 case） | E | 被移除的子句只是顯式的遮罩（`& 0xff`、`& 0xffff`、`>>> 0`、BigInt 有號寫入）；相鄰的 `setUint8/16/32`、`setBigUint64` 對負數本來就做模數換算，得到相同位元組（`canonical-contracts.test.ts › round-trips every typed-array kind …` 以負值、極值逐位元驗證）。 |
| kernel/canonical.ts:288,295,301,316 | 解碼端 `case 1/4/6/10:` 被移除 | E | `Int8Array`／`Int16Array`／`Int32Array`／`BigInt64Array` 的元素賦值本來就是模數換算，與顯式的符號轉換結果相同。 |
| kernel/canonical.ts:206 | `write(sink, value, [])` 的初始 stack 陣列 | E | 初始內容永遠不是被比對的物件；`includes` 只在循環時為真。 |
| kernel/canonical.ts:229 | `n < 0` → `false`／`n <= 0` | E | 所有呼叫端的 n 都是非負常數或已驗證的計數，`n < 0` 永遠為假；`n <= 0` 時 `pos + 0 > length` 也不可能為真。 |
| kernel/canonical.ts:236,254,260 | `need(2)`／`need(8)` 被移除 | E | 這三處（`u16`、`i64`、`u64`）都在 `count()` 已用「元素數 × 最小位元組數 ≤ 剩餘長度」檢查過之後才被呼叫，所以 `need` 是重複檢查。 |
| kernel/calendar.ts:46 | `i < BAND_START_HOURS.length` → `<=` | E | 多讀 `BAND_START_HOURS[6]`（`undefined`），`hour >= undefined` 為 false，不會改變 band。 |
| kernel/kernel.ts:124 | `e instanceof WorldError` → `true` | E | `applyMeta` 的 try 區塊只會拋 `WorldError`；重新拋出其他錯誤的分支不可達。 |
| kernel/kernel.ts:153 | `e instanceof LedgerError` → `true` | E | `Ledger.restore` 只拋 `LedgerError`（長度已先驗證）；其他錯誤的分支不可達。 |
| kernel/schedule.ts:96 | `orderOf(writer) >= orderOf(reader)` → `>` | E | 兩個 order 相等只可能是同一個系統，而同一個系統在前一行已拋出「不可讀自己」的錯誤。 |
| kernel/schedule.ts:144 | `bySystem.get(...) ?? []` 的 `[]` | E | 該陣列的內容只在 `some()` 與 `sort()` 中被讀，初始元素若是字串，`.cadence` 為 `undefined`、不會被排程，也不影響後續註冊。 |

已殺死並以測試固定（原存活，本輪補強）：`kernel.ts:66`（`sameKeys` 的長度檢查：前綴快照會被誤收）、`kernel.ts:119`／`:166`（多筆訊息的 `', '` 分隔符）、`kernel.ts:145`（16 位數字的 `seedHex` 被 `regex.test` 轉型接受）、`canonical.ts:370`（Map 鍵不計巢狀深度）、`world.ts` 全部。

## B. math/（依成因分組）

`bits.ts`、`dmath.ts` 的分組依據除程式閱讀外，邊界類的列另以探針實測（在邊界輸入上比較原始與變異版本的輸出位元）。

| 成因 | 行 | 理由 |
|---|---|---|
| 邊界比較 `<` ↔ `<=`、`>` ↔ `>=`（兩側分支在邊界點結果相同） | bits.ts:40,44,45；dmath.ts:64,65,67,79,114,117,131,132,140,305,307,309,311,317,323,324；money.ts:67,83,102 | 在恰好等於邊界的輸入上，兩條分支算出同一個值（65、79、307、309、311、323 已以探針實測位元相同；`x <= 0` 與 `x < 0` 在 0 上都得 0；`bits.ts:44,45` 分段縮放與一次縮放在該 k 值都只做一次捨入）。 |
| 提早返回等同一般路徑 | dmath.ts:47（`exp(0)`）、65（`a <= 0.3466` → `false`：小引數改走縮放路徑，k = 0，結果相同）、97（`log` 的 e = 0）、130（`powInt(x, 0)`）、309 | 刪掉提早返回後，一般路徑在該輸入上得到完全相同的位元。 |
| 被浮點吸收的 ±1 | dmath.ts:66（`exp(x) - 1` → `+ 1`、`x > 700` → `>=`） | x ≥ 700 時 `exp(x)` ≈ 1e304，加減 1 在 float64 中完全被吸收。 |
| 補償項的符號（輸出位元相同） | dmath.ts:170、172、181 | `r = t − w` 與緊接的補償項互為誤差修正，改符號後 `y = r − w` 仍得到相同結果；181 是 Taylor 級數第 19 項（\|y\| ≤ π/4 時 < 10⁻¹⁹）。審查端以大量輸入實測三者輸出位元相同；另有 1,168 筆位元黃金向量比對。 |
| 只在恰好 .5 平手時不同 | dmath.ts:33（`roundToInt` 的 `x >= 0` → `true`／`false`／`>`／`<`） | 兩個分支只在「x 恰為半整數」時給出不同整數（`x = 0` 時相同）。呼叫端傳入的是 `x * INV_LN2`、`x * INV_PIO2`，黃金向量與精度測試中沒有任何平手輸入；理論上存在平手時，兩個取整都仍在驗收精度內。 |
| 其他等價 | dmath.ts:18（`INV_FACT` 的初始 `[]` 內容在 n ≥ 1 的迴圈中只寫入索引 1..20，索引 0 從未被讀） | 初始陣列的內容不會被讀取。 |
| 機率為 0 或黑箱無法構造的相等判斷 | rng.ts:113（`span === TWO32` 快速路徑與一般路徑同值同耗用）、146（`remaining > 30` → `>=`，λ = 30 時 chunk 相同） | 在邊界點結果相同。 |
| 數值等價 | money.ts:84、103（`amount * sign` → `amount / sign`，sign 只會是 ±1）、118（`a.i - b.i` → `a.i + b.i`，只有在 `b.r - a.r === 0` 時才執行，已有 11 種大小的全平手測試涵蓋；V8 的穩定排序在這些輸入上給出相同順序） | |

### 原本誤判、現在已用測試殺掉的（審查 round 10 與其後續核對）

先前版本把下列變異列為「等價」或「低於驗收精度」，實際上可以殺掉，現已移除並有回歸測試：

- `dmath.ts:46`（`x < EXP_UNDERFLOW` → `false` 會讓 `exp(-2000)`、`exp(-Infinity)` 拋 `RangeError`；→ `<=` 會在門檻值回傳 0 而非最小次正規數）、`dmath.ts:122`（`pow(1, ±Infinity)` 會拋 `DomainError`）、`bits.ts:15`（`lowWord` 不寫入緩衝區會讀到上一次的值）、`bits.ts:41`（`scaleByPow2` 拒絕合法的端點 2⁻²⁰、2²⁰）：`math-contracts.test.ts › math: exact behaviour at domain edges`。
- `dmath.ts:188,202,203,280,290`（原列為低於精度）：會改變約 2%–8% 輸出的位元，由 `dmath-golden.test.ts` 的位元黃金向量殺掉。
- 拒絕採樣上限、`p > threshold`、`s >= 1`、`s === 0`（原列為機率約 0）：以 spy 固定亂數即可構造，`rng-boundaries.test.ts` 已殺掉。
- `chance(p)` 在 p ≤ 0 或 p ≥ 1 時不消耗亂數（會移位後續整條亂數流，屬於決定性契約）：`math-contracts.test.ts`。
