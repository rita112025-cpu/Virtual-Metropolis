# ARCHITECTURE.md — Virtual Metropolis

> 狀態：Phase 0 草案 v0.1（2026-11-28）｜待審查
> 相關文件：[GAME_DESIGN.md](GAME_DESIGN.md)（數學模型）、[ROADMAP.md](ROADMAP.md)、[TASKS.md](TASKS.md)、[TEST_PLAN.md](TEST_PLAN.md)

---

## 1. 設計目標與硬性約束

| 編號 | 約束 | 來源 | 架構對策 |
|---|---|---|---|
| C1 | TypeScript strict mode | 需求 | `tsconfig.base.json`：`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride` |
| C2 | 模擬核心與 UI 完全分離 | 需求 | `@vm/sim-core` 禁止 import DOM / `window` / UI 套件；以 lint 規則 + `tsconfig` `lib: ["ES2023"]`（不含 DOM）強制 |
| C3 | 可重現 Seeded RNG | 需求 | 單一 master seed → 各系統獨立子串流；核心禁止 `Math.random`、`Date.now`、`performance.now` |
| C4 | 每個系統有明確介面與資料契約 | 需求 | 每系統一個 `System<S, R>` 介面 + 明列 `reads` / `writes` 欄位；契約以型別 + runtime schema 驗證 |
| C5 | Headless Simulation | 需求 | `@vm/sim-headless` CLI 於 Node 直接執行核心，無瀏覽器 |
| C6 | 原創程序化圖形 | 需求 | 所有圖塊於啟動時以 Canvas 程序生成，不引入外部美術素材 |
| C7 | 桌面 + 行動裝置 | 需求 | 響應式版面、Pointer Events（滑鼠／觸控統一）、雙指縮放 |
| C8 | 離線單機、無付費 API | 需求 | 靜態網站 + 手寫 Service Worker；存檔放 IndexedDB |
| C9 | 跨引擎決定性 | 衍生自 C3 + 重播 | 見 §5：自製 `dmath`，禁用非保證正確捨入的 `Math.*` 超越函數 |
| C10 | 100,000 市民可運行 | 效能基準 | SoA TypedArray 儲存、分層更新頻率、交通以區域彙總 |

---

## 2. 研究結論：架構與演算法選型

| 主題 | 候選方案 | 採用 | 理由 |
|---|---|---|---|
| 實體儲存 | OOP 物件 / 完整 ECS 函式庫 / 自製 SoA 表 | **自製 SoA 表（ECS-lite）** | 10 萬市民用物件會讓 GC 壓力過大；完整 ECS 函式庫屬額外依賴。SoA + 空閒槽位 free-list 便於序列化與雜湊 |
| 時間推進 | 可變 dt / 固定 tick / 事件驅動 | **固定 tick（1 tick = 遊戲 1 小時）+ 多速率排程** | 固定步長才能決定性重播；多速率避免每小時跑昂貴系統 |
| 地形雜訊 | Perlin / Simplex / Value noise | **自製 2D OpenSimplex 類梯度雜訊 + fBm + domain warp** | 無授權問題、可決定性、品質足夠 |
| 河流 | 粒子侵蝕 / 流向累積 | **Priority-Flood 填窪 + D8 流向 + 流量累積閾值** | O(N log N)、保證每格可排水到邊界、結果穩定 |
| 尋路（單點查詢） | Dijkstra / A* / ALT / CH | **A* + ALT 地標啟發（8 個地標）**：只用於派車、單一路徑查詢、UI 路徑預覽 | ALT 比歐氏距離啟發快 3–10 倍，前處理便宜，道路編輯後可增量重算 |
| 尋路（交通指派、服務覆蓋） | 每 OD 對 A* / 每起點一棵最短路徑樹 | **每起點一次 one-to-all Dijkstra 最短路徑樹**；服務覆蓋用多源 Dijkstra | 256 個 TAZ 起點 × 一棵樹，遠少於 6.5 萬次逐對 A* |
| 交通流 | 逐車微觀 / 中觀 / 巨觀 | **巨觀：TAZ（16×16 格）OD 矩陣 + 跨日 MSA（逐次平均）指派 + BPR 函數**；畫面上的車輛為抽樣視覺化 | 10 萬人逐車模擬不可行；MSA 跨日累積會收斂到使用者均衡，每個 band 只需做一次全有全無載入 |
| 運具選擇 | 規則式 / 多項 Logit | **多項 Logit** | 有效用理論基礎、可調參、平滑 |
| 經濟 | 一般均衡求解 / 代理人 + 價格調整 | **代理人（家庭、企業）+ 阻尼式 tâtonnement 價格調整** | 可解釋、可逐日推進、阻尼可防震盪 |
| 公用網路 | 逐格流量 / 連通分量 | **連通分量（Union-Find）+ 分量內供需平衡** | 足以呈現「斷電／缺水」，計算量低 |
| 污染擴散 | PDE 數值解 / 核卷積 | **可分離高斯核卷積 + 風向平流位移** | O(N·k)，決定性好 |
| 火災 | 隨機事件 / 細胞自動機 | **細胞自動機** | 會延燒、可被消防阻斷 |
| 存檔 | JSON / 二進位 | **JSON 外殼 + base64 TypedArray 區段 + gzip（原生 CompressionStream / node:zlib）** | 無需依賴；可讀且緊湊 |
| 重播 | 狀態快照 / 指令日誌 | **指令日誌 + 種子 + 定期狀態雜湊檢核點** | 指令日誌小，雜湊可定位分歧 tick |
| 渲染 | DOM / SVG / Canvas2D / WebGL | **Canvas2D（主地圖）+ SVG（圖表、圖示）**；WebGL 保留為 P20 選項 | Canvas2D 支援最廣，行動裝置穩定 |
| 執行緒 | 主執行緒 / Web Worker | **模擬跑在 Web Worker** | UI 保持 60fps；Worker 與 Node 都是「無 DOM」環境，同一份核心 |

