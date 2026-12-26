# 產品評審團審查意見：`color-wild`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**76 / 100**（🟡 75-89 堪用待打磨）｜美學 84 · 介面合理性 68 · 極簡 69 · 傳播 76 · 護城河 83
> 一句總評：引擎、純 SVG 色盲牌面與 CRN AI 實力頂尖，但 P2P 實作明文廣播全場底牌、手機底部連疊四排小按鈕且殘局首步後會凍住，尚需精修。

---

## 1. 一句總評與五維短評

> **總評（76 / 100 · 🟡 堪用待打磨）**：引擎、純 SVG 色盲幾何牌面與 L1–L6 不偷窺 AI 做得像精品鐘錶，但線上 P2P 實際是 Host 單機自演 SRA 後把全員手牌明文廣播出去，手機底部更疊了四層小於 44px 的按鈕列。

| 評審維度 | 分數 | 一句毒舌短評 |
| --- | :---: | --- |
| 🎨 **美學質感** | **84** | 無印米紙色調與 108 張純 SVG 幾何色盲牌面（`● ▲ ■ ◆`）極耐看，唯獨中央棄摸牌區多了一圈工程味虛線框，且有現成 `renderCardBack()` 卻放著不用。 |
| 🖐️ **操作與流程** | **68** | 手機底部疊滿四排按鈕且多處僅 36–40px、`↺ 新局` 無確認就清空悔棋棧、殘局解完第一手就卡在 AI 回合、桌機全無鍵盤流；P2P 更缺遠端動作仲裁。 |
| ✂️ **KISS 極簡** | **69** | 首屏零遮罩可秒開，但 HTML 塞進 63 個按鈕與 10 個選單；「提示」與「◎ 評估」打架、「外觀」在模式與「？」重複兩次、全真人房仍掛著 AI 難度選單。 |
| 🚀 **傳播與分享** | **76** | 獨立分享鍵、離線純 SVG QR、帶 `#rules=` 參數與殘局直連很到位，但 `boot()` 會被舊本機存檔蓋掉分享過來的規則參數。 |
| 🛡️ **差異化護城河** | **83** | 七大變體全鏈路同步、12ms P95 CRN Rollout AI 與 6 道自動化品質閘門非常硬核，但「零信任 SRA P2P」僅停在模組層、連線實作並未落實密碼學隔離。 |

---

## 2. 七問直擊

### 1. 賣點是什麼？
- **核心定位**：主打「免登入、零第三方商標、離線可用、支援色盲幾何識別、可自訂 7 大民間變體規則，並內建不偷窺 AI 陪練與『◎ 評估』教學」的 108 張顏色功能牌 Web App。
- **誰最受益**：
  1. 想自訂「`+2/+4` 疊加、`7-0` 換牌、Jump-In 搶出」卻常和朋友規則喬不攏的聚會玩家（支援單機傳玩防偷窺遮罩與房間參數同步）。
  2. 想練牌效、算 Wild +4 詐唬機率與殘局策略的進階單機玩家。
- **重疊與模糊處**：單機 AI 與「◎ 評估」體感極強，但對外同時宣稱的「零信任 257-bit SRA 線上對戰」在實際對戰流並未兌現，反而讓產品焦點被過重的連線與雙重複雜控制稀釋。

### 2. 功能有達到宣稱嗎？（功能核實）
多數單機規則與引擎宣稱**有紮實落地**，但核對原始碼後抓到 **4 個明確落差與半成品漏洞**：
1. **【重大落差】宣稱「Zero-trust Mental Poker (257-bit SRA) 線上 P2P 對戰」，實際上未走分散式協議且在線上明文洩漏所有人手牌**：
   - `mental-poker.js` 本身演算法完整，但 `app.js` 的 `setupP2P()` 是 **Host 單機自己跑完 `MP.runFullProtocol()`**（所有玩家的公私鑰全在房主記憶體生成），形同房主發好明牌。
   - 更嚴重的是：`onPeerJoin` 傳給一般玩家的 `seat_assign` 與每次 `commitAction()` 呼叫的 `app.p2p.broadcast({ type: 'state_sync', state: app.state })`，送出的是**未經 `makeVisibleState()` 遮罩的完整 `app.state`**——裡面含所有對手的 `hands`、整副 `stock` 牌序與 `wild4BluffInfo.wasBluff`！（`p2p-net.js` 僅對 `spectator` 角色呼叫 `sanitizeForSpectator`，對一般玩家完全裸奔；且在 `BroadcastChannel` 同瀏覽器測試模式或 `seat_assign` 皆未隔離）。
