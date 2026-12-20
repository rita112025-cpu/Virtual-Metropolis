# P1 閘門證據（Phase 01）

> 本檔由 `node scripts/gate-readme.mjs` 依 `manifest.json` 與各報告自動產生，數字皆取自原始檔案。
> 重跑方式：`node scripts/gate-p1.mjs && node scripts/gate-readme.mjs`（Windows / Node 版本見下表）。

## 判定

- 所有步驟 exit code 皆為 0：**是**（16/16）
- 所有步驟在同一個 HEAD：**是**（9aa9d4d542aa7cb9c7d62debb2fe434bc03c1244）
- 所有步驟在同一個工作區狀態：**是**（worktree sha256 1b8cdf37390b6e16…）
- 工作區指紋 = sha256(`git diff HEAD --binary` ＋ 所有未追蹤且未被忽略的檔案路徑與內容)，排除 `evidence/` 本身；重跑時可比對是否為同一份未提交狀態。

## 步驟紀錄

| 步驟 | 命令 | 開始 (UTC) | 結束 (UTC) | 耗時 | exit | HEAD | worktree | log |
|---|---|---|---|---|---|---|---|---|
| typecheck | `npm run typecheck` | 2026-12-20T06:04:56.810Z | 2026-12-20T06:05:00.712Z | 3.9 s | 0 | 9aa9d4d | 1b8cdf37390b | [typecheck.log](typecheck.log) |
| lint | `npx eslint .` | 2026-12-20T06:05:01.369Z | 2026-12-20T06:05:06.426Z | 5.1 s | 0 | 9aa9d4d | 1b8cdf37390b | [lint.log](lint.log) |
| check-deps | `node scripts/check-deps.mjs` | 2026-12-20T06:05:06.973Z | 2026-12-20T06:05:07.748Z | 0.8 s | 0 | 9aa9d4d | 1b8cdf37390b | [check-deps.log](check-deps.log) |
| unit-commit-tier | `npx vitest run` | 2026-12-20T06:05:08.358Z | 2026-12-20T06:05:24.885Z | 16.5 s | 0 | 9aa9d4d | 1b8cdf37390b | [unit-commit-tier.log](unit-commit-tier.log) |
| slow-tests | `node scripts/slow-tests.mjs` | 2026-12-20T06:05:25.559Z | 2026-12-20T06:05:42.400Z | 16.8 s | 0 | 9aa9d4d | 1b8cdf37390b | [slow-tests.log](slow-tests.log) |
| unit-gate-tier | `VM_TEST_TIER=gate npx vitest run` | 2026-12-20T06:05:42.963Z | 2026-12-20T06:06:11.289Z | 28.3 s | 0 | 9aa9d4d | 1b8cdf37390b | [unit-gate-tier.log](unit-gate-tier.log) |
| coverage | `npx vitest run --coverage` | 2026-12-20T06:06:11.890Z | 2026-12-20T06:06:28.718Z | 16.8 s | 0 | 9aa9d4d | 1b8cdf37390b | [coverage.log](coverage.log) |
| mutation | `npx stryker run` | 2026-12-20T06:06:29.279Z | 2026-12-20T06:27:32.216Z | 1262.9 s | 0 | 9aa9d4d | 1b8cdf37390b | [mutation.log](mutation.log) |
| mutation-summary | `node scripts/mutation-summary.mjs reports/mutation/mutation.json --out evidence/phase-01/mutation-summary.md` | 2026-12-20T06:27:34.349Z | 2026-12-20T06:27:34.563Z | 0.2 s | 0 | 9aa9d4d | 1b8cdf37390b | [mutation-summary.log](mutation-summary.log) |
| mutants-documented | `node scripts/check-mutants-doc.mjs reports/mutation/mutation.json docs/evidence/phase-01-equivalent-mutants.md` | 2026-12-20T06:27:35.128Z | 2026-12-20T06:27:35.323Z | 0.2 s | 0 | 9aa9d4d | 1b8cdf37390b | [mutants-documented.log](mutants-documented.log) |
| assertions | `node scripts/count-assertions.mjs --baseline docs/evidence/phase-01-assertions-baseline.json` | 2026-12-20T06:27:35.967Z | 2026-12-20T06:27:36.717Z | 0.8 s | 0 | 9aa9d4d | 1b8cdf37390b | [assertions.log](assertions.log) |
| e2e-determinism | `npx playwright test` | 2026-12-20T06:27:37.342Z | 2026-12-20T06:27:55.079Z | 17.7 s | 0 | 9aa9d4d | 1b8cdf37390b | [e2e-determinism.log](e2e-determinism.log) |
| build-cli | `npm run build:cli` | 2026-12-20T06:27:55.697Z | 2026-12-20T06:27:58.114Z | 2.4 s | 0 | 9aa9d4d | 1b8cdf37390b | [build-cli.log](build-cli.log) |
| cli-run-a | `node packages/sim-headless/build/bin.js run --seed 1 --days 3650` | 2026-12-20T06:27:58.744Z | 2026-12-20T06:27:58.994Z | 0.3 s | 0 | 9aa9d4d | 1b8cdf37390b | [cli-run-a.log](cli-run-a.log) |
| cli-run-b | `node packages/sim-headless/build/bin.js run --seed 1 --days 3650` | 2026-12-20T06:27:59.631Z | 2026-12-20T06:27:59.909Z | 0.3 s | 0 | 9aa9d4d | 1b8cdf37390b | [cli-run-b.log](cli-run-b.log) |
| cli-bench | `node packages/sim-headless/build/bin.js bench --days 360 --repeat 5` | 2026-12-20T06:28:00.607Z | 2026-12-20T06:28:00.840Z | 0.2 s | 0 | 9aa9d4d | 1b8cdf37390b | [cli-bench.log](cli-bench.log) |

