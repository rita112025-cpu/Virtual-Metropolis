# P1 閘門證據（Phase 01）

> 本檔由 `node scripts/gate-readme.mjs` 依 `manifest.json` 與各報告自動產生，數字皆取自原始檔案。
> 重跑方式：`node scripts/gate-p1.mjs && node scripts/gate-readme.mjs`（Windows / Node 版本見下表）。

## 判定

- 所有步驟 exit code 皆為 0：**是**（14/14）
- 所有步驟在同一個 HEAD：**是**（df686e03df251d6feea1918aed45d36cf3912f3f）
- 所有步驟在同一個工作區狀態：**是**（worktree sha256 fd54d62706c9527b…）
- 工作區指紋 = sha256(`git diff HEAD --binary` ＋ 所有未追蹤且未被忽略的檔案路徑與內容)，排除 `evidence/` 本身；重跑時可比對是否為同一份未提交狀態。

## 步驟紀錄

| 步驟 | 命令 | 開始 (UTC) | 結束 (UTC) | 耗時 | exit | HEAD | worktree | log |
|---|---|---|---|---|---|---|---|---|
| typecheck | `npm run typecheck` | 2026-12-13T06:03:15.319Z | 2026-12-13T06:03:19.066Z | 3.7 s | 0 | df686e0 | fd54d62706c9 | [typecheck.log](typecheck.log) |
| lint | `npx eslint .` | 2026-12-13T06:03:19.663Z | 2026-12-13T06:03:24.418Z | 4.8 s | 0 | df686e0 | fd54d62706c9 | [lint.log](lint.log) |
| check-deps | `node scripts/check-deps.mjs` | 2026-12-13T06:03:25.026Z | 2026-12-13T06:03:25.826Z | 0.8 s | 0 | df686e0 | fd54d62706c9 | [check-deps.log](check-deps.log) |
| unit-commit-tier | `npx vitest run` | 2026-12-13T06:03:26.404Z | 2026-12-13T06:03:40.905Z | 14.5 s | 0 | df686e0 | fd54d62706c9 | [unit-commit-tier.log](unit-commit-tier.log) |
| unit-gate-tier | `VM_TEST_TIER=gate npx vitest run` | 2026-12-13T06:03:41.451Z | 2026-12-13T06:04:09.544Z | 28.1 s | 0 | df686e0 | fd54d62706c9 | [unit-gate-tier.log](unit-gate-tier.log) |
| coverage | `npx vitest run --coverage` | 2026-12-13T06:04:10.231Z | 2026-12-13T06:04:26.584Z | 16.4 s | 0 | df686e0 | fd54d62706c9 | [coverage.log](coverage.log) |
| mutation | `npx stryker run` | 2026-12-13T06:04:27.169Z | 2026-12-13T06:28:21.551Z | 1434.4 s | 0 | df686e0 | fd54d62706c9 | [mutation.log](mutation.log) |
| mutation-summary | `node scripts/mutation-summary.mjs reports/mutation/mutation.json --out evidence/phase-01/mutation-summary.md` | 2026-12-13T06:28:22.175Z | 2026-12-13T06:28:22.369Z | 0.2 s | 0 | df686e0 | fd54d62706c9 | [mutation-summary.log](mutation-summary.log) |
| mutants-documented | `node scripts/check-mutants-doc.mjs reports/mutation/mutation.json docs/evidence/phase-01-equivalent-mutants.md` | 2026-12-13T06:28:22.924Z | 2026-12-13T06:28:23.092Z | 0.2 s | 0 | df686e0 | fd54d62706c9 | [mutants-documented.log](mutants-documented.log) |
| e2e-determinism | `npx playwright test` | 2026-12-13T06:28:23.699Z | 2026-12-13T06:29:04.119Z | 40.4 s | 0 | df686e0 | fd54d62706c9 | [e2e-determinism.log](e2e-determinism.log) |
| build-cli | `npm run build:cli` | 2026-12-13T06:29:04.695Z | 2026-12-13T06:29:08.443Z | 3.7 s | 0 | df686e0 | fd54d62706c9 | [build-cli.log](build-cli.log) |
| cli-run-a | `node packages/sim-headless/build/bin.js run --seed 1 --days 3650` | 2026-12-13T06:29:09.008Z | 2026-12-13T06:29:09.232Z | 0.2 s | 0 | df686e0 | fd54d62706c9 | [cli-run-a.log](cli-run-a.log) |
| cli-run-b | `node packages/sim-headless/build/bin.js run --seed 1 --days 3650` | 2026-12-13T06:29:09.817Z | 2026-12-13T06:29:10.044Z | 0.2 s | 0 | df686e0 | fd54d62706c9 | [cli-run-b.log](cli-run-b.log) |
| cli-bench | `node packages/sim-headless/build/bin.js bench --days 360 --repeat 5` | 2026-12-13T06:29:10.654Z | 2026-12-13T06:29:10.890Z | 0.2 s | 0 | df686e0 | fd54d62706c9 | [cli-bench.log](cli-bench.log) |

