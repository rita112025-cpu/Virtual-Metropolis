# GAME_DESIGN.md — Virtual Metropolis

> 狀態：Phase 0 草案 v0.1（2026-11-28）｜待審查
> 本文件定義遊戲體驗、系統需求規格（SRS）與每個模擬系統的數學模型。所有參數都是**初始值**，可在 `content/params.ts` 調整，平衡測試以 TEST_PLAN §7 的情境驗證。
> 符號：`σ(x) = 1/(1+e^(−x))`；`clamp(x,a,b)`；`Δ` 表示每次該系統執行的變化量；`t` 以 tick 計；金錢單位為「分」（以下公式用「元」表示，實作時乘 100 取整）。

---

## 1. 遊戲概念與核心循環

**定位**：一款注重因果深度的城市經營模擬。玩家扮演市長，透過分區、基礎建設、預算與政策間接影響一座由獨立市民組成的城市；不直接控制市民。

**核心循環（約每 1–3 遊戲月一輪）**：
```
觀察（儀表板、熱力圖、市民抱怨）
  → 診斷（哪個系統是瓶頸：交通？電力？就業？）
  → 決策（建設、分區、預算、政策、研究）
  → 等待因果傳遞（數天到數年的延遲）
  → 新的瓶頸出現
```

**長期深度來源**：
1. 系統之間有延遲且非線性的回饋（例如交通壅塞 → 地價下跌 → 稅收減少 → 公共預算不足）。
2. 市民有生命週期：100 年內會經歷 3–4 代人，教育政策的效果要 20 年後才顯現。
3. 科技樹與政策組合讓每場遊戲可以有不同的發展路線。
4. 災害與經濟景氣循環帶來外生衝擊。

**勝負**：沙盒，無強制結束。失敗狀態：財政破產（觸發條件見 §7.4，債務含透支）時進入「中央託管」，玩家失去預算控制權 24 個月。成就提供中長期目標。

**難度**：簡單／標準／困難三檔，透過參數乘數調整（初始資金、災害率、市民期望、建造成本）。

---

## 2. 系統需求規格（SRS 摘要）

每條需求格式為 `FR-<系統>-<編號>`，驗收方式寫在 ROADMAP 對應階段。

| 系統 | 主要功能需求 |
|---|---|
| 地形 TER | FR-TER-1 由 seed 生成高度圖；FR-TER-2 生成至少 1 條河流（`riverCount ≥ 1` 參數）並流至地圖邊界；FR-TER-3 依濕度與高度生成森林；FR-TER-4 同 seed 生成結果在不同 JS 引擎間位元級相同；FR-TER-5 地形可被整地指令修改（有成本） |
| 格網 GRD | FR-GRD-1 住宅/商業/工業/辦公四種分區 × 低/中/高三種密度；FR-GRD-2 施工有工期與成本；FR-GRD-3 拆除會退還部分費用並產生垃圾；FR-GRD-4 建築依條件自動升級（等級 1–5）；FR-GRD-5 無法建在水上或坡度 > 閾值處 |
| 人口 POP | FR-POP-1 每個市民為獨立個體，有年齡、教育、健康、收入、所屬家庭；FR-POP-2 出生、成長、入學、就業、退休、死亡；FR-POP-3 家庭可組成、分家、搬遷 |
| 經濟 ECO | FR-ECO-1 企業雇用市民並支付薪資；FR-ECO-2 商品市場有供需與價格；FR-ECO-3 與外部世界進出口；FR-ECO-4 失業率、通膨可觀測 |
| 財政 FIN | FR-FIN-1 住宅/商業/工業/辦公分別有稅率；FR-FIN-2 各部門預算 0–150%；FR-FIN-3 發行債券、利息；FR-FIN-4 月報與年報 |
| 交通 TRF | FR-TRF-1 道路有等級（巷道/一般道路/幹道/高速公路）、容量、速限；FR-TRF-2 A* 尋路；FR-TRF-3 擁塞隨流量非線性增加；FR-TRF-4 通勤時間影響市民 |
| 大眾運輸 TRN | FR-TRN-1 公車（走道路）、鐵路、捷運；FR-TRN-2 路線、站點、班距可設定；FR-TRN-3 運具選擇由效用模型決定 |
| 公用事業 UTL | FR-UTL-1 電力供需、停電；FR-UTL-2 供水、缺水；FR-UTL-3 污水處理與河川污染；FR-UTL-4 垃圾收集、掩埋、焚化、回收 |
| 公共服務 SRV | FR-SRV-1 消防（含延燒）；FR-SRV-2 警察與犯罪；FR-SRV-3 醫療與疾病；FR-SRV-4 教育（小學、中學、大學） |
| 地價 LND | FR-LND-1 每格地價；FR-LND-2 租金與房價；FR-LND-3 人口遷入遷出由吸引力決定 |
| 天氣 WTH | FR-WTH-1 四季；FR-WTH-2 日夜循環；FR-WTH-3 降水、溫度、風 |
| 災害 DIS | FR-DIS-1 火災、水災、地震、龍捲風、工業事故、傳染病；FR-DIS-2 緊急事件（罷工、抗議、電廠故障）；FR-DIS-3 可在設定中開關 |
| 滿意度 HAP | FR-HAP-1 個人滿意度由多因子組成；FR-HAP-2 至少 12 項城市政策 |
| 研究 RES | FR-RES-1 至少 40 項科技的 DAG；FR-RES-2 至少 50 項成就 |
| 存檔 SAV | FR-SAV-1 存檔/讀檔；FR-SAV-2 舊版存檔可遷移；FR-SAV-3 指令日誌重播與種子一致性 |
| 統計 STA | FR-STA-1 時間序列報表；FR-STA-2 至少 12 種熱力圖；FR-STA-3 營運儀表板 |

非功能需求（NFR）：效能預算見 ARCHITECTURE §11；決定性見 ARCHITECTURE §5；可及性：UI 文字對比 ≥ 4.5:1，所有工具可用鍵盤操作；國際化：zh-TW 與 en 字串表。

---

## 3. 地形、河流與森林（TER）

### 3.1 高度圖
自製梯度雜訊 `n(x,y) ∈ [−1,1]`，以 fBm 疊加 `O = 6` 個八度：

```
h₀(x,y) = Σ_{o=0}^{O−1} gᵒ · n(fᵒ·x/s + wₓ, fᵒ·y/s + w_y),   f = 2, g = 0.5, s = 96
domain warp: (wₓ, w_y) = 30 · (n(x/200+5.2, y/200+1.3), n(x/200+9.7, y/200+2.8))
h(x,y) = normalize(h₀) ^ e,  e = 1.6（讓平地多、山地少）
島嶼/大陸模式：h ← h · (1 − d(x,y)^2)，d 為到中心的歸一化距離（可選）
```
海平面 `seaLevel = 0.32`（參數）。