環境：Node v26.13.1、win32-x64。

## 單元／整合測試

- commit 層（預設，也是 Stryker 使用的層）：584/584 passed
- gate 層（`VM_TEST_TIER=gate`，P1 驗收條件以此層判定）：584/584 passed
- sim-core 覆蓋率：lines 99.75%、branches 99.49%、functions 100%、statements 99.66%（門檻 lines ≥ 90%、branches ≥ 85%）

## Mutation testing（Stryker）

- 變異總數：**2947**；Killed: 2812 · Survived: 83 · NoCoverage: 3 · Timeout: 44 · RuntimeError: 5

| Area | Mutants | Killed | Survived | NoCoverage | Timeout | Errors | Score | Threshold | Result |
|---|---|---|---|---|---|---|---|---|---|
| sim-core (all) | 2947 | 2812 | 83 | 3 | 44 | 5 | 97.08% | ≥ 75% | PASS |
| math/ | 897 | 827 | 42 | 0 | 28 | 0 | 95.32% | ≥ 85% | PASS |
| kernel/ledger* | 859 | 838 | 14 | 0 | 5 | 2 | 98.37% | ≥ 85% | PASS |
| kernel/ (all files except ledger*) | 997 | 958 | 24 | 1 | 11 | 3 | 97.48% | ≥ 85% | PASS |
| kernel/ world.ts | 151 | 151 | 0 | 0 | 0 | 0 | 100.00% | ≥ 85% | PASS |
| save/ | 194 | 189 | 3 | 2 | 0 | 0 | 97.42% | ≥ 85% | PASS |

- 完整分檔表與存檔、帳本存活變異清單：[mutation-summary.md](mutation-summary.md)；原始報告：[mutation-report.json](mutation-report.json)
- 存檔、帳本的每一個存活變異的判定理由：[equivalent-mutants.md](equivalent-mutants.md)

## 跨瀏覽器決定性（Playwright）

| 瀏覽器 | 結果 | 嘗試次數 |
|---|---|---|
| chromium | passed | 1 |
| firefox | passed | 1 |
| webkit | passed | 1 |

> **WebKit 的限制**：以上表格是實作端這台機器的結果。審查端 2026-12-18 在同一台機器重跑時，WebKit 無法啟動（錯誤碼 0xC0E90002，最小探針 chromium／firefox 成功、webkit 連續 4 次失敗），因此 **WebKit 通過為「採信但未被審查端獨立重現」**，這台機器上 WebKit 啟動不穩定（環境問題，從未出現比對不一致）。詳見 `phase-01-notes.md` 偏差 #2。