2. **【功能半成品】P2P 遠端出牌沒有 Host 權威仲裁，也無動作訊息處理**：
   - `handleP2PMessage()` 只處理 `seat_assign`、`state_sync`、`undo_request`、`undo_reply`，**完全沒有處理客端送出的 `action` 請求**。兩邊都在本地跑完 `Core.applyAction()` 再整包 `state_sync` 互蓋；一旦開啟 `Jump-In` 或 `Catch +2` 同時搶拍，雙方狀態會直接競態覆蓋。此外 4 人滿房後第 5 人加入時 `onPeerJoin` 僅默默 `return`，沒回傳滿房提示。
   - `startNewRound({ p2pHands, p2pStarter })`（`app.js`）只處理 `starter` 為 `wild` 的狀況，**漏掉 `dealNewRound()` 對開局首張 `skip`、`reverse`、`draw2` 的規則處理**，導致 P2P 開局規則與單機不一致。
3. **【流程斷鏈】10 題殘局庫解完第一手後「凍結在 AI 回合」**：
   - `commitAction()` 檢查 `Core.checkPuzzleGoal(app.state.puzzleId, action)` 通過後只彈出 1.8 秒 toast（`puzzleSolved`），緊接著呼叫的 `maybeScheduleAI()` 第一行就寫 `if (app.state.puzzleId) return;`。結果是第 1 題（出 Wild 選藍）、第 8 題（出 7 選對象換牌）等解完當下，畫面直接停死在下一位 AI 玩家的回合，既沒結算也沒「下一題」按鈕。
4. **【分享參數失效】帶 `#rules=` 的分享網址會被舊存檔蓋掉**：
   - `boot()` 先解出網址 `#rules=...` 寫入 `prefs.rules`，但緊接著讀 `localStorage` 的 `color-wild:state:v1` 後直接還原舊局並 `return`，導致有玩過一局的人點朋友傳來的變體規則連結，看到的仍是自己昨天的舊規則。
- **其餘核實通過**：`colorwild-core.js` 的 7 大變體、108 張雙射與補洗守恆、`makeVisibleState()` 隔離、`CWILD-RECORD v1` 匯入匯出（含 `reshuffleSeed`）、`colorwild-ai.js` 的超幾何詐唬與零 `history` 拷貝 CRN Rollout 皆屬實作完整，無假控件或孤兒按鈕。

### 3. 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **手機端（`390×844`）底部嚴重塞車＋誤觸地雷**：
  - `.topbar` 在手機強制換成兩列，下方的牌桌又依序堆了 **4 層操作列**：`.hand-actions` 第一排（`出牌 / 摸牌 / 剩一張！`）、第二排（`排序 / 提示`）、`.mobile-quick-bar`（`↶ 悔棋 / ◎ 評估 / ↺ 新局 / ☰ 模式`）與 `.mobile-tabs`（`牌桌 / 牌譜 / 評估`）。
  - 觸控尺寸普遍不達 `≥44×44px` 標準：頂部 `.ctrl-select` 與 `.icon-btn` 僅 `36px`；`.act-btn` 在 `@media (max-width: 959px)` 被壓成 `40px`；`.mq-btn` 僅 `36px`。
  - **最危險誤觸**：`#mNewBtn`（`↺ 新局`）僅 `36px` 高，夾在 `◎ 評估` 與 `☰ 模式` 之間，且 `startNewRound()` **零確認、不可悔棋（直接清空 `undoStack`）**。單手拇指滑到一不小心就整局歸零。
- **出牌流冗餘**：
  - 手牌已支援「點兩下直接出牌」（`onCardClick`），但 `.hand-actions` 永遠放著一個主強調色按鈕 `#primaryActionBtn`（`出牌`），而且沒選牌時它**不會 `disabled`**，玩家誤按只跳出一句「請先選牌」。
