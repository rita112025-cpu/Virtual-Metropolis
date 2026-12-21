# TASKS.md — Virtual Metropolis

> 狀態：Phase 0 草案 v0.1（2026-11-28）｜待審查
> 任務 ID 格式：`T<階段>.<序號>`。P1–P3 拆到可直接開工的粒度；P4 之後先列主要工作包，進入該階段前再細拆（滾動式規劃）。
> 狀態：☐ 未開始 ▶ 進行中 ✔ 完成 ⏸ 阻塞

---

## P0 研究與規劃
| ID | 任務 | 產出 | 狀態 |
|---|---|---|---|
| T0.1 | 架構與演算法研究 | ARCHITECTURE §2 | ✔ |
| T0.2 | 系統需求規格 | GAME_DESIGN §2 | ✔ |
| T0.3 | 各系統數學模型 | GAME_DESIGN §3–§19 | ✔ |
| T0.4 | 跨系統依賴與循環分析 | GAME_DESIGN §17 | ✔ |
| T0.5 | Roadmap 與驗收條件 | ROADMAP.md | ✔ |
| T0.6 | 測試計畫 | TEST_PLAN.md | ✔ |
| T0.7 | 送審、回覆審查意見、修訂 | 審查紀錄（3 輪，審查端 2026-11-28 判定可送使用者核准） | ✔ |
| T0.9 | 使用者核准 Phase 0 | 核准紀錄 | ⏸ 等使用者 |
| T0.8 | 使用者核准依賴清單（ARCHITECTURE §10） | 核准紀錄 | ⏸ 等使用者 |

## P1 工程骨架與決定性基礎
| ID | 任務 | 依賴 | 估計 |
|---|---|---|---|
| T1.1 | 根 `package.json`（npm workspaces）、`tsconfig.base.json`（strict 全開）、`.editorconfig`、`.gitignore` | T0.8 | S |
| T1.2 | 建立 `packages/sim-core`、`sim-headless`、`sim-protocol`、`apps/web` 空殼與 project references | T1.1 | S |
| T1.3 | ESLint 設定 + 自訂規則：sim-core 禁用 `Math.random`/`Date`/`performance`/DOM/非白名單 `Math.*`；附「應被攔截」的樣本檔測試 | T1.2 | M |
| T1.4 | 依賴方向檢查腳本（`scripts/check-deps.mjs`，不引入第三方） | T1.2 | S |
| T1.5 | `math/rng.ts`：PCG32（雙 uint32 狀態）、splitmix64、`fnv1a64`、子串流衍生、`nextU32/nextFloat/int(a,b)/normal()/poisson()/pick/shuffle` | T1.2 | M |
| T1.6 | RNG 測試：參考向量、卡方、子串流相關性、`int(a,b)` 無偏（拒絕抽樣） | T1.5 | M |
| T1.7 | `math/dmath.ts`：`exp/log/pow/sin/cos/atan2/tanh/sigmoid` 決定性實作 + 誤差測試 | T1.2 | L |
| T1.8 | `math/money.ts`：`Cents` branded type、`assertSafeInt`、整數除法與捨入規則（銀行家捨入） | T1.2 | S |
| T1.9 | `kernel/ledger.ts`：帳戶、轉帳、守恆檢查、原因碼統計 | T1.8 | M |
| T1.10 | `kernel/calendar.ts`、`kernel/schedule.ts`：tick → 日期、多速率排程、固定順序 | T1.2 | M |
| T1.11 | `kernel/commands.ts`、`kernel/events.ts`：排序、驗證、拒絕事件 | T1.10 | M |
| T1.12 | `kernel/system.ts`：`System` 介面、`ReadDecl`、published view 凍結（dev 模式） | T1.10 | M |
| T1.13 | `kernel/hash.ts`：標準化序列化 + 32-bit 雜湊；檢核點紀錄 | T1.12 | M |
| T1.14 | `save/`：存檔外殼、gzip 抽象（Node zlib / 瀏覽器 CompressionStream）、round-trip 測試 | T1.13 | M |
| T1.15 | `sim-headless`：`vm run --seed --days --out`、`vm hash`、`vm bench`（空殼） | T1.13 | M |
| T1.16 | Vitest、fast-check、Stryker、Playwright 設定；`npm run` 腳本：`typecheck/lint/test/test:prop/mutation/e2e/bench` | T1.2 | M |
| T1.17 | Playwright 跨引擎決定性測試頁（RNG + dmath 雜湊） | T1.7, T1.16 | M |
| T1.18 | 證據收集腳本 `scripts/collect-evidence.mjs` | T1.16 | S |
| T1.19 | P1 閘門：審查、對抗測試、證據 | 全部 | — |

