# DEFECTS.md — 缺陷登記

格式依 TEST_PLAN §10。嚴重度：**S1** 錯誤結果／崩潰／決定性破壞／資料遺失（含「測試宣稱的覆蓋實際沒有達到」）；**S2** 功能錯誤但可繞過、或超出驗收精度；**S3** 工具、體驗、可維護性。
每一筆都有：發現者與方式、重現、根因、修正、**修正前會失敗、修正後通過的回歸測試**（檔案 › 測試名稱）。狀態皆為「已關閉」，除非另註。

## P1

| ID | 嚴重度 | 發現者／方式 | 重現 | 根因 | 修正 | 回歸測試 |
|---|---|---|---|---|---|---|
| D-01-01 | S2 | 實作端；gate 層 10⁴ 樣本（commit 層 1,000 樣本沒抓到） | `tanh(0.42362937086239855)` 誤差 2.0159 ULP > 2 | `expm1` 在 (−1, −0.35) 用交錯 Taylor 級數，抵消誤差；divide 又多一次捨入 | `expm1` 改為 `(2^k−1) + 2^k·kernel(r)`（只捨入一次）；`tanh`／`sigmoid` 改用 Fast2Sum＋Dekker 修正的除法 | dmath.test.ts › `tanh <= 2 ULP`（gate 層）；test/integration/dmath-golden.test.ts › `covers … the D-01-01 regression point` |
| D-01-02 | S2（規格缺陷） | 實作端；`\|r\| = 0.00217` 誤判 | P1 驗收「子串流相關 \|r\| < 0.002，10⁶ 值」 | 獨立序列 sd(r) = 1/√n = 0.001，門檻只有 2σ，6 對中約 25% 機率誤判 | A-002：樣本改 10⁷（約 6.3σ）；commit 層只留標明「非驗收」的煙霧版 | rng.test.ts › `streams for different systems are uncorrelated (n=…, |r| < …, tier=…)` |
| D-01-03 | S1（測試宣稱的規模沒有達到） | 實作端自查 | `ledger.test.ts` 的 property 宣稱「≤ 400 步」，實測最長 12 步（fast-check 預設 size 把陣列壓到 ~10 個元素） | 沒有明寫 `minLength`、也沒有斷言實際規模 | 明寫 `minLength`／`numRuns`，並以 `longestRun` 斷言實測規模；TEST_PLAN §2 新增規則：宣稱規模的 property 必須斷言達到的規模 | ledger.test.ts › `random lifecycles (… runs x <= … steps) keep INV-MONEY exact …`（含 `longestRun` 斷言） |
| D-01-04 | S1 | 審查 round 5 #1（阻擋） | 存檔 → 讀檔後，月流量與 writtenOff 歸零，與不中斷執行不同 | `LedgerSnapshot` 漏掉 flowTotals、writtenOffTotal；且 flowTotals 是 Map（插入順序非正規形式） | 流量改為依 REASONS 索引的 `Float64Array`；snapshot／restore 納入 `periodFlows`、`writtenOff`；`closePeriod()` 由 kernel 月初呼叫 | ledger.test.ts › `snapshot -> restore -> continue equals an uninterrupted run …`；`two ledgers differing only in one period flow … serialize differently` |
| D-01-05 | S1 | 審查 round 5 #2 | 關戶後同槽位被新帳戶重用，舊 handle 轉帳會進到新帳戶（INV-MONEY 仍成立，抓不到） | `AccountId` = slot，沒有世代 | handle = `gen·2²⁴ + slot`；關戶 gen +1；世代用盡的槽位永久退休 | ledger.test.ts › `a handle to a closed-then-reused slot is rejected as stale (ABA)`；ledger-restore.test.ts › `a slot whose generation is exhausted is retired …` |
| D-01-06 | S1 | 審查 round 5 複驗 #1 | 竄改 freeList 可把已開啟槽位再配出去；open 旗標、kind、sector、liability 無驗證 | `restore` 只檢查餘額不變量 | `Ledger.validateSnapshot`（36 種損壞情境各有專屬訊息）；`restore` 先驗證 | ledger-restore.test.ts › 表格 `… -> corrupt-snapshot from the specific check`；`a flipped byte yields corrupt-snapshot or a ledger that satisfies every invariant` |
| D-01-07 | S1 | 審查 round 5 複驗 #1 | 帳戶數超過上限後，`grow()` 封頂但 `count++` 繼續，寫入落在 TypedArray 外被靜默丟棄 | 缺容量檢查 | `maxSlots` 選項與 `capacity` 錯誤 | ledger-restore.test.ts › `throws 'capacity' instead of writing past the slot limit`；ledger-internals.test.ts › `initial capacity never exceeds maxSlots …` |
| D-01-08 | S2 | 審查 round 5 #4（例子經實測更正） | `mulRate(cents(150), 0.07)` = 11，十進位 10.5 應取偶數 10 | 浮點乘法先捨入一次，看不到十進位平手 | 稅率改整數 basis point，`mulRateBp` 用 BigInt 整數商與餘數 | money.test.ts › `mulRateBp rounds exact decimal ties half-to-even (fiscal rates)` |
| D-01-09 | S2 | 實作端 | `roundHalfEven(-0.5)` = −0，`-0` 與 `+0` 雜湊不同 | 未正規化 | `roundHalfEven`、`cents()` 一律回傳 +0 | money.test.ts › `roundHalfEven rounds ties to even`（含 `Object.is(…, 0)`） |
| D-01-10 | S1 | 審查 round 8 #1 | 約 1 MB 的 gzip 炸彈配正確 checksum，可在解碼前撐爆記憶體；解壓器出錯也驗不到 | checksum 只涵蓋壓縮後 bytes | 檔頭新增 rawLength／rawChecksum；`decompress(bytes, maxBytes)` 以宣告大小為上限；全域上限 256 MB | test/integration/compression.test.ts › `stops a decompression bomb that lies about its size …`（Node 與 web 兩種）；save.test.ts › `verifies the decompressor output against rawLength and rawChecksum` |
| D-01-11 | S2 | 審查 round 8 #2 | `schemaVersion = NaN` 被當成合法 | 只檢查 `typeof === 'number'` | 要求 ≥ 1 的安全整數、`gameVersion` ≤ 64 字元 | save-boundaries.test.ts › `a payload that is … is bad-payload` |
| D-01-12 | S1 | 審查 round 7 #1（阻擋） | 讀檔後 `versionOf`／stale-read 邊界與不中斷執行不同 | world 的 version、publishedAtTick 不在 snapshot，也不在 stateHash | `KernelSnapshot.world`；`installValue`＋`applyMeta`；納入 stateHash | kernel.test.ts › `a reader tracking lastSeenVersion rebuilds exactly as often after save/load …`、`stale-read fires at the same tick with or without a save/load in between` |
| D-01-13 | S1 | 審查 round 6 複驗 #1 | 月初 hour 0 其他系統的轉帳被算進上個月 | 期間由排在後面的 finance 關閉 | 期間切換移到 kernel：月初 tick、任何系統執行前 `closePeriod()` | kernel.test.ts › `a transfer made at hour 0 of a month start by an earlier system belongs to the new month` |
| D-01-14 | S1 | 審查 round 7 #2 | `Kernel.restore` 靜默丟棄多出的系統狀態；RNG 字 1.5／2³² 被 `>>> 0` 轉成合法值；較新版本直接交給 `restore()` | 驗證不足 | `validateAgainst`、`Pcg32.fromState` 嚴格驗證、版本分流（unsupported／migration-required） | kernel.test.ts › `kernel: restore validates the snapshot against the configured systems`；kernel-contracts.test.ts › `restore validation: messages and edge cases` |
| D-01-15 | S2 | 審查 round 4（leaf 審查 #5） | `pow2(1024)` 靜默 Infinity；`scaleByPow2` 在 subnormal 中間值二次捨入 | 無範圍檢查 | `pow2` 範圍檢查；`scaleByPow2` 拆成 2^(±1000) 兩次，只最後一次捨入 | bits.test.ts › `pow2 is exact on its range …`、`scaleByPow2 rounds once …` |
| D-01-16 | S2 | 審查 round 9 #1；實作端 | `const u = 'a//b'; import 'node:fs';` 漏抓；`ts.preProcessFile` 把 regex 字面值當 import（誤報） | regex 解析、輕量 scanner | 改用完整 TypeScript AST；`ScriptKind` 依副檔名；語法錯誤明確報告 | packages/sim-headless/test/check-deps.test.ts › `does not mistake strings, template literals, comments or regex literals for imports`、`reports a node: import after a string containing //`、`… in a .tsx file with JSX`、`a file with a syntax error` |
| D-01-17 | S3（工具） | 實作端 | Stryker 初次 dry run 逾時 | 卡方測試 5×10⁶ 樣本在覆蓋率插樁下 > 60 s | commit／gate 兩層（gate 維持驗收樣本數） | rng.test.ts › `passes a chi-square uniformity test (… tier=…)` |
| D-01-18 | S3（工具） | 實作端 | Stryker 在 91% 崩潰（exit 0xC000026B）、WebKit 啟動失敗 | 31 個並行 runner ＋同時跑 Playwright 耗盡 Windows 資源 | `concurrency: 8`；mutation 期間不並行重負載 | 閘門 mutation 步驟（evidence/phase-01/mutation.log） |
| D-01-19 | S3（工具） | 實作端 | Vite 以過期鎖拒絕啟動 | 崩潰的伺服器留下鎖，PID 已被 Windows 重新分配 | 伺服器命令加 `--bypass-lock`（`--strictPort` 仍保護埠衝突） | 閘門 e2e-determinism 步驟 |
| D-01-20 | S3 | mutation 存活變異 | `World.entry()` 的 `not-owner` 分支永遠走不到 | map key 已含 owner | 刪除死碼 | world.test.ts › `rejects a duplicate declaration and publishing an undeclared field …` |
| D-01-21 | S3 | mutation 存活變異 | `reducePio2` 一行運算結果被下一步覆蓋、從未使用 | fdlibm 提早返回路徑的殘留 | 刪除 | dmath.test.ts（精度測試，gate 層）不變 |
| D-01-22 | S3（工具） | 實作端 | 證據的工作區指紋每一步都不同 | 指紋把 `evidence/` 也算進去 | 排除 `evidence/` | 閘門 manifest：14 步同一指紋 |
| D-01-23 | S2 | 審查 round 10 #1 | world.ts mutation 67.95%：epoch 何時遞增、Proxy 的 has／ownKeys／defineProperty／deleteProperty 沒有被執行過 | 契約測試只涵蓋主要路徑 | 新增 world.test.ts（28 個直接測試）、kernel-contracts.test.ts、canonical-contracts.test.ts；stateHash 依賴每個狀態來源並釘黃金值 | world.test.ts › `World: dev views (epoch and Proxy traps)`；kernel-contracts.test.ts › `stateHash depends on every part of the state` |
| D-01-24 | S2 | 審查 round 10 #3 | `rng.ts` 的拒絕採樣邊界、`chance` 嚴格比較被我標成「等價」，其實可用 spy 構造 | 把「隨機測試難命中」誤當「等價」 | rng-boundaries.test.ts（spy 強制 `nextU32` 等於 limit、`nextFloat` 等於 p）；文件新增 H 類別 | rng-boundaries.test.ts › `a raw draw equal to the limit is rejected …`、`a draw exactly equal to p is a miss …` |
| D-01-25 | S2 | 審查 round 10（dmath 實驗） | 改變 dmath 核函數某一項會讓 2%–8% 的輸出位元悄悄改變，卻通過所有精度測試，且各引擎仍彼此一致 | 精度測試只驗誤差界，沒有釘住位元結果 | test/golden/dmath-golden.json（1,168 筆：各函數 64 筆，sin／cos 各 424 筆；寫入前先以 BigInt 參考驗證）；Node 與三種瀏覽器都與表逐位元比對 | test/integration/dmath-golden.test.ts；test/e2e/determinism.spec.ts（`goldenMismatches`） |
| D-01-26 | S3（測試缺陷） | 實作端自查 | `rng-boundaries.test.ts` 的一個斷言寫成 `… \|\| v`，永遠為真 | 草稿殘留 | 改成與接受那組亂數對的精確期望值比對，並加 `not.toBe(0)` | rng-boundaries.test.ts › `rejects s = 1 exactly (u = -1, v = 0) and redraws` |
| D-01-27 | S3（測試缺陷） | 審查 round 10 複驗 | 為了加速而改寫的 poisson 變異數容忍度（5σ）在 λ=0.1、λ=200 上比原本固定的 5% 寬，且未登記 | 實作端只重算 σ，沒有保留原驗收界限 | 容忍度取 min(5%, 5σ)；只有 commit 層 λ=200 用 5σ 並在名稱標明 smoke | rng.test.ts › `poisson(…)` |
| D-01-28 | S3（閘門缺陷） | 審查 round 10 複驗 | 環境殘留 `VM_GOLDEN_UPDATE` 時，黃金測試先覆寫表再跟自己比，閘門照樣全綠 | 更新模式沒有任何失敗訊號 | gate-p1 啟動即拒絕；更新模式下黃金測試故意失敗 | test/integration/gate-env.test.ts |

## 規則

- 修正缺陷時必須新增（或指定）一個**修正前失敗、修正後通過**的回歸測試；表格最右欄就是它。
- 斷言數量不得減少：`scripts/count-assertions.mjs` 對照基準 `docs/evidence/phase-01-assertions-baseline.json`；減少時必須在本檔或 `docs/CHANGELOG-acceptance.md` 說明理由（TEST_PLAN §3）。
