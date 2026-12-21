# P1 審查紀錄（G3）

每一個審查意見都有「採納／不採納 ＋ 理由」與落地位置（TEST_PLAN §9）。審查端（獨立 session）只讀不改；實作端逐點回覆。
「落地」欄寫的是修正所在的檔案與回歸測試；缺陷詳情見 [DEFECTS.md](../../DEFECTS.md)（D-01-xx）。完整往返訊息在兩個 session 的紀錄中；Phase 0 部分另見 `docs/review/round-01.md`。

| 輪次 | 項 | 意見 | 結論 | 落地 |
|---|---|---|---|---|
| Phase 0 R1 | 1–5 | 交通預算自相矛盾、資金流向表缺口、排程 lagged 標註與順序矛盾、驗收條件不可量測、迴路 L10–L12 漏列 | 全部採納（180→400 ms 的修正附推導） | ARCHITECTURE §4.3／§6／§11、GAME_DESIGN §7.1／§8、ROADMAP P7／P12／P15、TEST_PLAN §7 |
| Phase 0 R2 | 1–5 | 辦公／農林無營收、樹分組與預算、DSR 除以零、災害寫入路徑、cadence 以欄位為單位 | 全部採納 | GAME_DESIGN §6.2／§7.4／§8.4、ARCHITECTURE §4.4／§4.5 |
| Phase 0 R3 | 1–4 | CasualtyRequest 時機與建築移除連鎖、名額分割、託管解除排除撥款、Logit 依成本時段 | 全部採納 | ARCHITECTURE §4.5、GAME_DESIGN §5.5／§7.4／§8.4 |
| P1 R4 計畫 | 1 | ★阻擋 TypedArray 不能 `Object.freeze`；ReadDecl 只留 {system, field} | 採納 | ARCHITECTURE §4.4 規則 2；`kernel.dependencyTable()`；world.ts |
| P1 R4 計畫 | 2 | pow 誤差界達不到 1e-14 | 採納（A-003：(3\|z\|+4)·2⁻⁵³；`powInt`；`DomainError`） | dmath.ts；math-contracts.test.ts |
| P1 R4 計畫 | 3 | bigref 與 dmath 同源風險；樣本分層；改字需使用者核准 | 採納（A-001，使用者核准） | test/support/bigref.ts、bigref.test.ts（公開常數＋恆等式自驗）；CHANGELOG-acceptance |
| P1 R4 計畫 | 4 | seed／u64／−0 不可經 JSON | 採納 | canonical.ts、hash.ts、GAME_DESIGN §19 |
| P1 R4 計畫 | 5 | lint 白名單繞過路徑 | 採納 | eslint.config.mjs；test/integration/lint-rules.test.ts（18 個應攔截樣本） |
| P1 R4 計畫 | spike | 含空白路徑下 vitest／stryker／playwright 可用 | 完成 | （實測，無檔案） |
| P1 R4 葉節點 | 1 | view 生命週期（擴容後舊 view） | 採納（epoch＋`StaleViewError`） | world.ts；world.test.ts、kernel.test.ts › stale view |
| P1 R4 葉節點 | 2 | dev 寫入防護涵蓋所有 published、明定開啟範圍 | 採納 | kernel.ts `guardHashes`；ARCHITECTURE §4.4；kernel.test.ts › 越權寫入 Map |
| P1 R4 葉節點 | 3 | sin/cos 超出範圍不要靜默降精度 | 採納（A-004：`TRIG_MAX_ARG`） | dmath.ts；dmath.test.ts 大參數樣本 |
| P1 R4 葉節點 | 4 | 10⁷ 相關性測試移到 gate 層 | 採納 | rng.test.ts（`bySize`）；TEST_PLAN §2 |
| P1 R4 葉節點 | 5 | pow2／scaleByPow2 範圍檢查與二次捨入 | 採納 | bits.ts、bits.test.ts |
| P1 R4 補充 | 1 | 週期性輸入走 `phase()` | 採納 | dmath.ts `phase`；ARCHITECTURE §5 |
| P1 R5 | 1 | ★阻擋 ledger snapshot 漏 flowTotals／writtenOff | 採納 | ledger.ts；D-01-04 |
| P1 R5 | 2 | AccountId 重用（ABA） | 採納 | D-01-05 |
| P1 R5 | 3 | 家庭餘額不足一律拋錯 | 採納（`transferUpTo`＋GAME_DESIGN §7.1 付款不足規則） | ledger.ts；ledger-port.test.ts |
| P1 R5 | 4 | `mulRate` 無法做十進位銀行家捨入 | 採納（審查舉的例子 12345×0.1 我實測不成立，改用實測反例 150×0.07；審查端已確認更正） | money.ts `mulRateBp`；D-01-08 |
| P1 R5 | 5 | journal 與 property 規模 | 採納；另發現並登記 D-01-03 | ledger.ts journal；ledger.test.ts |
| P1 R5 複驗 | 1–3 | restore 驗證不足／容量上限／世代用盡 | 採納 | D-01-06／D-01-07；TEST_PLAN §2 規則 |
| P1 R6 | 1–3 | 系統內 cadence 順序、tick 連續與 failed、禁止自讀 | 採納 | schedule.ts；ARCHITECTURE §4.3 |
| P1 R6 複驗 | 1–2 | ★期間切換移到 kernel；failed 後禁止從目前狀態存檔 | 採納 | kernel.ts；D-01-13；ARCHITECTURE §12 |
| P1 R7 | 1–4 | ★world metadata 不在 snapshot；restore 驗證；LedgerPort；寫入防護只算宣告讀取 | 採納 | kernel.ts／ledger-port.ts；D-01-12／D-01-14 |
| P1 R7 複驗 | 1 | F10 只能有一個發起者；F1／F17 歸屬回寫文件 | 採納 | ledger-reasons.ts；GAME_DESIGN §7.1 |
| P1 R8 | 1–3 | 解壓炸彈與 raw 驗證；schemaVersion 形狀；文件註記 | 採納 | save.ts；D-01-10／D-01-11；TEST_PLAN §6.1b |
| P1 R9 | 1–2 | check-deps 改完整 AST（審查建議的 `preProcessFile` 我實測有誤報，改用完整 parser）；tests 不豁免 | 採納（含改進） | scripts/check-deps.mjs；D-01-16 |
| P1 R9 | 註記 | `vm bench` 在 P1 是空殼 | 採納 | TEST_PLAN §8 |
| P1 R9 複驗 | 1 | ScriptKind 依副檔名、語法錯誤要報 | 採納 | check-deps.mjs；check-deps.test.ts |
| P1 閘門審閱 R10 | 0 | commit／push 授權（審查端後來查閱實作 session 的使用者訊息後**撤回**） | 已更正：使用者 12-11「確認沒問題就commit、push」、12-13「繼續，完成後 commit、push」 | 授權紀錄見 phase-01-notes.md |
| P1 閘門審閱 R10 | 1 | world.ts 契約測試與 kernel/ 納入 mutation 判定 | 採納 | world.test.ts、kernel-contracts.test.ts、canonical-contracts.test.ts；kernel/ 門檻與逐一判定（見 mutation-summary、equivalent-mutants）；D-01-23 |
| P1 閘門審閱 R10 | 2 | 缺 DEFECTS／review-log／adversarial／golden-hashes | 採納 | 本檔與 DEFECTS.md、phase-01-adversarial.md、test/golden/ |
| P1 閘門審閱 R10 | 3 | 可殺的變異被標成「等價」 | 採納（新增 H 類別；spy 測試） | rng-boundaries.test.ts；D-01-24 |
| P1 閘門審閱 R10 | 4 | 斷言數量守護 | 採納 | scripts/count-assertions.mjs＋fixture 測試＋基準 |
| P1 閘門複驗 R10 | 1 | ★dmath 位元黃金向量（精度測試不釘位元結果） | 採納 | test/golden/dmath-golden.json／.ts（1,168 筆；sin／cos 因修正項只影響約 2% 的輸入而加大到各 424 筆）；integration 與 e2e 比對；D-01-25 |
| P1 閘門複驗 R10 後續 | 1 | poisson 變異數容忍度放寬且未登記 | 採納 | rng.test.ts（min(5%, 5σ)）；D-01-27 |
| P1 閘門複驗 R10 後續 | 2 | 黃金更新模式未被閘門擋下 | 採納 | gate-p1.mjs、gate-env.test.ts、兩個黃金測試；D-01-28 |
| P1 閘門複驗 R10 後續 | 4 | 獨立重跑可用 clone＋junction，不需安裝 | 採納 | COMMIT-NOTE.md |

## 尚未完成（誠實列出）

- 審查端已在乾淨複製上獨立重跑 `9aa9d4d` 的閘門步驟，mutation 數字重現，WebKit 啟動失敗未能重現；round 10 之後的新增內容只做了唯讀複驗（未重跑 Stryker／Playwright）。
- G4 對抗測試清單見 [phase-01-adversarial.md](phase-01-adversarial.md)。
- G6：審查端複驗 `6749a60` 無未結意見（唯讀，未重跑 Stryker／Playwright）。G8：使用者 2026-12-20「放行 P1」，**P1 已放行**。
- 放行後仍未結：WebKit 跨引擎結果待在能穩定啟動 WebKit 的環境獨立重跑（TASKS.md T2.0）。