## P2 程序化地形、河流、森林
| ID | 任務 | 依賴 |
|---|---|---|
| T2.0 | P1 放行附帶待辦：在能穩定啟動 WebKit 的環境（例如 CI）獨立重跑跨引擎決定性測試（P1 時僅實作端通過） | — |
| T2.1 | `math/noise.ts`：2D 梯度雜訊（使用 seeded 排列表）、fBm、domain warp | T1.5, T1.7 |
| T2.2 | `data/grid.ts`：分層格網、索引工具、鄰居迭代（4/8 鄰） | T1.2 |
| T2.3 | `data/heap.ts`：二元堆積（決定性 tie-break） | T1.2 |
| T2.4 | 高度圖生成 + 海平面 + 島嶼模式 | T2.1, T2.2 |
| T2.5 | Priority-Flood 填窪 | T2.3, T2.4 |
| T2.6 | D8 流向、流量累積、河道判定、強制主河、河道下切 | T2.5 |
| T2.7 | 濕度、森林、土壤、礦產、地下水層 | T2.6 |
| T2.8 | `terrain` System（init/serialize/invariants） | T2.7, T1.12 |
| T2.9 | 1,000 seed 統計測試、property 測試、跨引擎雜湊 | T2.8 |
| T2.10 | 除錯用 headless PNG/PPM 輸出（`vm terrain --seed --ppm`，手寫 PPM 不用依賴） | T2.8 |
| T2.11 | P2 閘門 | 全部 |

## P3 格網、分區、建造/拆除
| ID | 任務 | 依賴 |
|---|---|---|
| T3.1 | `content/buildings.ts`：≥ 30 種建築定義（資料驅動、含 schema 驗證） | T1.12 |
| T3.2 | `grid` System：占用表、分區層、建築實例 SoA | T2.8 |
| T3.3 | 指令：`Zone`、`Dezone`、`Build`、`Demolish`、`Terraform`，與所有拒絕原因碼 | T3.2, T1.11 |
| T3.4 | 施工佇列、工期、完工事件；拆除退費 + 垃圾 | T3.3, T1.9 |
| T3.5 | 坡度計算、可建造遮罩 | T3.2 |
| T3.6 | Property 測試：隨機指令序列一致性；round-trip | T3.4 |
| T3.7 | P3 閘門 | 全部 |

## P4–P21 主要工作包（進入階段前細拆）
| 階段 | 工作包 |
|---|---|
| P4 | Vite 設定、Worker SimHost、`sim-protocol` 訊息與驗證、程序化圖塊產生器、Canvas 渲染器（地形/水/森林/建築/道路）、相機、工具列、觸控手勢、響應式版面、Service Worker、E2E |
| P5 | `roads` System、道路繪製指令、CSR 圖、A*、ALT 地標、多源 Dijkstra、道路渲染、交叉路口自動接合 |
| P6 | 市民/家庭 SoA、初始移民、出生/死亡/老化、教育流程、配對/分家、生命週期統計 |
| P7 | 企業模型、勞動配對、薪資指數、商品市場、外部世界、景氣 AR(1)、衰退事件 |
| P8 | 稅制、預算 UI、部門支出、債券、信用評等、月報年報、破產/託管狀態機 |
| P9 | 電廠/電網、Union-Find、輪流停電、抽水/水網、污水與河川污染、垃圾收集與處理設施 |
| P10 | 覆蓋計算、消防 CA 與派車、犯罪、醫療與疾病、學校與品質 |
| P11 | 地價模型、污染/噪音場、租金房價、遷入/遷出、RCIO 需求、建築成長/升級/廢棄 |
| P12 | TAZ、旅次產生、重力模型、Logit 運具選擇、Dijkstra 最短路徑樹（攤提重算）、跨日 MSA 指派、BPR、癱瘓判定、車流抽樣視覺化 |
| P13 | 運輸網多層圖、公車/鐵路/捷運、路線編輯器、擁擠模型、票價與營運成本 |
| P14 | 溫度/降水/風/日照模型、季節轉移矩陣、各系統天氣乘數、日夜渲染 |
| P15 | 災害排程器、6 種災害機制、緊急事件、災害設定、災後重建 |
| P16 | 滿意度因子、事件修正值、14 項政策、顧問系統 |
| P17 | 科技 DAG（≥ 40）、研究點數、解鎖效果、成就（≥ 50）、成就 UI |
| P18 | schema 版本、遷移鏈、歷史樣本凍結、重播工具、分歧定位、IndexedDB、匯入/匯出檔案、自動存檔；**義務**：save 層 fuzz 必須是嚴格性質（還原後位元相同，或回傳結構化 LoadError），由外殼 checksum 保證（TEST_PLAN §6.1b）；**義務**：出現第 2 版 save schema 時，補上 save 層 migration-required 路徑的測試（P1 時只有第 1 版，此路徑暫無可觸發的合法輸入） |
| P19 | 時間序列儲存、SVG 圖表元件、熱力圖 LUT、儀表板、警示、CSV 匯出 |
| P20 | Profiling、熱點最佳化、增量重算、記憶體壓縮、基準回歸 CI |
| P21 | 100 年無人值守、極端情境套件、跨瀏覽器 E2E、PWA 驗收、玩家手冊、發佈說明 |

---

## 待決事項（需使用者拍板）
| # | 問題 | 建議 |
|---|---|---|
| D1 | 核准 ARCHITECTURE §10 的 dev 依賴清單 | 全數核准，執行期依賴維持零 |
| D2 | 套件管理器：npm workspaces（本機無 pnpm） | npm |
| D3 | 預設地圖尺寸 256×256（20 m/格） | 同意 |
| D4 | 日曆採 360 日 | 同意（簡化月結與測試） |
| D5 | ~~審查 session 尚未建立~~ | 已解決（2026-11-28 審查 session 就緒） |
| D6 | 何時建立第一個 commit（目前未 commit、未 push） | Phase 0 文件核准後 commit；push 等授權 |
