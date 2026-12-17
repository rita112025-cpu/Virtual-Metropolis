# 這份證據與 commit 的關係（閘門之後手寫）

> 本檔是閘門跑完**之後**由人（實作 session）手寫的說明，不是自動產生，也不在工作區指紋範圍內（指紋排除 `evidence/`）。

- 閘門（14 步）在 **HEAD = `df686e03df251d6feea1918aed45d36cf3912f3f`** 加上一份**未提交**的工作區上執行，工作區指紋為 `fd54d62706c9527b23d272fb1c5f3cf7b94e2244735b75cb715f63953625e311`。
- 閘門結束後、commit 前，重新計算同一個指紋，結果與上面相同：要提交的內容就是被驗過的內容（`evidence/` 除外）。
- 本批 commit 的 parent 是 `df686e0`，內容 = 上述工作區 ＋ `evidence/`。因此 commit 之後 HEAD 會變，`manifest.json` 裡的 `head` 與 `worktree` 欄位仍描述「commit 之前」的狀態，這是預期的。
- 查看這個 commit 改了什麼：`git diff df686e0 HEAD -- . ':(exclude)evidence'`。
- 獨立重跑：在乾淨的 checkout 上執行 `npm ci`（需使用者另行核准安裝）後 `node scripts/gate-p1.mjs && node scripts/gate-readme.mjs`；新的 manifest 會記錄新的 HEAD 與「乾淨」的工作區指紋，數字（測試數、mutation 分數、三瀏覽器結果）應與本份證據一致，耗時會不同。

## 狀態

- 這個 commit **只代表 P1 的實作與閘門證據已就緒**。依 ROADMAP §1，閘門還要經過 G3 獨立審查、G4 對抗測試、G6 複驗與 G8 使用者放行，**P1 尚未放行、不得宣稱完成**。
- push 與 commit 的授權依據見 README「授權紀錄」：使用者 2026-12-11「確認沒問題就commit、push」與 2026-12-13「繼續，完成後 commit、push」。
