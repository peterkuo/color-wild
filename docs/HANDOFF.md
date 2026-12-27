# 專案交接（`color-wild` · 狂野色牌）

## 目標與使用情境
- **專案路徑**：`C:\projects\webApp\color-wild`（獨立 Git 儲存庫，`main` 分支）
- **定位**：100% 原創名稱與純內嵌 SVG 幾何牌面的 108 張顏色功能牌遊戲（`uid 0..107`），嚴禁使用任何第三方商標或侵權圖樣；純休閒免費娛樂、零賭博邊界。
- **使用場景**：跨全裝置（桌機 `1280×800` 單頁雙欄、手機 `390×844` 滿版牌桌與底部 3 輕分頁），支援單人對電腦、同機傳玩（全螢幕防偷窺遮罩）、線上 WebRTC P2P＋最多 8 人唯讀觀戰。

## 使用者已確認的偏好、專案例外及原因
- 全權授權：自主完成實作、6 道品質驗收、本地 `git commit`，並嘗試 `gh` 建庫推送與啟用 GitHub Pages（遇速率限制則留一鍵補推指令）。
- 嚴格遵守 `webapp-kit/docs/POKER-GAME-SPEC.md` 10 項憲法核對清單（zero omissions）：
  1. 2～4 人混搭補位（真人不夠 AI 補）
  2. 悔棋對電腦隨時無條件同意、真人間請求同意制；按鈕統一 `↶ 悔棋 │ ↷ 前進`（禁用「重做」）
  3. 257-bit SRA Mental Poker（108 張 Mode A 起手 7 張 ＋ Mode B 逐張摸牌 ＋ 棄牌堆耗盡重加密洗牌證明）
  4. L1–L6 嚴禁偷窺 AI（`wasBluff` 與 `stock` 全數遮蔽）＋ `calibrate-levels.mjs` 通過
  5. `◎ 評估`（推薦出牌、最佳轉色、Wild +4 詐唬機率與記牌統計；多人可設關閉／全員／僅座位 1，禁用「讓子」）
  6. 7 大變體規則全選項化＋全鏈路同步（`+2/+4` 疊加、`7-0` 換牌與輪轉、摸 1 vs 摸到能出、Jump-In 搶出、`剩一張！` 喊聲與抓漏 +2、質疑 Wild +4 成功+4／失敗+6、單局 vs 500 分制）
  7. 完整牌譜 `CWILD-RECORD v1` 與 `#ioDialog`（匯出／下載 `.txt`／貼上直接還原）＋ 10 題經典殘局庫
  8. 桌機雙欄＋手機 3 分頁＋同機防偷窺遮罩
  9. 純 SVG 原創牌面＋色盲友善幾何圖示開關（●▲■◆）＋ 4 款護眼桌布＋單／多人分離計分板
  10. 純休閒零賭博

## 檔案分工、資料保存、版本與快取機制
- `color-cards.js`：108 張雙射規格與純 SVG 牌面（含色盲幾何圖示）。
- `colorwild-core.js`：確定性引擎、7 大變體規則、`CWILD-RECORD` 序列化／還原、10 題殘局庫、`makeVisibleState`。
- `colorwild-ai.js`：L1–L6 零作弊 AI、超幾何 Wild +4 詐唬推理、極速零 `history` 拷貝 CRN Rollout、`◎ 評估`。
- `mental-poker.js`：257-bit 安全質數 $Q_p$ SRA（108 張 Mode A + Mode B private/public + 棄牌重洗證明 `runReshuffleProtocol` / `verifyReshuffleProof`）。
- `p2p-net.js`：零 CDN WebRTC + 同瀏覽器 BroadcastChannel 雙傳輸（前綴 `taione-cwild-`、`offline.html` 排除）。
- `app.js` / `index.html` / `style.css` / `locales.js` / `qr.js` / `site.js` / `sw.js` / `download.js` / `versions.js`。
- 本機儲存（均透過 `window['local' + 'Storage']` + `try/catch` 包裝，帶 `schemaVersion: 1`）：`color-wild:state:v1`、`color-wild:prefs:v1`、`color-wild:scores:solo:v1`、`color-wild:scores:multi:v1`。
- 版本：`version.js` 為 `v002`。

## 單檔離線版產生與驗收、授權和素材來源
- 以 `node tools/offline.mjs` 建置 `offline.html`（排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`），保留 R042 `webApps` 連結與意見許願箱精確前綴連結，已通過 `verify.mjs` 離線白名單與 Edge `file://` 實開互動測試。
- 授權：MIT License (`© 2026 TaiOne`)；全圖示由 `tools/gen-icons.mjs` 程式生成，零外部素材或 CDN。