- **桌機鍵盤流缺失**：
  - `keydown` 事件只綁了 `?` 與 `Escape`。玩 108 張牌卻無法用 `←/→` 選牌、`Enter`/`Space` 出牌、`D` 摸牌或 `Ctrl+Z` 悔棋。
- **設定回饋不一致**：
  - `#modeDialog` 裡的 `#feltSelect` 與 `#colorBlindToggle` 一選就即時寫入並套用外觀，但對話框底部卻有「套用並開新局 (`#applyModeBtn`)」與「取消」，造成「改桌布按取消還是被改了、按套用又會重開一局」的認知錯亂。

### 4. KISS 了嗎？最簡了嗎？
**距離 80/20 克制還有明顯距離**，主頁與設定有過度暴露傾向：
1. **「提示 (`#hintBtn`)」與「◎ 評估 (`#evalToggleBtn`)」功能重疊**：同一畫面同時存在 `#hintBtn`（算 L6 給單張高亮＋1.8 秒 toast）、`#puzzleHintBtn`（殘局文字提示）與 `#evalToggleBtn`（算 L6 給前 5 招勝率＋最佳轉色）。
2. **「外觀」重複建置兩套一模一樣的控件**：`#modeDialog` 底部與 `#helpDialog` 頂端各自放了一組 `桌布主題` + `色盲幾何圖示`，其實外觀屬於低頻個人偏好，只放「？」即可。
3. **無關模式仍顯示 `#levelSelect`**：切換到「同機傳玩（全真人）」或「線上 P2P 客端」時，頂部 `#levelSelect`（AI 難度）依然高掛且可調整，對全真人對局毫無意義。
4. **去工程師腔**：`#p2pLobbyBox` 內那句「Zero-trust 108-card Mental Poker (257-bit SRA) deal, progressive draws & reshuffle proof...」過於密碼學論文腔，一般玩家看不懂也不需要放進開房大廳主文案，收進「？」說明即可。

### 5. 有更好的做法嗎？
1. **P2P 改採「Host 權威驗證 + 動作廣播 + 逐人裁剪狀態」**：
   - 若因純前端考量由 Host 持有洗牌權，就**誠實定位為「房主託管公平驗牌（局後公開 SRA 證明）」**，或真正把 `MentalPoker` 訊息拆成 peer-to-peer 輪次加密交換；無論選哪條，**即時同步絕對只傳 `Core.makeVisibleState(app.state, seat)` 給該座位**，Guest 出牌一律送 `{ type: 'action_req', action }` 給 Host 驗證推進。
2. **把手機底部的 4 排壓縮成「手牌區 + 1 排情景動作列 + 底部 3 分頁」**：
   - 取消常駐 `#primaryActionBtn`（改為選牌時浮出或直接雙擊出牌，Wild 卡點一下直接彈出選色列 `#actionChoiceBar`）、合併 `#hintBtn` 到 `◎ 評估`、把 `↺ 新局` 收進 `☰ 模式` 或加兩段確認、將排序按鈕縮成手牌列旁的小切換鈕，瞬間把 12 顆擠在一起的按鈕減半，全數放大到 `≥44px`。
3. **桌布與牌背視覺統一**：
   - `.center-arena` 拿掉 `border: 1px dashed` 的框線；`#drawPileBtn` 直接渲染 `color-cards.js` 已經寫好卻沒用到的 `CC.renderCardBack()` 疊上等寬餘牌數膠囊，讓摸牌堆與棄牌堆視覺質感一致。

---

## 3. 六大評審犀利點評

