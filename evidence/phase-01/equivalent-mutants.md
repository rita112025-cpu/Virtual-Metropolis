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

## B. math/（依成因分組）

| 成因 | 行 | 理由 |
|---|---|---|
| 邊界比較 `<` ↔ `<=`、`>` ↔ `>=`（兩側分支在邊界點結果相同） | bits.ts:40,41,44,45；dmath.ts:64,65,66,67,79,87,114,117,131,132,140,305,307,309,311,317,323,324；money.ts:67,83,102 | 在恰好等於邊界的輸入上，兩條分支算出同一個值（例如 `a <= 0.3466` 與 `a <` 兩邊在該點的級數與還原式都準確；`x <= 0` 與 `x < 0` 在 0 上都得 0）。 |
| 提早返回等同一般路徑 | dmath.ts:47（`exp(0)`）、97（`log` 的 e = 0）、122（`pow(1, y)`）、130（`powInt(x, 0)`）、46（下溢邊界）、309 | 刪掉提早返回後，一般路徑在該輸入上得到完全相同的位元（例如 `exp(0)` 的 kernel 在 r = 0 時回傳 1）。 |
| 被浮點吸收的 ±1 | dmath.ts:66（`exp(x) - 1` → `+ 1`） | x > 700 時 `exp(x)` ≈ 1e304，加減 1 在 float64 中完全被吸收。 |
| 低於驗收精度的項（S） | dmath.ts:170、172、181、188、202、203、280、290；bits.ts:15 | 補償算術的修正項、Taylor 級數第 19 項的符號（|y| ≤ π/4 時該項 < 10⁻¹⁹）、range reduction 的尾項。這些變異造成的差異低於「2 ULP ＋ 2⁻⁶⁰」界限，或被緊接的補償步驟自行抵消（`r = t − w` 與其補償項互為誤差修正，改符號後 `y = r − w` 仍得到相同結果）。A-001／A-004 的驗收界限即以此為準。 |
| 其他等價 | dmath.ts:18（`INV_FACT` 的初始 `[]` 內容在 n ≥ 1 的迴圈中被覆寫）、33（`roundToInt` 在 `x = 0` 兩側得同值） | 初始陣列的內容不會被讀取；`x = 0` 時兩個分支都回傳 0。 |
| 機率為 0 的相等判斷（E） | rng.ts:124（`nextFloat() < p` → `<=`）、136（`s >= 1`／`s === 0`）、150（`p > threshold` → `>=`）、114／116（`v >= limit` → `>`） | 需要 53 位元亂數恰好等於 p、或 u² + v² 恰好等於 1，機率約 2⁻⁵³ 以下。`v >= limit` 的對應只影響單一一個 32 位元值（偏差 2⁻³²），無法由黑箱測試構造；已由程式審查確認拒絕採樣的上限是「最大的 span 倍數」。 |
| 其他等價 | rng.ts:113（`span === TWO32` 的快速路徑與一般路徑同值同耗用）、146（`remaining > 30` → `>=`，λ = 30 時 chunk 相同） | 在邊界點結果相同。 |
| 數值等價 | money.ts:84、103（`amount * sign` → `amount / sign`，sign 只會是 ±1）、118（`a.i - b.i` → `a.i + b.i`，只有在 `b.r - a.r === 0` 時才執行，已有 11 種大小的全平手測試涵蓋；V8 的穩定排序在這些輸入上給出相同順序） | |

> 已殺死並以測試固定的重要類別：`chance(p)` 在 p ≤ 0 或 p ≥ 1 時不消耗亂數（會移位後續整條亂數流，屬於決定性契約），見 `math-contracts.test.ts`。