---

## 3. Repository 結構（npm workspaces）

```
virtual-metropolis/
├─ packages/
│  ├─ sim-core/            # 純模擬核心，零 DOM、零執行期依賴
│  │  ├─ src/
│  │  │  ├─ kernel/        # tick 排程、指令匯流排、事件匯流排、狀態雜湊
│  │  │  ├─ math/          # rng.ts, dmath.ts, fixed.ts, noise.ts, stats.ts
│  │  │  ├─ data/          # SoA 表、空間格網、圖結構
│  │  │  ├─ systems/       # 每個系統一個資料夾（見 §6）
│  │  │  ├─ content/       # 建築、科技、政策、成就的靜態定義（資料驅動）
│  │  │  ├─ save/          # 序列化、schema、版本遷移、重播
│  │  │  └─ index.ts       # 唯一公開出口（Public API）
│  │  └─ test/
│  ├─ sim-headless/        # Node CLI：run / replay / bench / scenario
│  └─ sim-protocol/        # Worker ⇄ UI 的訊息型別（只有型別與驗證）
├─ apps/
│  └─ web/                 # Vite 應用：渲染、輸入、面板、儀表板、PWA
├─ scenarios/              # 極端情境與基準測試的種子 + 指令腳本（JSON）
├─ fixtures/saves/         # 各版本存檔樣本（向下相容測試）
├─ evidence/               # 各階段測試證據（見 TEST_PLAN §9）
└─ docs/adr/               # 架構決策紀錄
```

依賴方向（單向，CI 以 `madge`-風格自製檢查腳本驗證無循環）：

```
apps/web ──► sim-protocol ──► sim-core
sim-headless ──────────────► sim-core
```

---

## 4. 模擬核心（Kernel）

### 4.1 時間模型

- 1 tick = 遊戲內 1 小時；1 日 = 24 tick；1 月 = 30 日；1 年 = 12 月 = 360 日 = 8,640 tick。
  （採用 360 日曆簡化月結；100 年 = 864,000 tick。）
- 時間以單一整數 `tick: number` 表示，所有日期由它推導，不另存日期狀態。

### 4.2 多速率排程

| 頻率 | 觸發條件 | 系統 |
|---|---|---|
| 每 tick（hourly） | 每次 | 時鐘、天氣（小時溫度）、電力需求曲線、事件佇列、火災 CA、災害進行中狀態 |
| 時段（band，每日 6 次：0、6、8、12、17、20 時） | `hour ∈ BANDS` | 交通指派、大眾運輸負載 |
| 每日 | `hour == 0` | 經濟、市民日常（求職、搬家）、土地價值、建築成長、服務覆蓋（若 dirty）、滿意度、污染擴散、垃圾、統計取樣 |
| 每月 | 每月第 1 日 0 時 | 財政結算、政策成本、遷入／遷出、研究進度 |
| 每年 | 每年第 1 日 0 時 | 年齡增長、教育升級、年度統計、成就年檢 |

### 4.3 固定系統順序與循環切斷

同一 tick 內依下列**唯一的權威順序**執行（`kernel/schedule.ts` 的 `SYSTEM_ORDER` 常數；§6 的 lagged 欄位由此表推導，測試鎖定）。kernel 步驟不是 System，不參與 lagged 判定。