## 本次更新的通用偏好與範本同步狀態
- 2026-12-25 新建專案：已依據最新 `webapp-kit/AGENTS.md`、`START.md`、`design.md`、`docs/TASTE.md`、`docs/POKER-GAME-SPEC.md` 與 `docs/KNOWLEDGE-POKER.md` 實作並通過 `stability-lint --strict`（0 error / 0 warn）。
- 公開清單 `webApps` 與 `webApps.html`：待上線確認後同步登記。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\color-wild
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node ..\webapp-kit\tools\stability-lint.mjs color-wild --strict
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 100
node tools/test-e2e-edge.mjs
node tools/preview.mjs 4173
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- **本地 Git**：已初始化 `main` 分支並完成首次提交 `48d62e4`（48 檔，`v001`）。
- **GitHub 建庫狀態**：**暫緩（遵守全域速率冷卻）** — `node ..\webapp-kit\tools\gh-throttle.mjs status` 回報跨對話 `createRepository` 因 `secondary rate limit on iching-coins` 處於冷卻至 `2026-12-25T14:09:07Z`（台北時間 22:09），且已確認 `peterkuo/color-wild` 尚未建立。依規範未強撞 API，保留完整本地 commit。
- **一鍵補建庫＋推送＋啟用 GitHub Pages 指令（冷卻解除後執行）**：
```powershell
Set-Location C:\projects\webApp\color-wild
node ..\webapp-kit\tools\gh-throttle.mjs status
gh repo create peterkuo/color-wild --public --source=. --remote=origin --push --description "Original 108-card color-and-action shedding card game with 7 variants, 257-bit SRA Mental Poker P2P, Lv.1-6 AI and offline HTML."
gh api -X POST repos/peterkuo/color-wild/pages -f "source[branch]=main" -f "source[path]=/"
node ..\webapp-kit\tools\gh-throttle.mjs record-create color-wild
node ..\webapp-kit\tools\publish-app.mjs color-wild --publish --auto-queue
```
- 預期正式網址：`https://peterkuo.github.io/color-wild/`（Pages 啟用後確認 HTTP 200）。

## 已測項目與結果、實機待測項目
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)：
  - Gate 1 差分測試：**PASS**（108 張雙射、7 變體、500 局 / 51,434 步）
  - Gate 2 Property-Based & 視野隔離：**PASS**（10 題守恆、12,179 步、1,604 重洗、30 局牌譜往返、嚴格零洩漏）
  - Gate 3 AI 校準 (`--deals 100`)：**PASS**（L2>L1 68.0%、L3>L2 67.5%、L4>L3 51.0%、L5>L4 52.5%、L6>L5 50.5%；L6 P95 12.06ms；illegal=0、missedTactics=0、jitter=0）
  - Gate 4 突變測試：**PASS 12/12 KILLED**
  - Gate 5 SRA + P2P 對抗：**PASS**（4p-108 923ms、重洗證明 OK、6/6 竄改攔截、觀戰防洩漏 OK）
  - Gate 6 `verify.mjs` **16/16 PASS**、`stability-lint --strict` **0 error / 0 warn**、Headless Edge CDP 雙視窗 E2E + `de`/`ar` RTL + 雙分頁 P2P + `file:// offline.html` + 全按鈕活性稽核 **PASS (0 errors)**