### 3.2 河流
1. **Priority-Flood 填窪**（Barnes 2014）：以邊界格為起點的最小堆積，產生 `h_filled`，並加上 ε = 1e-6 的梯度，保證每格都有下坡出口。
2. **D8 流向**：每格指向 8 鄰中坡度 `(h−h_n)/dist` 最大者。
3. **流量累積**：依 `h_filled` 由高到低排序，`A(x) = 1 + Σ_{上游 u} A(u)`（另加降雨權重 `r(x)` = 濕度雜訊）。
4. **河道**：`A(x) ≥ A_river = 0.004 · W·H` 的格為河流；河寬 `w = 1 + floor(log₂(A/A_river))`，上限 4。
5. 若沒有任何格達到閾值，則選累積量最大的邊界出口反向追溯，強制生成主河（保證 FR-TER-2）。
6. 河道沿線下切：`h ← h − 0.02 · log₂(1 + A/A_river)`。

### 3.3 濕度與森林
```
moisture(x) = 0.5·n_m(x/80) + 0.5 + 0.4·exp(−distToWater(x)/12)   （clamp 至 [0,1]）
forestProb(x) = σ(8·(moisture − 0.55)) · (1 − σ(12·(h − 0.8))) · [h > seaLevel]
```
以 RNG 抽樣得出初始森林覆蓋；森林密度 0–3 級，會自然擴張（每年對鄰格以 `p = 0.02·forestProb` 機率擴張），被建設時清除。

### 3.4 土壤與資源
`fertility`（農業/林業地價加成）、`oreDensity`（工業特化：礦業）、`groundwater`（抽水站效率）均由獨立雜訊層生成。

---

## 4. 土地分區、建築與施工（GRD）

### 4.1 分區需求（RCIO demand）
需求值 `D ∈ [−1, 1]`，每日更新：
```
D_R = tanh( a₁·(jobVacancyRate − 0.05) + a₂·(H̄ − 60)/40 + a₃·(immigrationPressure) − a₄·(residentialVacancy − 0.07) )
D_C = tanh( b₁·(unmetConsumerDemand / totalConsumerDemand) − b₂·(commercialVacancy − 0.1) )
D_I = tanh( c₁·(exportDemandIndex − 1) + c₂·(laborAvailability − 0.05) − c₃·(industrialVacancy − 0.1) )
D_O = tanh( d₁·(educatedLaborShare − 0.3) + d₂·(accessibilityIndex − 0.5) )
初始：a = (6, 2, 3, 8), b = (5, 6), c = (3, 4, 6), d = (4, 3)
```

### 4.2 建築成長
每日，對每個已分區、空地或可升級的地塊，在下列條件**全部**成立時才進行抽樣：有道路連接（距道路 ≤ 3 格）、有電、有水、坡度 ≤ 0.15：
```
p_build = p₀ · max(0, D_zone) · f_LV · f_services,   p₀ = 0.02 / 日
f_LV = clamp(LV / LV_ref(zone, density), 0.3, 1.5)
f_services = 平均覆蓋（消防、警察、醫療、教育）^0.5
```
**升級**（等級 L → L+1）：需滿足 `LV ≥ LVreq(L+1)`、服務覆蓋 ≥ `0.4 + 0.1·L`、居民/員工教育平均 ≥ `Ereq(L+1)`，並以 `p_up = 0.005/日` 抽樣。
**廢棄**：連續 60 日以上無電/無水，或空置率 100% 持續 90 日，或地價低於 `0.3·LVreq(L)`，則以 `p_ab = 0.01/日` 抽樣成廢墟（會增加附近犯罪、降低地價）。

### 4.3 施工
工期 `T_build = base(type) · (1 + 0.15·(L−1))` 日；造價由 `finance` 一次扣款（玩家建設）或由開發商承擔（分區自然成長，不花市府錢）。施工中占用格位，產生噪音 + 卡車流量。拆除：退還 `20%` 造價，產生垃圾 `G_demo = 5 · footprint · L` 噸。

---

## 5. 市民、家庭與生命週期（POP）

### 5.1 年齡結構與死亡
- 年齡 = `(tick − birthTick)/8640`。
- 死亡率（Gompertz–Makeham，年率）：
```
μ(a) = λ + α·e^(β·a),  λ = 0.0005, α = 0.00003, β = 0.095
μ_eff = μ(a) · (1.6 − 0.6·health) · (1 − 0.25·healthcareCoverage) · disasterMultiplier
p_death(年) = 1 − e^(−μ_eff)；每年更新時抽樣，事件日期在當年內均勻分布
```
（基準值下出生時平均餘命約 78 歲；測試會用解析解驗證。）

### 5.2 生育
家庭中 15–49 歲女性，年度生育機率：
```
f(a) = TFR₀/(σ_f·√(2π)) · exp(−(a − 30)²/(2σ_f²)),   TFR₀ = 1.9, σ_f = 6
f_eff = f(a) · m_housing · m_happiness · m_policy
m_housing = clamp(1 − (crowding − 1), 0.4, 1.2)   （crowding = 成員數 / 房間數）
m_happiness = 0.7 + 0.6·σ((H − 50)/10)
```

### 5.3 教育
- 6–11 歲小學、12–17 歲中學、18–21 歲大學（有入學意願）。
- 每年畢業機率 `p_grad = q₀ · (seat coverage) · (0.5 + 0.5·schoolQuality)`，`q₀ = 0.97 / 0.92 / 0.80`。
- 沒有學位的人無法擔任需要該學位的職位；教育等級 `e ∈ {0,1,2,3}`。

### 5.4 就業與退休
- 18 歲（或畢業）進入勞動力，65 歲退休（政策可調 60–70）。
- 每日求職：失業者以 `p_search = 0.2` 機率嘗試配對（見 §6.3）。
- 有工作者若通勤時間 > 60 分鐘或有更高薪職缺，以 `p_switch = 0.002/日` 抽樣換工作；換工作後有 **90 日冷卻期**，期間不再抽樣（抑制 L10）。通勤時間一律讀前一日的 TAZ skim（lagged）。

### 5.5 家庭
- 成年子女以 `p_leave = 0.08/年`（25 歲後提高到 0.25）機率搬出，成立新家庭（需要可負擔的空房，否則留在原家庭並增加 crowding 不滿）。
- 配對：單身成年人每年以 `p_pair = 0.12` 機率與城內另一單身者組成家庭（以 RNG 選擇年齡差 ≤ 8 的候選人）。
- 搬家：家庭若 `rentBurden = rent/income > 0.45` 或住所滿意度 < 30，則每月以 0.1 機率在城內找可負擔且分數更高的空屋。
- 無住所（`homeless`）：住所被移除的家庭（ARCHITECTURE §4.5 `BuildingRemoved`）。此時不付租金，滿意度事件 −30，每日以機率 1 搜尋可負擔的空屋（依分數排序，同分依建築 id）；30 日內找不到則遷出（F3）。無住所家庭不計入住宅容量，另計入 stats 的 homeless 指標。

---

## 6. 經濟：就業、薪資、消費、市場（ECO）