| order | SystemId | 頻率 | 說明 |
|---|---|---|---|
| — | *(kernel)* `commands` | tick | 套用此 tick 的玩家指令（含整地 → 改 terrain、建造 → 改 grid、預算/政策 → 改 finance/happiness 的設定欄位） |
| 1 | `weather` | tick | 季節、溫度、降水、風、日照 |
| 2 | `terrain` | onDemand | 靜態；只在 commands 步驟被整地指令修改 |
| 3 | `grid` | tick | 占用表、施工佇列；套用上一 tick 累積的 `GridMutationRequest`（lagged，見 §4.5） |
| 4 | `roads` | onDemand | 道路圖重建、ALT 地標 |
| 5 | `utilities` | tick / 日 | 電、水、污水（tick）；垃圾（日） |
| 6 | `traffic` | band | OD、MSA 指派、BPR 旅行時間、TAZ 旅行時間矩陣（skim） |
| 7 | `transit` | band | 路線負載、等候、擁擠；公車速度讀 traffic 當拍值 |
| 8 | `services` | 日 + tick（火災 CA、處理 `BuildingRemoved` 中的設施） | 覆蓋、事故 |
| 9 | `disasters` | tick | 災害排程與進行中狀態 |
| 10 | `economy` | tick（只處理 `BuildingRemoved`）/ 日 / 月（薪資） | 生產、勞動配對、商品市場 |
| 11 | `population` | tick（只清空 `CasualtyRequest` 佇列與處理 `BuildingRemoved`）/ 日 / 月（遷移）/ 年（老化） | 含 migration 子模組 |
| 12 | `landValue` | 日 / 月（可達性） | 地價、租金、房價、污染與噪音場 |
| 13 | `development` | 日 | 決定成長/升級/廢棄，只發出 `GridMutationRequest`，不直接改 grid |
| 14 | `happiness` | 日 | 滿意度 |
| 15 | `finance` | 日（累計）/ 月（結算） | 帳本結算、預算、債券 |
| 16 | `research` | 月 + 事件 | 研究、成就 |
| 17 | `stats` | 日 / 月 | 取樣、熱力圖 |
| — | *(kernel)* `hash` | 檢核點 | 狀態雜湊 |

**系統內的 step 順序**：同一個系統在同一 tick 有多個 step 到期時，固定依 `tick → yearly → monthly → daily → band` 執行（`CADENCE_RANK`），與註冊順序無關；每個系統每種 cadence 最多只能有一個 step。理由：
- tick 最先：先處理本 tick 的請求與 `BuildingRemoved`，避免後面的步驟讀到懸空參照。
- 再由粗到細：先結算上一個年度、月份，新一天的工作才開始（只適用於同一個系統內部的狀態）。

**期間切換由 kernel 負責（跨系統）**：在 `isMonthStart` 的 tick，kernel 於 `commands` 之前呼叫 `ledger.closePeriod()`，把上個月的 per-reason 流量放進 `ctx.closedPeriod`（只在月初 tick 非 null）。finance 的月結只讀這份資料，不自己關期間。否則 economy(10)、population(11) 在月初 hour 0 的 daily 轉帳，會先寫進 periodFlows，再被排在後面的 finance(15) 算進上個月。年度彙總由 stats 從各月的 closedPeriod 累加。
- band 最後：交通指派要用到 daily 剛重建的 OD。

**tick 必須連續**：Scheduler 持有 `nextTick`，`runTick(t)` 只接受 `t === nextTick`，跳號、重複、倒退都拋錯。起始值由新遊戲（0）或讀檔設定。任何 step 拋錯都會讓 Scheduler 進入 failed 狀態，之後的 `runTick` 一律拒絕，直到從 snapshot 重建（對應 §12 的「安全暫停」）。

**禁止讀取自己的 published 值**：系統自己的 state 不經過 world，因此 `ReadDecl` 的 reader 不得等於 writer；推導時遇到就拋 `ScheduleError`。

**循環切斷規則**：系統 *i* 讀取系統 *j* 的 published 值時：
- `order(j) < order(i)`：`lagged = false`，讀到 *j* **本 tick** 若有執行則為本 tick 的值。
- `order(j) ≥ order(i)`：`lagged = true`，讀到 *j* 在**之前的 tick** 最後一次發布的值。

**多速率下的「最後一次發布」**：一個系統可以有多個 step（例如 population 有日/月/年三個），因此頻率以**欄位**為單位宣告（`publishes: { field, cadence }[]`，§4.4）。每個 published 欄位帶 `publishedAtTick` 與 `version`。讀者一律拿到「最新一份 `publishedAtTick ≤ 規則允許的 tick`」的值。時間型欄位的過期上限：
```
maxStaleness(i ← j.field) = period(cadence of j.field) + (lagged ? 1 : 0)
  （單位：tick；period: tick=1, band=最長 band 間隔 6, daily=24, monthly=720, yearly=8640）
```
例：每小時的 `utilities` 讀 `finance.budgetLevels`（daily，lagged），上限 24 + 1 = 25 tick；每日的 `economy` 讀 `population.migrationQueue`（monthly，lagged），上限 720 + 1 tick；每日的 `landValue` 讀 `population.residents`（daily，非 lagged），上限 24（實際為同一 tick）。

`onDemand` 欄位（`terrain`、`roads`、各系統的設定類欄位）不以 tick 判定過期，改用版本號：擁有者在套用指令或請求的那一拍讓 `version` +1；讀者在下一次執行時必須看到新版本（`maxStalenessTicks = null`）。