- 🎨 **美學與視覺總監**：108 張純 SVG 幾何牌面搭配四色高對比色盲符號極具無印良品日用品的克制感，可惜中央 `.center-arena` 那圈虛線框與兩顆不同材質的 `.stock-back` CSS 漸層方塊破壞了牌桌整體的紙牌工藝感。
- 🖐️ **互動／流程與介面合理性審查員**：手機底部連疊 4 排按鈕、高頻區高度只有 36–40px、`↺ 新局` 沒防呆就直接清掉悔棋紀錄，加上殘局解完第一手就卡在 AI 回合，這四點在實機單手試玩一分鐘內就會立刻暴露。
- ✂️ **80/20 減法極簡師**：HTML 裡 63 個按鈕與 10 個選單太貪心了！「提示」跟「◎ 評估」打架、「外觀」在模式跟「？」各放一份、「出牌」鍵在可雙擊出牌時常駐佔位——把這三個重複件拔掉，首屏立刻多出 30% 呼吸空間。
- 🚀 **病毒傳播與分享顧問**：離線純 SVG QR Code 與 `#rules=`／`?puzzle=` 深層連結是非常正確的社群傳播設計，但舊 `localStorage` 存檔直接蓋掉網址 `#rules=` 參數是致命硬傷，朋友點開你的變體規則邀約卻玩到自己昨天的經典局。
- 😈 **魔鬼代言人**：你到處標榜「零信任 257-bit SRA 防偷窺」，結果一進 `p2p` 連線，Host 卻透過 `state_sync` 把對手每一張底牌、`stock` 順序跟 `wasBluff` 明文寫進每個連線玩家的瀏覽器裡——懂技術的玩家打開 Network 面板三秒就會笑出來。
- 🎯 **領域／目標族群專家**：7 大民間變體規則與超幾何 Wild +4 詐唬機率推估切中資深玩家痛點，連同機傳玩防偷窺遮罩也很貼心；只差沒幫「剩一張！」與「Jump-In 搶出」做出更有節奏感的視覺引導，以及殘局通關後能一鍵跳下一題。

> ⚡ **評審團觀點衝突點**：**😈 魔鬼代言人**主張若無法完成真正多方逐輪 WebRTC SRA 握手，就應拿掉「零信任」標榜以免誤導；**🎯 領域專家**則認為 SRA 局後驗牌證明與 `makeVisibleState` 隔離仍是重要賣點，只要立即把線上同步改為「各座位獨立發送 `makeVisibleState` + Host 動作仲裁」，就能保留架構優勢並補上真實隱私防線。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **【P0 安全與功能核實】修復 P2P 連線同步與底牌洩漏（`app.js`：`setupP2P` / `commitAction` / `handleP2PMessage`）**
   - **改哪裡**：`onPeerJoin`、`commitAction` 與 `handleP2PMessage`，以及 `startNewRound({ p2pHands, p2pStarter })`。
   - **怎麼改**：
     1. P2P 房改為 **Host 權威模式**：Guest 點牌只送 `{ type: 'player_action', action }` 給 Host，由 Host 驗證執行 `Core.applyAction` 後，逐一對每個連線 `peerId` 傳送 `Core.makeVisibleState(app.state, seat)`（觀戰者傳 `viewerSeat = null`），絕不在網路廣播完整 `app.state`。
     2. 在 `startNewRound` 處理 P2P `p2pStarter` 的 `skip`／`reverse`／`draw2` 開局效果；並在說明與徽章明確標示「房主託管公平洗牌＋局後 SRA 驗證」，不誇大為多方分散式密鑰交換。
   - **改完多爽**：徹底消滅「開 F12 看光全場底牌與 Wild +4 是否詐唬」的漏洞，多人同時搶出 Jump-In 也不再狀態互蓋。

2. **【P0 手機人體工學＋減法】把手機底部 4 排按鈕減成 2 排、放大觸控至 ≥44px 並替「↺ 新局」加防誤觸（`index.html`、`style.css`、`app.js`）**
   - **改哪裡**：`.hand-actions`、`.mobile-quick-bar`、`#hintBtn`、`#primaryActionBtn`、`#mNewBtn` / `#newRoundBtn`。
   - **怎麼改**：
     1. 拔除 `.hand-actions` 裡的 `#hintBtn`（提示統一歸入 `◎ 評估`）與常駐佔位的 `#primaryActionBtn`（改為選牌時直接在上方浮現出牌確認，或沿用雙擊出牌；若保留出牌鍵則在未選牌時 `disabled` 降暗）。
     2. 移動「排序」至 `#seatSelf` 列右側做為輕量膠囊鈕；把 `.mobile-quick-bar` 與 `.act-btn` 在手機的 `min-height` 全數拉到 `44px`。
     3. 當對局已出牌（`history.length > 0 && phase !== 'ended'`）時，點擊 `↺ 新局` 需二次確認（例如按鈕文字變 `確認重開？` 2.5 秒內再點生效），並從 `#modeDialog` 移除重複的「外觀」區塊（僅保留於「？」）。
   - **改完多爽**：手機首屏牌桌多出整整一排空間給手牌呼吸，單手大拇指不再誤觸 36px 小按鈕把整局洗掉。