### 6.1 企業
每棟非住宅建築 = 1 家企業，具有部門 `s ∈ {Industry, Commerce, Office, Agri/Forestry}`、職位數 `J_k`（依教育需求分四級）、資本 `K`、庫存 `Inv`。

生產（每日）：
```
Q = A_s · techMult · (L_eff)^α_s · u_power · u_water
L_eff = Σ_k (employed_k · prod_k),  prod = (0.6, 1.0, 1.5, 2.2) 依教育等級
α_I = 0.75, α_C = 0.6, α_O = 0.8
u_power, u_water ∈ [0,1] 為供應率（停電即下降）
```

### 6.2 商品市場
三類商品，每個部門都有明確的產出與買方：

| 商品 | 生產者 | 城內買方 | 城外 |
|---|---|---|---|
| **G 原料／工業品** | Industry、Agri/Forestry（農林產出併入 G，產能另乘 `fertility`） | Commerce（投入係數 `a_G = 0.5` 單位 G / 單位 R） | 進口 F14、出口 F15 |
| **R 零售服務** | Commerce | 家庭（F9） | 觀光政策時外部遊客 |
| **S 商業服務** | Office | Industry 與 Commerce，依產出比例購買（投入係數 `a_S,I = 0.15`、`a_S,C = 0.10` 單位 S / 單位產出）（F33） | 服務出口 F34 |

```
S 的城內需求 D_S = a_S,I·ΣQ_I + a_S,C·ΣQ_C；城內供給 S_S = Σ_office Q_o
S 的出口：X_S = X_S0 · (p_world_S/p_S)^η_S · (0.5 + educatedLaborShare) · accessToHighway,  η_S = 1.2
  X_S0 依 §6.5 的景氣 AR(1) 同步波動
S 未滿足的城內需求由外部進口補足（firm → outsideWorld，reason trade.importService F35），進口價 p_world_S·(1 + τ_import)
價格 p_S 以下方同一條 tâtonnement 公式調整（D = D_S + X_S，S = S_S）

R 的需求 D_R = Σ_households C_h                      （家庭消費）
R 的供給 S_R = Σ_commerce Q_c
價格調整（每日，阻尼 tâtonnement）：
  p_{t+1} = p_t · (1 + κ · clamp((D − S)/max(S, ε), −1, 1)),  κ = 0.03
  並限制單日漲跌 ≤ 2%
外部世界：城市可以進口 G（價格 p_world·(1+τ_import + transportCost)）、出口 G（p_world·(1 − transportCost)）
  出口量 X = X₀ · (p_world/p_city)^η · accessToHighway,  η = 1.5
```
未滿足的零售需求 → `unmetConsumerDemand` → 回饋到 D_C（§4.1）。

### 6.3 勞動市場與薪資
配對：每日以「職缺按教育要求由高到低、求職者按教育由高到低、同級內依通勤時間 A* 估計排序」進行貪婪配對（同分依 id 排序）。

```
薪資指數 w_k（每教育級一個），每月調整：
  w_{k,t+1} = w_{k,t} · (1 + φ·(vacancyRate_k − unemploymentRate_k)) · (1 + π_target/12)
  φ = 0.3，π_target = 0.02，單月變動限制 ±3%
個人薪資 = w_k · prodBonus · (1 + 0.02·yearsAtJob)
```

### 6.4 家庭消費與儲蓄
```
可支配所得 Y_d = Σ薪資 + 年金 − 所得稅 − 租金
消費 C = c₀·members + c₁·max(0, Y_d) + c₂·savings/12,  c₀ = 3,000 元/人月, c₁ = 0.65, c₂ = 0.05
若 Y_d + savings < 必要支出 → 「財務困難」旗標（影響滿意度、犯罪、遷出）
```

### 6.5 景氣循環
外部需求指數 `X₀` 依 AR(1) 過程演進：`ln X₀_{t+1} = ρ·ln X₀_t + ε,  ρ = 0.98/月, ε ~ N(0, 0.03²)`，偶發衰退事件（`p = 0.01/月`，持續 6–24 月，`X₀ × 0.7`）。

---

## 7. 財政、稅收與預算（FIN）

### 7.1 複式帳本
帳戶分兩類：
- **城內帳戶**：`city`、`household[h]`、`firm[f]`、`landlords`（城內房東彙總帳戶）。
- **邊界帳戶**：`outsideWorld`（外部經濟、開發商、中央政府、債權人）、`bondholders`。

每筆轉帳都是 `(from, to, amount, reason)`。Σ(城內餘額) 只會因為與邊界帳戶之間的流量而改變（INV-MONEY）。

**帳戶生命週期規則**：
1. 開戶時餘額一律為 0；初始資金一律以一筆明確的轉帳注入，不允許「憑空帶入餘額」。
2. 關戶前必須把餘額轉到零，之後才能刪除帳戶。
3. 城內帳戶不得為負，**唯一例外是 `city`**（允許透支，透支會觸發 §7.4 的發債/託管規則）。企業餘額不足時，支付會被截斷到餘額為止，未付部分記為該企業的負債欄位，不會造成帳戶為負。

**資金流向全表**（`reason` 碼即帳本原因碼，測試逐條覆蓋）。「系統」欄是唯一可以發起該流量的系統，執行期由 `LedgerPort` 強制；權威來源是 `ledger-reasons.ts` 的 `systems` 欄，兩者必須一致：