**為什麼 lagged 讀取不需要 double buffer**：`order(j) ≥ order(i)` 時，本 tick 內 *i* 先於 *j* 執行，*i* 讀到的 *j* 的 view 必然仍是 *j* 上一次執行後留下的值。只要系統只改自己的狀態（§4.4 規則 1，並由 dev 模式雜湊比對把關），「讀上一拍」就由執行順序自然成立。

`lagged` 與 `maxStalenessTicks` 由 kernel 依 `SYSTEM_ORDER` 和各系統的 `publishes` 推導，`ReadDecl` 只寫 `{ system, field }`。

所有跨系統回饋迴路因此至少有一步延遲，不會在同一 tick 內無限遞迴。延遲不會造成震盪，靠的是 GAME_DESIGN §17 的阻尼設計。測試：(1) kernel 推導出的依賴表（含 lagged）以 snapshot 鎖定，且必須等於 §6 的表；(2) 執行期在讀取時間型欄位時斷言 `tick − publishedAtTick ≤ maxStaleness`；(3) 每日系統在月中讀 population 的月更新欄位，斷言不誤報；(4) 對 `onDemand` 欄位，指令後下一拍讀者看到 `version` +1。

### 4.4 系統介面（資料契約）

```ts
export interface SystemContext {
  readonly tick: number;
  readonly calendar: Calendar;            // derived from tick
  readonly rng: RngStream;                // this system's own substream
  readonly world: ReadonlyWorldView;      // read-only view of other systems' published state
  readonly events: EventBus;              // emit domain events (deterministic order)
  readonly ledger: Ledger;                // the only way to move money
}

export interface System<State, Published> {
  readonly id: SystemId;                  // stable string, used in save & rng derivation
  readonly version: number;               // state schema version of this system
  readonly steps: readonly StepDecl[];    // { cadence: Cadence; run: (state, ctx) => void } — a system may have several
  readonly publishes: readonly PublishDecl[]; // { field: string; cadence: Cadence } — per-field update cadence
  readonly reads: readonly ReadDecl[];    // { system: SystemId; field: string } — lagged / maxStalenessTicks are
                                          // DERIVED by the kernel from SYSTEM_ORDER + publishes, never hand-written
  // Cadence = 'tick' | 'band' | 'daily' | 'monthly' | 'yearly' | 'onDemand'
  // Each published field carries { publishedAtTick: number; version: number }
  //   time-based fields: staleness checked by tick; 'onDemand' fields: checked by version
  init(seedCtx: InitContext): State;
  // steps[].run mutates own state only
  publish(state: State): Published;               // immutable snapshot for other systems
  serialize(state: State): SerializedSection;
  deserialize(section: SerializedSection, version: number): State;
  invariants(state: State, world: ReadonlyWorldView): InvariantResult[];
}
```

規則：
1. 系統只能改自己的 `State`；跨系統的影響只能透過 `publish`、`events`、`ledger`、跨系統寫入請求（§4.5）傳遞。
2. `Published` 以 zero-copy view 傳出（不複製、不 double buffer）。對有元素的 TypedArray 呼叫 `Object.freeze` 會拋 TypeError，因此不凍結；改由 dev 模式的寫入防護：kernel 在每個 step 執行前後，對**其他系統**的 published arrays 計算雜湊並比對，不一致就拋 `InvariantViolation { offender: SystemId, victim: SystemId, field }`。
   - **比對範圍**：所有 published 欄位，包括 TypedArray、Map、物件與純量。直接重用 §5 狀態雜湊的原始位元組序列化器，不另寫一套。
   - **開啟範圍**：單元與整合測試（≤ 1 遊戲年）開啟。另設一個閘門測試：開著防護跑 1 年的黃金重播。bench、長期模擬與正式版都關閉。
   - **view 的生命週期**：published view 只能在 step 內透過 `ctx.world` 取得，**不得存進 State 或閉包**。SoA 擴容（§8）會換掉底層 ArrayBuffer，留下的舊 view 會讀到過時資料，而且不會報錯。dev 模式下，`ctx.world` 會用 Proxy 包裝每個 view，並標記取得當下的 `epoch`。擁有者擴容時 `epoch` +1，之後讀取舊 epoch 的 view 會拋 `StaleViewError`。正式版不包 Proxy。
3. 所有金錢流動走 `ledger.transfer(from, to, cents, reason)`，用來保證守恆（§4.6）。
4. 每個系統提供 `invariants()`，測試與長期模擬每月呼叫一次。

### 4.5 指令、跨系統寫入請求與事件

- **Command**（玩家意圖，進入日誌）：`{ tick, seq, type, payload }`。指令在 `tick` 開始時依 `seq` 排序套用；驗證失敗會回傳 `CommandRejected` 事件，不改狀態。
- **跨系統寫入請求**（不進日誌，可由重播再生）：系統不能直接改別人的狀態，需要改別人的狀態時，就把請求放進擁有者的請求佇列：

