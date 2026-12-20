# TEST_PLAN.md — Virtual Metropolis

> 狀態：Phase 0 草案 v0.1（2026-11-28）｜待審查
> 原則：**不得為了通過測試而降低驗收標準或刪除有效斷言。** 測試失敗時要修程式，或者走 ROADMAP §4 的變更流程。

---

## 1. 測試金字塔與工具

| 層級 | 工具 | 位置 | 何時跑 |
|---|---|---|---|
| 單元測試 | Vitest | `packages/*/test/unit/**` | 每次 commit |
| Property-based | fast-check（經 Vitest 執行） | `test/prop/**` | 每次 commit（快速組 100 例）；夜間（10⁴ 例） |
| 整合（跨系統） | Vitest + headless kernel | `test/integration/**` | 每次 commit |
| 黃金重播 | `vm replay` | `test/golden/**` | 每次 commit |
| 存檔相容性 | Vitest + `fixtures/saves` | `test/compat/**` | 每次 commit |
| Mutation | Stryker（vitest-runner） | 設定在 `stryker.conf.mjs` | 階段閘門、每週 |
| E2E | Playwright（Chromium/Firefox/WebKit + 行動裝置模擬） | `apps/web/e2e/**` | 階段閘門、每週 |
| 效能基準 | `vm bench` | `bench/**` | 階段閘門、P20 起每次 PR |
| 長期/極端情境 | `vm scenario` | `scenarios/**` | 夜間、階段閘門 |

> 本機目前沒有 CI 服務設定；「每次 commit」先以 `npm run verify`（typecheck + lint + test + golden + compat）本機執行，待使用者決定是否加上 GitHub Actions。

---

## 2. 測試命名與結構

- 檔名：`<system>.<topic>.test.ts`；property 測試：`<system>.<topic>.prop.test.ts`。
- 每個測試要能追溯到需求：`describe('FR-TRF-2 A* pathfinding', ...)`。
- 隨機性一律來自 seeded RNG；fast-check 固定 `seed` 並把失敗的 seed 與 `path` 輸出到證據檔。
- 不允許 `test.skip` / `it.only` 留在主幹（lint 規則）。
- **宣稱規模的 property 測試**：只要測試名稱、註解或 ROADMAP 驗收條件宣稱了規模（步數、序列長度、樣本數、runs），就必須：(1) 明寫 `numRuns`；(2) 明寫 `minLength`（或明確的 `size`），因為 fast-check 預設的 size 會把陣列壓到約 10 個元素；(3) 在測試內**實測並斷言**達到的規模（例如 `longestRun ≥ 10⁴`）。這條規則納入 G6 的「斷言不得放寬」檢查：規模斷言被刪除或調低，一律視同放寬驗收條件。
- 測試分層：`commit`（預設，也是 Stryker 使用的層）與 `gate`（`VM_TEST_TIER=gate`，閘門與夜間）。驗收條件本身一律在 gate 層判定；commit 層的縮小版必須在名稱或註解中標明是煙霧測試。
- **commit 層測試的耗時上限（Flaky 測試 = 0 的前提）**：Stryker 在變異之前先把所有測試在覆蓋率插樁下跑一遍（dry run），逾時（vitest `testTimeout` = 60 s）就整個閘門失敗。CPU 密集、在行程內執行 sim-core 原始碼的測試，在插樁下會慢 25 倍以上（實例：commit 層「子串流不相關」測試平常約 2 s，插樁下超過 60 s，造成閘門失敗；審查端獨立重跑時重現）。因此：
  - `packages/sim-core/test/**` 的 commit 層測試，在**空閒機器**上的一般執行必須 ≤ **1,000 ms**（60 s 的 50% ÷ 約 30 倍慢速）；只啟動子行程、不受插樁影響的測試（`test/integration/**` 等）上限為 5,000 ms。
  - `node scripts/slow-tests.mjs` 量測並列出超限者（最慢者在前），閘門中的 `slow-tests` 步驟在有任何超限時失敗。
  - 需要大樣本的統計測試依 TEST_PLAN §2 分層：commit 層縮小並**依樣本數重算容忍度**（σ ＝ 估計量的標準差，容忍 ≥ 5σ），gate 層維持驗收規格。

---

## 3. 全域門檻（P1 起）

| 指標 | 門檻 |
|---|---|
| sim-core 行覆蓋率 | ≥ 90% |
| sim-core 分支覆蓋率 | ≥ 85% |
| apps/web 行覆蓋率（非 E2E） | ≥ 70% |
| Mutation score（sim-core） | P1–P10 ≥ 75%；P11–P20 ≥ 78%；P21 ≥ 80% |
| Mutation score（`math/`、`kernel/ledger`、`save/`） | ≥ 85% |
| 不變量違反 | 0 |
| 黃金重播雜湊 | 100% 一致 |
| Flaky 測試 | 0（同一測試連跑 20 次結果一致） |