| # | reason | from → to | 觸發 | 系統 |
|---|---|---|---|---|
| F1 | `init.city` | outsideWorld → city | 新遊戲 | finance（init） |
| F2 | `hh.immigrate` | outsideWorld → household | 遷入家庭開戶（儲蓄依外部分布抽樣） | population |
| F3 | `hh.emigrate` | household → outsideWorld | 遷出，餘額全數帶走後關戶 | population |
| F4 | `hh.split` | household → household | 分家：父家庭轉 `min(10%, 6 個月必要支出)` 給新家庭 | population |
| F5 | `hh.inherit` | household → household | 最後一位成員死亡：餘額轉給有親屬關係的家庭（依 id 最小者），之後關戶 | population |
| F6 | `hh.escheat` | household → city | 最後一位成員死亡且無繼承家庭 | population |
| F7 | `wage` | firm / city → household | 薪資（市府雇員由 city 支付） | economy / finance |
| F8 | `pension` | city → household | 退休金 | finance |
| F9 | `consume.retail` | household → firm(commerce) | 零售消費 | economy |
| F10 | `rent` | household → landlords | 月租（landValue 計算並發布租金，population 付款） | population |
| F11 | `rent.commercial` | firm → landlords | 非住宅租金 | economy |
| F12 | `landlords.remit` | landlords → outsideWorld | 月底扣除稅與維護後，餘額的 50% 匯出（外地業主） | finance |
| F13 | `trade.input` | firm(commerce) → firm(industry) | 城內購買原料 G | economy |
| F14 | `trade.import` | firm → outsideWorld | 進口 G | economy |
| F15 | `trade.export` | outsideWorld → firm | 出口 G | economy |
| F16 | `firm.open` | outsideWorld → firm | 企業開業：開戶並注入資本 K（開發商/投資人） | development |
| F17 | `firm.close` | firm → outsideWorld | 企業廢棄：餘額轉出；若有負債，由 outsideWorld（債權人）吸收，不再流動 | development / economy（BuildingRemoved） |
| F18 | `dev.construct` | outsideWorld → outsideWorld | 分區自然成長的造價：開發商出資、承包商收款，兩端皆為邊界 → **不記帳**，只記在 stats | development |
| F19 | `city.construct` | city → outsideWorld | 玩家建設造價 | grid |
| F20 | `city.demolishRefund` | outsideWorld → city | 拆除退還 20% | grid |
| F21 | `city.maintenance` | city → outsideWorld | 設施維護（材料、外包） | finance |
| F22 | `tax.property` | household / landlords → city | 財產稅 | finance |
| F23 | `tax.income` | household → city | 所得稅 | finance |
| F24 | `tax.business` | firm → city | 營業稅 | finance |
| F25 | `fee.utility` | household / firm → city | 水電規費（政策可設，預設 0） | utilities |
| F26 | `fare.transit` | household → city | 票價 | transit |
| F27 | `transit.opex` | city → outsideWorld | 車輛營運成本（燃料、外包） | transit |
| F28 | `bond.issue` | bondholders → city | 發債 | finance |
| F29 | `bond.service` | city → bondholders | 還本付息 | finance |
| F30 | `aid.disaster` | outsideWorld → city | 中央災害補助 | disasters |
| F31 | `aid.trustee` | outsideWorld → city | 託管期間中央撥款 | finance |
| F32 | `policy.subsidy` | city → household / firm | 政策補助（學費、綠能等） | happiness / finance |
| F33 | `trade.service` | firm(industry / commerce) → firm(office) | 城內購買商業服務 S | economy |
| F34 | `trade.exportService` | outsideWorld → firm(office) | 服務出口 S | economy |
| F35 | `trade.importService` | firm(industry / commerce) → outsideWorld | 城內 S 不足時從外部購買 | economy |

每個部門的營收來源：Industry = F13 + F15；Agri/Forestry = F13 + F15（產品為 G）；Commerce = F9；Office = F33 + F34。任何部門若沒有營收流量，視為規格缺陷。

新增流量必須先加進此表（含 reason 碼與測試），否則 `Ledger.transfer` 會以「未知 reason」拒絕。

**付款不足規則**（每條流量都屬於下列三種 API 之一）：

| API | 語意 | 使用者 |
|---|---|---|
| `transfer`（嚴格） | 付款方不足就拋錯，代表呼叫端有 bug | city 與邊界帳戶付款；呼叫端已先限制金額的流量：F9 消費（上限 = min(§6.4 消費預算, 餘額)）、F26 票價（出行前檢查）、F3 / F5 / F6 / F17 清空餘額 |
| `transferUpTo` | 付到餘額為 0，回報短缺，不拋錯；短缺的意義由呼叫端定義 | 家庭與 landlords 的經常性支出 |
| `transferCapped` | 同 `transferUpTo`，但短缺記入企業的 liability | 所有企業付款 |

家庭短缺的後果：
- **F10 租金**：短缺記入家庭的 `rentArrears`（population 狀態）。連續 2 個月有欠租就驅逐，家庭進入 homeless（§5.5）。家庭遷出或搬家時，欠租一筆勾銷，記入 stats 的 `rentWrittenOff`（landlords 少收的部分）。
- **F22 / F23 稅、F25 規費**：短缺不追繳，記入 stats 的 `taxUncollected`，並計入當月遵從率。
- **F26 票價**：出行前若 `餘額 < 票價`，該家庭當日的運具選擇排除需付費的運具（§8.3），旅次改為步行或不成行，因此不會發生短缺。
- 任何短缺都會讓家庭進入「財務困難」旗標（§6.4），持續到連續 1 個月沒有短缺為止。

稅率、利率、規費一律以**整數 basis point**（1 bp = 0.01%）儲存，以 `mulRateBp` 計算，真正的十進位銀行家捨入。`mulRate`（浮點比例）只用於非財政的比例分配。

### 7.2 稅收
```
住宅：財產稅  T_R = τ_R · houseValue / 12 （每月），τ_R ∈ [0, 3%]
所得稅：T_inc = τ_inc · 薪資（累進三級，τ ∈ [0, 25%]）
商業/工業/辦公：營業稅  T_s = τ_s · revenue，τ_s ∈ [0, 20%]
實收 = 應收 · compliance，compliance = clamp(0.85 + 0.15·(H̄ − 50)/50 − 0.4·max(0, τ − τ_tolerance), 0.5, 1)
```
稅率對成長的影響：`D_zone ← D_zone − γ_tax·(τ − τ_neutral)`，`γ_tax = 4`。

### 7.3 支出
每個部門 `d` 的月支出 = `Σ設施維護費 · budgetLevel_d`。服務效果 `effect_d = budgetLevel_d^0.7`（邊際效益遞減，最高 150% 預算 → 效果 1.33）。

### 7.4 債券
發行面額 `B`、期限 `n` 月、利率 `r = r_base + spread(creditRating)`；評等由 `debt / annualRevenue` 與連續赤字月數決定（AAA…C 六級）。每月攤還本息 `B·r/(1−(1+r)^(−n))`（以整數分計算，最後一期吃尾差）。

**債務螺旋防護（L12）**：
```
spread(rating) ∈ {0.5%, 1%, 2%, 3.5%, 5%, 6%}，上限 6%（年利率）
債務 debt = 未償債券本金 + max(0, −city 餘額)       （透支計入債務）
平均月歲入 R̄ = 過去 12 個月（不足 12 個月時取已有月份）的平均稅費收入
償債比 DSR = 每月 bond.service / R̄；R̄ ≤ ε（ε = 1 元）時 DSR = +∞
DSR > 25% 或評等 ≤ CCC → 禁止發行新債
中央託管觸發（任一成立）：
  (a) debt > 24·R̄ 且連續 12 個月赤字（R̄ = 0 時，只要 debt > 0 即成立）
  (b) 透支 max(0, −city 餘額) > 6 個月平均月支出
託管期間：凍結發債、既有債券利率不變、中央撥款 aid.trustee 補足每月赤字（因此透支不再增加）
解除託管：連續 12 個月「自主盈餘」且 debt ≤ 12·R̄
  自主盈餘 = 月收入 − 月支出，收入**排除** F30 aid.disaster、F31 aid.trustee、F28 bond.issue（只算稅費、票價等自有收入）
```

---

## 8. 道路、交通與尋路（TRF）

### 8.1 道路等級
| 等級 | 容量（PCU/h/方向） | 速限 km/h | 造價 元/格 | 維護 元/格·月 |
|---|---|---|---|---|
| 巷道 | 400 | 30 | 2,000 | 20 |
| 一般道路 | 900 | 50 | 6,000 | 60 |
| 幹道 | 1,800 | 60 | 15,000 | 150 |
| 高速公路 | 4,000 | 100 | 40,000 | 400 |