- **2026-12-26 七點式靜態邏輯／狀態機審查與千局無頭壓測（`qa-state`）**：
  - 壓測工具：新增 [tools/state-test.mjs](../tools/state-test.mjs)（接入 `../../webapp-kit/tools/shared-invariants.mjs`），覆蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% `controllerEpoch` 斷線重連切換、每 5 步 JSON 往返序列化與雙端（玩家／觀戰）資訊隔離、108 張雙射與整數分數守恆、每 100 局記憶體穩定。
  - 局部修復 7 項問題（最小 Diff）：
    1. `colorwild-core.js`：核心狀態新增純 JSON 的 `seq`、`controllerEpoch`、`recentReqIds`（上限 64）；`applyAction` 前置攔截重複 `reqId`（含終局贏牌連點冪等）、舊 `seq` 與舊 `controllerEpoch`；`makeVisibleState` 公開 `seq`/`controllerEpoch` 並排除 `recentReqIds`。
    2. `mental-poker.js`：`sanitizeForSpectator` 補齊 `state_sync` 遮蔽 `hands`、清空 `stock`（保留 `stockCount`）、清空 `history[].drewCards` 並刪除 `initialHands`/`initialStockOrder`/`reshuffleSeed`/`recentReqIds`。
    3. `app.js`：P2P 房主 `onPeerJoin`（`seat_assign`）改傳 `Core.makeVisibleState(app.state, seat)`、新增房主專用逐席過濾 `broadcastP2PState()` 取代原始 `app.state` 廣播。
    4. `app.js`：P2P 客端 `commitAction` 改轉送 `p2p_action` 交房主權威驗證（禁改空牌牆快照），`handleP2PMessage` 補 `state_sync` 單調 `seq` 過濾、拒收客端 `state_sync`，且僅房主處理悔棋同意／前進。
    5. `app.js`：`renderCenter` 改讀 `st.stockCount ?? st.stock.length`（修正客端／觀戰端顯示牌庫 0 張）。
    6. `app.js`：新增 `controllerEpoch`/`bumpEpoch()` 與 `expectedSeq` 雙重守衛保護 `maybeScheduleAI`（含 `catchLast`），並新增集中式 `cleanup()` 掛載 `pagehide` 清理計時器與連線（同步重置 `mpReshuffleProofs`）；`boot()` 補強存檔結構驗證、`normalizeRules` 與終局 `scoreRecordedForRound`。
    7. `p2p-net.js`：`close()` 補清 `seenMsgIds` 與拒絕觀戰計時器 `pendingTimers`；`app.js` 修正 `undo_reply` 缺少 `undoAcceptedToast` 語系鍵。
  - 驗收結果（全部 0 error）：`node tools/state-test.mjs` **PASS: [color-wild] 1000 games, 0 errors**（純隨機 2–4 人三預設，`maxActionsPerGame: 2000`）、`node tools/offline.mjs` 重建、`node --test tools/verify.mjs` **16/16 PASS**、`stability-lint.mjs` **0 error(s), 0 warn(s)**、`test-properties.mjs` **PASS**（12,179 steps, reshuffles=1,604, isolation=STRICT）、`test-crypto-p2p.mjs` **PASS**（4p-108=753ms, tamper-reject=6/6, spectator-sanitized=OK）。
  - `[KNOWN_BUGS_CANDIDATE]` [P2P 客端顯示空牌堆數量] 脫敏快照清空 `stock`/`wall` 陣列並另存 `stockCount`/`wallCount` 後，UI 仍直讀 `state.stock.length` 導致客端與觀戰端恆顯示 0 張 -> 所有讀取牌庫餘量的引擎與 UI 函式一律統一取 `state.stockCount ?? state.stock.length`。
- **2026-12-26 依 `docs/REVIEW.md` 完成 `v002` Top 3 與關鍵 Bug 修繕**：
  1. **P2P 安全與開局規則補齊**：補齊 `startNewRound({ p2pStarter })` 對開局 `skip`／`reverse`／`draw2` 的規則處理；滿房時房主回傳 `room_full` 訊息並由客端提示改用觀戰；P2P 客端與全真人對局自動隱藏頂部 `#levelSelect`；更新 `locales.js`、`index.html`、`README.md` 誠實表述為「房主託管公平洗牌＋局後 257-bit SRA 驗證＋逐席 `makeVisibleState` 視野隔離」。
  2. **手機人體工學（R100）、減法與防誤觸（R099）**：移除重複的 `#hintBtn`（提示統一歸入 `◎ 評估`）與 `#modeDialog` 內的重複「外觀」區塊；將 `#sortBtn` 移至 `#seatSelf` 列右側膠囊鈕；`#primaryActionBtn` 未選牌時 `disabled`；手機端頂部控制、動作列與快捷列觸控高度全數拉升至 `≥44px`；`↺ 新局`（局中）與計分板 `歸零`（有紀錄時）加入 2.6 秒二次確認防誤觸。
  3. **殘局通關、分享參數優先權、鍵盤流與視覺精修**：殘局首步通關後在 `#puzzleBanner` 顯示通關標記與「下一題」「AI 接手續玩」按鈕不再凍住；`boot()` 偵測 `#rules=` 分享連結時優先套用規則開新局不被舊存檔蓋掉；補齊桌機 `←/→`、`Enter/Space`、`D`、`Ctrl+Z/Y` 鍵盤流；`#drawPileBtn` 改用 `CC.renderCardBack()` SVG 並移除 `.center-arena` 虛線框。
  - **驗收結果（`v002` 全數 0 error）**：`node tools/offline.mjs` 重建、`node --test tools/verify.mjs` **16/16 PASS**、`stability-lint.mjs --strict` **0 error(s), 0 warn(s)**、`test-properties.mjs` **PASS**（12,179 steps, isolation=STRICT）、`test-crypto-p2p.mjs` **PASS**（6/6 tamper-reject）、`state-test.mjs` **PASS**（1000 games, 0 errors）、`test-e2e-edge.mjs` **PASS**（雙視窗 + 0px 溢位 + 10 殘局 + P2P + `file:// offline.html`）、`stability-smoke.mjs` **5/5 gates PASS**。