比對內容（與 Node 參考值逐位元相等）：PCG32 10,000 個 u32、10,000 個 nextFloat；dmath 7 個函數各約 1,428 個樣本的 float64 位元；toy 系統 60 天後的 kernel stateHash；未壓縮 payload 雜湊；瀏覽器自身 CompressionStream 壓縮存檔「解壓後」的 payload 雜湊；存檔 → 讀檔 → 繼續 30 天後的 stateHash（未壓縮與 gzip 兩條路徑）。**不比對壓縮後的位元組**（TEST_PLAN §6.1b）。

## 依賴方向

- `check-deps`：ok（0 違規）。規則：core 零依賴、不得 import `node:`／DOM；web → protocol → core、web → core、headless → core；workspace 的 test/ 也受檢；只有根目錄 test/integration 可跨 workspace。

## Headless CLI（ROADMAP P1：`vm run --seed 1 --days 3650` 兩次雜湊相同、耗時 < 2 秒）

- 第一次：stateHash `18ee6602`，31.844 ms；第二次：stateHash `18ee6602`，43.284 ms；相同：**是**；皆 < 2000 ms：**是**
- `vm bench` 在 P1 是空殼（尚無遊戲系統），其數字**不代表效能驗收**（TEST_PLAN §8）。

## 斷言數量守護

- 目前 999 個斷言（36 個測試檔）；對照基準 [docs/evidence/phase-01-assertions-baseline.json](../../docs/evidence/phase-01-assertions-baseline.json)：**ok: >= baseline 999**。減少時必須在 DEFECTS.md 或 CHANGELOG-acceptance 說明理由（TEST_PLAN §3）。

## 閘門文件（TEST_PLAN §9）

| 文件 | 內容 |
|---|---|
| [DEFECTS.md](DEFECTS.md) | 缺陷登記 D-01-xx：重現、根因、修正、回歸測試（G5） |
| [review-log.md](review-log.md) | 審查意見與「採納／不採納＋理由」（G3） |
| [adversarial.md](adversarial.md) | 對抗測試清單，每項附測試名稱與結果（G4） |
| [equivalent-mutants.md](equivalent-mutants.md) | 存活變異判定（E 等價／U 不可達／S 低於驗收精度／H 難以隨機命中），由 `check-mutants-doc.mjs` 對照最終報告 |
| [golden-hashes.json](golden-hashes.json) | 空世界與 toy 世界的狀態雜湊黃金值（P2 起黃金重播的基準） |
| [dmath-golden.json](dmath-golden.json) | dmath 1,168 筆位元級黃金向量（Node 與三種瀏覽器皆逐位元比對） |
| [assertions-baseline.json](assertions-baseline.json) | 斷言數量基準（P2 閘門起與之比較） |

## 授權紀錄（使用者原話）

所有 commit、push 與安裝都依使用者在實作 session 中的明確核准；審查 session 不代為核准。