3. **【P1 流程閉環】補齊殘局通關引導、#rules 分享優先權與桌機鍵盤流（`app.js`、`style.css`）**
   - **改哪裡**：`commitAction`（`puzzleId` 分支）、`boot()`、`document.addEventListener('keydown')`、`#drawPileBtn`。
   - **怎麼改**：
     1. 殘局第一手通過 `Core.checkPuzzleGoal` 時，在 `#puzzleBanner` 顯示通關徽章並提供「下一題」與「繼續對弈（放行 AI 接手）」兩個按鈕，不再讓 AI 永遠凍住。
     2. `boot()` 偵測到 URL 帶 `#rules=` 時，優先詢問或直接以分享規則開新局，不被舊 `localStorage` 默默蓋掉。
     3. 補上桌機 `←/→` 選牌、`Enter` 出牌、`D` 摸牌、`Ctrl+Z` 悔棋，並讓 `#drawPileBtn` 直接渲染 `CC.renderCardBack()`，去掉 `.center-arena` 虛線外框。
   - **改完多爽**：10 題殘局可以一題接一題連續破關、朋友傳來的自訂規則連結點開就能玩、桌機玩起來像原生桌面紙牌軟體。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

- **`color-cards.js` 108 張純 SVG 幾何色盲牌面**：無需任何圖片檔、4 色高對比搭配 `● ▲ ■ ◆` 與四象限稜鏡 Wild，美感、辨識度與離線體積控制堪稱標竿。
- **`colorwild-core.js` 嚴格視野隔離與 `CWILD-RECORD v1`**：`makeVisibleState()` 徹底剝除對手手牌、`stock` 與 `wasBluff`，加上包含 `reshuffleSeed` 的確定性牌譜往返，是整個產品最硬核的工程底座。
- **`colorwild-ai.js` 超幾何 Wild +4 詐唬推論與 12ms CRN Rollout**：L1–L6 強弱梯度與零 `history` 拷貝模擬，讓單機「◎ 評估」的建議牌與最佳轉色真有戰術參考價值。
- **同機傳玩全螢幕防偷窺遮罩（`#passCurtain`）與純休閒零賭博邊界**：實體聚會只帶一支手機也能流暢傳玩四家，改版時務必完整保留。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 我們已完成 `color-wild v001` 的跨觀點審查，引擎、SVG 牌面與 AI 實力已達高標，但有 3 項必須優先討論與修補的結構問題：
> 1. **P2P 隱私與同步補洞**：目前 `app.js` 的 `setupP2P` 由 Host 本地跑完 `MP.runFullProtocol`，且 `seat_assign`／`state_sync` 直接廣播未遮罩的完整 `app.state`（含全場手牌與 `wasBluff`），`handleP2PMessage` 也缺乏遠端 `action` 處理、且 `p2pStarter` 漏了 `skip`/`reverse`/`draw2`。請評估改為「Host 權威驗證 `player_action` ＋ 逐座位發送 `makeVisibleState`」並同步修正對外文案精確度。
> 2. **手機端 80/20 減法與防誤觸**：目前手機下方疊了 4 層按鈕且多數只有 36–40px，請移除重複的 `#hintBtn`（整併至 `◎ 評估`）與 `#modeDialog` 內的「外觀」區塊、將排序移至手牌列、常駐動作高度全數 ≥44px，並幫 `↺ 新局` 加上局中二次確認，另在 P2P／全真人局隱藏頂部 `#levelSelect`。
> 3. **殘局通關與分享參數修復**：請修補解完殘局第一手後被 `if (app.state.puzzleId) return` 卡死在 AI 回合的斷鏈（加上「下一題／AI 接手」），並讓 `boot()` 在偵測到網址 `#rules=` 時不被舊 `localStorage` 存檔覆蓋，同時補上桌機鍵盤快捷鍵與 `CC.renderCardBack()` 牌背渲染。