斷言數量守護：`scripts/count-assertions.mjs` 統計 `expect(`／`fc.assert(` 數量，閘門時與上一個閘門比較，減少時必須在 `DEFECTS.md` 或變更紀錄中說明理由。

---

## 4. 單元測試重點（按系統）

| 系統 | 必測項目 |
|---|---|
| rng | 參考向量、範圍邊界、`int(a,b)` 無偏、`normal()` 平均與變異數、`poisson(λ)` 平均（λ = 0.1、5、200） |
| dmath | 誤差界、特殊值（0、−0、極大值、NaN 輸入的處理）、單調性 |
| money/ledger | 溢位守門、捨入、守恆、負餘額政策；F1–F35 每個 reason 碼；開戶/關戶/遷移/死亡/企業廢棄的隨機混合序列守恆（fast-check） |
| schedule | 各頻率呼叫次數、固定順序；遍歷所有 ReadDecl 斷言 `lagged === (order(j) >= order(i))`；多速率讀取的 `tick − publishedAtTick ≤ maxStaleness`（以欄位 cadence 計）；每日系統月中讀 population 月更新欄位不誤報；`onDemand` 欄位在指令後下一拍 `version` +1 |
| terrain | 填窪無窪地、D8 單調、河流可達邊界 |
| grid | 每個 `CommandRejected` 原因碼；同一 tick 對同一建築的衝突 `GridMutationRequest`（destroy/damage/abandon/upgrade/grow 兩兩組合 + 玩家拆除）以 table-driven 測試驗證解析結果決定性且符合優先序 |
| population（請求） | `CasualtyRequest` 的死亡計入 INV-POP 死亡項，且在發出的同一 tick 生效；受害者抽樣只依 citizen id 排序 + RNG；在第 5 小時摧毀一棟住宅兼辦公建築，逐 tick 檢查 INV-REF 為 0 違反；無住所家庭 30 日內未安置即遷出 |
| roads/A* | 與 Dijkstra 等價、ALT 可採納、tie-break |
| population | Gompertz 解析期望值、生育曲線積分 = TFR |
| economy | 價格限制、配對正確性、生產函數邊界（L = 0） |
| finance | 稅率邊界、債券攤還表、破產狀態機；R̄ = 0 時 DSR = +∞ 且不拋例外；debt 含透支；兩條託管觸發條件各自單獨成立的案例；解除託管：「靠稅收轉正 12 個月後解除」與「只靠中央撥款打平時不解除」兩案例 |
| utilities | Union-Find vs BFS、停電公平性 |
| services | 覆蓋 ∈ [0,1]、單調性 |
| landValue | 偏導數符號、平滑收斂 |
| traffic | BPR、Logit 機率和、log-sum-exp 穩定性 |
| transit | 等候時間、容量、超載守恆 |
| weather | 轉移矩陣列和、溫度曲線相位 |
| disasters | G-R 分布、SIR 守恆、淹水連通性 |
| happiness | 權重和、範圍 |
| research | DAG 無環可達、成就觸發/不觸發 |
| save | round-trip、遷移鏈、損壞輸入 |

---

## 5. 跨系統整合測試

| ID | 情境 | 預期 |
|---|---|---|
| IT-01 | 建一座無電廠的城市 | 建築無法成長；有電後 30 日內開始成長 |
| IT-02 | 拆除唯一的水源 | 7 日內健康下降、遷出上升 |
| IT-03 | 將工業稅調到上限 | D_I < 0，工業空置率 6 個月內上升 |
| IT-04 | 新建大學 | 20 年後大學學歷比例上升，辦公需求 D_O 上升 |
| IT-05 | 道路斷開住宅區與工業區 | 失業上升、通勤時間無限大的市民改找附近工作或遷出 |
| IT-06 | 新增捷運 | 沿線地價上升 ≥ 5%（5 年內）、汽車分擔率下降 |
| IT-07 | 連續暴雨 | 觸發水災、淹水區停電停水、堤防保護區不受影響 |
| IT-08 | 預算全砍 50% | 服務覆蓋下降 → 犯罪、火災上升 → 滿意度下降 |
| IT-09 | 免費公車政策 | 公車運量上升、市府票收為 0、帳本守恆 |
| IT-10 | 研究「智慧號誌」 | 幹道容量 × 1.1，V/C 下降 |
| IT-11 | 存檔 → 讀檔 → 繼續 | 與不中斷執行的雜湊完全相同 |
| IT-12 | 焚化爐 + 電網 | 焚化發電計入供給，空氣污染上升 |