| 時間（UTC+8） | 動作 | 使用者原話 |
|---|---|---|
| 2026-11-28 | 核准 Phase 0 規劃（含「核准後先 commit 文件」一項） | 「核准，開始 P1」 |
| 2026-11-28 22:02 | commit `b09838b` docs: Phase 0 planning | 同上（Phase 0 核准清單第 4 項） |
| 2026-11-29 | `npm install -D` 已核准的 dev 依賴清單（typescript、vite、vitest、@vitest/coverage-v8、fast-check、@stryker-mutator/*、@playwright/test、eslint、typescript-eslint） | 「核准，開始 P1」（依賴清單為核准項目之一） |
| 2026-11-29 | `npm install -D @types/node`、`npx playwright install firefox webkit` | 「兩項都同意」 |
| 2026-11-29 | 驗收條件變更 A-001～A-003 | 「核准三項」 |
| 2026-11-29 | 驗收條件變更 A-004 | 「核准 A-004」 |
| 2026-12-02 21:42 | commit `df686e0` feat(sim-core): P1 deterministic foundations (in progress) | 「好，commit」 |
| 2026-12-02 21:42 | `npm install`（只建立 workspace 連結，lockfile 僅新增 @vm/sim-headless、@vm/web 兩筆 workspace 紀錄，無外部套件） | 「同意」 |
| 2026-12-03 | 暫停 commit：不 commit、不 push、不 merge | 「對，不 commit」 |
| 2026-12-11 | 恢復：確認沒問題後 commit 並 push | 「確認沒問題就commit、push」 |
| 2026-12-13 | 同上（P1 閘門完成後 commit、push） | 「繼續，完成後 commit、push」 |

## 執行過程中的偏差與處理（完整保留，不隱藏）

1. **Stryker 第一次執行在 91% 崩潰**：預設建立 31 個 test runner，加上同時執行 Playwright，耗盡 Windows 資源（子行程 exit 0xC000026B）。處理：`stryker.conf.mjs` 設 `concurrency: 8`，mutation 執行期間不並行其他重負載工作。
2. **WebKit 啟動失敗（exit 0xC0E90002）**：與上一項同時發生；單獨的 WebKit 啟動探針在資源釋放後成功，決定性測試連續 3 次通過。失敗發生在瀏覽器啟動階段，從未產生比對結果，**沒有任何一次「結果不一致」**。
   - **獨立重現狀態（2026-12-18，審查 session）**：審查端在乾淨複製（HEAD 9aa9d4d）重跑 Playwright：Chromium、Firefox 通過且與 Node 逐位元一致；**WebKit 啟動即失敗**（同一錯誤碼 0xC0E90002），最小探針（只啟動並開空白頁）連續 4 次 chromium OK、firefox OK、webkit FAIL。因此 **WebKit 的通過結果為「實作端 3/3 通過，審查端未能獨立重現（採信但未重現）」**；這台機器上 WebKit 的啟動穩定度不可靠（原因未查明，屬環境，不是程式碼；沒有觀察到任何比對不一致）。使用者需知悉此點；P1 的跨引擎證據中，WebKit 部分在能穩定啟動 WebKit 的環境（例如 CI）重跑前，視為「未獨立驗證」。
3. **Vite dev-server 鎖殘留**：崩潰的伺服器留下 `node_modules/.vite/lock/*.json`，其 PID 已被 Windows 重新分配給系統行程 smss.exe。未結束該系統行程、也未修改 `node_modules`；改在 `playwright.config.ts` 的伺服器命令加上 Vite 官方 `--bypass-lock`，`--strictPort` 仍保證連接埠衝突會失敗。
4. **Stryker 初次 dry run 逾時**：卡方均勻性測試（5 × 10⁶ 樣本）在覆蓋率插樁下超過 60 秒。處理：依 TEST_PLAN §2 分層，gate 層維持驗收規格（10⁶ 樣本），commit 層改為標明「非驗收」的 10⁵ 樣本煙霧測試。
5. **第一輪 mutation 分數未達標**（sim-core 78.74%；math 82.56%、ledger 71.76%、save 76.17%，皆 < 85%）：未調整門檻，改為補強測試（F-table 契約、每項快照檢查的專屬訊息、不變量白箱測試、LedgerPort 白名單、存檔邊界與錯誤對應、math 的錯誤訊息／邊界／獨立向量／黃金序列、錯誤代碼契約），並刪除 `reducePio2` 中一行從未被使用的計算（第二輪尾項會被第三輪覆蓋）。
6. **證據工具自身的修正**：工作區指紋最初把 `evidence/` 也算進去，導致每一步指紋不同；已排除 `evidence/`。

## 已核准的驗收條件變更

見 [docs/CHANGELOG-acceptance.md](../../docs/CHANGELOG-acceptance.md)：A-001（dmath 以 BigInt 參考實作即時比對，commit 1,000／gate 10,000 樣本）、A-002（子串流相關性改為 10⁷ 樣本、門檻不變）、A-003（pow 誤差界與 DomainError）、A-004（sin/cos 驗證範圍擴大至 2¹⁹·π/2，越界拋錯）。四項皆為使用者核准，且皆非放寬。

## 已知限制

- `vm bench` 在 P1 為空殼（空世界），效能門檻自 P20 起判定。
- xxh32 checksum 只偵測意外損壞，擋不住刻意竄改；對刻意構造的檔案保證「不崩潰、不耗盡記憶體」。
- 存檔層 `migration-required` 路徑在只有第 1 版 schema 時無法觸發，已登記為 P18 義務。
- 數值上「低於 1 ULP」的變異（例如 Taylor 高次項符號、補償算術中的修正項）無法以 2 ULP 精度測試殺死，列於 equivalent-mutants.md。