| 請求 | 擁有者（套用者） | 發出者 | 套用時機 |
|---|---|---|---|
| `GridMutationRequest { source, buildingId, op, seq }` | `grid`(3) | services(8) 火災、disasters(9)、development(13) | 下一 tick 的 grid 步驟（lagged） |
| `CasualtyRequest { source, buildingId, count, cause, seq }` | `population`(11) | services(8)、disasters(9) | 同一 tick 的 population **tick 步驟**（發出者 order 較前） |

  `op` 的優先序（同一棟建築在同一批請求中衝突時，只套用最高者，其餘以 `RequestSuperseded` 事件記錄）：
  `destroy`（災害/火災毀損）> `damage` > `abandon` > `upgrade` > `grow`。同優先序依 `(source 的 SystemId order, seq)` 排序後只取第一筆。
  - 玩家指令在 kernel `commands` 步驟先套用；如果請求指向的建築已被玩家拆除，請求就作廢並記錄 `RequestStale`。
  - `CasualtyRequest` 指定建築與人數；population 依「建築內居民/員工依 citizen id 排序」以 RNG 抽出受害者。死亡計入 INV-POP 的死亡項，並帶 `cause`（統計用）。
- **建築移除的連鎖處理**：grid(3) 每次移除建築（destroy、abandon 成廢墟、玩家拆除）都發出 `BuildingRemoved { buildingId, cause }`。排在 grid 之後的擁有者**在同一 tick** 的 tick 步驟處理，所以該 tick 結束時 INV-REF 成立：

| 處理者 | 動作 |
|---|---|
| `services`(8) | 若為設施：移除容量、標記覆蓋 dirty、正在處理的事故改派 |
| `economy`(10) | 若為企業：取消職缺，企業以 F17 關戶 |
| `population`(11) | 住戶家庭 → `homeless` 狀態，排入搬家搜尋（GAME_DESIGN §5.5）；員工 → `jobId = −1`，進入求職；學生 → `schoolId = −1`，下一個日步驟重新分配 |
- **Event**（模擬結果，不進日誌，可由重播再生）：例如 `BuildingCompleted`、`FireStarted`、`CitizenDied`。事件依「系統順序 → 發出順序」排序，UI 與成就系統訂閱。

### 4.6 全域不變量（每月檢查，長期模擬中違反即失敗）

| ID | 不變量 |
|---|---|
| INV-MONEY | Σ(城內帳戶餘額) = 初始總和 + Σ(邊界帳戶 `outsideWorld`、`bondholders` 的淨流入)；以整數「分」計算，誤差必須為 0。所有流量與開戶/關戶規則見 GAME_DESIGN §7.1 資金流向全表 |
| INV-POP | 人口(t) = 人口(t0) + 出生 − 死亡 + 遷入 − 遷出 |
| INV-REF | 所有實體參照（住所、工作、學校）指向存活實體；空槽不得被參照 |
| INV-CAP | 住戶數 ≤ 住宅容量；員工數 ≤ 職缺；學生 ≤ 學校容量（超收量需明確記錄於 overflow 欄位） |
| INV-FINITE | 所有 Float64 狀態欄位為有限數（無 NaN / ±Infinity） |
| INV-RANGE | 機率 ∈ [0,1]；滿意度 ∈ [0,100]；地價 ≥ 0；庫存 ≥ 0 |

---

## 5. 決定性策略

| 風險來源 | 對策 |
|---|---|
| `Math.random` | 禁用。RNG = **PCG32**（64-bit 狀態以兩個 uint32 實作，避免 BigInt 的效能成本） |
| 子系統取亂數的順序互相干擾 | 每系統獨立子串流：`seed_sys = splitmix64(masterSeed ⊕ fnv1a64(systemId))`；新增系統不影響既有系統序列 |
| `Math.sin/exp/log/pow` 跨引擎結果不保證相同 | 核心改用自製 `dmath`（多項式近似 + 範圍縮減，只用 `+ − × ÷` 與 `Math.sqrt`，後者由 IEEE-754 保證正確捨入）。以 lint 規則禁止核心使用其他 `Math.*` 超越函數 |
| 金錢浮點誤差 | 金錢一律用整數「分」（`number` 限制在 ±2^53 以內，`assertSafeInt` 守門） |
| 迭代順序 | 只用陣列或 insertion-ordered `Map`；禁止依賴 `Object.keys` 對數字鍵的排序或 `Set` 的刪除後重插行為 |
| 排序穩定性 | `Array.prototype.sort` 自 ES2019 起穩定；比較器一律含 id tie-break |
| 時間 | 核心不讀取實際時間；UI 端的「速度」只決定每秒送幾個 tick |
| 週期性輸入（日夜、季節） | 一律寫成 `sin(phase(tick, period))`：`dmath.phase` 先做整數取模再換算角度，參數恆在 [0, 2π)。禁止 `sin(2π·tick/period)`，否則約第 4.4 遊戲年就會超過 10⁴，第 100 年會超過 `TRIG_MAX_ARG` 而拋錯 |
| Worker 與 Node 的差異 | CI 在 Node 及 Chromium / Firefox / WebKit（Playwright）跑同一黃金重播，比對雜湊 |