### 8.2 旅次產生（每時段 band）
```
通勤旅次 O_i^commute(band) = Σ_{居住在 TAZ i 的就業者} share(band)
  share: 6–8 時 0.45、8–12 時 0.05、12–17 時 0.05、17–20 時 0.40、20–24 時 0.03、0–6 時 0.02
購物/休閒旅次 = 0.6 · households_i · leisureShare(band)
貨運旅次 = 0.002 · Q_industry（噸） → 工業區到商業區/高速公路出口
目的地分配：通勤用實際工作地；其他旅次用重力模型
  T_ij = O_i · (A_j · e^(−β_d·c_ij)) / Σ_k (A_k · e^(−β_d·c_ik)),  β_d = 0.08 /分鐘
  A_j = TAZ j 的商業營收 30 日移動平均（抑制 L11）；c_ij 讀前一日 skim
OD 矩陣只在每日 0 時由 population/economy 的 published 值重建一次，各 band 按 share(band) 縮放（抑制 L10）
```

### 8.3 運具選擇（多項 Logit）
```
U_car     = ASC_car − 0.06·t_car − 0.004·cost_car − 0.03·parkingSearch
U_bus     = ASC_bus − 0.06·t_inveh − 0.10·t_wait − 0.08·t_walk − 0.004·fare
U_rail    = ASC_rail − 0.05·t_inveh − 0.10·t_wait − 0.08·t_walk − 0.004·fare
U_walk    = −0.12·t_walk           （僅距離 < 2 km 可選）
P_m = e^(U_m) / Σ e^(U_n)，以 log-sum-exp 穩定計算
擁有汽車比例依家庭所得：carOwnership = σ((income − 40,000)/15,000)
```

### 8.4 路段成本（BPR）與指派
```
t_e(v) = t₀_e · (1 + 0.15·(v/c_e)^4)
天氣乘數：雨 × 1.15、暴雨 × 1.35、雪 × 1.5（作用在 t₀）
指派：跨日 MSA（Method of Successive Averages），每個 band 各自維護一組路段流量
  1. 最短路徑樹：依「成本時段」分三組樹，每組每個 TAZ 起點一棵 one-to-all Dijkstra 樹（以該組最近一次的 t_e 為成本）
     成本時段：AM（6–8 時）、PM（17–20 時）、OFF（其餘 4 個 band 共用）
     每組 256 棵；只存前驅邊 Int32 → 3 × 256 × 8,000 × 4 B ≈ 24.6 MB（計入 B-mem）
     攤提：每個 band 只重算所屬成本時段的 32 棵樹，名額分兩份，互不挪用：
       24 棵「最舊優先」：依上次重算 tick 由舊到新（同齡依 TAZ id），保證樹齡上限
       8 棵「dirty」：道路編輯後依起點到編輯位置的距離由近到遠；或該起點 skim 變動 > 10%（同條件依 TAZ id）
         dirty 名額用不完時，剩餘名額回到「最舊優先」；dirty 起點多於 8 時，多出的留到下一個 band
     樹的最大年齡：AM、PM 各每日 1 個 band → ⌈256/24⌉ = 11 日；OFF 每日 4 個 band → ⌈256/96⌉ = 3 日
     設計上把這視為「交通適應期」：新道路附近的起點會在 1–2 日內經 dirty 名額更新，全網完全適應最長 11 遊戲日；UI 以「路網適應中 x%」顯示進度
  0. （每日 0 時，不在 band 內）重建 OD、重力模型（只計算 O_i > 0 且 A_j > 0 的 TAZ 對，其餘直接跳過）；Logit 運具選擇依 AM / PM / OFF 三組 skim **各算一次**分擔率，
     各 band 使用所屬成本時段的分擔率；均讀前一日 skim；各 band 只依 share(band) 縮放
  2. 全有全無載入：OD 流量沿樹載入，得 y_e
  3. 平均：v_e^(k) = v_e^(k−1) + (1/k)·(y_e − v_e^(k−1))，k = min(該 band 已累積天數, 20)
     （k 上限 20 讓系統在 OD 長期變化時仍會追隨，而不是凍結）
  4. 以新的 v_e 計算 t_e，並更新 TAZ 旅行時間矩陣 skim（供 §6.3、§12.1 使用，下一 band/日生效）
  收斂指標：relative gap = (Σ v·t − Σ OD·skim_min) / Σ v·t
擁塞指標：V/C > 0.9 標示為擁塞；城市平均延誤 = Σ v·(t − t₀) / Σ v
```
**A***（只用於單點查詢：派車、UI 路徑預覽）：`f = g + h`，`h(n) = max_L |d(L,goal) − d(L,n)|`（ALT 三角不等式下界，可採納 admissible），8 個地標以最遠點貪婪法選取。開放集用二元堆積；同 f 值以節點 id tie-break 確保決定性。Dijkstra 樹同樣以節點 id tie-break。

### 8.5 癱瘓判定（含遲滯）
```
擁塞流量占比 CF(band) = Σ_{e: v_e/c_e > 1.0} v_e / Σ_e v_e
進入癱瘓：連續 2 個尖峰 band（6–8 時、17–20 時）CF > 0.35，或任一日通勤時間中位數 > 90 分鐘
解除癱瘓：連續 4 個 band CF < 0.20 且通勤中位數 < 60 分鐘
```
癱瘓期間：經濟生產率 × 0.85、滿意度事件 −10、緊急服務反應時間 × 2。

---

## 9. 大眾運輸（TRN）

| 運具 | 路權 | 每車容量 | 速度 km/h | 造價 | 車輛營運成本 元/車·小時 |
|---|---|---|---|---|---|
| 公車 | 共用道路（受擁塞影響）| 80 | 依路段 t_e | 站點 50,000 | 1,200 |
| 公車專用道 | 道路上的專用車道（不受擁塞）| 80 | 25 | 每格 +8,000 | 1,200 |
| 鐵路 | 地面專用 | 1,200 | 80 | 每格 60,000 | 9,000 |
| 捷運 | 地下/高架專用 | 1,000 | 60 | 每格 150,000 | 7,000 |

```
平均等候時間 t_wait = headway / 2
路線容量（每小時）= vehicles · capacity · 60/cycleTime
擁擠懲罰：載客率 ρ = load/capacity，t_inveh_eff = t_inveh · (1 + 0.5·max(0, ρ − 0.8)/0.2)
ρ > 1 時超載乘客留在月台 → 下一班；等待超過 2 班的乘客改用其他運具（下一 band 生效）
票價收入進 finance；營運成本 = vehicles · 營運成本 · 營運小時
```
轉乘：運輸網路建成多層圖（步行層 + 各路線層），轉乘邊成本 = 步行時間 + 新路線 t_wait + 轉乘懲罰 5 分鐘。

---

## 10. 電力、水資源、污水、垃圾（UTL）