---

## 6. 決定性與重播

### 6.1 黃金重播
- `test/golden/*.json`：`{ seed, params, commandLog, checkpoints: [{ tick, hash, perSystem: {...} }] }`。
- 至少 10 組：空城、小鎮、中型城市、含大量指令、含每種災害、含所有政策切換。
- 參數變更（balance change）時以 `npm run golden:update` 重新產生，**必須**在 commit 訊息標註，審查時比對變更原因。

### 6.1b 存檔損壞的分層責任（P18 義務）
- 系統層（例如 `Ledger.restore`）的位元組 fuzz 性質是：翻轉後只能得到「結構化錯誤」或「通過所有不變量的狀態」。結構合法但數值不同的翻轉（例如 periodFlows），系統層無從分辨。
- **save 層必須維持嚴格性質**：任意位元組翻轉、截斷或版本號偽造，結果只能是「還原後與原本位元相同」或「結構化 `LoadError`」。這由存檔外殼的 checksum 負責保證。此條是 P18 的驗收義務，不得以系統層的較弱性質替代。
- checksum（xxh32）只保證偵測**意外**損壞，擋不住刻意竄改。對刻意構造的檔案，保證的是「不崩潰、不耗盡記憶體」：未壓縮長度的上限（預設 256 MB）、解壓時以檔頭宣告的 rawLength 為上限、rawChecksum 驗證解壓結果，再加上有界的 canonical 解碼。
- **「存檔位元相同」的適用範圍**：只對未壓縮檔，或同一種壓縮實作成立；Node zlib 與瀏覽器 CompressionStream 的壓縮輸出不同。`fixtures/saves` 的相容性比較一律比對**解壓後的 payload** 或 **stateHash**，不比壓縮後的檔案位元組。

### 6.2 跨引擎一致性
- Playwright 在 Chromium / Firefox / WebKit 中以 Worker 執行黃金重播的前 360 日，雜湊需與 Node 相同。

### 6.3 穩定性回歸
- 無玩家輸入的預設城市 50 年：人口年成長率、價格指數年變化、平均地價年變化的標準差分別 ≤ 5%、4%、6%；無連續 5 年單調發散至 0 或爆量（除非屬於指定的崩潰情境）。

---

## 7. 極端情境測試（`scenarios/extreme/*.json`）

| ID | 情境 | 設定方式 | 通過條件 |
|---|---|---|---|
| EX-01 經濟崩潰 | 外部需求 × 0.2 持續 10 年 + 稅率上限 | 參數覆寫 + 指令 | 0 不變量違反；失業率 ≤ 100%；財政進入託管狀態機正確轉換；10 年後解除衝擊時有恢復趨勢 |
| EX-02 人口暴增 | 遷入上限 × 20、住宅建好空屋 5 萬 | 參數覆寫 | 人口被住宅/公用事業容量限制；無負庫存；tick 時間不超過 2× 預算 |
| EX-03 交通癱瘓 | 10 萬人城市只有 1 條幹道出入 | 情境地圖 | 依 GAME_DESIGN §8.5 公式（CF > 0.35 連續 2 個尖峰 band）觸發癱瘓；Dijkstra/A* 不會無限迴圈；每 band 指派 ≤ 40 ms |
| EX-04 大規模災害 | M8 地震 + 龍捲風 EF5 + 全城火災同日 | 強制事件指令 | 0 例外；死亡數 ≤ 人口；重建流程可運作 |
| EX-04b 災後恢復 | M7.5 地震 + 同時火災；災前 city 餘額 ≥ 12 個月支出、預算 100%、重建補助開啟 | 情境檔 | 5 年內人口 ≥ 災前 70% |
| EX-05 全城停電 | 拆除所有電廠 | 指令 | 停電優先序正確、企業產出降為 0 後不產生 NaN |
| EX-06 零稅收 | 全部稅率 0% 10 年 | 指令 | 託管在 ≤ 24 個月內觸發；觸發後透支不再增加（透支 ≤ 6 個月支出 + 1 個月支出）；債務有界（≤ 託管觸發時債務 × 1.1）；託管期間發債指令 100% 被拒；spread ≤ 6%；帳本守恆 |
| EX-07 最大稅率 | 全部上限 10 年 | 指令 | 遷出上升、遵從率下限 0.5 生效 |
| EX-08 所有災害同時開啟高頻率 | 災害率 × 50 | 參數覆寫 | 100 年跑完、0 不變量違反 |
| EX-09 資源耗盡 | 掩埋場滿、水源污染 | 指令 | 衛生與健康下降、無負容量 |
| EX-10 空城 | 0 人口跑 100 年 | — | 不崩潰、不產生除以 0 |
| EX-11 指令轟炸 | 每 tick 100 個隨機合法/非法指令，持續 1 年 | fuzz | 非法指令全被拒、狀態一致 |
| EX-12 數值邊界 | 資金接近 ±2^53 分 | 參數覆寫 | `assertSafeInt` 觸發的錯誤被結構化處理，不會悄悄溢位 |