狀態雜湊：直接讀每個系統狀態的**原始位元組**：TypedArray 經 `DataView` 一律以 little-endian 讀取；純量欄位依宣告順序寫入同一個位元組串流。數值**不先經 JSON 序列化**，因為 JSON 會讓超過 2⁵³ 的整數失真，並把 `-0` 變成 `0`。之後計算 **xxHash32 風格（自製）** 雜湊，再以系統順序組合。`-0` 與 `+0` 視為不同狀態，位元不同、雜湊就不同。檢核點預設每 720 tick（30 天）一次。

所有 `DataView` 存取（含 dmath 的位元操作）一律明確指定 `littleEndian = true`。

---

## 6. 系統清單與資料所有權

讀取欄標記：`X` = 本 tick 值（order 在前）；`X†` = lagged（order 在後或相同）。由 §4.3 的 `SYSTEM_ORDER` 推導。

| order | 系統 ID | 擁有的狀態（寫入權） | 主要讀取 | 對應需求 |
|---|---|---|---|---|
| 1 | `weather` | 季節、溫度、降水狀態、風、日照、乾燥度 | — | 11 |
| 2 | `terrain` | 高度、水體、土壤、森林、河流網 | — | 1 |
| 3 | `grid` | 格位占用、分區、建築實例、施工佇列、GridMutationRequest 佇列 | terrain, finance†；請求來自 services†、disasters†、development† | 2 |
| 4 | `roads` | 道路圖、ALT 地標表 | grid | 6 |
| 5 | `utilities` | 電網/水網連通分量、供需、垃圾庫存 | weather, grid, roads, finance† | 8 |
| 6 | `traffic` | OD 矩陣、路段流量、旅行時間、TAZ skim | weather, grid, roads, transit†, economy†, population† | 6 |
| 7 | `transit` | 路線、站點、班距、車隊、運量 | roads, traffic, finance† | 7 |
| 8 | `services` | 覆蓋圖、設施容量、事故佇列 | weather, grid, roads, utilities, traffic, finance† | 9 |
| 9 | `disasters` | 進行中的災害、風險累積值 | weather, terrain, grid, services | 12 |
| 10 | `economy` | 企業、職缺、薪資、商品價格、庫存 | grid, utilities, traffic, population†, research† | 4 |
| 11 | `population`（含 migration 子模組） | 市民 SoA、家庭 SoA、遷入/遷出佇列、CasualtyRequest 佇列 | grid, services, disasters, economy, landValue†, happiness†；請求來自 services、disasters | 3, 10 |
| 12 | `landValue` | 地價、租金、房價、污染、噪音場 | grid, utilities, traffic, transit, services, economy, population | 10 |
| 13 | `development` | 成長/升級/廢棄決策（只發 `GridMutationRequest`） | grid, utilities, services, economy, population, landValue, finance† | 2 |
| 14 | `happiness` | 個人/區域滿意度、政策旗標 | traffic, utilities, services, economy, population, landValue, finance† | 13 |
| 15 | `finance` | 帳本、預算分配、債券、稅率 | 全部 order < 15（唯讀） | 5 |
| 16 | `research` | 科技進度、已解鎖、成就 | population, finance, events | 14 |
| 17 | `stats` | 時間序列環形緩衝、熱力圖快取 | 全部（唯讀，本 tick 值） | 16 |
| — | `save`（kernel） | — | 全部 | 15 |

---

## 7. 空間資料結構

- **地圖**：預設 256×256 格（每格 = 20 m，城市 5.12 km 見方），可選 128/384/512。
- **分層格網**：每一層是一個 `Float64Array` 或 `Uint8/16/32Array`，索引 `i = y*W + x`。
- **區塊（Chunk）**：16×16 格為一區塊，用來追蹤 dirty 狀態與 UI 增量更新。
- **交通分析區（TAZ）**：16×16 格為一個 TAZ（256 地圖 → 256 TAZ，與區塊對齊）；OD 矩陣為 256×256 稠密 `Float64Array`（512 KB）。512 地圖 → 1,024 TAZ，以 CSR 稀疏儲存並規定非零 OD 對 ≤ 1.5×10⁵。
- **道路圖**：節點 = 路口/端點，邊 = 路段；以 CSR 陣列儲存（`edgeStart`、`edgeTo`、`length`、`capacity`、`freeSpeed`）。編輯後重建（256 地圖上限約 2 萬條邊，重建 < 10 ms）。

---

## 8. 市民資料（SoA）