### 10.1 電力
```
需求（每小時，kW）：P_d(b, h) = base(type, L) · profile_type(h) · (1 + 0.025·max(0, T − 24) + 0.03·max(0, 16 − T))
供給：
  燃煤 1,500 MW·cf 0.9、燃氣 800 MW·cf 0.95、核能 3,000 MW·cf 0.92、
  太陽能 P = P_rated · daylight(h) · (1 − 0.7·cloudCover)、
  風力 P = P_rated · min(1, (wind/12)^3)（wind < 3 m/s 時為 0）
連通性：輸電線與建築之間 2 格內視為導通 → Union-Find 分量
分量 k 的供應率 u_k = min(1, Σsupply_k / Σdemand_k)
u_k < 1 時的停電分配：優先順序 醫療 > 消防/警察 > 供水 > 住宅 > 辦公 > 商業 > 工業；
  同優先級依建築 id 輪替（以 tick 為偏移），決定性地輪流停電
```

### 10.2 供水
```
抽水站產能 = rated · (river ? 1 : groundwater(x)) · (1 − pollutionAtIntake)  （污染 > 0.5 時抽到不合格水，健康 −）
需求 = 150 L/人·日 + 工商業用水量
水管網連通分量同電力；缺水率 1 − u → 衛生、火災撲滅效率、滿意度下降
```

### 10.3 污水
```
污水量 = 0.9 · 用水量
處理廠產能 S_treat；未處理量 U = max(0, sewage − S_treat) 排入最近河段
河川污染沿 D8 下游傳遞：c_{down} += U·k_load，每格衰減 c ← c·(1 − 0.02)
```

### 10.4 垃圾
```
產生量 g = 1.2 kg/人·日 + 商業 0.5 kg/員工·日 + 工業依產量
收集：垃圾車容量 10 噸，服務範圍以道路旅行時間 ≤ 20 分鐘界定；未收集量累積在建築 → 衛生 −、地價 −
處理：掩埋場（容量有限，填滿需新建）、焚化爐（每噸發電 0.5 MWh、空氣污染 +）、回收中心（政策＋研究提高回收率 r，減少掩埋量）
```

---

## 11. 消防、警察、醫療、教育（SRV）

### 11.1 覆蓋模型
設施 `s` 具容量 `cap_s` 與有效半徑時間 `τ_s`（分鐘）。以多源 Dijkstra 求每格到設施的道路旅行時間 `t(s,x)`（只在路網變動或設施變動時重算）：
```
cov(x) = 1 − Π_s (1 − e^(−t(s,x)/τ_s) · min(1, cap_s / load_s) · effect_dept)
load_s = Σ_x demand(x)·w(s,x)，w 是以 e^(−t/τ) 為權重的歸一化分配
```

### 11.2 消防
```
起火機率（每格每日）：p_fire = p₀ · density · (1 + 2·dryness) · (1 − 0.6·cov_fire) · (1 + 0.5·[老舊建築])，p₀ = 2e-5
延燒（每小時 CA）：p_spread = 0.08 · fuel(neighbor) · (1 + windAlignment·windSpeed/10) · (1 − 0.5·[有灑水科技])
撲救：最近有空車的消防局派車，抵達時間 = A* 時間；抵達後每小時以 p_ext = 0.35·u_water 撲滅
損失：燃燒超過 6 小時 → 建築毀損；居民傷亡機率 0.002/人·小時
```

### 11.3 警察與犯罪
```
犯罪率（每千人·月）：c(x) = c₀ · (1 + 2·unemp + 1.5·poverty + 0.8·abandonedNearby + 0.5·nightlife) · (1 − 0.7·cov_police)
事件以 Poisson 抽樣；被害家庭滿意度 −15（衰減 90 日）；監獄容量不足時再犯率 +
```

### 11.4 醫療
```
發病率 = base(age) · (1 + 1.5·airPollution + 1.0·waterContamination + 0.5·uncollectedGarbage)
病患需要病床；病床不足 → health 下降較快、死亡率乘數上升（§5.1）
每日 health 更新：health ← health + 0.002·(target − health)，target = 0.9 − pollutionPenalty − agePenalty + 0.1·cov_health
```

### 11.5 教育
見 §5.3；學校品質 `schoolQuality = min(1, teachers/required) · budgetEffect · techBonus`；大學產出研究點數（§15）。

---

## 12. 地價、租金、房價與遷移（LND）

### 12.1 地價（享樂價格模型）
```
ln LV*(x) = ln LV₀ + β₁·ln(1 + jobsWithin30min(x)/1000)
                    + β₂·cov_mean(x) + β₃·parkScore(x) + β₄·waterfront(x)
                    − β₅·airPollution(x) − β₆·noise(x) − β₇·crimeRate(x)/10 − β₈·slope(x)
                    + β₉·transitAccess(x)
β = (0.35, 0.6, 0.4, 0.3, 0.8, 0.5, 0.6, 1.0, 0.3)
時間平滑（每日）：LV_{t+1} = LV_t + λ·(LV* − LV_t), λ = 0.02
```
`jobsWithin30min` 以 TAZ 等級的旅行時間矩陣計算（每月重算一次以控制成本）。

### 12.2 租金與房價
```
rent(x) = LV(x) · unitArea · r_cap · (1 + γ·(v* − vacancy_zone)/v*),  r_cap = 0.005/月, γ = 0.5, v* = 0.07
price(x) = 12 · rent / capRate,  capRate = 0.04 + bondRate − 0.01
住房負擔 burden = rent / householdIncome
```

### 12.3 遷移
```
城市吸引力 A = w₁·jobAvailability + w₂·(H̄/100) + w₃·housingAffordability + w₄·services + w₅·reputation
月遷入家庭數 I = I_max · σ(k·(A − A₀)) · min(1, vacantUnits / I_max),  I_max = 0.02·households + 20
新移民屬性：年齡、教育依據「外部人口分布」抽樣，教育分布向城市吸引的職缺類型偏移
個別家庭月遷出機率：p_out = 0.002 + 0.08·σ((35 − H_household)/6) + 0.05·[財務困難]
```

### 12.4 污染與噪音場
```
空氣污染 a：源 = 工業產量、燃煤/燃氣電廠、焚化爐、道路流量 → 每日：
  a ← decay · (G_σ * (a + sources)) 平移 windVector·Δt，decay = 0.85，σ = 2 格（可分離高斯核）
噪音 n：源 = 道路流量 log、施工、機場/工業 → 只做空間模糊，不累積
地面污染 g：工業與掩埋場緩慢累積、每年衰減 3%
```

---

## 13. 天氣、季節、日夜（WTH）

