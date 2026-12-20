# 這份證據與 commit 的關係（閘門之後手寫）

> 本檔是閘門跑完**之後**由人（實作 session）手寫的說明，不是自動產生，也不在工作區指紋範圍內（指紋排除 `evidence/`）。

- 閘門（16 步，全部 exit 0）在 **HEAD = `9aa9d4d542aa7cb9c7d62debb2fe434bc03c1244`** 加上一份**未提交**的工作區上執行，工作區指紋開頭為 `1b8cdf37390b6e16`（完整值見 `manifest.json`）。
- 內容是審查 round 10 與其複驗之後的補強：契約測試、dmath 位元黃金向量、slow-tests 與斷言數量守護、黃金更新模式防護、poisson 容忍度收緊、缺陷與審查紀錄、`world.ts` 一段死碼移除。
- 查看改了什麼：`git diff 9aa9d4d -- . ':(exclude)evidence'`（另含未追蹤的新檔）。
- 獨立重跑：乾淨 checkout 上 `npm ci`（需使用者另行核准安裝），或以 clone 加 junction 共用既有 `node_modules`（審查端做法，不需安裝）後 `node scripts/gate-p1.mjs && node scripts/gate-readme.mjs`。

## 結果摘要（數字取自本目錄的原始檔）

- Mutation：sim-core 97.08%、math 95.32%、ledger* 98.37%、其他 kernel 97.48%、save 97.42%。
- Coverage：lines 99.75%、branches 99.49%。
- 跨瀏覽器：Chromium／Firefox／WebKit 3/3 通過（實作端）。

## 尚未獨立驗證

- 上一版（`9aa9d4d`）的 mutation 數字審查端已獨立重現。round 10 批次審查端已做唯讀複驗（指紋、型別、lint、兩層測試、mutation 原始報告重算），**未重跑 Stryker／Playwright**；複驗之後的兩項修正審查端尚未看過。
- **WebKit**：審查端在同一台機器上啟動失敗（0xC0E90002），只能採信、未能重現；見 `phase-01-notes.md` 偏差 #2。

## 歷次嘗試（`history/`）

- `2026-12-20T05-19-05-838Z`：上一版已提交的證據。
- `2026-12-20T05-39-16-803Z`：本批第一次閘門，15/16；`e2e-determinism` 失敗（golden JSON 匯入缺 `with { type: 'json' }`）。
- `2026-12-20T06-04-56-222Z`：16/16，但在審查複驗的兩項修正之前。

## 狀態

- **P1 尚未放行、不得宣稱完成**：依 ROADMAP §1 仍需 G3／G4 審查、G6 複驗與 G8 使用者放行。
- 本批的 commit 與 push 依使用者在實作 session 的指示「commit 並 push」。下指令前指紋重算仍為 `1b8cdf37390b6e16`。