```ts
// population/tables.ts (excerpt)
interface CitizenTable {
  capacity: number;
  alive: Uint8Array;
  birthTick: Int32Array;
  sex: Uint8Array;
  education: Uint8Array;        // 0 none,1 primary,2 secondary,3 tertiary
  health: Float64Array;         // 0..1
  householdId: Int32Array;      // -1 none
  jobId: Int32Array;            // -1 unemployed
  schoolId: Int32Array;
  income: Int32Array;           // cents / month
  happiness: Float64Array;      // 0..100
  freeHead: number;             // free-list
}
```

- 預配置容量，滿了就 ×1.5 擴容（擴容次數記錄在 stats）。
- 「家庭」是第二張 SoA 表，記錄住所、成員數、儲蓄、租金負擔。

---

## 9. UI 架構（apps/web）

```
Main thread                              Worker
┌──────────────┐  Command (postMessage)  ┌───────────────┐
│ Input/Tools  │ ───────────────────────►│ SimHost        │
│ Renderer     │ ◄─────────────────────── │  sim-core      │
│ Panels/Charts│  FrameDelta (transferable│  (tick loop)   │
└──────────────┘   TypedArray, ≤10 Hz)    └───────────────┘
```

- **FrameDelta**：只送 dirty 區塊的圖層、統計摘要、事件清單；大型陣列以 transferable 傳輸，不複製。
- **渲染**：Canvas2D 正交俯視 2.5D（建築以高度擠出的程序化方塊 + 屋頂色），縮放三級 LOD；圖塊於啟動時程序生成並快取到 OffscreenCanvas。
- **熱力圖**：圖層 → 色階 LUT → ImageData，單次 `putImageData`。
- **輸入**：Pointer Events，單指拖曳 = 平移/工具，雙指 = 縮放，長按 = 檢視資訊。
- **離線**：手寫 Service Worker，cache-first 快取靜態檔案。

---

## 10. 技術堆疊與依賴（⚠ 需使用者核准後才安裝）

| 用途 | 套件 | 類型 |
|---|---|---|
| 語言 | `typescript` | dev |
| 建置/開發伺服器 | `vite` | dev |
| 單元/整合測試 | `vitest`、`@vitest/coverage-v8` | dev |
| Property-based | `fast-check` | dev |
| Mutation | `@stryker-mutator/core`、`@stryker-mutator/vitest-runner` | dev |
| E2E | `@playwright/test` | dev |
| Lint | `eslint`、`typescript-eslint` | dev |

- **執行期依賴：零。** `sim-core` 必須保持零依賴。
- 執行環境：Node v26（已確認本機 v26.13.1），套件管理：npm workspaces（本機無 pnpm）。
- Headless CLI 先以 `tsc` 編譯後用 `node` 執行，不引入 `tsx`。

---

## 11. 效能預算（參考機：本機開發機，Node v26，單執行緒）

**預算採可加總形式**：`daily = 24·hourly + 6·band + dailyUpdates ≤ 門檻`。「每遊戲日」基準一律包含當日全部 24 個 tick 與 6 個 band 的指派，不得拆開量測。

| 項目 | 1,000 市民 | 10,000 市民 | 100,000 市民 |
|---|---|---|---|
| 24 × hourly（weather、utilities 電/水、disasters、火災 CA、grid 施工） | 1 ms | 3 ms | 20 ms |
| 6 × band（traffic 樹 + 載入 + MSA、transit） | 6 × 0.5 = 3 ms | 6 × 4 = 24 ms | 6 × 40 = 240 ms |
| 每日更新（OD + 重力 + Logit、economy、population、landValue、development、happiness、services、stats） | 2 ms | 13 ms | 140 ms |
| **每遊戲日合計（門檻）** | **≤ 6 ms** | **≤ 40 ms** | **≤ 400 ms** |
| 月結（額外） | ≤ 5 ms | ≤ 30 ms | ≤ 250 ms |
| 長期 headless | 100 年 ≤ 5 分鐘 | 100 年 ≤ 30 分鐘 | 10 年 ≤ 30 分鐘 |

**band 指派的成本推導（100k 市民，256 地圖滿載路網 ≈ 8,000 節點 / 20,000 邊）**：
- one-to-all Dijkstra（二元堆積）估 ≈ 0.8 ms/棵。256 個 TAZ 起點全部重算一次 ≈ 205 ms，超出 band 預算。
- **樹分組**：三個成本時段（AM、PM、OFF）各一組 256 棵樹（GAME_DESIGN §8.4），只存前驅邊，共 ≈ 24.6 MB。
- **攤提**：每個 band 只重算所屬組的 32 棵樹：24 棵保留給「最舊優先」、8 棵給 dirty 起點（GAME_DESIGN §8.4）。樹的最大年齡：AM / PM 11 日、OFF 3 日；擁塞震盪時 dirty 起點再多，也擠不掉最舊優先的名額。
- **每 band 分項（100k）**：