```
dayOfYear d ∈ [0, 360)，季節：春 0–89、夏 90–179、秋 180–269、冬 270–359
溫度 T(d, h) = T̄ + A_s·cos(2π(d − 195)/360) + A_d·cos(2π(h − 15)/24) + ε_t
  T̄ = 16 °C, A_s = 11, A_d = 5, ε_t = AR(1)：ε_{t+1} = 0.95·ε_t + N(0, 0.5²)
日照：daylight(h) = max(0, sin(π·(h − sunrise)/(sunset − sunrise)))，日長依緯度 30° 的近似公式隨季節 10.5–13.8 小時
降水：6 狀態馬可夫鏈 {晴, 多雲, 小雨, 大雨, 暴雨, 雪}（T < 1 °C 時降水轉雪），轉移矩陣依季節（4 組 6×6，列和 = 1，測試驗證）
風：方向與速度做隨機遊走，速度均值回歸 5 m/s
乾燥度 dryness：降雨歸零、晴天每日 +0.03，上限 1（影響火災）
```
日夜：渲染端以 `hour` 調整光照；模擬端影響電力曲線、交通時段、犯罪（夜間 × 1.3）、太陽能。

---

## 14. 災害與緊急事件（DIS）

| 災害 | 發生模型 | 嚴重度 | 機制 |
|---|---|---|---|
| 火災 | §11.2 逐格機率 | CA 延燒 | 消防撲救 |
| 水災 | 連續 3 日累積雨量 R > R_flood（依季節）時觸發 | 水位 Δh = k·(R − R_flood) | 由河道格開始以 Priority-Flood 漫淹到 h < h_river + Δh 的連通低地；堤防（建物）阻擋；淹水建築停電停水、受損機率 0.1/日 |
| 地震 | Poisson λ = 0.05/年 | Gutenberg–Richter：`P(M ≥ m) = 10^(−b·(m − 4))`，b = 1，截斷在 4–8 | 震度隨距離衰減 `I = M − 1.5·log₁₀(d + 10)`；毀損機率 `σ(2·(I − resist(L, age, techs)))` |
| 龍捲風 | 春夏 λ = 0.02/年 | EF0–EF5，P(EF k) ∝ 0.5^k | 路徑為帶動量的隨機遊走，寬 2–6 格，長 20–80 格 |
| 工業事故 | 每家工業企業 p = 1e-4/日 · (1 − safetyPolicy) | 污染爆增、火災 | 污染半徑 5–15 格 |
| 傳染病 | λ = 0.03/年 | R₀ ∈ [1.5, 3.5] | 離散 SIR：`ΔI = β·S·I/N − γ·I`，β = R₀·γ，γ = 1/10 日；醫院覆蓋降低死亡率，「防疫政策」降低 β |
| 緊急事件 | 規則觸發 | — | 罷工（薪資實質下降 + 滿意度 < 40）、抗議（政策不滿）、電廠故障（老化設施 p = 1e-4/日） |

寫入路徑：火災（§11.2）與各災害造成的建築毀損一律發出 `GridMutationRequest`（op = destroy / damage），傷亡一律發出 `CasualtyRequest`，由擁有者系統套用（ARCHITECTURE §4.5）；災害系統本身不直接修改 grid 或 population。

所有災害可在設定中個別關閉，關閉時使用「空」RNG 抽樣（仍消耗相同數量亂數），讓開關不改變其他子串流（實際上每系統獨立串流已保證，這裡是額外保護）。

---

## 15. 滿意度與城市政策（HAP）

### 15.1 個人滿意度
```
H_i = 100 · Σ_k w_k · s_k(i)   （Σw = 1）+ event modifiers（各自線性衰減）
s_housing   = 1 − clamp((burden − 0.3)/0.4, 0, 1)            w = 0.14
s_commute   = 1 − clamp((t_commute − 20)/70, 0, 1)            w = 0.12
s_job       = employed ? (0.6 + 0.4·wageRatio) : 0.1           w = 0.14
s_services  = mean(cov_fire, cov_police, cov_health, cov_edu)  w = 0.14
s_environ   = 1 − clamp(0.6·air + 0.4·noise, 0, 1)             w = 0.10
s_safety    = 1 − clamp(crimeLocal / 50, 0, 1)                 w = 0.10
s_health    = health                                           w = 0.08
s_utilities = min(u_power, u_water, garbageCollected)          w = 0.10
s_tax       = 1 − clamp((τ_eff − 0.1)/0.2, 0, 1)               w = 0.04
s_policy    = 政策加權                                         w = 0.04
H 每日平滑：H ← H + 0.1·(H_target − H)
```

### 15.2 政策（初版 14 項）
| 政策 | 月成本 | 效果 |
|---|---|---|
| 免費公車 | 依運量 | 公車票價 0；ASC_bus +0.5 |
| 公共場所禁菸 | 2 萬 | health target +0.03；商業 D_C −0.05 |
| 高樓限制 | 0 | 禁止 L ≥ 4；s_environ +0.03 |
| 資源回收 | 依人口 | 回收率 +30% |
| 綠能補貼 | 依裝置容量 | 太陽能/風電造價 −30% |
| 夜間經濟 | 0 | 商業產出 +10%；噪音 +、夜間犯罪 + |
| 社區巡守 | 依人口 | 犯罪 −10% |
| 租金管制 | 0 | 租金年漲 ≤ 3%；住宅 D_R −0.1（開發商卻步） |
| 工業安全法規 | 依企業數 | 工業事故 −60%；工業產出 −5% |
| 防疫準備 | 5 萬 | 傳染病 β −30% |
| 學費補助 | 依學生數 | 大學入學率 +20% |
| 汽車限行日 | 0 | 汽車旅次 −15%；滿意度 −2 |
| 退休年齡調整 | 0 | 退休年齡 60–70 可調 |
| 觀光推廣 | 10 萬 | 外部遊客購物需求 +，交通 + |

---

## 16. 科技研究與成就（RES）

```
研究點數（每月）RP = Σ_universities 50·quality + Σ_offices(L≥4) 2 + budget_research/10,000
科技 k 的成本 C_k = 100 · 1.35^(tier_k)；前置條件為 DAG（測試檢查無環、皆可達）
```
科技分支（共 ≥ 40 項）：能源（6）、交通（7）、環境（6）、公共安全（6）、經濟（6）、建築（5）、資訊/行政（5）。每項有可量化效果，例如「智慧號誌」：所有幹道 c_e × 1.1。

成就（≥ 50 項）以宣告式謂詞定義：`{ id, predicate: (stats) => boolean, checkCadence }`，例如「人口達 10 萬」「連續 5 年無赤字」「通勤時間中位數 < 25 分鐘且人口 > 5 萬」「撐過 EF4 龍捲風無死亡」。

---

## 17. 跨系統依賴與循環分析

### 17.1 依賴圖（→ 表示「讀取…的輸出」）
```
terrain ─► grid ─► utilities ─► economy ─► population ─► landValue ─► development(grid)
             │          ▲           ▲  │         │  ▲          │               │
             ▼          │           │  ▼         ▼  │          ▼               │
           roads ─► traffic ─► transit   finance ◄──┴── happiness ◄────────────┘
                        ▲                    │
             weather ───┴─► disasters ◄──────┘（預算影響防災）
```

### 17.2 已識別的回饋迴路

