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
| 2026-12-20 | commit `6749a60`（round 10 後續批次）並 push | 「commit 並 push」 |
| 2026-12-20 | **G8：放行 P1**（放行時已告知：WebKit 通過未由審查端獨立重現） | 「放行 P1」 |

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