| 分項 | 估計 | 分配 |
|---|---|---|
| 32 棵 Dijkstra 樹 × 0.8 ms | 25.6 ms | 27 ms |
| 沿樹全有全無載入（256 棵 × 8,000 節點） | ≈ 4 ms | 5 ms |
| MSA 平均 + BPR 更新（20,000 邊） | ≈ 0.5 ms | 1 ms |
| transit（路線負載、擁擠、等候） | ≈ 3 ms | 4 ms |
| **小計** | **≈ 33 ms** | **≤ 37 ms**，餘裕 3 ms（門檻 40 ms） |

- OD 重建、重力模型、Logit（3 組成本時段 × 256² OD × 4 種運具 ≈ 7.9×10⁵ 次 dmath.exp，估 ≈ 24 ms）每日 0 時只做一次，計入「每日更新」的 140 ms，不在 band 內。

**每日更新分項**（月結、年結的工作另計入月結預算，不在此表）：

| 分項 | 100k 估計 | 100k 分配 | 10k 分配 |
|---|---|---|---|
| OD 重建 + 重力 + Logit（3 組成本時段；只算 O_i > 0 且 A_j > 0 的 TAZ 對。成本取決於非零對數而非市民數：100k 假設 100% 非零，10k 假設非零對 ≤ 15%） | 24 ms | 26 ms | 3 ms |
| economy（生產、勞動配對、商品市場） | 18 ms | 20 ms | 2 ms |
| population（生命週期日步驟、求職、搬家；homeless 以「空屋依分數排序 + 家庭依 id 排序」單次批次配對，O((H+V)·log V)） | 30 ms | 34 ms | 3 ms |
| landValue（65,536 格平滑、污染/噪音可分離卷積） | 16 ms | 18 ms | 1.5 ms |
| development（成長/升級/廢棄抽樣） | 6 ms | 7 ms | 0.8 ms |
| happiness（100k × 10 因子） | 10 ms | 12 ms | 1.2 ms |
| services（覆蓋只在 dirty 時重算 + 每日事故） | 8 ms | 10 ms | 1 ms |
| stats（取樣、熱力圖快取） | 2 ms | 3 ms | 0.5 ms |
| **小計** | **114 ms** | **130 ms**，餘裕 10 ms（門檻 140 ms） | **13 ms**（門檻 13 ms，無餘裕，P20 首要觀察項） |

1k 規模只判定合計門檻，不做分項判定（分項耗時太小，量測雜訊大）。
- 需求不夠的部分由 P20 最佳化補足。如果 P20 仍達不到，**不得放寬門檻**，要改走 ROADMAP §4 的變更流程，並經使用者核准。

> 此表取代 v0.1 的「100k 每日 ≤ 180 ms」：v0.1 的 180 ms 與 band ≤ 200 ms × 6 互相矛盾（審查 round-1 #1），且演算法不可行。新數字是由下往上推導的一致規格，屬於 Phase 0 規格修正，不是事後放寬。

記憶體：100,000 市民情境下堆積 ≤ 512 MB。UI：桌面 1080p 主地圖 ≥ 55 fps，中階手機 ≥ 30 fps。

---

## 12. 錯誤處理

- 指令驗證失敗 → `CommandRejected` 事件（含原因碼），不拋例外。
- 不變量違反或任何 step 拋錯 → 開發/測試模式拋 `InvariantViolation`（附 tick、系統、欄位）；正式版進入「安全暫停」。
  - **失敗後禁止從目前狀態存檔**：tick 中途失敗時，部分系統已經改完、部分還沒，這個半成品狀態不得被保存，`kernel.snapshot()` 會拋 `KernelError('failed')`。
  - **只能從失敗前最後一個完整的狀態恢復**：採用最近的自動存檔或檢核點（每遊戲月一份，§19）。UI 顯示「回到 x 年 x 月 x 日的存檔」，並附上失敗的 tick、系統與 cadence，供回報。
- 讀檔失敗 → 回傳 `Result<SaveGame, LoadError>`，並區分 `UnsupportedVersion`、`Corrupted`、`ChecksumMismatch`。
- Worker 崩潰 → UI 顯示錯誤，提供「從最後自動存檔恢復」。

---

## 13. 架構決策紀錄（ADR，初始清單）

| ADR | 決策 | 狀態 |
|---|---|---|
| 001 | 1 tick = 1 遊戲小時、360 日曆 | 提議 |
| 002 | 自製 dmath 取代 `Math` 超越函數 | 提議 |
| 003 | 巨觀交通（TAZ + BPR）而非逐車模擬 | 提議 |
| 004 | SoA 市民表 | 提議 |
| 005 | 金錢整數分 + 複式帳本 | 提議 |
| 006 | npm workspaces、零執行期依賴 | 提議 |
| 007 | Canvas2D 為主，WebGL 延後 | 提議 |