| ID | 迴路 | 類型 | 風險 | 切斷/穩定化 |
|---|---|---|---|---|
| L1 | 人口 ↑ → 住宅需求 ↑ → 地價 ↑ → 租金 ↑ → 滿意度 ↓ → 遷出 ↑ → 人口 ↓ | 負回饋 | 震盪 | 地價平滑 λ = 0.02、遷移月度更新、遷入上限 I_max |
| L2 | 人口 ↑ → 勞動力 ↑ → 工業產出 ↑ → 職缺 ↑ → 遷入 ↑ | **正回饋** | 爆炸成長 | 受限於住宅容量、電/水容量、交通 BPR 非線性；遷入受 vacantUnits 限制 |
| L3 | 交通流量 ↑ → 旅行時間 ↑ → 運具轉移/地價 ↓ → 開發 ↓ → 流量 ↓ | 負回饋 | 指派不收斂 | 跨日 MSA（步長 1/k，k ≤ 20）；成本延遲一 band；relative gap 列入 P12 驗收 |
| L4 | 價格 ↑ → 消費 ↓ → 供需缺口 ↓ → 價格 ↓ | 負回饋 | 震盪/混沌 | κ = 0.03，單日 ±2% 限制；穩定條件 `κ·ε_D < 1`（ε_D 為需求彈性，模型中 ≤ 1.5） |
| L5 | 稅收 ↓ → 服務預算 ↓ → 覆蓋 ↓ → 地價、滿意度 ↓ → 稅基、遵從率 ↓ → 稅收 ↓ | **正回饋（死亡螺旋）** | 經濟崩潰 | 設計上保留（這是遊戲挑戰）；以債券、中央託管提供下限；極端情境測試驗證不會產生 NaN 或負人口 |
| L6 | 薪資 ↑ → 企業利潤 ↓ → 職缺 ↓ → 失業 ↑ → 薪資 ↓ | 負回饋 | 震盪 | 月度調整 φ = 0.3、±3% 上限 |
| L7 | 污染 ↑ → 健康 ↓ → 生產力 ↓ → 產出 ↓ → 污染 ↓ | 負回饋 | 低 | — |
| L8 | 火災 → 建築毀損 → 遷出 → 稅收 ↓ → 消防預算 ↓ → 火災 ↑ | 正回饋 | 連鎖崩潰 | 單日火災格數上限（超過時觸發外部支援事件）；災後重建補助 |
| L9 | 大眾運輸運量 ↑ → 票收 ↑ → 可增班 ↑ → 等候 ↓ → 運量 ↑ | 正回饋 | 弱 | 由玩家控制班距，模型不自動增班 |
| L10 | 通勤時間 → 換工作（§5.4）/ 配對排序（§6.3）→ 就業地改變 → OD 改變 → 擁塞 → 通勤時間 | 負回饋（快） | 日內震盪、職位搶來搶去 | 換工作 90 日冷卻；OD 只在每日 0 時重建；配對與換工作只讀前一日 skim |
| L11 | 購物旅次 → 商業營收 → D_C → 商業成長 → 重力吸引力 A_j → 購物旅次集中 → 擁塞 | 正回饋（商圈集聚） | 單一商圈壟斷 | A_j 用 30 日移動平均；擁塞經 c_ij 反向抑制；商業空置率進入 D_C |
| L12 | 赤字 → 發債 → 評等 ↓ → spread ↑ → 利息 ↑ → 赤字 | **正回饋（債務螺旋）** | 利息爆炸 | spread 上限 6%；DSR > 25% 或 ≤ CCC 禁止發債；託管鎖定利率（§7.4） |

### 17.3 數值穩定性原則
1. 每個以「目標值」驅動的狀態都用一階平滑 `x ← x + λ(x* − x)`，且 `λ ∈ (0, 0.2]`。
2. 每個價格類變數都有單步變化上限。
3. 所有 `log`、除法都有 ε 保護（`ε = 1e-9`）並由單元測試涵蓋邊界輸入（0、極大值）。
4. 正回饋迴路都必須有至少一個**容量型**飽和（住宅、公用事業、道路容量）。
5. 「穩定性回歸測試」：固定種子、無玩家輸入的城市，人口、地價、價格在 50 年內的年變化率標準差必須低於門檻（TEST_PLAN §6.3）。

---

## 18. 統計、熱力圖與儀表板（STA）

- **時間序列**（每日取樣，保留 2 年日資料；每月取樣保留全部）：人口、年齡結構、就業/失業、GDP、物價指數、各稅收、各支出、餘額、債務、平均通勤、V/C 分布、大眾運輸運量、電/水供需、垃圾量、犯罪、火災、健康、教育程度、滿意度、遷入/遷出。
- **熱力圖（≥ 12）**：地價、租金、空氣污染、噪音、地面污染、交通 V/C、犯罪、消防覆蓋、警察覆蓋、醫療覆蓋、教育覆蓋、電力供應、供水、垃圾未收、滿意度、人口密度、淹水風險。
- **儀表板**：頂部 KPI（人口、資金、月損益、滿意度、失業率）+ 異常警示（以 z-score > 2 或規則觸發）+ 「顧問」建議（規則式：指出最低的滿意度因子與對應的處理方法）。
- 報表匯出：CSV（在瀏覽器端產生檔案下載）。

---

## 19. 存檔、讀檔、版本遷移與重播（SAV）

- 存檔格式：`{ format: "vmsave", schemaVersion, gameVersion, seed, tick, systems: { [id]: { v, data } }, commandLog, checksum }`。
  - `seed` 以 16 位十六進位字串存放（u64，可達 2⁶⁴−1）；RNG 狀態存成 4 個 u32（stateHi、stateLo、incHi、incLo）。
  - 數值陣列（含 Float64Array）一律以原始位元組（little-endian）經 base64 存放，不轉成 JSON number，因此 `-0`、subnormal、NaN 位元型樣都能位元級往返。
  - JSON 外殼只放「保證是安全整數」的純量；其他數值走位元組區段。
- 遷移：`migrations[n]: (save_n) => save_{n+1}`，為純函式；讀檔時從存檔版本依序套用到最新版。每個發佈過的 schema 版本都會凍結一份樣本存檔放在 `fixtures/saves/`。
- 重播：`replay(seed, commandLog, untilTick)` 必須在每個檢核點與原始執行雜湊相同；不同時回報**第一個分歧 tick 與系統 id**。
- 自動存檔：每遊戲月一次，保留最近 5 份（IndexedDB）。
- 存檔是內部格式：檔頭 24 bytes（magic、版本、旗標、儲存長度、未壓縮長度、未壓縮 checksum、外層 checksum），payload 是 canonical 二進位編碼，可選 gzip。字串以 UTF-16 code unit 原樣儲存，不做 Unicode 正規化。若之後要提供給外部工具讀取，另外定義匯出格式（例如 JSON），不直接開放這個格式。

---

## 20. 參數治理

- 所有參數集中於 `content/params.ts`，附上單位與來源註解；不允許散落在系統程式碼中的魔術數字（lint 規則 + code review 檢查）。
- 參數變更會影響黃金重播雜湊 → 必須同時更新黃金檔並在 commit 訊息註明「balance change」。