環境：Node v26.13.1、win32-x64。

## 單元／整合測試

- commit 層（預設，也是 Stryker 使用的層）：453/453 passed
- gate 層（`VM_TEST_TIER=gate`，P1 驗收條件以此層判定）：453/453 passed
- sim-core 覆蓋率：lines 98.71%、branches 97.85%、functions 98.24%、statements 98.32%（門檻 lines ≥ 90%、branches ≥ 85%）

## Mutation testing（Stryker）

- 變異總數：**2952**；Killed: 2639 · Survived: 231 · NoCoverage: 34 · Timeout: 42 · RuntimeError: 6

| Area | Mutants | Killed | Survived | NoCoverage | Timeout | Errors | Score | Threshold | Result |
|---|---|---|---|---|---|---|---|---|---|
| sim-core (all) | 2952 | 2639 | 231 | 34 | 42 | 6 | 91.00% | ≥ 75% | PASS |
| math/ | 897 | 802 | 68 | 0 | 26 | 1 | 92.41% | ≥ 85% | PASS |
| kernel/ledger* | 859 | 839 | 14 | 0 | 4 | 2 | 98.37% | ≥ 85% | PASS |
| save/ | 194 | 189 | 3 | 2 | 0 | 0 | 97.42% | ≥ 85% | PASS |

- 完整分檔表與存檔、帳本存活變異清單：[mutation-summary.md](mutation-summary.md)；原始報告：[mutation-report.json](mutation-report.json)
- 存檔、帳本的每一個存活變異的判定理由：[equivalent-mutants.md](equivalent-mutants.md)

## 跨瀏覽器決定性（Playwright）

| 瀏覽器 | 結果 | 嘗試次數 |
|---|---|---|
| chromium | passed | 1 |
| firefox | passed | 1 |
| webkit | passed | 1 |

比對內容（與 Node 參考值逐位元相等）：PCG32 10,000 個 u32、10,000 個 nextFloat；dmath 7 個函數各約 1,428 個樣本的 float64 位元；toy 系統 60 天後的 kernel stateHash；未壓縮 payload 雜湊；瀏覽器自身 CompressionStream 壓縮存檔「解壓後」的 payload 雜湊；存檔 → 讀檔 → 繼續 30 天後的 stateHash（未壓縮與 gzip 兩條路徑）。**不比對壓縮後的位元組**（TEST_PLAN §6.1b）。

## 依賴方向

- `check-deps`：ok（0 違規）。規則：core 零依賴、不得 import `node:`／DOM；web → protocol → core、web → core、headless → core；workspace 的 test/ 也受檢；只有根目錄 test/integration 可跨 workspace。

## Headless CLI（ROADMAP P1：`vm run --seed 1 --days 3650` 兩次雜湊相同、耗時 < 2 秒）

- 第一次：stateHash `18ee6602`，32.463 ms；第二次：stateHash `18ee6602`，32.54 ms；相同：**是**；皆 < 2000 ms：**是**
- `vm bench` 在 P1 是空殼（尚無遊戲系統），其數字**不代表效能驗收**（TEST_PLAN §8）。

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