---

## 8. 效能基準（`vm bench`）

> P1 的 `vm bench` 只是空殼：P1 還沒有任何遊戲系統，量到的是只有 kernel 與帳本的空世界，每天約 0.005 ms，幾乎全是計時雜訊。P1 證據中的 bench 數字**不代表效能驗收**。下表各門檻與「CV ≤ 10%」從 P20 開始判定。

| 基準 | 規模 | 量測 | 門檻（中位數，5 次） |
|---|---|---|---|
| B-1k | 1,000 市民 | 每遊戲日耗時（含 24 tick + 6 band 指派，不得拆開） | ≤ 6 ms |
| B-10k | 10,000 市民 | 同上 | ≤ 40 ms |
| B-100k | 100,000 市民 | 同上 | ≤ 400 ms |
| B-breakdown | 以上三者 | 24·hourly / 6·band / 每日更新 分項；band 內再拆成 Dijkstra 樹、載入、MSA+BPR、transit；每日更新內拆出 OD+重力+Logit，並記錄非零 OD 對數（10k 分項超標時的定位依據） | 各項 ≤ ARCHITECTURE §11 分配值（分項只用於定位，合計門檻以上三列為準） |
| B-month | 以上三者 | 月結 | 5 / 30 / 250 ms |
| B-astar | 256 地圖 | 單次 A*（單點查詢） | 中位 ≤ 0.3 ms，P99 ≤ 2 ms |
| B-assign | 10k / 100k | 每 band traffic + transit | ≤ 4 / 40 ms |
| B-gap | 基準網路 | MSA 20 日後 relative gap | ≤ 5% |
| B-save | 100k | 存檔/讀檔 | ≤ 1.5 / 2 s |
| B-mem | 100k | 堆積峰值 | ≤ 512 MB |
| B-fps | UI | 桌面 / 行動 fps | ≥ 55 / ≥ 30 |

- 基準情境以 seed + 腳本建立城市後**直接**注入目標人口（`vm scenario --populate N`），避免等待成長。
- 每次記錄機器資訊（CPU、Node 版本、OS），結果寫入 JSON；與上次比較退步 > 10% 視為失敗。

### 長期無人值守
- `vm run --scenario default --years 100 --check-invariants monthly`：3 個 seed，記錄每年摘要；10k 規模 ≤ 30 分鐘。
- 100k 規模跑 10 年（≤ 30 分鐘）。

---

## 9. 證據保存（可追溯）

每個階段 `evidence/phase-XX/`：
```
README.md            # 摘要：commit SHA、日期、通過/失敗清單、與驗收條件的對照表
test-report.json     # vitest JSON reporter 輸出
coverage-summary.json
mutation-report.json # Stryker
e2e-report/          # Playwright HTML 報告（只保存摘要 + 失敗截圖，控制大小）
bench.json
golden-hashes.json
review-log.md        # 審查意見與「採納/不採納 + 理由」
adversarial.md       # 對抗測試案例清單與結果
DEFECTS-delta.md     # 本階段新增/關閉的缺陷
```
證據檔由 `scripts/collect-evidence.mjs` 產生，`README.md` 中每條驗收條件都要連到對應的測試名稱或報告欄位。

---

## 10. 缺陷管理（`DEFECTS.md`）

| 欄位 | 說明 |
|---|---|
| ID | `D-<階段>-<序號>` |
| 嚴重度 | S1 錯誤結果/崩潰/決定性破壞/資料遺失；S2 功能錯誤可繞過；S3 體驗/效能小問題 |
| 重現 | seed + 指令 + tick 或測試名稱 |
| 根因 | 修正後填寫 |
| 回歸測試 | 必須新增能重現該缺陷的測試，修正前失敗、修正後通過 |

---

## 11. 對抗測試方法

每個階段閘門至少 5 個對抗案例，來源：
1. 審查 session 提出的質疑點。
2. fast-check 收縮（shrink）後的最小反例。
3. 邊界值：0、1、最大容量、空網路、單節點、孤島。
4. 時間邊界：月底、年底、第一個 tick、tick = 864,000。
5. 序列攻擊：同一 tick 內互相衝突的指令（建造與拆除同格）。
6. 存檔攻擊：截斷、位元翻轉、版本號偽造、超大陣列長度。