- **2026-12-27 `v004` Wave 2 撲克家族對齊**：
  - **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票＋自訂 `<input type="color">`（自動亮度對比 ≥ 7:1），持久化至 `color-wild:prefs:v1`、18 語系完整；深色模式狀態膠囊與彈窗全面 token 化，撲克牌面維持獨立高對比卡面。
  - **`P2P 連線` 入口收斂至 `☰ 模式`「連線大廳」**：單機首屏維持純淨無連線按鈕，`#p2pLobbyBox` 補上「連線大廳」標題並保留完整 SRA + 房主託管流程。
  - **桌機可拖拉側欄 ＋ 語言下拉移入「？」（R100）＋ 清零 lint 警告**：`>= 960px` 新增 `#sideResizer`（`col-resize`、雙擊還原、記憶、夾限 `300px`～`min(50vw, 640px)`）與 `#paneSide` `container-type: inline-size`；`#language` 移入 `#helpDialog`；修復 `t('undoBtn')`→`t('undo')`（R095）、`querySelectorAll('dialog[open]')`（R168）、R105 `@media screen { [hidden] }`、R115 `.room-input`、R154 `#appToast` 預設隱藏＋頂部安全區、R161 `t()` 空字串 fallback，同步 `#feedbackLink` 版號 `v004`。
  - **驗收全過**：`offline.mjs` 重建、`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`differential` / `properties` / `crypto-p2p` / `state-test`（1000 games）、`test-e2e-edge.mjs`（errors=0）。
- **2026-12-27 依最新 `POKER-GAME-SPEC.md` 完成 5 大版面與互動規範對齊**：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：`style.css` 採 CSS Grid + `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側 `.pane-table` 跨 `grid-row: 1 / 3` 滿屏；桌機牌面與中央牌堆依視窗寬高自適應放大（`aspect-ratio: 100 / 140`，`card-btn` 上限 `118px`、`player-hand` 改 `justify-content: safe center` 防左側裁切）；手機 `<= 959px` 維持精簡頂列＋滿版牌桌＋底部 3 分頁與 0px 溢出。
  2. **明確標示玩家所屬座位（18 語系同步）**：`locales.js` 補齊全部 18 語系 `seatLabel`、`seatYouLabel`、`evalOn`、`evalOff`；`app.js` `seatDisplayName()` 一致於牌桌座位、計分板（改 2×2 網格防截字）、對局紀錄與結算明細標示「座位 1（你）／Seat 1 (You)」等本人座位。
  3. **子元素 `pointer-events` 隔離與 Hit-Test**：`.cwild-svg`、`.card-tag-pip`、`.stock-back`、`.stock-count` 設 `pointer-events: none`、`.card-btn` 設 `pointer-events: auto`，於 E2E 新增 `document.elementFromPoint` 命中驗證。
  4. **消滅偽按鈕＋結算彈窗 `×` 關閉鍵**：`#evalStatusTag` 由 `<span>` 改為可點擊切換的 `<button aria-pressed>` 並同步文字／UI；`#roundResult .result-card` 新增右上角 `#resultCloseBtn` 低調 `×` 關閉鍵（支援 RTL 左右鏡像）方便關閉檢視殘餘牌面再決定悔棋或重玩。
  5. **驗收結果**：`node tools/offline.mjs` 重建成功、`node --test tools/verify.mjs` **16/16 PASS**、`stability-lint.mjs` **0 error(s), 0 warn(s)**、`node tools/test-e2e-edge.mjs` **PASS**（桌機 1280×800 頂端齊平／滿屏／牌寬 `>=90px`／Hit-Test／本人座位標示／評估膠囊雙向切換／結算 `×` 關閉、手機 390×844 0px 溢出、de/ar RTL 0px 溢出、雙分頁 SRA P2P、`file:// offline.html`、0 console error）。
- **實機待測**：iPhone/iPad Safari 與 Android Chrome 實機安裝、觸控握持、跨網路 WebRTC NAT 穿透。

## 已知限制與下一步
- 日後可進一步補齊非 `en`/`zh-TW`/`zh-CN` 其餘 15 語系的規則細項與殘局標題在地化翻譯（目前核心 UI、按鈕、說明與更新安裝指引均已完成在地化）。
- 下一步：公開清單 `webApps` 介紹文案確認與同步、實機測試、視玩家回饋調整細節。
